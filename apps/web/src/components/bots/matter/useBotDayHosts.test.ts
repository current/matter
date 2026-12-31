import {
  BearerConnectionTarget,
  type PreparedConnection,
} from "@t3tools/client-runtime/connection";
import {
  AuthOrchestrationOperateScope,
  AuthOrchestrationReadScope,
  type AuthSessionState,
} from "@t3tools/contracts/auth";
import {
  AuthSessionId,
  EnvironmentId,
  MessageId,
  ProjectId,
  RunId,
  ScheduledTaskId,
} from "@t3tools/contracts/baseSchemas";
import { matterBotMainThreadId, matterBotTopicThreadId } from "@t3tools/contracts/matterNativeBots";
import * as Option from "effect/Option";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import { expect, it, vi } from "vite-plus/test";

import * as matterApi from "../../../addons/matterApi";
import { environmentPresentations } from "../../../state/presentation";
import { environmentSession } from "../../../state/session";
import { environmentShell } from "../../../state/shell";
import { requestReactions } from "./matterBotReactions.logic";
import { reminderDueAt, requestBotReminders } from "./matterBotReminders.logic.ts";
import {
  requestRoutineRetry,
  retryForProblem,
  type RetryReview,
} from "./matterBotRoutineRetry.logic";
import { botDayHost, currentBotDayHost } from "./useBotDayHosts";

function parseJsonBody(body: matterApi.MatterApiFetchInit["body"]): unknown {
  expect(typeof body).toBe("string");
  if (typeof body !== "string") throw new Error("Expected JSON string body");
  return JSON.parse(body);
}

function setupHost(stack: DisposableStack) {
  const id = EnvironmentId.make("host");
  const target = new BearerConnectionTarget({ environmentId: id, label: "Work", connectionId: id });
  const prepared: PreparedConnection = {
    environmentId: id,
    label: "Work",
    target,
    httpAuthorization: null,
    httpBaseUrl: "https://host.test",
    socketUrl: "wss://host.test/ws",
  };
  const grant = (name: string, read = true, operate = false) =>
    AsyncResult.success<AuthSessionState>({
      authenticated: true,
      sessionId: AuthSessionId.make(name),
      permissions: read
        ? [AuthOrchestrationReadScope, ...(operate ? [AuthOrchestrationOperateScope] : [])]
        : [],
      auth: {
        policy: "remote-reachable",
        bootstrapMethods: [],
        sessionMethods: [],
        sessionCookieName: "test",
      },
    });
  const session = Atom.make(grant("original"));
  const connection = Atom.make(Option.some(prepared));
  stack.use(vi.spyOn(environmentSession, "sessionStateAtom").mockReturnValue(session));
  stack.use(
    vi.spyOn(environmentSession, "preparedConnectionValueAtom").mockReturnValue(connection),
  );
  const registry = AtomRegistry.make({
    initialValues: [
      [
        environmentPresentations.presentationAtom(id),
        {
          entry: { enabled: true, target, profile: Option.none() },
          connection: { phase: "connected", traceId: null, error: null },
          serverConfig: null,
          refusedRouteIds: [],
        },
      ],
      [environmentShell.statusAtom(id), "live"],
    ],
  });
  return { id, registry, grant, session, prepared, connection };
}

it("retires the brief, reminders and reactions when the session or computer changes", async () => {
  using stack = new DisposableStack();
  const { id, registry, grant, session, prepared, connection } = setupHost(stack);
  try {
    const access = botDayHost(id);
    registry.mount(access);
    const first = registry.get(access)!;
    expect(first?.environmentId).toBe(id);
    registry.set(session, grant("original"));
    expect(currentBotDayHost(registry, first)).toBe(true);
    const botId = "f7cdbe6b-035b-463a-8465-d9c3d10491ba";
    const mainThreadId = matterBotMainThreadId(botId);
    const bot = { id: botId, mainThreadId, enabled: false, archivedAt: null };
    const cancel = {
      environmentId: id,
      action: "cancel",
      id: "36edac5f-32d9-4869-b208-2e5c7bc87161",
      expectedRevision: 2,
    } as const;
    const signal = new AbortController().signal;
    const list = { environmentId: id, botId, mainThreadId, pending: [] };
    const reply = (data: unknown, url = prepared.httpBaseUrl) =>
      Object.defineProperty(Response.json(data), "url", { value: url });
    using transport = vi
      .spyOn(matterApi, "matterApiFetch")
      .mockImplementation(async () => reply(list));
    expect(await requestBotReminders(registry, first, bot, signal, cancel)).toBe("unavailable");
    const topic = { botId, threadId: matterBotTopicThreadId(cancel.id) };
    const change = { messageId: "saved", emoji: "🎉", on: true } as const;
    const readOnly = { environmentId: id, ...topic, reactions: [], writable: false };
    expect(await requestReactions(registry, first, topic, signal, change)).toBeNull();
    expect(transport).not.toHaveBeenCalled();
    transport.mockResolvedValueOnce(reply(readOnly));
    expect(await requestReactions(registry, first, topic, signal)).toEqual(readOnly);
    expect(await requestBotReminders(registry, first, bot, signal)).toEqual([]);
    registry.set(session, grant("original", true, true));
    expect(await requestBotReminders(registry, first, bot, signal, cancel)).toEqual([]);
    transport.mockResolvedValueOnce(
      reply({ ...list, mainThreadId: matterBotMainThreadId("other") }),
    );
    expect(await requestBotReminders(registry, first, bot, signal)).toBe("unavailable");
    transport.mockResolvedValueOnce(reply(list, "https://other.test"));
    expect(await requestBotReminders(registry, first, bot, signal)).toBe("unavailable");
    const save = {
      action: "save",
      id: cancel.id,
      expectedRevision: 0,
      environmentId: id,
      dueAt: "2030-12-13T14:00:00.000Z",
      text: "Review {{ report }} @crew [site](https://example.com)",
    } as const;
    expect(await requestBotReminders(registry, first, bot, signal, save)).toBe("unavailable");
    const enabled = { ...bot, enabled: true };
    const saved = { id: save.id, revision: 1, dueAt: save.dueAt, text: save.text };
    transport.mockResolvedValueOnce(reply({ ...list, pending: [saved] }));
    expect(await requestBotReminders(registry, first, enabled, signal, save)).toEqual([saved]);
    transport.mockResolvedValueOnce(reply({ ...list, pending: [saved] }));
    expect(
      await requestBotReminders(registry, first, enabled, signal, { ...save, text: "Changed" }),
    ).toBe("failed");
    const reactions = [{ messageId: change.messageId, emoji: change.emoji, mine: true, count: 2 }];
    const updated = { ...readOnly, writable: true, reactions };
    transport.mockResolvedValueOnce(reply({ ...updated, threadId: mainThreadId }));
    expect(await requestReactions(registry, first, topic, signal, change)).toBeNull();
    transport.mockResolvedValueOnce(reply(updated));
    expect(await requestReactions(registry, first, topic, signal, change)).toEqual(updated);
    expect(parseJsonBody(transport.mock.calls.at(-1)?.[2]?.body)).toEqual({
      environmentId: id,
      threadId: topic.threadId,
      ...change,
    });
    const room = { roomId: cancel.id };
    const removed = {
      environmentId: id,
      ...room,
      reactions: [{ ...reactions[0], mine: false, count: 1 }],
    };
    transport.mockResolvedValueOnce(reply(removed));
    expect(await requestReactions(registry, first, room, signal, { ...change, on: false })).toEqual(
      removed,
    );
    transport.mockResolvedValueOnce(reply({ environmentId: id, ...room, reactions }));
    const reacting = requestReactions(registry, first, room, signal, change);
    const pending = requestBotReminders(registry, first, bot, signal);
    registry.set(session, grant("replacement"));
    expect(await reacting).toBeNull();
    expect(await pending).toBe("unavailable");
    expect(currentBotDayHost(registry, first)).toBe(false);
    expect(registry.get(access)?.sessionId).toBe("replacement");
    registry.set(session, grant("replacement", false));
    expect(registry.get(access)).toBeNull();
    registry.set(session, grant("replacement"));
    registry.set(
      connection,
      Option.some({ ...prepared, environmentId: EnvironmentId.make("other") }),
    );
    expect(registry.get(access)).toBeNull();
  } finally {
    registry.dispose();
  }
});

it("binds watch retries to the reviewed message and the current authorized session", async () => {
  using stack = new DisposableStack();
  const { id, registry, grant, session, prepared } = setupHost(stack);
  stack.defer(() => registry.dispose());
  const access = botDayHost(id);
  registry.mount(access);
  const first = registry.get(access)!;
  const signal = new AbortController().signal;
  const botId = "bot/one";
  const mainThreadId = matterBotMainThreadId(botId);
  const reply = (data: unknown, status = 200) =>
    Object.defineProperty(Response.json(data, { status }), "url", { value: prepared.httpBaseUrl });
  using transport = vi
    .spyOn(matterApi, "matterApiFetch")
    .mockImplementation(async () => reply({}, 409));
  const owner = { id: botId, mainThreadId, archivedAt: null, enabled: true, projectId: null };
  const problem = {
    threadId: mainThreadId,
    messageId: MessageId.make("original"),
    startedAt: "2026-12-12T09:00:00Z",
    status: "interrupted",
    runId: RunId.make("original-run"),
  } as const;
  const retry = { sourceMessageId: problem.messageId };
  const watch = {
    lastProblem: problem,
    retry,
    checkedAt: null,
    changedAt: null,
    failures: 0,
    error: null,
    preview: null,
  };
  const task = {
    botId,
    id: ScheduledTaskId.make("watch"),
    projectId: ProjectId.make("project"),
    threadId: mainThreadId,
    enabled: true,
    matterWatch: watch,
    matterTrigger: { type: "gmail", email: "person@example.com" },
  } as const;
  const ask = (review?: RetryReview) =>
    requestRoutineRetry(registry, first, owner, task, problem, signal, review);
  expect(await ask()).toBe("unavailable");
  expect(transport).not.toHaveBeenCalled();
  registry.set(session, grant("original", true, true));
  const source = { environmentId: id, botId, taskId: task.id, messageId: problem.messageId };
  const ready = {
    ...source,
    status: "ready",
    reviewKey: "a".repeat(64),
    text: "  [site](https://example.com)\n<bot>  ",
  } as const;
  transport.mockResolvedValueOnce(reply({ ...ready, messageId: "other" }));
  expect(await ask()).toBe("unknown");
  transport.mockResolvedValueOnce(reply(ready));
  const reviewed = await ask();
  expect(transport.mock.calls.at(-1)?.[1]).toBe("/api/mattr/native-bots/bot%2Fone/routines/retry");
  expect(reviewed).toEqual(ready);
  expect(parseJsonBody(transport.mock.calls.at(-1)?.[2]?.body)).toEqual({
    ...source,
    action: "review",
  });
  const turn = {
    ...problem,
    messageId: MessageId.make("retry"),
    status: "dispatching",
    runId: null,
  } as const;
  const recorded = { ...source, status: "recorded", turn };
  transport.mockResolvedValueOnce(reply({ ...recorded, turn: { ...turn, threadId: "elsewhere" } }));
  expect(await ask()).toBe("unknown");
  if (typeof reviewed === "string" || reviewed.status !== "ready") throw new Error("No review");
  transport.mockResolvedValueOnce(reply(recorded));
  expect(await ask(reviewed)).toEqual(recorded);
  expect(parseJsonBody(transport.mock.calls.at(-1)?.[2]?.body)).toEqual({
    ...source,
    action: "retry",
    reviewKey: ready.reviewKey,
  });
  const consumed = {
    ...task,
    enabled: false,
    matterWatch: { ...watch, retry: { ...retry, turn } },
  };
  expect(retryForProblem({ ...owner, enabled: false }, consumed, problem)?.turn).toEqual(turn);
  const page = {
    ...task,
    matterTrigger: { type: "watch", url: "https://example.com", extract: { kind: "page" } },
  } as const;
  expect(retryForProblem(owner, page, { ...problem })).toEqual(retry);
  const { retry: _retry, ...legacy } = watch;
  expect(retryForProblem(owner, { ...page, matterWatch: legacy }, problem)).toBeNull();
  expect(retryForProblem(owner, { ...page, enabled: false }, problem)).toBeNull();
  expect(retryForProblem(owner, { ...page, threadId: null }, problem)).toBeNull();
  expect(retryForProblem(owner, page, { ...problem, messageId: turn.messageId })).toBeNull();
  expect(
    retryForProblem(
      owner,
      { ...page, matterWatch: { ...watch, retry: { sourceMessageId: turn.messageId } } },
      problem,
    ),
  ).toBeNull();
  const stale = { ...problem, status: "stale" } as const;
  expect(
    retryForProblem(owner, { ...page, matterWatch: { ...watch, lastProblem: stale } }, stale),
  ).toBeNull();
  transport.mockClear();
  expect(
    await requestRoutineRetry(
      registry,
      first,
      owner,
      { ...consumed, enabled: true },
      problem,
      signal,
      ready,
    ),
  ).toBe("unavailable");
  registry.set(session, grant("original"));
  expect(await ask(ready)).toBe("unavailable");
  expect(transport).not.toHaveBeenCalled();
  registry.set(session, grant("original", true, true));
  transport.mockResolvedValueOnce(reply(recorded));
  expect(await ask()).toEqual(recorded);

  expect(await ask(ready)).toBe("unavailable");
  const leaving = new AbortController();
  transport.mockResolvedValueOnce(reply(ready));
  const dismissed = requestRoutineRetry(registry, first, owner, task, problem, leaving.signal);
  leaving.abort();
  expect(await dismissed).toBe("unavailable");
  transport.mockResolvedValueOnce(reply(ready));
  const reviewing = ask();
  registry.set(session, grant("replacement", true, true));
  expect(await reviewing).toBe("unavailable");
  expect(await ask(ready)).toBe("unavailable");
});

it("preserves an exact saved reminder and rejects non-existent local minutes", () => {
  vi.stubEnv("TZ", "America/Chicago");
  try {
    expect(reminderDueAt("2027-02-29T10:00")).toBeNull();
    expect(reminderDueAt("2027-03-14T02:30")).toBeNull();
    expect(reminderDueAt("2027-03-14T03:30")).toBe("2027-03-14T08:30:00.000Z");
    const saved = "2027-11-07T07:30:12.000Z";
    expect(reminderDueAt("2027-11-07T01:30", saved)).toBe(saved);
  } finally {
    vi.unstubAllEnvs();
  }
});
