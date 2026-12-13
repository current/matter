import {
  BearerConnectionTarget,
  type PreparedConnection,
} from "@t3tools/client-runtime/connection";
import {
  AuthOrchestrationOperateScope,
  AuthOrchestrationReadScope,
  AuthSessionId,
  EnvironmentId,
  matterBotMainThreadId,
  matterBotTopicThreadId,
  type AuthSessionState,
} from "@t3tools/contracts";
import * as Option from "effect/Option";
import { AtomRegistry, AsyncResult, Atom } from "effect/reactivity";
import { expect, it, vi } from "vite-plus/test";

import * as matterApi from "../../../addons/matterApi";
import { environmentPresentations } from "../../../state/presentation";
import { environmentSession } from "../../../state/session";
import { environmentShell } from "../../../state/shell";
import { requestReactions } from "./matterBotReactions.logic";
import { reminderDueAt, requestBotReminders } from "./matterBotReminders.logic.ts";
import { botDayHost, currentBotDayHost } from "./useBotDayHosts";

it("retires the brief, reminders and reactions when the session or computer changes", async () => {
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
  using _session = vi.spyOn(environmentSession, "sessionStateAtom").mockReturnValue(session);
  using _connection = vi
    .spyOn(environmentSession, "preparedConnectionValueAtom")
    .mockReturnValue(connection);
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
    expect(JSON.parse(transport.mock.calls.at(-1)![2]!.body!)).toEqual({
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
