import { expect, it } from "@effect/vitest";
import {
  ProjectId,
  ThreadId,
  type MatterBot,
  type OrchestrationV2Run,
  type RunId,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";
import * as Threads from "../../orchestration-v2/ThreadManagementService.ts";
import { liveThreadShell } from "../../mcp/McpToolAccess.testkit.ts";
import * as Sqlite from "../../persistence/Sqlite.ts";
import * as Database from "./MatterBotDatabase.ts";
import * as Rooms from "./MatterBotRooms.ts";
import { MatterBotError } from "./MatterBotStore.ts";
import { deliveryText, isPass, recipientsFor } from "./matterBotRoomLogic.ts";

const A = "00000000-0000-4000-8000-00000000000a";
const B = "00000000-0000-4000-8000-00000000000b";
const C = "00000000-0000-4000-8000-00000000000c";
const bot = (id: string, handle: string) =>
  ({
    id,
    handle,
    name: handle.toUpperCase(),
    enabled: true,
    archivedAt: null,
    providerInstanceId: "replay",
    model: "test",
    options: [],
  }) as unknown as MatterBot;
const roster = [bot(A, "ana"), bot(B, "ben"), bot(C, "cy")];
const projectId = ProjectId.make("project");

/** A fake orchestration: each send queues a run; tests finish runs with the bot's answer. */
function harness() {
  const sends: Threads.ThreadManagementSendInput[] = [];
  const interrupts: string[] = [];
  const answers = new Map<string, string>();
  let replays = false;
  const runs = new Map<string, Threads.ThreadManagementSendInput>();
  const layer = Layer.mock(Threads.ThreadManagementService)({
    getThreadShell: (id) => Effect.succeed({ ...liveThreadShell(id), projectId }),
    // Like command receipts: a replayed command id returns its first run and starts nothing.
    sendToThread: (input) =>
      Effect.sync(() => {
        const id = `run:${input.commandId}`;
        if (!runs.has(id) || replays) sends.push(input);
        runs.set(id, input);
        return {
          delivery: "started",
          run: { id, threadId: input.threadId },
        } as unknown as Threads.ThreadManagementSendResult;
      }),
    getProjectThreadRecords: (_target, _fields, filter) =>
      Effect.succeed({
        turnItems: [
          {
            type: "assistant_message",
            runId: filter?.turnItemRunId,
            text: answers.get(filter?.turnItemRunId ?? "") ?? "",
          },
        ],
      } as never),
    interruptThread: (input) =>
      Effect.sync(() => {
        interrupts.push(input.runId ?? "");
        return { type: "no_active_run" } as const;
      }),
  });
  const finished = (
    runId: string,
    text: string,
    patch: Partial<OrchestrationV2Run> = {},
  ): OrchestrationV2Run => {
    answers.set(runId, text);
    const send = runs.get(runId);
    return {
      id: runId as RunId,
      threadId: send?.threadId ?? ThreadId.make("thread"),
      userMessageId: send?.messageId ?? "other",
      status: "completed",
      ...patch,
    } as OrchestrationV2Run;
  };
  const make = Rooms.makeRooms({
    all: Effect.succeed(roster),
    ensureMainThread: (id) => Effect.succeed(ThreadId.make(`matter-bot-${id}`)),
  }).pipe(Effect.provide(layer));
  /** The run the latest send to `botId` started. */
  const runFor = (botId: string) =>
    [...runs.keys()].reverse().find((id) => runs.get(id)!.threadId === `matter-bot-${botId}`)!;
  return {
    sends,
    interrupts,
    finished,
    make,
    runFor,
    recordReplays: () => {
      replays = true;
    },
  };
}

let nonces = 0;
const nonce = () => `00000000-0000-4000-8000-${String(++nonces).padStart(12, "0")}`;
const db = Layer.provideMerge(Database.layer, Sqlite.layerMemory);

it("routes mentions, lets everyone answer an unaddressed message and drops passes", () => {
  const members = roster.slice(0, 3);
  expect(recipientsFor("user", "hi all", members)).toEqual([A, B, C]);
  expect(recipientsFor("user", "@ben can you?", members)).toEqual([B]);
  expect(recipientsFor(A, "done, thanks", members)).toEqual([]);
  expect(recipientsFor(A, "@ben and @cy, over to you; email a@ana.com", members)).toEqual([B, C]);
  expect(recipientsFor(A, "@all ship it", members)).toEqual([B, C]);
  expect(isPass("(pass)")).toBe(true);
  expect(isPass(" Pass. ")).toBe(true);
  expect(isPass("I pass this to @ben")).toBe(false);
  const text = deliveryText({
    roomId: "r",
    title: "Launch",
    self: members[1]!,
    members,
    messages: [{ seq: 1, speaker: "user", text: "Plan the launch" }],
    omitted: 0,
  });
  expect(text).toContain("[#1] the user: Plan the launch");
  expect(text).toContain("You are @ben");
});

it.effect("records each recipient before sending and posts each answer once", () =>
  Effect.gen(function* () {
    const h = harness();
    const rooms = yield* h.make;
    const room = yield* rooms.create({ memberIds: [A, B] });
    expect(room.title).toBe("ANA, BEN");
    const sent = yield* rooms.send(room.id, "@ana plan the launch", nonce());
    expect(sent.recipients).toEqual([A]);
    yield* rooms.dispatchPending();
    expect(h.sends).toHaveLength(1);
    expect(h.sends[0]!.commandId).toMatch(/^matter-room:/);
    expect(h.sends[0]!.mode).toBe("queue");
    // Ana hands off to Ben; the duplicate terminal update posts nothing more.
    const done = h.finished(h.runFor(A), "Draft ready. @ben please review");
    yield* rooms.onRunFinished(done);
    yield* rooms.onRunFinished(done);
    yield* rooms.dispatchPending();
    let detail = yield* rooms.detail(room.id);
    expect(detail.messages.map((m) => m.speaker)).toEqual(["user", A]);
    expect(detail.messages[1]!.parentId).toBe(sent.id);
    expect(h.sends).toHaveLength(2);
    expect(h.sends[1]!.text).toContain("@ana: Draft ready");
    expect(h.sends[1]!.text).toContain("the user: @ana plan the launch");
    // Ben has nothing to add.
    yield* rooms.onRunFinished(h.finished(h.runFor(B), "(pass)"));
    detail = yield* rooms.detail(room.id);
    expect(detail.messages).toHaveLength(2);
    expect(detail.room.inFlight).toBe(0);
    expect(detail.room.state).toBe("running");
    // A retried human send with the same nonce is the same message.
    const key = nonce();
    const first = yield* rooms.send(room.id, "again", key);
    const again = yield* rooms.send(room.id, "again", key);
    expect(again.id).toBe(first.id);
  }).pipe(Effect.provide(db)),
);

it.effect("holds deliveries past the round cap until Continue", () =>
  Effect.gen(function* () {
    const h = harness();
    const rooms = yield* h.make;
    const room = yield* rooms.create({ memberIds: [A, B], maxRounds: 2, maxMessages: 10 });
    yield* rooms.send(room.id, "@ana start", nonce());
    yield* rooms.dispatchPending();
    yield* rooms.onRunFinished(h.finished(h.runFor(A), "@ben your turn")); // round 1
    yield* rooms.dispatchPending();
    yield* rooms.onRunFinished(h.finished(h.runFor(B), "@ana back to you")); // round 2
    yield* rooms.dispatchPending();
    let detail = yield* rooms.detail(room.id);
    expect(detail.room.state).toBe("paused");
    expect(detail.room.held).toBe(1);
    expect(h.sends).toHaveLength(2);
    detail = { ...detail, room: yield* rooms.continue(room.id) };
    yield* rooms.dispatchPending();
    expect(detail.room.state).toBe("running");
    expect(h.sends).toHaveLength(3);
    expect(h.sends[2]!.threadId).toBe(`matter-bot-${A}`);
  }).pipe(Effect.provide(db)),
);

it.effect("caps messages per human send and a new send supersedes held work", () =>
  Effect.gen(function* () {
    const h = harness();
    const rooms = yield* h.make;
    const room = yield* rooms.create({ memberIds: [A, B, C], maxMessages: 2, maxRounds: 5 });
    yield* rooms.send(room.id, "everyone weigh in", nonce());
    yield* rooms.dispatchPending();
    let detail = yield* rooms.detail(room.id);
    expect(h.sends).toHaveLength(2);
    expect(detail.room).toMatchObject({ state: "paused", held: 1, used: 2 });
    yield* rooms.send(room.id, "@cy just you", nonce());
    yield* rooms.dispatchPending();
    detail = yield* rooms.detail(room.id);
    expect(detail.room).toMatchObject({ state: "running", held: 0, used: 1 });
    expect(h.sends.at(-1)!.threadId).toBe(`matter-bot-${C}`);
  }).pipe(Effect.provide(db)),
);

it.effect("Stop all cancels, interrupts and fences answers that arrive afterwards", () =>
  Effect.gen(function* () {
    const h = harness();
    const rooms = yield* h.make;
    const room = yield* rooms.create({ memberIds: [A, B] });
    yield* rooms.send(room.id, "both of you", nonce());
    yield* rooms.dispatchPending();
    const stopped = yield* rooms.stop(room.id);
    expect(stopped).toMatchObject({ state: "stopped", inFlight: 0 });
    expect(h.interrupts).toHaveLength(2);
    yield* rooms.onRunFinished(h.finished(h.runFor(A), "late answer @ben"));
    const detail = yield* rooms.detail(room.id);
    expect(detail.messages).toHaveLength(1);
    expect(h.sends).toHaveLength(2);
    // A bot's own post into a stopped room is kept but wakes nobody.
    const posted = yield* rooms.post(room.id, A, "noted @ben");
    expect(posted.recipients).toEqual([]);
    const outsider = yield* rooms.post(room.id, C, "hi").pipe(Effect.flip);
    expect(outsider).toBeInstanceOf(MatterBotError);
  }).pipe(Effect.provide(db)),
);

it.effect(
  "after a restart, resends unconfirmed deliveries with their command ids and adopts continuations",
  () =>
    Effect.gen(function* () {
      const h = harness();
      const before = yield* h.make;
      const room = yield* before.create({ memberIds: [A, B] });
      yield* before.send(room.id, "@ana go", nonce());
      yield* before.dispatchPending();
      const firstCommand = h.sends[0]!.commandId;
      // The process died after the send but before its confirmation was written.
      const sql = yield* SqlClient.SqlClient;
      yield* sql`UPDATE matter_bot_room_deliveries SET state='pending', run_id=NULL`;
      const after = yield* h.make;
      h.recordReplays();
      yield* after.dispatchPending();
      expect(h.sends.map((s) => s.commandId)).toEqual([firstCommand, firstCommand]);
      // A run that the restart interrupted is continued; the continuation's answer is posted once.
      const original = h.runFor(A);
      yield* after.onRunFinished(h.finished(original, "", { status: "interrupted" }));
      let detail = yield* after.detail(room.id);
      expect(detail.room.inFlight).toBe(0);
      // The page shows it as unanswered until a continuation adopts it.
      expect(detail.deliveries.map((d) => [d.botId, d.state])).toEqual([[A, "interrupted"]]);
      const continuation = h.finished("run:continuation", "Done after restart", {
        restartContinuationOfRunId: original as RunId,
        threadId: ThreadId.make(`matter-bot-${A}`),
      });
      yield* after.onRunFinished(continuation);
      yield* after.onRunFinished(continuation);
      detail = yield* after.detail(room.id);
      expect(detail.messages.map((m) => m.text)).toEqual(["@ana go", "Done after restart"]);
      expect(detail.deliveries).toEqual([]);
      expect(firstCommand).toMatch(/^matter-room:/);
    }).pipe(Effect.provide(db)),
);

it.effect(
  "an answer that lands before its send is confirmed is posted once and not interrupted",
  () =>
    Effect.gen(function* () {
      const h = harness();
      const rooms = yield* h.make;
      const room = yield* rooms.create({ memberIds: [A, B] });
      yield* rooms.send(room.id, "@ben quick one", nonce());
      yield* rooms.dispatchPending();
      const sql = yield* SqlClient.SqlClient;
      yield* sql`UPDATE matter_bot_room_deliveries SET state='pending', run_id=NULL`;
      yield* rooms.onRunFinished(h.finished(h.runFor(B), "Answered fast"));
      yield* rooms.dispatchPending();
      const detail = yield* rooms.detail(room.id);
      expect(detail.messages.map((m) => m.text)).toEqual(["@ben quick one", "Answered fast"]);
      expect(detail.deliveries).toEqual([]);
      expect(h.interrupts).toEqual([]);
    }).pipe(Effect.provide(db)),
);

it.effect("keeps a missed reply on its message after later messages, until the bot answers", () =>
  Effect.gen(function* () {
    const h = harness();
    const rooms = yield* h.make;
    const room = yield* rooms.create({ memberIds: [A, B] });
    const asked = yield* rooms.send(room.id, "@ana take a look", nonce());
    yield* rooms.dispatchPending();
    yield* rooms.onRunFinished(h.finished(h.runFor(A), "", { status: "failed" }));
    yield* rooms.send(room.id, "@ben then you", nonce());
    yield* rooms.dispatchPending();
    yield* rooms.onRunFinished(h.finished(h.runFor(B), "Looked, all good"));
    let detail = yield* rooms.detail(room.id);
    const missed = detail.deliveries.filter((d) => d.state === "interrupted");
    expect(missed.map((d) => [d.botId, d.messageId])).toEqual([[A, asked.id]]);
    expect(missed[0]!.threadId).toBe(`matter-bot-${A}`);
    expect(missed[0]!.runId).toBe(h.runFor(A));
    // Paging past the message leaves its outcome out with it.
    const later = yield* rooms.detail(room.id, detail.messages[0]!.seq);
    expect(later.deliveries).toEqual([]);
    // Ana answers later from her own chat; the room shows her answer, not the miss.
    const posted = yield* rooms.post(room.id, A, "Sorry, late: it's the cache");
    expect(posted.parentId).toBe(asked.id);
    detail = yield* rooms.detail(room.id);
    expect(detail.deliveries.filter((d) => d.state === "interrupted")).toEqual([]);
  }).pipe(Effect.provide(db)),
);
