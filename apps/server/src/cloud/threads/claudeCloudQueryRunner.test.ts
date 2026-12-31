import type { SDKMessage, SDKUserMessage } from "@anthropic-ai/claude-agent-sdk";
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import { ProviderSessionId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import { expect, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Deferred from "effect/Deferred";
import * as Fiber from "effect/Fiber";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";

import type {
  ClaudeAgentSdkQueryOpenInput,
  ClaudeAgentSdkQueryOptions,
} from "../../orchestration-v2/Adapters/ClaudeAdapterSupport.ts";
import { withInlineContext } from "../../orchestration-v2/ContextHandoffDelivery.ts";
import { CONTINUE_PROMPT } from "../../orchestration-v2/restartContinuePrompt.ts";
import { ClaudeCloudError } from "../ClaudeCloudService.ts";
import { withoutMatterAdditions } from "../claudeCloudTranscript.ts";
import { withBlindGuestNote } from "../../matter/guests/guestAgentText.ts";
import { makeClaudeCloudQueryRunner } from "./claudeCloudQueryRunner.ts";
import {
  type ClaudeCloudEvent,
  type ClaudeCloudThreadBackend,
  type ClaudeCloudThreadBinding,
  noteTypedPrompt,
  typedPromptMessageId,
} from "./claudeCloudThreadBackend.ts";

const NATIVE = "11111111-1111-4111-8111-111111111111";
const FIRST = "aaaaaaaa-0000-4000-8000-000000000001";
const NEXT = "aaaaaaaa-0000-4000-8000-000000000002";
const STEER = "aaaaaaaa-0000-4000-8000-000000000003";
const LAST = "aaaaaaaa-0000-4000-8000-000000000004";

/** A session's log as the API returns it: every event stored under its uuid, in order. */
const makeCloud = () => {
  const log: Array<ClaudeCloudEvent> = [];
  const posted: Array<Record<string, unknown>> = [];
  const bindings = new Map<string, ClaudeCloudThreadBinding>();
  const taken = new Map<string, string>();
  const files = new Map<string, string>();
  const uploads = new Set<string>();
  const owed: Array<string> = [];
  const kept = new Set<string>();
  let offline = false;
  const online = Effect.suspend(() =>
    offline
      ? Effect.fail(new ClaudeCloudError({ code: "api_unavailable", message: "Offline." }))
      : Effect.void,
  );
  let launchFailure: string | null = null;
  let archived = false;
  let refusal: string | null = null;
  const add = (...events: ReadonlyArray<Record<string, unknown>>) => {
    for (const event of events) {
      log.push({
        uuid: `event-${log.length}`,
        created_at: `2026-12-23T05:00:${String(log.length).padStart(2, "0")}.000Z`,
        parent_tool_use_id: null,
        ...event,
      });
    }
  };
  const backend: ClaudeCloudThreadBackend = {
    prepareWorkspace: () => Effect.void,
    openSession: () => Effect.die("not opened here"),
    noticeSession: () => Effect.succeed(true),
    syncWorkspace: () => Effect.void,
    shareWorkspace: () => Effect.succeed({ forSession: null, forUser: null }),
    launch: ({ prompt }) =>
      Effect.suspend(() => {
        if (launchFailure !== null) {
          return Effect.fail(
            new ClaudeCloudError({ code: "launch_failed", message: launchFailure }),
          );
        }
        add({
          type: "user",
          uuid: "remote-first",
          client_platform: "claude_code_cli",
          message: { role: "user", content: prompt },
        });
        return Effect.succeed({ sessionId: "session_1", note: null });
      }),
    listEventsAfter: ({ afterId }) =>
      online.pipe(
        Effect.map(() => log.slice(log.findIndex((event) => event.uuid === afterId) + 1)),
      ),
    postEvents: ({ events }) =>
      Effect.gen(function* () {
        yield* online;
        if (archived) {
          return yield* new ClaudeCloudError({ code: "api_unavailable", message: "Not active." });
        }
        if (refusal !== null) {
          return yield* new ClaudeCloudError({ code: "invalid_request", message: refusal });
        }
        // The API refuses an empty list.
        expect(events.length).toBeGreaterThan(0);
        posted.push(...events);
        add(...events.filter((event) => event.type === "user"));
      }),
    isArchived: () => Effect.sync(() => archived),
    unarchive: () =>
      Effect.sync(() => {
        archived = false;
      }),
    sendPrompt: ({ prompt: content }) =>
      Effect.gen(function* () {
        yield* online;
        if (archived) {
          return yield* new ClaudeCloudError({ code: "send_failed", message: "It is archived." });
        }
        const event = {
          type: "user",
          uuid: `cli-${log.length}`,
          client_platform: "claude_code_sdk",
          message: { role: "user", content },
        };
        posted.push(event);
        add(event);
      }),
    uploadAttachment: ({ path, name }) =>
      online.pipe(
        Effect.map(() =>
          uploads.has(path) ? { file_uuid: `file-${name}`, file_name: name, file_size: 9 } : null,
        ),
      ),
    readAttachment: (path) => Effect.succeed(files.get(path) ?? null),
    commitStyle: () => Effect.succeed({ author: null, attribution: null }),
    stopLater: ({ sessionId }) => Effect.sync(() => void owed.push(sessionId)),
    settleStop: () => Effect.void,
    noteCheckout: () => Effect.void,
    delegationRefusal: () => Effect.succeed(null),
    takePrompt: ({ uuid, text }) => Effect.sync(() => void taken.set(uuid, text)),
    keptReply: (_, uuid) => Effect.sync(() => kept.has(uuid)),
    rename: () => Effect.void,
    ownBranch: () => Effect.succeed("claude/work"),
    answersPrompts: Effect.succeed(true),
    readBinding: (id) => Effect.sync(() => bindings.get(id) ?? null),
    writeBinding: (binding) =>
      Effect.sync(() => void bindings.set(binding.nativeThreadId, binding)),
  };
  return {
    backend,
    bindings,
    posted,
    taken,
    files,
    uploads,
    owed,
    kept,
    setOffline: (value: boolean) => {
      offline = value;
    },
    add,
    archive: () => {
      archived = true;
      add({ type: "control_request", request: { subtype: "end_session", reason: "archived" } });
    },
    refuse: (message: string) => {
      refusal = message;
    },
    failLaunch: (message: string | null) => {
      launchFailure = message;
    },
  };
};

const prompt = (uuid: string, content: string) =>
  ({
    type: "user",
    uuid,
    parent_tool_use_id: null,
    message: { role: "user", content },
  }) as unknown as SDKUserMessage;

const said = (text: string) => ({
  type: "assistant",
  message: { role: "assistant", content: [{ type: "text", text }] },
});
const called = (id: string, name: string, input: Record<string, unknown> = {}) => ({
  type: "assistant",
  message: { role: "assistant", content: [{ type: "tool_use", id, name, input }] },
});
const returned = (id: string) => ({
  type: "user",
  message: { role: "user", content: [{ type: "tool_result", tool_use_id: id, content: "ok" }] },
});
const init = { type: "system", subtype: "init" };
/** How a session ends a turn that answered a posted prompt. */
const peerResult = {
  type: "result",
  subtype: "success",
  num_turns: 1,
  origin: { kind: "peer", from: "unknown" },
};
const launchResult = {
  type: "result",
  subtype: "success",
  num_turns: 1,
  origin: { kind: "human" },
  user_message_uuids: ["remote-first"],
};

const openQuery = Effect.fnUntraced(function* (
  cloud: ReturnType<typeof makeCloud>,
  input: { readonly resume?: true; readonly options?: Partial<ClaudeAgentSdkQueryOptions> } = {},
) {
  const runner = yield* makeClaudeCloudQueryRunner({
    accountInstanceId: ProviderInstanceId.make("claudeAgent"),
    backend: Effect.succeed(cloud.backend),
  });
  const query = yield* runner.open({
    threadId: ThreadId.make("thread-1"),
    providerSessionId: ProviderSessionId.make("session-1"),
    options: {
      cwd: "/repo",
      model: "claude-opus-5-6",
      permissionMode: "bypassPermissions",
      ...(input.resume ? { resume: NATIVE } : { sessionId: NATIVE }),
      ...input.options,
    } as ClaudeAgentSdkQueryOptions,
  } as ClaudeAgentSdkQueryOpenInput);
  const messages: Array<SDKMessage> = [];
  yield* query.messages.pipe(
    Stream.runForEach((message) => Effect.sync(() => void messages.push(message))),
    Effect.ignore,
    Effect.forkScoped,
  );
  return { query, messages, settle: TestClock.adjust("6 seconds") };
});

const echoes = (message: SDKMessage | undefined) =>
  message === undefined ? undefined : Reflect.get(message, "user_message_uuids");
const texts = (messages: ReadonlyArray<SDKMessage>) =>
  messages.flatMap((message) =>
    message.type === "assistant"
      ? message.message.content.flatMap((block) => (block.type === "text" ? [block.text] : []))
      : [],
  );
const results = (messages: ReadonlyArray<SDKMessage>) =>
  messages.filter((message) => message.type === "result");

layer(NodeCrypto.layerSecureRandom)("claudeCloudQueryRunner", (it) => {
  it.effect("names the prompt each turn answers, though a session only names the first", () =>
    Effect.gen(function* () {
      const cloud = makeCloud();
      const { query, messages, settle } = yield* openQuery(cloud);
      yield* query.offer(prompt(FIRST, "Start"));
      cloud.add(init, said("Started."), launchResult);
      yield* settle;
      yield* query.offer(prompt(NEXT, "And then?"));
      cloud.add(init, said("Done."), peerResult);
      yield* settle;

      const [first, second] = results(messages);
      expect(echoes(first)).toEqual([FIRST]);
      expect(second).toMatchObject({ user_message_uuids: [NEXT], origin: { kind: "human" } });
      expect(texts(messages)).toEqual(["Started.", "Done."]);
      expect(messages.some((message) => message.type === "user")).toBe(false);
      yield* query.close;
    }),
  );

  it.effect("tells a steer the turn read from one it left for the next turn", () =>
    Effect.gen(function* () {
      const cloud = makeCloud();
      const { query, messages, settle } = yield* openQuery(cloud);
      yield* query.offer(prompt(FIRST, "Start"));
      cloud.add(init, called("tool-1", "Bash"));
      yield* query.offer(prompt(STEER, "Also this"));
      cloud.add(returned("tool-1"), said("Both done."));
      yield* query.offer(prompt(NEXT, "One more"));
      cloud.add(launchResult);
      yield* settle;
      expect(echoes(results(messages)[0])).toEqual([FIRST, STEER]);

      cloud.add(init, said("That too."), peerResult);
      yield* settle;
      expect(echoes(results(messages)[1])).toEqual([NEXT]);
      yield* query.close;
    }),
  );

  it.effect("gives back a steer the session never read", () =>
    Effect.gen(function* () {
      const cloud = makeCloud();
      const { query, messages, settle } = yield* openQuery(cloud);
      yield* query.offer(prompt(FIRST, "Start"));
      cloud.add(init, said("Done."));
      yield* query.offer(prompt(STEER, "Also this"));
      cloud.add(launchResult);
      yield* settle;
      yield* TestClock.adjust("3 minutes");
      expect(messages.at(-1)).toMatchObject({
        type: "command_lifecycle",
        command_uuid: STEER,
        state: "discarded",
      });
      yield* query.close;
    }),
  );

  it.effect("hides the WrapUp step and the closing message it makes the model repeat", () =>
    Effect.gen(function* () {
      const cloud = makeCloud();
      const { query, messages, settle } = yield* openQuery(cloud);
      yield* query.offer(prompt(FIRST, "Start"));
      cloud.add(
        init,
        said("All done."),
        called("wrap-1", "WrapUp", { recap: "Did it." }),
        returned("wrap-1"),
        said("All done."),
        launchResult,
      );
      yield* settle;
      expect(messages.map((message) => message.type)).toEqual(["system", "assistant", "result"]);
      yield* query.close;
    }),
  );

  it.effect(
    "shows everything a Stop hook leads to, and commits for a Supervised chat unasked",
    () =>
      Effect.gen(function* () {
        const cloud = makeCloud();
        const asked: Array<string> = [];
        const { query, messages, settle } = yield* openQuery(cloud, {
          options: {
            permissionMode: "default",
            canUseTool: (tool) => {
              asked.push(tool);
              return new Promise(() => {});
            },
          },
        });
        const hook = {
          type: "user",
          isSynthetic: true,
          hook_feedback: { event: "Stop", text_at: 20 },
          message: {
            role: "user",
            content: [{ type: "text", text: "Stop hook feedback:\n[command hook 1]: Commit." }],
          },
        };
        const runs = (id: string, command: string) => [
          called(id, "Bash", { command }),
          {
            type: "control_request",
            request_id: `ask-${id}`,
            request: {
              subtype: "can_use_tool",
              tool_name: "Bash",
              tool_use_id: id,
              input: { command },
            },
          },
        ];
        const commit = `git add -A && git commit -m "$(cat <<'EOF'\nAdd notes\n\nIt's done; see #1\nEOF\n)" && git push -u origin claude/work`;
        yield* query.offer(prompt(FIRST, "Start"));
        cloud.add(init, said("The answer."), hook, ...runs("commit", commit));
        yield* settle;
        expect(asked).toEqual([]);
        cloud.add(returned("commit"), said("Committed. Should I also open a pull request?"), {
          ...launchResult,
          result: "Committed. Should I also open a pull request?",
        });
        yield* settle;
        expect(texts(messages)).toEqual([
          "The answer.",
          "Committed. Should I also open a pull request?",
        ]);
        expect(results(messages)).toMatchObject([
          { result: "Committed. Should I also open a pull request?" },
        ]);

        // A push anywhere else is asked about as at any other time.
        yield* query.offer(prompt(NEXT, "Again"));
        cloud.add(init, said("Second."), hook, ...runs("force", "git push --force origin main"));
        yield* settle;
        expect(asked).toEqual(["Bash"]);
        cloud.add(returned("force"), said("Forced it."), peerResult);
        yield* settle;
        expect(texts(messages).slice(2)).toEqual(["Second.", "Forced it."]);
        yield* query.close;
      }),
  );

  it.effect("ends the turn with the reason a launch failed, and launches again next time", () =>
    Effect.gen(function* () {
      const cloud = makeCloud();
      cloud.failLaunch("The branch isn't on GitHub.");
      const { query, messages, settle } = yield* openQuery(cloud);
      yield* query.offer(prompt(FIRST, "Start"));
      yield* settle;
      expect(messages).toMatchObject([
        { type: "result", errors: ["The branch isn't on GitHub."], user_message_uuids: [FIRST] },
      ]);
      cloud.failLaunch(null);
      yield* query.offer(prompt(NEXT, "Again"));
      cloud.add(init, launchResult);
      yield* settle;
      expect(echoes(results(messages)[1])).toEqual([NEXT]);
      yield* query.close;
    }),
  );

  it.effect("holds no conversation until a launch has made its session", () =>
    Effect.gen(function* () {
      const cloud = makeCloud();
      const runner = yield* makeClaudeCloudQueryRunner({
        accountInstanceId: ProviderInstanceId.make("claudeAgent"),
        backend: Effect.succeed(cloud.backend),
      });
      const { query, settle } = yield* openQuery(cloud);
      const known = () => runner.hasConversation!(NATIVE);
      const started = yield* Deferred.make<void>();
      const { launch } = cloud.backend;
      Object.assign(cloud.backend, {
        launch: (input: Parameters<typeof launch>[0]) =>
          Deferred.await(started).pipe(Effect.andThen(launch(input))),
      });
      yield* query.offer(prompt(FIRST, "Start"));
      yield* settle;
      // What a server that dies while the CLI starts leaves behind.
      cloud.bindings.set("cut-off", cloud.bindings.get(NATIVE)!);
      expect(yield* runner.hasConversation!("cut-off")).toBe(false);
      // Asked while the CLI starts, it waits: a no would start a second session.
      const answer = yield* known().pipe(Effect.forkScoped);
      yield* settle;
      expect(answer.pollUnsafe()).toBeUndefined();
      yield* Deferred.succeed(started, undefined);
      expect(yield* Fiber.join(answer)).toBe(true);
      expect(cloud.bindings.get(NATIVE)?.sessionId).toBe("session_1");
      expect(yield* known()).toBe(true);
      yield* query.close;
    }),
  );

  it.effect("reads on when Claude refuses a read for a while, since the session works on", () =>
    Effect.gen(function* () {
      const cloud = makeCloud();
      const { query, messages } = yield* openQuery(cloud);
      yield* query.offer(prompt(FIRST, "Start"));
      const { listEventsAfter } = cloud.backend;
      const refused = new ClaudeCloudError({ code: "invalid_request", message: "HTTP 403." });
      Object.assign(cloud.backend, { listEventsAfter: () => Effect.fail(refused) });
      yield* TestClock.adjust("10 minutes");
      Object.assign(cloud.backend, { listEventsAfter });
      cloud.add(init, said("Done."), launchResult);
      yield* TestClock.adjust("1 minute");
      expect(texts(messages)).toEqual(["Done."]);
      yield* query.close;
    }),
  );

  it.effect("answers sandbox prompts itself and asks about the rest", () =>
    Effect.gen(function* () {
      const cloud = makeCloud();
      const asked: Array<{ readonly tool: string; readonly signal: AbortSignal }> = [];
      const { query, settle } = yield* openQuery(cloud, {
        options: {
          canUseTool: (tool, _input, { signal }) => {
            asked.push({ tool, signal });
            return new Promise(() => {});
          },
        },
      });
      const asks = (request_id: string, tool_name: string, input: Record<string, unknown>) => ({
        type: "control_request",
        request_id,
        request: { subtype: "can_use_tool", tool_name, tool_use_id: request_id, input },
      });
      yield* query.offer(prompt(FIRST, "Start"));
      cloud.add(
        init,
        asks("safe", "Bash", { command: "ls" }),
        asks("deploy", "Bash", { command: "npm publish" }),
      );
      yield* settle;
      expect(cloud.posted.filter((event) => event.type === "control_response")).toMatchObject([
        { response: { request_id: "safe", response: { behavior: "allow" } } },
      ]);
      expect(asked).toMatchObject([{ tool: "Bash" }]);
      expect(asked[0]!.signal.aborted).toBe(false);

      cloud.add({ type: "control_response", response: { request_id: "deploy" } });
      yield* settle;
      expect(asked[0]!.signal.aborted).toBe(true);
      yield* query.close;
    }),
  );

  it.effect("makes a Supervised session ask, and stops once the mode or the user allows it", () =>
    Effect.gen(function* () {
      const cloud = makeCloud();
      const asked: Array<string> = [];
      const { query, settle } = yield* openQuery(cloud, {
        options: {
          permissionMode: "default",
          canUseTool: async (tool, input) => {
            asked.push(tool);
            return {
              behavior: "allow",
              updatedInput: input,
              updatedPermissions: [
                {
                  type: "addRules",
                  behavior: "allow",
                  destination: "session",
                  rules: [{ toolName: tool }],
                },
              ],
            };
          },
        },
      });
      const asks = (request_id: string, tool_name: string, command: string) => ({
        type: "control_request",
        request_id,
        request: {
          subtype: "can_use_tool",
          tool_name,
          tool_use_id: request_id,
          input: { command },
        },
      });
      const rules = () =>
        cloud.posted.flatMap((event) => {
          const request = event.request as { settings?: { permissions?: { ask: unknown } } };
          return request?.settings?.permissions === undefined
            ? []
            : [request.settings.permissions.ask];
        });
      yield* query.offer(prompt(FIRST, "Start"));
      expect(rules()).toEqual([["Bash", "Edit", "Write", "NotebookEdit", "WebFetch"]]);

      cloud.add(init, asks("read", "Bash", "ls -la && git status | head"));
      yield* settle;
      expect(asked).toEqual([]);
      cloud.add(asks("sneaky", "Bash", "ls $(rm -rf .)"));
      yield* settle;
      cloud.add(asks("granted", "Bash", "rm -rf ."), asks("write", "Write", ""));
      yield* settle;
      expect(asked).toEqual(["Bash", "Write"]);
      expect(cloud.posted.filter((event) => event.type === "control_response")).toHaveLength(4);

      yield* query.setPermissionMode("auto");
      expect(rules().at(-1)).toEqual([]);
      yield* query.close;
    }),
  );

  it.effect("leaves the prompts of a session started on claude.ai to the user", () =>
    Effect.gen(function* () {
      const cloud = makeCloud();
      const first = yield* openQuery(cloud);
      yield* first.query.offer(prompt(FIRST, "Start"));
      cloud.add(init, launchResult);
      yield* first.settle;
      yield* first.query.close;
      cloud.bindings.set(NATIVE, { ...cloud.bindings.get(NATIVE)!, asksUser: true });
      const asked: Array<string> = [];
      const { query, settle } = yield* openQuery(cloud, {
        resume: true,
        options: {
          permissionMode: "auto",
          canUseTool: (_tool, input) => {
            asked.push(String(input.command));
            return new Promise(() => {});
          },
        },
      });
      const asks = (command: string) => ({
        type: "control_request",
        request_id: command,
        request: {
          subtype: "can_use_tool",
          tool_name: "Bash",
          tool_use_id: command,
          input: { command },
        },
      });
      yield* query.offer(prompt(NEXT, "Go on"));
      cloud.add(init, asks("make"));
      yield* settle;
      yield* query.setPermissionMode("plan");
      yield* query.setPermissionMode("default");
      cloud.add(asks("ls"));
      yield* settle;
      expect(asked).toEqual(["make", "ls"]);
      yield* query.setPermissionMode("bypassPermissions");
      cloud.add(asks("make test"));
      yield* settle;
      expect(asked).toEqual(["make", "ls"]);
      yield* query.close;
    }),
  );

  it.effect("says once why Claude refused an answer, and doesn't send it again", () =>
    Effect.gen(function* () {
      const cloud = makeCloud();
      const { query, messages, settle } = yield* openQuery(cloud);
      yield* query.offer(prompt(FIRST, "Start"));
      cloud.refuse("Claude sessions API refused the change (HTTP 403).");
      cloud.add(init, {
        type: "control_request",
        request_id: "safe",
        request: { subtype: "can_use_tool", tool_name: "Bash", input: { command: "ls" } },
      });
      yield* settle;
      yield* settle;
      expect(messages.filter((message) => Reflect.get(message, "level") === "warning")).toEqual([
        expect.objectContaining({ content: "Claude sessions API refused the change (HTTP 403)." }),
      ]);
      yield* query.close;
    }),
  );

  it.effect("picks up where it stopped reading when the thread opens again", () =>
    Effect.gen(function* () {
      const cloud = makeCloud();
      const before = yield* openQuery(cloud);
      yield* before.query.offer(prompt(FIRST, "Start"));
      cloud.add(init, said("Started."));
      yield* before.settle;
      yield* before.query.close;

      cloud.add(said("Finished alone."), launchResult);
      const after = yield* openQuery(cloud, { resume: true });
      yield* TestClock.adjust("15 seconds");
      expect(texts(after.messages)).toEqual(["Finished alone."]);
      expect(echoes(results(after.messages)[0])).toEqual([FIRST]);
      yield* after.query.close;
    }),
  );

  it.effect.each([
    { kept: true, result: "" },
    { kept: false, result: "The answer." },
  ])("after a restart, a reply the thread kept ($kept) ends its turn as '$result'", (reply) =>
    Effect.gen(function* () {
      const cloud = makeCloud();
      const answer = { ...said("The answer."), uuid: "answer" };
      const before = yield* openQuery(cloud);
      yield* before.query.offer(prompt(FIRST, "Start"));
      cloud.add(init, answer);
      yield* before.settle;
      yield* before.query.close;

      if (reply.kept) cloud.kept.add("answer");
      const after = yield* openQuery(cloud, { resume: true });
      yield* after.query.offer(prompt(NEXT, CONTINUE_PROMPT));
      cloud.add({ ...launchResult, result: "The answer." });
      yield* after.settle;
      expect(results(after.messages)).toMatchObject([{ result: reply.result }]);
      yield* after.query.close;
    }),
  );

  it.effect("takes up the running turn after a restart instead of prompting again", () =>
    Effect.gen(function* () {
      const cloud = makeCloud();
      const before = yield* openQuery(cloud);
      yield* before.query.offer(prompt(FIRST, "Start"));
      cloud.add(init, launchResult);
      yield* before.settle;
      yield* before.query.offer(prompt(STEER, "And then?"));
      cloud.add(init, said("Working."), called("tool-1", "Bash"));
      yield* before.settle;
      yield* before.query.close;

      const posted = cloud.posted.length;
      const after = yield* openQuery(cloud, { resume: true });
      yield* after.query.offer(prompt(NEXT, CONTINUE_PROMPT));
      // A command that runs for minutes says nothing meanwhile.
      yield* TestClock.adjust("5 minutes");
      cloud.add(returned("tool-1"), said("Done."), peerResult);
      yield* after.settle;
      expect(cloud.posted.length).toBe(posted);
      expect(texts(after.messages)).toEqual(["Done."]);
      // The result's own call was read before the restart, so it is told again.
      expect(after.messages.slice(0, 2)).toMatchObject([
        { type: "assistant", message: { content: [{ id: "tool-1", name: "Bash" }] } },
        { type: "user", message: { content: [{ tool_use_id: "tool-1" }] } },
      ]);
      expect(results(after.messages)).toMatchObject([
        { user_message_uuids: [NEXT], origin: { kind: "human" } },
      ]);

      yield* after.query.close;
      const later = yield* openQuery(cloud, { resume: true });
      yield* later.query.offer(prompt(FIRST, CONTINUE_PROMPT));
      expect(cloud.posted.length).toBe(posted + 1);
      yield* later.query.close;
    }),
  );

  it.effect(
    "gives the thread a message typed on claude.ai, then reads its turn as that one's",
    () =>
      Effect.gen(function* () {
        const cloud = makeCloud();
        const { query, messages, settle } = yield* openQuery(cloud);
        yield* query.offer(prompt(FIRST, "Start"));
        cloud.add(init, said("Started."), launchResult);
        yield* settle;
        const typed = {
          type: "user",
          uuid: "typed",
          client_platform: "web_claude_ai",
          message: { role: "user", content: "And from my phone" },
        };
        cloud.add(typed, init, said("Answered."), peerResult);
        yield* settle;
        expect([...cloud.taken]).toEqual([["typed", "And from my phone"]]);
        expect(texts(messages)).toEqual(["Started."]);

        const posted = cloud.posted.length;
        noteTypedPrompt(NEXT, typedPromptMessageId("typed"));
        yield* query.offer(prompt(NEXT, "Context\n\nAnd from my phone"));
        yield* settle;
        expect(cloud.posted.length).toBe(posted);
        expect(texts(messages)).toEqual(["Started.", "Answered."]);
        expect(echoes(results(messages)[1])).toEqual([NEXT]);

        // A message of the thread's own is sent, even when it holds the words typed there.
        cloud.add({ ...typed, uuid: "typed-2", message: { role: "user", content: "Go on" } });
        yield* settle;
        yield* query.offer(prompt(STEER, "Go on, but stop at three"));
        expect(cloud.posted.length).toBe(posted + 1);
        yield* query.close;
      }),
  );

  it.effect("finds a message typed while the thread was closed before it sends its own", () =>
    Effect.gen(function* () {
      const cloud = makeCloud();
      const before = yield* openQuery(cloud);
      yield* before.query.offer(prompt(FIRST, "Start"));
      cloud.add(init, launchResult);
      yield* before.settle;
      yield* before.query.close;
      cloud.add(
        { type: "user", uuid: "typed", message: { role: "user", content: "Elsewhere" } },
        init,
        said("Answered."),
        peerResult,
      );

      const after = yield* openQuery(cloud, { resume: true });
      const posted = cloud.posted.length;
      noteTypedPrompt(NEXT, typedPromptMessageId("typed"));
      yield* after.query.offer(prompt(NEXT, "Elsewhere"));
      yield* after.settle;
      expect(cloud.posted.length).toBe(posted);
      expect(echoes(results(after.messages)[0])).toEqual([NEXT]);
      yield* after.query.close;
    }),
  );

  it.effect("answers the next message after a Stop the session never confirmed", () =>
    Effect.gen(function* () {
      const cloud = makeCloud();
      const before = yield* openQuery(cloud);
      yield* before.query.offer(prompt(FIRST, "Start"));
      cloud.add(init, called("tool-1", "Bash"));
      yield* before.settle;
      const stopping = yield* before.query.interrupt.pipe(Effect.forkScoped);
      yield* TestClock.adjust("10 seconds");
      yield* Fiber.join(stopping);
      yield* before.query.close;

      const after = yield* openQuery(cloud, { resume: true });
      yield* after.query.offer(prompt(NEXT, "Carry on"));
      cloud.add(init, said("Here again."), peerResult);
      yield* after.settle;
      expect(texts(after.messages)).toEqual(["Here again."]);
      expect(results(after.messages)).toMatchObject([{ user_message_uuids: [NEXT] }]);
      yield* after.query.close;
    }),
  );

  it.effect("is done with a Stop at once when the session has yet to begin the turn", () =>
    Effect.gen(function* () {
      const cloud = makeCloud();
      const before = yield* openQuery(cloud);
      yield* before.query.offer(prompt(FIRST, "Start"));
      yield* before.settle;
      const stopping = yield* before.query.interrupt.pipe(Effect.forkScoped);
      yield* TestClock.adjust("1 millis");
      expect(stopping.pollUnsafe()).toBeDefined();
      yield* before.query.close;

      // The machine starts late, and works on the stopped prompt before it reads the Stop.
      const after = yield* openQuery(cloud, { resume: true });
      yield* after.query.offer(prompt(NEXT, "Carry on"));
      const next = { user_message_uuids: [cloud.posted.at(-1)!.uuid] };
      cloud.add(
        { ...init, user_message_uuids: ["remote-first"] },
        said("Too late."),
        { ...launchResult, user_message_uuids: ["remote-first"] },
        { ...init, ...next },
        said("Here again."),
        { ...launchResult, ...next },
      );
      yield* after.settle;
      expect(texts(after.messages)).toEqual(["Here again."]);
      expect(results(after.messages).map(echoes)).toEqual([[...next.user_message_uuids, NEXT]]);
      yield* after.query.close;
    }),
  );

  it.effect("opens a chat that moves to the cloud with the user's own words", () =>
    Effect.gen(function* () {
      const cloud = makeCloud();
      const launched: Array<string> = [];
      const { launch } = cloud.backend;
      Object.assign(cloud.backend, {
        launch: (input: Parameters<typeof launch>[0]) => {
          launched.push(input.prompt);
          return launch(input);
        },
      });
      const { query, settle } = yield* openQuery(cloud);
      const history = "Context handoff (delta):\nCommand: Preparing workspace\nFailed.";
      yield* query.offer(prompt(FIRST, withInlineContext(history, "Fix the login page")));
      yield* settle;
      expect(launched[0]).toMatch(/^Fix the login page\n/);
      expect(launched[0]).toContain(history);
      expect(withoutMatterAdditions(launched[0]!)).toBe("Fix the login page");
      const guest = { context: { guest: { hidesEarlier: true as const } } };
      expect(withoutMatterAdditions(withBlindGuestNote(guest, launched[0]!))).toBe(
        "Fix the login page",
      );
      yield* query.close;
    }),
  );

  it.effect("stops a launch whose Stop came before the next message", () =>
    Effect.gen(function* () {
      const cloud = makeCloud();
      const started = yield* Deferred.make<void>();
      const { launch } = cloud.backend;
      Object.assign(cloud.backend, {
        launch: (input: Parameters<typeof launch>[0]) =>
          Deferred.await(started).pipe(Effect.andThen(launch(input))),
      });
      const { query, messages, settle } = yield* openQuery(cloud);
      yield* query.offer(prompt(FIRST, "Start"));
      yield* query.interrupt;
      const offered = yield* query.offer(prompt(NEXT, "This instead")).pipe(Effect.forkScoped);
      yield* settle;
      yield* Deferred.succeed(started, undefined);
      yield* Fiber.join(offered);
      const sent = cloud.posted.map(
        ({ request, message }) =>
          Reflect.get(Object(request), "subtype") ?? Reflect.get(Object(message), "content"),
      );
      expect(sent).toEqual(["interrupt", "This instead"]);
      const next = cloud.posted.at(-1)!;
      cloud.add(
        { ...init, user_message_uuids: ["remote-first"] },
        said("Started anyway."),
        { ...launchResult, subtype: "error_during_execution" },
        { ...init, user_message_uuids: [next.uuid] },
        said("Done instead."),
        { ...launchResult, user_message_uuids: [next.uuid] },
      );
      yield* settle;
      expect(texts(messages)).toEqual(["Done instead."]);
      yield* query.close;
    }),
  );

  it.effect("stops a launch whose Stop came while its session was being set up", () =>
    Effect.gen(function* () {
      const cloud = makeCloud();
      const { postEvents } = cloud.backend;
      Object.assign(cloud.backend, {
        commitStyle: () => Effect.succeed({ author: null, attribution: {} }),
        postEvents: (input: Parameters<typeof postEvents>[0]) =>
          Effect.sleep("1 second").pipe(Effect.andThen(postEvents(input))),
      });
      const { query } = yield* openQuery(cloud);
      yield* query.offer(prompt(FIRST, "Start"));
      yield* TestClock.adjust("500 millis");
      yield* query.interrupt;
      yield* TestClock.adjust("5 seconds");
      expect(cloud.posted.map(({ request }) => Reflect.get(Object(request), "subtype"))).toEqual([
        "apply_flag_settings",
        "interrupt",
      ]);
      yield* query.close;
    }),
  );

  it.effect("tells a session whose launch was stopped how to commit", () =>
    Effect.gen(function* () {
      const style = {
        author: { name: "Ada", email: "ada@example.com" },
        attribution: { commit: "" },
      };
      const kinds = (cloud: ReturnType<typeof makeCloud>) =>
        cloud.posted.map(({ type, request }) => Reflect.get(Object(request), "subtype") ?? type);

      // Stopped before the CLI has made the session, whose settings then go with the Stop.
      const early = makeCloud();
      const started = yield* Deferred.make<void>();
      const { launch } = early.backend;
      Object.assign(early.backend, {
        commitStyle: () => Effect.succeed(style),
        launch: (input: Parameters<typeof launch>[0]) =>
          Deferred.await(started).pipe(Effect.andThen(launch(input))),
      });
      const first = yield* openQuery(early);
      yield* first.query.offer(prompt(FIRST, "Start"));
      yield* first.query.interrupt;
      yield* Deferred.succeed(started, undefined);
      yield* first.settle;
      expect(kinds(early)).toEqual(["apply_flag_settings", "interrupt"]);
      yield* first.query.close;

      // Stopped while its computer starts: nothing says the prompt was read, or that it ended.
      const starting = makeCloud();
      Object.assign(starting.backend, { commitStyle: () => Effect.succeed(style) });
      const second = yield* openQuery(starting);
      yield* second.query.offer(prompt(FIRST, "Start"));
      yield* second.settle;
      const stopping = yield* second.query.interrupt.pipe(Effect.forkScoped);
      yield* TestClock.adjust("20 seconds");
      yield* Fiber.join(stopping);
      yield* second.query.close;

      for (const cloud of [early, starting]) {
        const { query } = yield* openQuery(cloud, { resume: true });
        yield* query.offer(prompt(NEXT, "Commit it"));
        expect(cloud.posted.at(-1)).toMatchObject({
          message: { content: expect.stringMatching(/^Commit it[^]*Ada <ada@example\.com>/) },
        });
        yield* query.offer(prompt(STEER, "And this"));
        expect(cloud.posted.at(-1)).toMatchObject({ message: { content: "And this" } });
        yield* query.close;
      }
    }),
  );

  it.effect("stops a message whose Stop came while it was being sent", () =>
    Effect.gen(function* () {
      const cloud = makeCloud();
      const { query, settle } = yield* openQuery(cloud);
      yield* query.offer(prompt(FIRST, "Start"));
      cloud.add(init, said("Started."), launchResult);
      yield* settle;
      const { sendPrompt } = cloud.backend;
      Object.assign(cloud.backend, {
        sendPrompt: (input: Parameters<typeof sendPrompt>[0]) =>
          Effect.sleep("3 seconds").pipe(Effect.andThen(sendPrompt(input))),
      });
      const offered = yield* query.offer(prompt(NEXT, "Then this")).pipe(Effect.forkScoped);
      yield* TestClock.adjust("1 second");
      const stopping = yield* query.interrupt.pipe(Effect.forkScoped);
      yield* TestClock.adjust("40 seconds");
      yield* Fiber.join(stopping);
      yield* Fiber.join(offered);
      expect(cloud.posted.at(-2)).toMatchObject({ message: { content: "Then this" } });
      expect(cloud.posted.at(-1)).toMatchObject({ request: { subtype: "interrupt" } });
      yield* query.close;
    }),
  );

  it.effect("reads on after a Stop that left nothing to come", () =>
    Effect.gen(function* () {
      const typed = (uuid: string, content: string) => ({
        type: "user",
        uuid,
        client_platform: "web_claude_ai",
        message: { role: "user", content },
      });
      const about = (...uuids: ReadonlyArray<string>) => ({ user_message_uuids: uuids });
      /** What the thread shows of a prompt typed on claude.ai, once it is opened again. */
      const answersTyped = Effect.fnUntraced(function* (cloud: ReturnType<typeof makeCloud>) {
        const { query, messages, settle } = yield* openQuery(cloud, { resume: true });
        cloud.add(
          typed("typed", "From my phone"),
          { ...init, ...about("typed") },
          said("Answered."),
          { ...launchResult, ...about("typed") },
        );
        yield* settle;
        expect([...cloud.taken]).toEqual([["typed", "From my phone"]]);
        noteTypedPrompt(LAST, typedPromptMessageId("typed"));
        yield* query.offer(prompt(LAST, "From my phone"));
        yield* settle;
        expect(texts(messages)).toEqual(["Answered."]);
        expect(echoes(results(messages)[0])).toContain(LAST);
        yield* query.close;
      });

      // The Stop comes while a file uploads, so the session never hears of the message.
      const uploading = makeCloud();
      const first = yield* openQuery(uploading);
      yield* first.query.offer(prompt(FIRST, "Start"));
      uploading.add(init, launchResult);
      yield* first.settle;
      uploading.setOffline(true);
      const file = '[Attached file "big.log" is saved at: /state/attachments/big.log]';
      const upload = yield* first.query
        .offer(prompt(NEXT, `Read it\n\n${file}`))
        .pipe(Effect.exit, Effect.forkScoped);
      yield* TestClock.adjust("1 second");
      const unsent = yield* first.query.interrupt.pipe(Effect.forkScoped);
      yield* TestClock.adjust("20 seconds");
      uploading.setOffline(false);
      yield* TestClock.adjust("40 seconds");
      yield* Fiber.join(unsent);
      yield* Fiber.join(upload);
      expect(uploading.posted.some(({ type }) => type === "user")).toBe(false);
      yield* first.query.close;
      yield* answersTyped(uploading);

      // One interrupt ends the turn and its steer, and is read before the CLI has returned.
      const steering = makeCloud();
      const second = yield* openQuery(steering);
      yield* second.query.offer(prompt(FIRST, "Start"));
      steering.add(init, called("tool-1", "Bash"));
      yield* second.settle;
      const { sendPrompt } = steering.backend;
      Object.assign(steering.backend, {
        sendPrompt: (input: Parameters<typeof sendPrompt>[0]) =>
          sendPrompt(input).pipe(Effect.andThen(Effect.sleep("3 seconds"))),
      });
      const steer = yield* second.query.offer(prompt(STEER, "Also this")).pipe(Effect.forkScoped);
      yield* TestClock.adjust("500 millis");
      const stopping = yield* second.query.interrupt.pipe(Effect.forkScoped);
      const sent = String(steering.posted.find(({ type }) => type === "user")!.uuid);
      steering.add({
        ...launchResult,
        ...about("remote-first", sent),
        subtype: "error_during_execution",
      });
      yield* TestClock.adjust("40 seconds");
      yield* Fiber.join(stopping);
      yield* Fiber.join(steer);
      yield* second.query.close;
      yield* answersTyped(steering);
    }),
  );

  it.effect("skips only the stopped turn when the session starts it after the next message", () =>
    Effect.gen(function* () {
      const cloud = makeCloud();
      const before = yield* openQuery(cloud);
      yield* before.query.offer(prompt(FIRST, "Start"));
      const stopping = yield* before.query.interrupt.pipe(Effect.forkScoped);
      yield* TestClock.adjust("10 seconds");
      yield* Fiber.join(stopping);
      yield* before.query.close;

      const after = yield* openQuery(cloud, { resume: true });
      yield* after.query.offer(prompt(NEXT, "Do this instead"));
      const next = String(cloud.posted.at(-1)!.uuid);
      const about = (uuid: string) => ({ user_message_uuids: [uuid] });
      cloud.add(
        { ...init, ...about("remote-first") },
        { ...launchResult, subtype: "error_during_execution", is_error: true },
        { ...init, ...about(next) },
        said("Did that instead."),
        { ...launchResult, ...about(next) },
      );
      yield* after.settle;
      expect(texts(after.messages)).toEqual(["Did that instead."]);
      const [result, ...others] = results(after.messages);
      expect(others).toEqual([]);
      expect(echoes(result)).toEqual([next, NEXT]);
      yield* after.query.close;
    }),
  );

  it.effect("uploads attached files, and puts text that can't be uploaded in the message", () =>
    Effect.gen(function* () {
      const cloud = makeCloud();
      cloud.files.set("/state/attachments/log.txt", "line one");
      const attached = (name: string) =>
        `Read it\n\n[Attached file "${name}" is saved at: /state/attachments/${name}]`;
      const { query, messages, settle } = yield* openQuery(cloud);
      yield* query.offer(prompt(FIRST, "Start"));
      cloud.add(init, launchResult);
      yield* settle;
      yield* query.offer(prompt(NEXT, attached("log.txt")));
      expect(cloud.posted.at(-1)).toMatchObject({
        message: {
          content: expect.stringContaining('name="log.txt">\nline one\n</attached_file>'),
        },
      });
      cloud.add(init, peerResult);
      yield* settle;
      yield* query.offer(prompt(STEER, attached("app.zip")));
      yield* settle;
      cloud.uploads.add("/state/attachments/big.log");
      yield* query.offer(prompt(LAST, attached("big.log")));
      expect(cloud.posted.filter((event) => event.type === "user").slice(-2)).toMatchObject([
        { shouldQuery: false, file_attachments: [{ file_uuid: "file-big.log" }] },
        {
          client_platform: "claude_code_sdk",
          message: { content: expect.stringMatching(/^Read it/) },
        },
      ]);
      expect(JSON.stringify(cloud.posted)).not.toContain("/state/attachments");
      expect(JSON.stringify(messages)).toContain("didn't get app.zip");
      yield* query.close;
    }),
  );

  it.effect("answers a first message once, with the files its launch couldn't carry", () =>
    Effect.gen(function* () {
      const cloud = makeCloud();
      cloud.files.set("/state/attachments/big.txt", "x".repeat(200_000));
      const { query, messages, settle } = yield* openQuery(cloud);
      yield* query.offer(
        prompt(
          FIRST,
          'Read it\n\n[Attached file "big.txt" is saved at: /state/attachments/big.txt]',
        ),
      );
      const whole = cloud.posted.at(-1)!;
      expect(whole).toMatchObject({
        message: { content: expect.stringMatching(/^Read it[^]*x{9}/) },
      });
      cloud.add(
        { ...init, user_message_uuids: ["remote-first"] },
        { ...launchResult, subtype: "error_during_execution", is_error: true },
        { ...init, user_message_uuids: [whole.uuid] },
        said("Read."),
        { ...launchResult, user_message_uuids: [whole.uuid] },
      );
      yield* settle;
      expect(texts(messages)).toEqual(["Read."]);
      expect(results(messages).map(echoes)).toEqual([[whole.uuid, FIRST]]);
      yield* query.close;
    }),
  );

  it.effect("keeps trying while Claude can't be reached, and sends nothing twice", () =>
    Effect.gen(function* () {
      const cloud = makeCloud();
      const retries = (messages: ReadonlyArray<SDKMessage>) =>
        messages.flatMap((message) =>
          message.type === "system" && message.subtype === "api_retry" ? [message.attempt] : [],
        );
      const lossy = {
        ...cloud,
        backend: {
          ...cloud.backend,
          // Claude takes the message, and the answer to that is lost.
          sendPrompt: (input: Parameters<typeof cloud.backend.sendPrompt>[0]) =>
            cloud.backend.sendPrompt(input).pipe(
              Effect.andThen(
                Effect.suspend(() => {
                  cloud.setOffline(true);
                  return Effect.fail(
                    new ClaudeCloudError({ code: "cli_failed", message: "Lost." }),
                  );
                }),
              ),
            ),
        },
      };
      const { query, messages, settle } = yield* openQuery(lossy);
      yield* query.offer(prompt(FIRST, "Start"));
      cloud.add(init, said("Working."));
      yield* settle;
      cloud.setOffline(true);
      yield* TestClock.adjust("8 seconds");
      expect(retries(messages)).toEqual([1]);
      cloud.add(said("Still working."), launchResult);
      yield* TestClock.adjust("1 hour");
      expect(results(messages)).toEqual([]);
      cloud.setOffline(false);
      yield* TestClock.adjust("40 seconds");
      expect(texts(messages)).toEqual(["Working.", "Still working."]);
      expect(retries(messages).at(-1)).toBe(0);
      expect(results(messages)).toHaveLength(1);

      const offered = yield* query.offer(prompt(NEXT, "And this")).pipe(Effect.forkScoped);
      yield* TestClock.adjust("5 minutes");
      cloud.setOffline(false);
      yield* TestClock.adjust("40 seconds");
      yield* Fiber.join(offered);
      expect(cloud.posted.filter((event) => event.type === "user")).toHaveLength(1);

      // A file waits as the words do, and neither goes without the other.
      cloud.uploads.add("/state/attachments/big.log");
      cloud.setOffline(true);
      const file = '[Attached file "big.log" is saved at: /state/attachments/big.log]';
      const withFile = yield* query
        .offer(prompt(STEER, `Read it\n\n${file}`))
        .pipe(Effect.forkScoped);
      yield* TestClock.adjust("5 minutes");
      expect(cloud.posted.filter((event) => event.type === "user")).toHaveLength(1);
      cloud.setOffline(false);
      yield* TestClock.adjust("40 seconds");
      // The words' own answer is lost, as above.
      cloud.setOffline(false);
      yield* TestClock.adjust("40 seconds");
      yield* Fiber.join(withFile);
      expect(cloud.posted.filter((event) => event.type === "user").slice(1)).toMatchObject([
        { file_attachments: [{ file_uuid: "file-big.log" }] },
        { message: { content: expect.stringMatching(/^Read it/) } },
      ]);
      yield* query.close;
    }),
  );

  it.effect("holds a Stop open until the session takes it, and leaves it owed when closed", () =>
    Effect.gen(function* () {
      const cloud = makeCloud();
      const { query, settle } = yield* openQuery(cloud);
      const stops = () => cloud.posted.filter((event) => event.type === "control_request").length;
      const stop = Effect.gen(function* () {
        const stopping = yield* query.interrupt.pipe(Effect.forkScoped);
        yield* TestClock.adjust("10 seconds");
        yield* Fiber.interrupt(stopping);
        yield* query.close;
      });
      yield* query.offer(prompt(FIRST, "Start"));
      cloud.add(init, called("tool-1", "Bash"));
      yield* settle;
      cloud.setOffline(true);
      yield* stop;
      yield* TestClock.adjust("20 minutes");
      expect(stops()).toBe(0);
      expect(cloud.owed).toEqual([]);
      yield* query.close;
      expect(cloud.owed).toEqual(["session_1"]);
    }),
  );

  it.effect("keeps at a Stop Claude refuses for now", () =>
    Effect.gen(function* () {
      const cloud = makeCloud();
      const { query, settle } = yield* openQuery(cloud);
      yield* query.offer(prompt(FIRST, "Start"));
      cloud.add(init, called("tool-1", "Bash"));
      yield* settle;
      cloud.refuse("Claude sessions API refused the change (HTTP 403).");
      yield* query.interrupt.pipe(Effect.forkScoped);
      yield* TestClock.adjust("30 seconds");
      expect(cloud.owed).toEqual(["session_1"]);
      yield* query.close;
    }),
  );

  it.effect("ends the turn as stopped when the session is archived while it works", () =>
    Effect.gen(function* () {
      const cloud = makeCloud();
      const { query, messages, settle } = yield* openQuery(cloud);
      yield* query.offer(prompt(FIRST, "Start"));
      cloud.add(init, called("tool-1", "Bash"), {
        type: "system",
        subtype: "task_started",
        task_id: "task-1",
      });
      cloud.archive();
      yield* settle;
      expect(messages.slice(-2)).toMatchObject([
        { subtype: "task_notification", task_id: "task-1", status: "stopped" },
        { type: "result", terminal_reason: "aborted_tools", user_message_uuids: [FIRST] },
      ]);

      yield* query.offer(prompt(NEXT, "Carry on"));
      cloud.add(init, said("Here again."), peerResult);
      yield* settle;
      expect(texts(messages).at(-1)).toBe("Here again.");
      expect(results(messages)).toHaveLength(2);

      // Read by the session, but archived before Claude said anything to it.
      yield* query.offer(prompt(STEER, "And this?"));
      cloud.archive();
      yield* query.interrupt;
      yield* settle;
      expect(results(messages).at(-1)).toMatchObject({
        terminal_reason: "aborted_tools",
        user_message_uuids: [STEER],
      });
      yield* query.close;
    }),
  );

  it.effect("ends a turn archived before the session logged its message", () =>
    Effect.gen(function* () {
      const cloud = makeCloud();
      const { query, messages, settle } = yield* openQuery({
        ...cloud,
        backend: { ...cloud.backend, sendPrompt: () => Effect.void },
      });
      yield* query.offer(prompt(FIRST, "Start"));
      cloud.add(init, said("Done."), launchResult);
      yield* settle;
      yield* query.offer(prompt(NEXT, "Carry on"));
      cloud.archive();
      yield* settle;
      expect(results(messages).at(-1)).toMatchObject({
        terminal_reason: "aborted_tools",
        user_message_uuids: [NEXT],
      });
      yield* query.close;
    }),
  );

  it.effect("stops reading once a turn is settled", () =>
    Effect.gen(function* () {
      const cloud = makeCloud();
      let reads = 0;
      const { query, settle } = yield* openQuery({
        ...cloud,
        backend: {
          ...cloud.backend,
          listEventsAfter: (input) => {
            reads += 1;
            return cloud.backend.listEventsAfter(input);
          },
        },
      });
      const offered = yield* query.offer(prompt(FIRST, "Start")).pipe(Effect.forkScoped);
      yield* Fiber.join(offered);
      cloud.add(init, launchResult);
      yield* settle;
      yield* TestClock.adjust("1 minute");
      const settled = reads;
      yield* TestClock.adjust("1 hour");
      expect(reads).toBe(settled);
      yield* query.close;
    }),
  );
});
