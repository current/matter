import { assert, it } from "@effect/vitest";
import { EnvironmentId, NodeId, ThreadId, ProjectId, RunId } from "@t3tools/contracts/baseSchemas";
import { MATTER_GLOBAL_VOICE_FIXTURES as fixtures } from "@t3tools/contracts/matterGlobalVoice";
import { matterBotMainThreadId } from "@t3tools/contracts/matterNativeBots";
import type { MatterVoiceWork } from "@t3tools/contracts/matterVoiceSession";
import * as Effect from "effect/Effect";
import * as Clock from "effect/Clock";
import type {
  ThreadManagementSendInput,
  ThreadManagementService,
} from "../../orchestration-v2/ThreadManagementService.ts";
import type { ProjectService } from "../../project/ProjectService.ts";
import { makeThreadAction } from "./threadAction.ts";
import { sendVoiceChatMessage } from "./voiceChatMessage.ts";

it.effect("commits each action once, reports actual delivery, and rechecks held sends", () =>
  Effect.gen(function* () {
    const shell = {
      id: ThreadId.make("lead"),
      title: fixtures.request.destination.displayName,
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
    const scoped = (botId: string) =>
      makeThreadAction(
        threads,
        projects,
        Effect.succeed("mac"),
        () => Effect.die("unexpected launch"),
        { botId, queue: true },
      );
    const sendToBot = {
      ...request("guarded-bot"),
      destination: { ...fixtures.request.destination, threadId: bot.id },
    };
    assert.equal(
      (yield* scoped("different")(sendToBot, () => Effect.succeed(clear))).outcome,
      "failed",
    );
    waiting = true;
    assert.equal(
      (yield* scoped("paused")(sendToBot, () =>
        Effect.succeed({
          ...clear,
          waiting: {
            environmentId: EnvironmentId.make("remote"),
            label: "Remote",
            askingThreadId: bot.id,
            threadId: bot.id,
            requestId: "pending",
            kind: "approval" as const,
          },
        }),
      )).outcome,
      "failed",
    );
    waiting = false;
    const received = yield* scoped("paused")(sendToBot, () => Effect.succeed(clear));
    assert.equal(received.receipt?.runId, "run");
    assert.equal(sends.at(-1)?.mode, "queue");
    assert.lengthOf(sends, 5);

    // Said in an agent chat: his own message, whatever it asks for, never a rewrite.
    const elsewhere: string[] = [];
    const chat = (text: string, launch = false) =>
      sendVoiceChatMessage(
        {
          scopedAction: (scope) =>
            makeThreadAction(
              threads,
              projects,
              Effect.succeed("mac"),
              () => Effect.die("unexpected launch"),
              scope,
            ),
          sendToNamed: (to) =>
            Effect.sync(() => {
              if (to.name !== "Design") return null;
              elsewhere.push(to.text);
              return { sent: true, spoken: "I sent that to Design." };
            }),
          delegationTarget: () => Effect.succeed({ ok: true, label: "Claude" }),
          launchThread: ({ task }) => Effect.succeed({ ok: true, spoken: `Started: ${task}` }),
        },
        Effect.succeed("mac"),
        { threadId: shell.id, sessionId: "s", turnId: 1, actionId: text + launch, text, launch },
        () => Effect.succeed(clear),
      );
    const words = "Can you tell the Matter lead thread to delete the old duo layout and deploy it?";
    assert.equal((yield* chat(words)).outcome, "sent");
    assert.include(sends.at(-1), { text: words, mode: "auto", creationSource: "web" });
    assert.equal((yield* chat("Tell the Design thread that it's cramped.")).outcome, "said");
    assert.deepEqual(elsewhere, ["it's cramped."]);
    const ask = "Start a new thread to fix the build";
    assert.deepEqual(yield* chat(ask), {
      outcome: "launch",
      spoken: "Starting a Claude thread to fix the build. Say stop to cancel.",
    });
    assert.deepEqual(yield* chat(ask, true), {
      outcome: "said",
      spoken: "Started: fix the build",
    });
    assert.deepEqual(yield* chat("Start a new thread."), {
      outcome: "said",
      spoken: "Say it in one go: start a thread to, then the task.",
    });
    assert.lengthOf(sends, 6);
    waiting = true;
    assert.equal((yield* chat("Yes, go ahead.")).outcome, "unsent");
    assert.lengthOf(sends, 6);
  }),
);

import { formatVoiceAnswerForSpeech, VoiceWork } from "./voiceWork.ts";
it("tracks four independent results in reverse order and cancels only the requested run", async () => {
  const jobs = new VoiceWork();
  const events: MatterVoiceWork[] = [];
  jobs.attach((event) => events.push(event));
  for (let i = 1; i <= 4; i++) {
    const id = String(i);
    const receipt = { taskId: id, turnId: i, environmentId: "mac", threadId: id, runId: id };
    jobs.track(receipt, 0);
    jobs.track(receipt, 0);
    assert.isFalse(jobs.canStart(id));
  }
  assert.lengthOf(events, 4);
  assert.isFalse(jobs.canStart("5"));
  await jobs.refresh(8000, async () => ({ status: "running" }));
  assert.lengthOf(events, 8);
  await jobs.cancel("2", 9000, async (event) => {
    assert.equal(event.runId, "2");
    return { status: "cancelling" };
  });
  for (const id of ["4", "3", "2", "1"]) {
    await jobs.refresh(10000, async (event) =>
      event.taskId === id
        ? { status: id === "2" ? "cancelled" : "completed", summary: "Finished " + id }
        : null,
    );
  }
  assert.deepEqual(
    events.slice(-4).map((e) => e.taskId),
    ["4", "3", "2", "1"],
  );
  assert.deepEqual(
    events.filter((e) => e.status === "cancelled").map((e) => e.taskId),
    ["2"],
  );
  assert.isTrue(jobs.canStart("5"));
});

it("distinguishes short status updates from long completed bot answers without canned fallback", async () => {
  const jobs = new VoiceWork();
  const events: MatterVoiceWork[] = [];
  jobs.attach((event) => events.push(event));
  jobs.track(
    { taskId: "bot-1", turnId: 1, environmentId: "mac", threadId: "matter-bot-atlas", runId: "r1" },
    0,
  );
  await jobs.refresh(8000, async () => ({ status: "running" }));
  assert.deepEqual(jobs.takeSpeech(), { text: "The task is running.", kind: "status" });

  const longReply =
    "Here is your morning summary from **Atlas**. First, the release pipeline finished green across all three platforms and deployed to staging. Second, Sarah replied to your email about the Q3 design review and proposed moving it to Thursday afternoon at two PM. Third, your build cache cleanup saved twelve gigabytes on the Linux runner, and no blockers remain on the open pull requests. Here is a reference link [Status](https://example.com/status) and extra detail about every single check that completed overnight in the cluster so this reply clearly exceeds the old three hundred character threshold and still gets spoken back naturally.";
  await jobs.refresh(9000, async () => ({
    status: "completed",
    summary: longReply,
    isAnswer: true,
  }));
  const answer = jobs.takeSpeech();
  assert.equal(answer?.kind, "answer");
  assert.isDefined(answer?.text);
  assert.notEqual(answer?.text, "The task finished. See the result in chat.");
  assert.include(answer!.text, "Here is your morning summary from Atlas.");
  assert.notInclude(answer!.text, "https://example.com/status");
  assert.notInclude(answer!.text, "**");

  const veryLong = "Sentence one explains the exact outcome in plain words. ".repeat(20);
  const trimmed = formatVoiceAnswerForSpeech(veryLong, 300);
  assert.include(trimmed, "The rest is in the chat.");
  assert.isAtMost(trimmed.length, 305);
});
