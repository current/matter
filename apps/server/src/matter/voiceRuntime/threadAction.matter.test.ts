import { assert, it } from "@effect/vitest";
import {
  MATTER_GLOBAL_VOICE_FIXTURES as fixtures,
  matterBotMainThreadId,
  NodeId,
  ThreadId,
  ProjectId,
  RunId,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Clock from "effect/Clock";
import type {
  ThreadManagementSendInput,
  ThreadManagementService,
} from "../../orchestration-v2/ThreadManagementService.ts";
import type { ProjectService } from "../../project/ProjectService.ts";
import { makeThreadAction } from "./threadAction.ts";

it.effect("commits each action once, reports actual delivery, and rechecks held sends", () =>
  Effect.gen(function* () {
    const shell = {
      id: ThreadId.make("lead"),
      title: "Matter lead",
      projectId: ProjectId.make("matter"),
      lineage: {
        rootThreadId: ThreadId.make("lead"),
        parentThreadId: null,
        relationshipToParent: null,
      },
      status: "running",
      pendingRuntimeRequest: null,
    };
    const bot = { ...shell, id: matterBotMainThreadId("paused") };
    const fork = {
      ...shell,
      id: ThreadId.make("fork"),
      lineage: { ...shell.lineage, parentThreadId: shell.id, relationshipToParent: "fork" },
    };
    const sends: ThreadManagementSendInput[] = [];
    const settled: boolean[] = [];
    let delivery = "started";
    let waiting = false;
    const threads = {
      getThreadShell: (id: ThreadId) => Effect.succeed(id === bot.id ? bot : shell),
      getShellSnapshot: () => Effect.succeed({ threads: [shell, bot, fork] }),
      readShellSnapshot: () => Effect.succeed(Effect.succeed({ threads: [shell] })),
      readPendingRequests: () =>
        Effect.succeed(
          waiting ? [{ threadId: shell.id, kind: "command", runLive: true, id: "pending" }] : [],
        ),
      sendToThread: (input: ThreadManagementSendInput) =>
        Effect.sync(() => {
          sends.push(input);
          return {
            delivery,
            message: { id: input.messageId, text: input.text, threadId: input.threadId },
            run: { id: RunId.make("run") },
          };
        }),
      settleHeldMessage: ({ send }: { send: unknown }) =>
        Effect.sync(() => {
          settled.push(!!send);
          return send ? "steered" : "cancelled";
        }),
    } as unknown as ThreadManagementService["Service"];
    const projects = {
      getById: () => Effect.succeedSome({ archivedAt: null, deletedAt: null }),
    } as unknown as ProjectService["Service"];
    const action = makeThreadAction(threads, projects, Effect.succeed("mac"), () =>
      Effect.die("unexpected launch"),
    );
    const deadlineMs = (yield* Clock.currentTimeMillis) + 5000;
    const clear = { verified: true, waiting: null, unreachable: null, clearedTaskIds: [] };
    const request = (actionId: string) => ({ ...fixtures.request, actionId, deadlineMs });
    const listed = yield* action({ ...request("list"), operation: "list_threads" }, () =>
      Effect.succeed(clear),
    );
    assert.deepEqual(
      listed.candidates?.map((d) => d.threadId),
      [shell.id, fork.id],
    );
    const blocked = yield* action(
      { ...request("bot"), destination: { ...fixtures.request.destination, threadId: bot.id } },
      () => Effect.succeed(clear),
    );
    assert.equal(blocked.outcome, "failed");
    assert.isEmpty(sends);
    for (const expected of ["started", "steered", "queued"]) {
      delivery = expected;
      const send = action(request(expected), () => Effect.succeed(clear));
      const [first, replay] = yield* Effect.all([send, send], { concurrency: "unbounded" });
      assert.equal(first.receipt?.delivery, expected);
      assert.deepEqual(replay, first);
      assert.equal(sends.at(-1)?.mode, "auto");
      assert.equal(sends.at(-1)?.messageId, "global-voice:" + expected);
    }
    assert.lengthOf(sends, 3);
    waiting = true;
    assert.equal(
      (yield* action(request("blocked"), () => Effect.succeed(clear))).outcome,
      "failed",
    );
    waiting = false;
    assert.equal(
      (yield* action(request("offline"), () => Effect.succeed({ ...clear, verified: false })))
        .outcome,
      "failed",
    );
    assert.lengthOf(sends, 3);
    let reads = 0;
    const held = yield* action(request("held"), () =>
      Effect.sync(() => ({
        ...clear,
        clearedTaskIds: [NodeId.make("remote")],
        verified: ++reads < 3,
      })),
    );
    assert.equal(held.outcome, "failed");
    assert.isTrue(sends.at(-1)?.refuseWhileRequestPending?.hold);
    assert.deepEqual(settled, [false]);
  }),
);
