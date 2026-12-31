import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import { EnvironmentId, ProjectId, ThreadId, type RunId } from "@t3tools/contracts/baseSchemas";
import { ChatAttachmentId } from "@t3tools/contracts/chatAttachment";
import {
  parseMatterBotRoomDelivery,
  matterRoomThreadId,
  matterRoomThreadBinding,
} from "@t3tools/contracts/matterBotRooms";
import { matterBotMainThreadId, type MatterBot } from "@t3tools/contracts/matterNativeBots";
import type { OrchestrationV2Run } from "@t3tools/contracts/orchestrationV2";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";
import * as ServerConfig from "../../config.ts";
import { createPendingAttachmentId } from "../../attachmentStore.ts";
import * as DocumentText from "../../provider/DocumentText.ts";
import * as Threads from "../../orchestration-v2/ThreadManagementService.ts";
import { liveThreadShell } from "../../mcp/McpToolAccess.testkit.ts";
import * as Sqlite from "../../persistence/Sqlite.ts";
import * as Database from "./MatterBotDatabase.ts";
import * as Rooms from "./MatterBotRooms.ts";
import { MatterBotError } from "./MatterBotStore.ts";
import { deliveryText, isPass, recipientsFor, roomDeliveryWindow } from "./matterBotRoomLogic.ts";

const A = "00000000-0000-4000-8000-00000000000a";
const B = "00000000-0000-4000-8000-00000000000b";
const C = "00000000-0000-4000-8000-00000000000c";
const bot = (id: string, handle: string) =>
  ({
    id,
    handle,
    name: handle.toUpperCase(),
    grants: { messageBots: true },
    mainThreadId: matterBotMainThreadId(id),
    projectId: null,
    enabled: true,
    archivedAt: null,
    providerInstanceId: "replay",
    model: "test",
    options: [],
  }) as unknown as MatterBot;
const roster = [bot(A, "ana"), bot(B, "ben"), bot(C, "cy")];
const projectId = ProjectId.make("project");

/** A fake orchestration: each send queues a run; tests finish runs with the bot's answer. */
function harness(bots: readonly MatterBot[] = roster) {
  const sends: Threads.ThreadManagementSendInput[] = [];
  const interrupts: string[] = [];
  const projections = new Map<string, OrchestrationV2Run>();
  const answers = new Map<string, string>();
  let replays = false;
  const runs = new Map<string, Threads.ThreadManagementSendInput>();
  const layer = Layer.mock(Threads.ThreadManagementService)({
    getThreadShell: (id) => {
      const shell = liveThreadShell(id);
      const binding = matterRoomThreadBinding(id);
      return Effect.succeed({
        ...shell,
        projectId,
        lineage: binding
          ? { ...shell.lineage, rootThreadId: matterBotMainThreadId(binding.botId) }
          : shell.lineage,
      });
    },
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
    hasAcceptedReceipt: (id) => Effect.succeed(runs.has(`run:${id}`)),
    getThreadRecords: (id) =>
      Effect.succeed({ runs: [...projections.values()].filter((r) => r.threadId === id) } as never),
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
    const result = {
      id: runId as RunId,
      threadId: send?.threadId ?? ThreadId.make("thread"),
      userMessageId: send?.messageId ?? "other",
      status: "completed",
      ...patch,
    } as OrchestrationV2Run;
    projections.set(runId, result);
    return result;
  };
  const make = Rooms.makeRooms({
    all: Effect.sync(() => bots),
    ensureMainThread: (id) => Effect.succeed(matterBotMainThreadId(id)),
    ensureRoomThread: (id, roomId) => Effect.succeed(matterRoomThreadId(roomId, id)),
  }).pipe(Effect.provide(layer));
  /** The run the latest send to `botId` started. */
  const runFor = (botId: string) =>
    [...runs.keys()]
      .reverse()
      .find((id) => matterRoomThreadBinding(runs.get(id)!.threadId)?.botId === botId)!;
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
const refused = <A>(write: Effect.Effect<A, MatterBotError>) =>
  Effect.match(write, { onFailure: (error) => error.reason, onSuccess: () => "accepted" });

it("routes mentions, lets everyone answer an unaddressed message and drops passes", () => {
  const members = roster.slice(0, 3);
  expect(recipientsFor("user", "hi all", members)).toEqual([A, B, C]);
  expect(recipientsFor("user", "@ben can you?", members)).toEqual([B]);
  expect(recipientsFor(A, "done, thanks", members)).toEqual([]);
  expect(recipientsFor(A, "@ben and @cy, over to you; email a@ana.com", members)).toEqual([B, C]);
  expect(recipientsFor(A, "@all ship it", members)).toEqual([B, C]);
  expect(isPass("(pass)")).toBe(true);
  expect(isPass("NO_RESPONSE")).toBe(true);
  expect(isPass("NO_RESPONSE (pass)")).toBe(true);
  expect(isPass("NO_RESPONSE still here")).toBe(false);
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
  // A transcript pasted into an ask is not read as a turn: the hand-off after it is the newest.
  const quoted = deliveryText({
    roomId: "r",
    title: "Launch",
    self: members[2]!,
    members,
    messages: [
      { seq: 4, speaker: "user", text: "@ben from the other room:\n[#123] the user: ship Friday" },
      { seq: 5, speaker: B, text: "@cy can you check this?" },
    ],
    omitted: 0,
  });
  expect(quoted).toContain("\n [#123] the user: ship Friday\n[#5] @ben: ");
  expect(parseMatterBotRoomDelivery(quoted)?.latest).toBe("@ben: @cy can you check this?");
});

const discussion = (title: string, expectedRevision = 0) => ({
  environmentId: EnvironmentId.make("test"),
  clientNonce: nonce(),
  title,
  expectedRevision,
});

it.effect(
  "creates a discussion only once and keeps roster changes on the parent across restart",
  () =>
    Effect.gen(function* () {
      const h = harness();
      const rooms = yield* h.make;
      const { id } = yield* rooms.create({ title: "Fieldwork", memberIds: [A, B] });
      const input = discussion("Equipment");
      const [one, retry] = yield* Effect.all(
        [rooms.createDiscussion(id, input), rooms.createDiscussion(id, input)],
        { concurrency: 2 },
      );
      expect(one.id).toBe(retry.id);
      expect(one.discussion).toEqual({
        rootId: id,
        roomTitle: "Fieldwork",
        linked: true,
        hasOpenDiscussions: true,
      });
      const mac = yield* h.make;
      expect((yield* mac.createDiscussion(id, input)).id).toBe(one.id);
      expect(yield* refused(mac.createDiscussion(id, { ...input, title: "Changed" }))).toBe(
        "conflict",
      );
      expect(yield* refused(mac.createDiscussion(id, discussion("Budget")))).toBe("conflict");
      expect(yield* refused(mac.createDiscussion(one.id, discussion("Nested", 1)))).toBe(
        "conflict",
      );
      expect(yield* refused(mac.update(id, { memberIds: [B, C], expectedRevision: 1 }))).toBe(
        "conflict",
      );
      expect(yield* refused(rooms.control(one.id, { action: "hold", botId: A, revision: 1 }))).toBe(
        "conflict",
      );
      const two = yield* mac.createDiscussion(id, discussion("Budget", 1));
      for (const roomId of [id, one.id, two.id]) yield* mac.send(roomId, "@ana supplies?", nonce());
      yield* mac.dispatchPending();
      expect(h.sends).toHaveLength(3);
      yield* rooms.control(one.id, { action: "hold", botId: A, revision: 2, applyToRoom: id });
      expect(new Set(h.interrupts).size).toBe(3);
      for (const run of h.interrupts) yield* rooms.onRunFinished(h.finished(run, "late"));
      for (const room of yield* rooms.list()) {
        expect(room.controls).toEqual({ revision: 3, heldBotIds: [A] });
        expect((yield* rooms.detail(room.id)).messages).toHaveLength(1);
      }
      expect(
        yield* refused(
          mac.update(one.id, { memberIds: [B, C], applyToRoom: id, expectedRevision: 2 }),
        ),
      ).toBe("conflict");
      yield* mac.update(one.id, {
        title: "Gear",
        memberIds: [B, C],
        maxRounds: 2,
        defaultResponder: B,
        applyToRoom: id,
        expectedRevision: 3,
      });
      const all = yield* rooms.list();
      expect(all.map((row) => row.title).sort()).toEqual(["Budget", "Fieldwork", "Gear"]);
      for (const row of all) {
        expect(row).toMatchObject({
          memberIds: [B, C],
          maxRounds: 2,
          defaultResponder: B,
          controls: { revision: 4, heldBotIds: [] },
        });
        expect(yield* refused(rooms.read(row.id, 0, 10, A))).toBe("forbidden");
      }
      expect((yield* rooms.send(two.id, "What next?", nonce())).recipients).toEqual([B]);
    }).pipe(Effect.provide(db)),
);

it.effect(
  "replays committed Main receipts there and moves only unaccepted sends to a dedicated history",
  () =>
    Effect.gen(function* () {
      const h = harness();
      const rooms = yield* h.make;
      const room = yield* rooms.create({ memberIds: [A, B] });
      const sql = yield* SqlClient.SqlClient;
      yield* rooms.send(room.id, "@ana first", nonce());
      yield* rooms.dispatchPending();
      const first = h.sends[0]!;
      const main = matterBotMainThreadId(A);
      // Restore the shape of an older host after an accepted command and a lost acknowledgement.
      yield* sql`UPDATE matter_bot_room_deliveries SET state='pending',thread_id=${main},run_id=NULL WHERE bot_id=${A}`;
      const after = yield* h.make;
      h.recordReplays();
      yield* after.dispatchPending();
      expect(h.sends[1]).toMatchObject({ commandId: first.commandId, threadId: main });
      const [accepted] = yield* sql<{
        id: string;
      }>`SELECT id FROM matter_bot_room_deliveries WHERE bot_id=${A}`;
      expect(accepted).toBeDefined();
      const pending = nonce();
      yield* sql`UPDATE matter_bot_room_deliveries SET state='pending',id=${pending},run_id=NULL WHERE id=${accepted!.id}`;
      yield* after.dispatchPending();
      expect(h.sends[2]).toMatchObject({
        commandId: "matter-room:" + pending,
        threadId: matterRoomThreadId(room.id, A),
      });
      yield* sql`UPDATE matter_bot_room_deliveries SET state='pending',thread_id=${matterRoomThreadId(nonce(), A)}, run_id=NULL WHERE id=${pending}`;
      yield* after.dispatchPending();
      expect(h.sends).toHaveLength(3);
      expect((yield* after.detail(room.id)).deliveries[0]?.state).toBe("failed");
    }).pipe(Effect.provide(db)),
);

it.effect("keeps bot replies and per-person read cursors in their original discussion", () =>
  Effect.gen(function* () {
    const h = harness();
    const rooms = yield* h.make;
    const { id } = yield* rooms.create({ memberIds: [A, B] });
    const child = yield* rooms.createDiscussion(id, discussion("New discussion"));
    const key = nonce();
    const first = yield* rooms.send(id, "@ana first", key);
    yield* rooms.dispatchPending();
    const mainRun = h.runFor(A);
    expect(yield* refused(rooms.send(child.id, "@ana first", key))).toBe("conflict");
    const second = yield* rooms.send(child.id, "@ana second", nonce());
    expect([first.seq, second.seq]).toEqual([1, 1]);
    yield* rooms.dispatchPending();
    const secondRun = h.runFor(A);
    expect(secondRun).not.toBe(mainRun);
    expect(h.sends.map((s) => s.threadId)).toEqual([
      matterRoomThreadId(id, A),
      matterRoomThreadId(child.id, A),
    ]);
    expect(h.sends[1]!.text).not.toContain("@ana first");
    const restarted = yield* h.make;
    const primary = h.finished(mainRun, "auto main");
    expect(yield* refused(restarted.post(child.id, A, "wrong", primary))).toBe("conflict");
    yield* restarted.post(id, A, "manual main", primary);
    yield* restarted.onRunFinished(primary);
    yield* restarted.onRunFinished(h.finished(secondRun, "auto second"));
    expect((yield* restarted.detail(id)).messages.map((m) => m.text)).toEqual([
      "@ana first",
      "manual main",
    ]);
    expect((yield* restarted.detail(child.id)).messages.map((m) => m.text)).toEqual([
      "@ana second",
      "auto second",
    ]);
    expect((yield* rooms.markRead(child.id, "phone", 2)).read?.unreadCount).toBe(0);
    expect((yield* rooms.detail(id, 0, "phone")).room.read?.unreadCount).toBe(1);
    expect((yield* rooms.detail(child.id, 0, "mac")).room.read?.unreadCount).toBe(1);
  }).pipe(Effect.provide(db)),
);

it.effect(
  "keeps reactions independent of room deliveries, other pairings and sibling discussions",
  () =>
    Effect.gen(function* () {
      const h = harness();
      const rooms = yield* h.make;
      const { id } = yield* rooms.create({ memberIds: [A, B] });
      const child = yield* rooms.createDiscussion(id, discussion("Tides"));
      const post = yield* rooms.send(child.id, "@ana what time?", nonce());
      yield* rooms.dispatchPending();
      yield* rooms.onRunFinished(h.finished(h.runFor(A), "Dawn"));
      const before = yield* rooms.detail(child.id, 0, "phone");
      const messageId = before.messages[1]!.id;
      const vote = { messageId, emoji: "👍", on: true } as const;
      expect(before.reactions).toEqual([]);
      expect(yield* refused(rooms.react(id, "phone", vote))).toBe("not_found");
      yield* rooms.react(child.id, "phone", vote);
      yield* rooms.react(child.id, "phone", vote);
      expect((yield* rooms.detail(child.id, post.seq, "mac")).reactions).toEqual([
        { messageId, emoji: "👍", count: 1, mine: false },
      ]);
      expect(yield* rooms.react(child.id, "mac", vote)).toEqual([
        { messageId, emoji: "👍", count: 2, mine: true },
      ]);
      const after = yield* h.make;
      const removed = yield* after.react(child.id, "phone", { ...vote, on: false });
      expect(removed).toEqual([{ messageId, emoji: "👍", count: 1, mine: false }]);
      expect(yield* after.detail(child.id, 0, "phone")).toEqual({ ...before, reactions: removed });
      expect((yield* after.detail(id, 0, "mac")).reactions).toEqual([]);
      expect((yield* after.detail(child.id)).reactions).toBeUndefined();
      yield* after.dispatchPending();
      expect(h.sends).toHaveLength(1);
      yield* after.archive(child.id);
      expect(yield* refused(after.react(child.id, "phone", vote))).toBe("not_found");
      expect((yield* after.detail(child.id, 0, "mac")).reactions?.[0]?.mine).toBe(true);
    }).pipe(Effect.provide(db)),
);

it.effect("stops only the selected discussion and restores its parent first", () =>
  Effect.gen(function* () {
    const h = harness();
    const rooms = yield* h.make;
    const { id } = yield* rooms.create({ memberIds: [A, B] });
    const child = yield* rooms.createDiscussion(id, discussion("Equipment"));
    yield* rooms.send(id, "@ana first", nonce());
    yield* rooms.dispatchPending();
    const first = h.runFor(A);
    yield* rooms.send(child.id, "@ana second", nonce());
    yield* rooms.dispatchPending();
    const second = h.runFor(A);
    expect(yield* refused(rooms.archive(id, true))).toBe("conflict");
    yield* rooms.stop(child.id);
    expect(h.interrupts).toEqual([second]);
    const late = h.finished(second, "late");
    expect(yield* refused(rooms.post(child.id, A, "late", late))).toBe("conflict");
    yield* rooms.onRunFinished(late);
    yield* rooms.onRunFinished(h.finished(first, "done"));
    expect((yield* rooms.detail(id)).messages.at(-1)?.text).toBe("done");
    expect((yield* rooms.detail(child.id)).messages).toHaveLength(1);
    yield* rooms.archive(child.id);
    yield* rooms.archive(id);
    expect(yield* refused(rooms.unarchive(child.id))).toBe("conflict");
    expect(yield* rooms.list()).toEqual([]);
    yield* rooms.unarchive(id);
    yield* rooms.unarchive(child.id);
    expect(yield* rooms.list()).toHaveLength(2);
    yield* rooms.dispatchPending();
    expect(h.sends).toHaveLength(2);
  }).pipe(Effect.provide(db)),
);

it.effect("rejects stale room settings after a title or limit edit from another client", () =>
  Effect.gen(function* () {
    const h = harness();
    const mac = yield* h.make;
    const phone = yield* h.make;
    const { id } = yield* mac.create({ title: "Review", memberIds: [A, B], maxRounds: 3 });
    const limits = yield* phone.update(id, { maxRounds: 2, expectedRevision: 0 });
    expect(limits.controls?.revision).toBe(1);
    expect(
      yield* Effect.flip(mac.update(id, { title: "Daily", maxRounds: 3, expectedRevision: 0 })),
    ).toMatchObject({ reason: "conflict" });
    const name = yield* mac.update(id, { title: "Daily", expectedRevision: 1 });
    expect(name.controls?.revision).toBe(2);
    expect(
      yield* Effect.flip(phone.update(id, { title: "Review", expectedRevision: 1 })),
    ).toMatchObject({ reason: "conflict" });
    const unchanged = yield* phone.update(id, {
      title: " Daily ",
      maxRounds: 2,
      expectedRevision: 2,
    });
    expect(unchanged).toMatchObject({ title: "Daily", maxRounds: 2, controls: { revision: 2 } });
  }).pipe(Effect.provide(db)),
);

it.effect(
  "keeps explicit room routing across restarts and never widens a missing lead into a broadcast",
  () =>
    Effect.gen(function* () {
      const h = harness();
      const rooms = yield* h.make;
      const input = { memberIds: [A, B] };
      expect(yield* Effect.flip(rooms.create({ ...input, defaultResponder: C }))).toMatchObject({
        reason: "invalid_request",
      });
      expect(yield* rooms.list()).toHaveLength(0);
      const { id } = yield* rooms.create({ ...input, defaultResponder: A });
      const fresh = yield* h.make;
      expect((yield* fresh.detail(id)).room.defaultResponder).toBe(A);
      expect(yield* Effect.flip(fresh.send(id, "check", nonce(), [A, B]))).toMatchObject({
        reason: "conflict",
      });
      expect((yield* fresh.send(id, "check", nonce(), [A])).recipients).toEqual([A]);
      expect((yield* fresh.send(id, "@ben check", nonce())).recipients).toEqual([B]);
      yield* fresh.control(id, { action: "hold", botId: A, revision: 0 });
      expect(yield* Effect.flip(fresh.send(id, "check", nonce()))).toMatchObject({
        reason: "conflict",
      });
      expect(
        yield* Effect.flip(fresh.update(id, { defaultResponder: "everyone", expectedRevision: 0 })),
      ).toMatchObject({ reason: "conflict" });
      const next = yield* fresh.update(id, { memberIds: [B, C], expectedRevision: 1 });
      expect(next.defaultResponder).toBe("mentions");
      expect(yield* Effect.flip(fresh.send(id, "check", nonce()))).toMatchObject({
        reason: "conflict",
      });
      expect((yield* fresh.send(id, "@all check", nonce())).recipients).toEqual([B, C]);
      expect((yield* fresh.update(id, { defaultResponder: "everyone" })).defaultResponder).toBe(
        "everyone",
      );
      expect((yield* fresh.send(id, "check", nonce())).recipients).toEqual([B, C]);
    }).pipe(Effect.provide(db)),
);

it.effect(
  "keeps human room reads per session, separate from deliveries and resistant to late acknowledgements",
  () =>
    Effect.gen(function* () {
      const h = harness();
      const rooms = yield* h.make;
      const { id } = yield* rooms.create({ memberIds: [A, B] });
      yield* rooms.send(id, "@ana a question", nonce());
      yield* rooms.dispatchPending();
      yield* rooms.onRunFinished(h.finished(h.runFor(A), "first"));
      yield* rooms.post(id, B, "second");
      expect((yield* rooms.detail(id, 0, "viewer")).room.read).toEqual({
        throughSeq: 0,
        unreadCount: 2,
        firstUnreadSeq: 2,
      });
      expect((yield* rooms.markRead(id, "viewer", 2)).read).toEqual({
        throughSeq: 2,
        unreadCount: 1,
        firstUnreadSeq: 3,
      });
      expect((yield* rooms.markRead(id, "viewer", 1)).read?.throughSeq).toBe(2);
      expect(yield* Effect.flip(rooms.markRead(id, "viewer", 4))).toMatchObject({
        reason: "invalid_request",
      });
      const reopened = yield* h.make;
      expect((yield* reopened.list("viewer"))[0]?.read?.unreadCount).toBe(1);
      expect((yield* reopened.list("another"))[0]?.read?.unreadCount).toBe(2);
      expect((yield* reopened.list())[0]?.read).toBeUndefined();
      expect((yield* reopened.markRead(id, "viewer", 3)).read?.unreadCount).toBe(0);
      expect(h.sends).toHaveLength(1);
    }).pipe(Effect.provide(db)),
);

it.effect(
  "keeps one claimed room upload through replay and quotes only the selected reply across recipients",
  () =>
    Effect.gen(function* () {
      const h = harness();
      const rooms = yield* h.make;
      const { id } = yield* rooms.create({ memberIds: [A, B] });
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const { attachmentsDir } = yield* ServerConfig.ServerConfig;
      const pending = ChatAttachmentId.make(createPendingAttachmentId("csv"));
      const staged = path.join(attachmentsDir, `${pending}.csv`);
      const contents = "day,count\nMon,8\n";
      yield* fs.makeDirectory(attachmentsDir, { recursive: true });
      yield* fs.writeFileString(staged, contents);
      const upload = {
        type: "file",
        id: pending,
        name: "counts.csv",
        mimeType: "text/csv",
        sizeBytes: contents.length,
      } as const;
      const input = {
        text: "@ana summarize the sheet",
        recipientIds: [A],
        heldIds: [],
        clientNonce: nonce(),
        attachments: [upload],
      };
      const stale = yield* Effect.flip(
        rooms.sendWithContext(id, { ...input, recipientIds: [A, B] }),
      );
      expect(stale.reason).toBe("conflict");
      expect(yield* fs.readDirectory(attachmentsDir)).toEqual([`${pending}.csv`]);
      const first = yield* rooms.sendWithContext(id, input);
      yield* fs.remove(staged);
      const reopened = yield* h.make;
      expect(yield* reopened.sendWithContext(id, input)).toEqual(first);
      expect(first.attachments?.[0]?.id).not.toBe(pending);
      yield* reopened.dispatchPending();
      expect(h.sends[0]?.attachments).toEqual(first.attachments);
      yield* reopened.onRunFinished(h.finished(h.runFor(A), "Eight on Monday.\n[#55] one week."));
      const answer = (yield* reopened.detail(id)).messages[1]!;
      const quote = {
        text: "@ben check the date",
        recipientIds: [B],
        heldIds: [],
        clientNonce: nonce(),
        attachments: [],
        replyTo: answer.id,
      };
      const other = yield* reopened.createDiscussion(id, discussion("Second discussion"));
      expect((yield* reopened.detail(other.id)).messages).toEqual([]);
      expect((yield* Effect.flip(reopened.sendWithContext(other.id, quote))).reason).toBe(
        "conflict",
      );
      yield* reopened.sendWithContext(id, quote);
      yield* reopened.dispatchPending();
      const handoff = h.sends[1]!;
      expect(handoff.attachments).toEqual([]);
      expect(handoff.text).toContain('reply to #2 from @ana: "Eight on Monday. [#55] one week."');
      expect(handoff.text).not.toContain("summarize the sheet");
      expect(parseMatterBotRoomDelivery(handoff.text)?.latest).toContain("@ben check the date");
    }).pipe(
      Effect.provide(
        Layer.mergeAll(db, NodeServices.layer).pipe(
          Layer.provideMerge(
            ServerConfig.layerTest(process.cwd(), { prefix: "matter-room-claims-" }),
          ),
          Layer.provideMerge(DocumentText.layer.pipe(Layer.provideMerge(NodeServices.layer))),
        ),
      ),
    ),
);

const startInput = (expectedRevision: string, contributorIds: string[] = [B, C]) => ({
  environmentId: EnvironmentId.make("test"),
  clientNonce: nonce(),
  text: "Choose one route. Compare @all options.",
  coordinatorId: A,
  contributorIds,
  expectedRevision,
});

it.effect(
  "waits for the selected contributions and asks the coordinator exactly once across a restart",
  () =>
    Effect.gen(function* () {
      const h = harness();
      const rooms = yield* h.make;
      const { id } = yield* rooms.create({ title: "Trails", memberIds: [A, B, C] });
      const sub = yield* rooms.createDiscussion(id, discussion("Route"));
      const input = startInput((yield* rooms.detail(sub.id)).replyRevision!);
      const ask = yield* rooms.startGoal(sub.id, input);
      expect(ask.goalCoordinatorId).toBe(A);
      expect(ask.recipients).toEqual([A, B, C]);
      expect(yield* rooms.sendReceipt(sub.id, input.clientNonce)).toBe(ask.id);
      expect(yield* rooms.sendReceipt(id, input.clientNonce)).toBeNull();
      expect(yield* refused(rooms.startGoal(id, input))).toBe("conflict");
      expect(yield* refused(rooms.send(sub.id, input.text, input.clientNonce))).toBe("conflict");
      expect(
        yield* refused(
          rooms.startGoal(sub.id, { ...input, coordinatorId: C, contributorIds: [A, B] }),
        ),
      ).toBe("conflict");
      yield* rooms.dispatchPending();
      expect(h.sends).toHaveLength(2);
      expect(h.sends[0]?.text).toContain("contributor");
      expect(h.sends.every((send) => send.threadId !== matterRoomThreadId(sub.id, A))).toBe(true);
      const ben = h.finished(h.runFor(B), "A bridge is closed. @all check it.");
      yield* rooms.onRunFinished(ben);
      const restarted = yield* h.make;
      expect((yield* restarted.startGoal(sub.id, input)).id).toBe(ask.id);
      yield* restarted.dispatchPending();
      expect(h.sends).toHaveLength(2);
      const mid = yield* restarted.detail(sub.id, ask.seq);
      expect(mid.goals).toMatchObject([
        { state: "gathering", answeredCount: 1, messageId: ask.id },
      ]);
      const cy = h.finished(h.runFor(C), "North is open.");
      yield* restarted.onRunFinished(cy);
      yield* restarted.onRunFinished(ben);
      yield* restarted.onRunFinished(cy);
      yield* restarted.dispatchPending();
      expect(h.sends).toHaveLength(3);
      const lead = h.sends[2]!;
      expect(lead.threadId).toBe(matterRoomThreadId(sub.id, A));
      expect(lead.text).toContain("coordinator");
      expect(lead.text).toContain("bridge is closed");
      expect(lead.text).toContain("North is open.");
      expect(parseMatterBotRoomDelivery(lead.text)?.latest).toContain(input.text);
      const collecting = yield* restarted.detail(sub.id);
      expect(collecting.room.used).toBe(3);
      expect(collecting.goals?.[0]?.state).toBe("coordinating");
      const final = h.finished(h.runFor(A), "Take North. @ben agreed.");
      yield* restarted.onRunFinished(final);
      yield* restarted.onRunFinished(final);
      const done = yield* rooms.detail(sub.id);
      expect(done.messages.map((m) => m.speaker)).toEqual(["user", B, C, A]);
      expect(
        done.messages.slice(1).every((m) => m.parentId === ask.id && m.recipients.length === 0),
      ).toBe(true);
      expect(done.goals).toEqual([
        {
          messageId: ask.id,
          coordinatorId: A,
          contributorIds: [B, C],
          answeredCount: 2,
          state: "answered",
          answerId: done.messages[3]!.id,
        },
      ]);
      expect((yield* rooms.detail(id)).goals).toEqual([]);
      expect(h.sends).toHaveLength(3);
    }).pipe(Effect.provide(db)),
);

it.effect(
  "does not widen a goal's audience, supersede pending work or restart the lead after Stop",
  () =>
    Effect.gen(function* () {
      const h = harness();
      const rooms = yield* h.make;
      const { id } = yield* rooms.create({ title: "Route", memberIds: [A, B, C], maxMessages: 2 });
      const input = startInput((yield* rooms.detail(id)).replyRevision!);
      for (const contributorIds of [[B, C], [A], [nonce()], [B, B]]) {
        expect(yield* refused(rooms.startGoal(id, { ...input, contributorIds }))).toBe("conflict");
      }
      yield* rooms.control(id, { action: "hold", botId: C, revision: 0 });
      expect(yield* refused(rooms.startGoal(id, { ...input, contributorIds: [B] }))).toBe(
        "conflict",
      );
      const next = startInput((yield* rooms.detail(id)).replyRevision!, [B]);
      expect(yield* refused(rooms.startGoal(id, { ...next, contributorIds: [C] }))).toBe(
        "conflict",
      );
      yield* rooms.startGoal(id, next);
      yield* rooms.dispatchPending();
      const active = yield* rooms.detail(id);
      expect(yield* refused(rooms.startGoal(id, startInput(active.replyRevision!, [])))).toBe(
        "conflict",
      );
      yield* rooms.stop(id, active.replyRevision!);
      yield* rooms.onRunFinished(h.finished(h.runFor(B), "late"));
      const stopped = yield* rooms.detail(id);
      expect(stopped.goals?.[0]?.state).toBe("stopped");
      expect(h.sends).toHaveLength(1);
      yield* rooms.startGoal(id, startInput(stopped.replyRevision!, []));
      yield* rooms.dispatchPending();
      expect(h.sends).toHaveLength(2);
      expect(h.sends[1]?.threadId).toBe(matterRoomThreadId(id, A));
    }).pipe(Effect.provide(db)),
);

it.effect(
  "keeps an incomplete goal from handing off after a pass, an interruption or a change of plan",
  () =>
    Effect.gen(function* () {
      const h = harness();
      const rooms = yield* h.make;
      for (const cause of [
        "pass",
        "failure",
        "interruption",
        "rules",
        "new message",
        "hold",
        "resume",
        "missing",
      ] as const) {
        const { id } = yield* rooms.create({ title: cause, memberIds: [A, B, C] });
        if (cause === "resume") yield* rooms.control(id, { action: "hold", botId: C, revision: 0 });
        const ask = yield* rooms.startGoal(
          id,
          startInput((yield* rooms.detail(id)).replyRevision!, [B]),
        );
        yield* rooms.dispatchPending();
        const original = h.runFor(B);
        switch (cause) {
          case "pass":
            yield* rooms.onRunFinished(h.finished(original, "(pass)"));
            break;
          case "failure":
          case "interruption": {
            yield* rooms.onRunFinished(
              h.finished(original, "", { status: cause === "failure" ? "failed" : "interrupted" }),
            );
            const detail = yield* rooms.detail(id);
            expect(detail.deliveries[0]?.goal).toBe(true);
            expect(
              yield* refused(
                rooms.control(id, {
                  action: "retry",
                  botId: B,
                  revision: 0,
                  deliveryId: detail.deliveries[0]!.id,
                  confirm: true,
                }),
              ),
            ).toBe("conflict");
            break;
          }
          case "rules":
            yield* rooms.update(id, { maxMessages: 4 });
            break;
          case "new message":
            yield* rooms.send(id, "@cy an unrelated request", nonce());
            break;
          case "hold":
            yield* rooms.control(id, { action: "hold", botId: A, revision: 0 });
            break;
          case "resume":
            yield* rooms.control(id, { action: "resume", botId: C, revision: 1 });
            break;
          case "missing":
            yield* rooms.update(id, { memberIds: [B, C] });
            break;
        }
        yield* rooms.onRunFinished(h.finished(original, "@ana this should not start a turn"));
        yield* rooms.dispatchPending();
        const result = yield* rooms.detail(id);
        expect(result.goals?.[0], cause).toMatchObject({
          messageId: ask.id,
          state: "incomplete",
          answerId: null,
        });
        expect(
          h.sends.some((s) => s.threadId === matterRoomThreadId(id, A)),
          cause,
        ).toBe(false);
      }
    }).pipe(Effect.provide(db)),
);

it.effect(
  "keeps a goal local when a sibling stops or another bot posts between contributions",
  () =>
    Effect.gen(function* () {
      const h = harness();
      const rooms = yield* h.make;
      const { id } = yield* rooms.create({ title: "Survey", memberIds: [A, B, C] });
      const sibling = yield* rooms.createDiscussion(id, discussion("Travel"));
      const input = startInput((yield* rooms.detail(id)).replyRevision!, [B]);
      yield* rooms.startGoal(id, input);
      yield* rooms.dispatchPending();
      yield* rooms.stop(sibling.id);
      yield* rooms.post(id, C, "Other work outside the goal");
      yield* rooms.onRunFinished(h.finished(h.runFor(B), "Opening time confirmed"));
      yield* rooms.dispatchPending();
      expect(h.sends).toHaveLength(2);
      expect(h.sends[1]!.text).toContain("Opening time confirmed");
      expect(h.sends[1]!.text).not.toContain("Other work outside the goal");
      expect((yield* rooms.detail(id)).goals?.[0]?.state).toBe("coordinating");
    }).pipe(Effect.provide(db)),
);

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

it("hands a bot only what it was sent, the replies under it and what a hand-off answers", () => {
  const message = (
    seq: number,
    speaker: string,
    recipients: string[],
    parent: number | null = null,
  ) => ({
    id: `m${seq}`,
    seq,
    speaker,
    recipients,
    parentId: parent === null ? null : `m${parent}`,
  });
  const room = [
    message(1, "user", [A]), // "@ana …": Ana alone
    message(2, A, [], 1), // Ana answers it
    message(3, "user", [A, B, C]), // everyone
    message(4, A, [C], 3), // Ana hands part of it to Cy
    message(5, C, [], 4), // Cy answers Ana
    message(6, "user", [B]), // "@ben …"
  ];
  const seqs = (botId: string, since: number, upTo = room.length) =>
    roomDeliveryWindow(botId, room.slice(0, upTo), since).map((m) => m.seq);
  // Ben never gets the ask that went to Ana or her answer to it, nor her hand-off to Cy and
  // what Cy said back.
  expect(seqs(B, 0)).toEqual([3, 6]);
  expect(seqs(B, 3)).toEqual([6]);
  // Ana's next turn brings the answer to her own hand-off.
  expect(seqs(A, 4)).toEqual([5]);
  // Cy's first turn: what the room sent it, not what came before.
  expect(seqs(C, 0, 3)).toEqual([3]);
  expect(seqs(C, 3, 4)).toEqual([4]);
  // A hand-off out of a private ask brings that ask, and nothing beside it.
  const handed = [message(1, "user", [A]), message(2, "user", [C]), message(3, A, [B], 1)];
  expect(roomDeliveryWindow(B, handed, 0).map((m) => m.seq)).toEqual([1, 3]);
  // A second hand-off in the same thread stops at what the first one already brought.
  const again = [...handed, message(4, B, [A], 3), message(5, A, [B], 4)];
  expect(roomDeliveryWindow(B, again, 3).map((m) => m.seq)).toEqual([5]);
  // A delivery reads only what came since the bot's last turn and the messages those answer:
  // that part of a room gives the same window as the whole of it.
  const long = [
    ...Array.from({ length: 40 }, (_, i) => message(i + 1, "user", [[A], [B], [A, B, C]][i % 3]!)),
    message(41, A, [B], 37),
    message(42, B, [], 41),
    message(43, "user", [C]),
    message(44, A, [C], 40),
  ];
  const read = (since: number) => {
    const needed = new Set(long.filter((m) => m.seq > since).map((m) => m.id));
    for (const m of long.toReversed()) if (needed.has(m.id) && m.parentId) needed.add(m.parentId);
    return long.filter((m) => needed.has(m.id));
  };
  for (const botId of [A, B, C])
    for (const since of [0, 36, 40, 42, 44])
      expect(roomDeliveryWindow(botId, read(since), since)).toEqual(
        roomDeliveryWindow(botId, long, since),
      );
});

it.effect("a hand-off brings the ask it answers from before the bot's last turn", () =>
  Effect.gen(function* () {
    const h = harness();
    const rooms = yield* h.make;
    const room = yield* rooms.create({ memberIds: [A, B, C] });
    yield* rooms.send(room.id, "@ana the launch code is 4471", nonce());
    yield* rooms.dispatchPending();
    // Ben has a turn after that ask, so it is older than anything he is owed.
    yield* rooms.send(room.id, "@ben what is on the roadmap?", nonce());
    yield* rooms.dispatchPending();
    yield* rooms.onRunFinished(h.finished(h.runFor(B), "(pass)"));
    yield* rooms.send(room.id, "@cy unrelated: 9902", nonce());
    yield* rooms.dispatchPending();
    yield* rooms.onRunFinished(h.finished(h.runFor(A), "@ben read the code back to me"));
    yield* rooms.dispatchPending();
    const toBen = h.sends.at(-1)!;
    expect(toBen.threadId).toBe(matterRoomThreadId(room.id, B));
    expect(toBen.text).toContain("the user: @ana the launch code is 4471");
    expect(toBen.text).toContain("@ana: @ben read the code back to me");
    expect(toBen.text).not.toContain("roadmap");
    expect(toBen.text).not.toContain("9902");
    expect(toBen.text).not.toContain("omitted");
  }).pipe(Effect.provide(db)),
);

it.effect("a bot addressed later is not handed the turns that went to others", () =>
  Effect.gen(function* () {
    const h = harness();
    const rooms = yield* h.make;
    const room = yield* rooms.create({ memberIds: [A, B, C] });
    yield* rooms.send(room.id, "@ana the launch code is 4471", nonce());
    yield* rooms.dispatchPending();
    yield* rooms.onRunFinished(h.finished(h.runFor(A), "Noted: 4471"));
    yield* rooms.send(room.id, "@ben what is on the roadmap?", nonce());
    yield* rooms.dispatchPending();
    const toBen = h.sends.at(-1)!;
    expect(toBen.threadId).toBe(matterRoomThreadId(room.id, B));
    expect(toBen.text).toContain("the user: @ben what is on the roadmap?");
    expect(toBen.text).not.toContain("4471");
    expect(toBen.text).not.toContain("omitted");
    // A message to the whole room and the answers to it reach a bot's next turn as before.
    yield* rooms.onRunFinished(h.finished(h.runFor(B), "(pass)"));
    yield* rooms.send(room.id, "status, all of you?", nonce());
    yield* rooms.dispatchPending();
    yield* rooms.onRunFinished(h.finished(h.runFor(A), "Ana: on track"));
    yield* rooms.send(room.id, "@cy and you?", nonce());
    yield* rooms.dispatchPending();
    const toCy = h.sends.at(-1)!;
    expect(toCy.threadId).toBe(matterRoomThreadId(room.id, C));
    expect(toCy.text).toContain("@ana: Ana: on track");
    expect(toCy.text).not.toContain("4471");
    // Ben hands part of it to Cy: neither that nor Cy's answer reaches Ana's next turn.
    yield* rooms.onRunFinished(h.finished(h.runFor(B), "@cy the changelog is yours"));
    yield* rooms.dispatchPending();
    const handed = h.sends.at(-1)!;
    expect(handed.threadId).toBe(matterRoomThreadId(room.id, C));
    expect(handed.text).toContain("the changelog is yours");
    yield* rooms.onRunFinished(h.finished(h.runFor(C), "Cy: on it"));
    yield* rooms.send(room.id, "@ana anything to add?", nonce());
    yield* rooms.dispatchPending();
    const toAna = h.sends.at(-1)!;
    expect(toAna.threadId).toBe(matterRoomThreadId(room.id, A));
    expect(toAna.text).toContain("the user: @ana anything to add?");
    expect(toAna.text).not.toContain("changelog");
    expect(toAna.text).not.toContain("Cy: on it");
    expect((yield* rooms.detail(room.id)).checksRecipients).toBe(true);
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
    expect(h.sends[2]!.threadId).toBe(matterRoomThreadId(room.id, A));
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
    expect(h.sends.at(-1)!.threadId).toBe(matterRoomThreadId(room.id, C));
  }).pipe(Effect.provide(db)),
);

it.effect("a send keeps held replies its composer never warned about", () =>
  Effect.gen(function* () {
    const h = harness();
    const rooms = yield* h.make;
    const room = yield* rooms.create({ memberIds: [A, B, C], maxMessages: 2, maxRounds: 5 });
    yield* rooms.send(room.id, "everyone weigh in", nonce());
    yield* rooms.dispatchPending();
    const detail = yield* rooms.detail(room.id);
    const held = detail.deliveries.filter((d) => d.state === "held").map((d) => d.id);
    expect(held).toHaveLength(1);
    // The cap was reached after this window last read the room: it showed no warning.
    expect(yield* refused(rooms.send(room.id, "@cy just you", nonce(), [C], []))).toBe(
      "replies_waiting",
    );
    let after = yield* rooms.detail(room.id);
    expect(after.messages).toHaveLength(1);
    expect(after.room).toMatchObject({ state: "paused", held: 1 });
    // Once the composer named the waiting replies, the send replaces them.
    yield* rooms.send(room.id, "@cy just you", nonce(), [C], held);
    after = yield* rooms.detail(room.id);
    expect(after.room).toMatchObject({ state: "running", held: 0 });
    expect(after.messages).toHaveLength(2);
  }).pipe(Effect.provide(db)),
);

it.effect(
  "holds one room member across restarts, cancels its turns and never broadcasts a held mention",
  () =>
    Effect.gen(function* () {
      const h = harness();
      const rooms = yield* h.make;
      const room = yield* rooms.create({ memberIds: [A, B, C], maxMessages: 2 });
      const other = yield* rooms.create({ memberIds: [A, B] });
      yield* rooms.send(other.id, "@ana elsewhere", nonce());
      yield* rooms.dispatchPending();
      const elsewhere = h.runFor(A);
      yield* rooms.send(room.id, "all", nonce());
      yield* rooms.dispatchPending();
      const cancelled = h.runFor(A);
      const answering = h.runFor(B);
      const hold = { action: "hold", botId: A, revision: 0 } as const;
      yield* rooms.control(room.id, hold);
      // Crash after fencing another queued turn, before saving its run id or interrupting it.
      const sql = yield* SqlClient.SqlClient;
      const pending = yield* rooms.send(other.id, "@ben queue this", nonce());
      yield* rooms.dispatchPending();
      const queued = h.runFor(B);
      h.finished(queued, "", { status: "queued" });
      yield* sql`UPDATE matter_bot_room_deliveries SET state='cancelling',run_id=NULL WHERE message_id=${pending.id}`;
      const after = yield* h.make;
      yield* after.dispatchPending();
      yield* after.dispatchPending();
      expect((yield* after.detail(room.id)).room).toMatchObject({
        controls: { revision: 1, heldBotIds: [A] },
        held: 1,
        inFlight: 1,
        used: 2,
      });
      expect(h.interrupts).toEqual([cancelled, queued]);
      expect(yield* refused(after.send(room.id, "all", nonce(), [A, B, C]))).toBe("conflict");
      expect(yield* refused(after.send(room.id, "@ana only", nonce(), [B, C]))).toBe("conflict");
      expect(yield* refused(after.post(room.id, A, "@ben hello"))).toBe("forbidden");
      yield* after.onRunFinished(h.finished(elsewhere, "other room"));
      expect((yield* after.detail(other.id)).messages.at(-1)?.text).toBe("other room");
      const held = yield* after.control(room.id, { ...hold, botId: C, revision: 1 });
      expect(held).toMatchObject({ state: "running", held: 0, used: 2 });
      yield* after.continue(room.id);
      yield* after.onRunFinished(h.finished(answering, "hi @ana"));
      expect((yield* after.detail(room.id)).messages.at(-1)?.recipients).toEqual([]);
      expect((yield* after.send(room.id, "anyone?", nonce(), [B])).recipients).toEqual([B]);
      yield* after.dispatchPending();
      yield* after.control(room.id, { action: "resume", botId: A, revision: 2 });
      expect(yield* refused(after.control(room.id, hold))).toBe("conflict");
      yield* after.onRunFinished(h.finished(cancelled, "late @ben"));
      yield* after.dispatchPending();
      expect(h.sends).toHaveLength(5);
      expect((yield* after.detail(room.id)).messages.map((m) => m.text)).toEqual([
        "all",
        "hi @ana",
        "anyone?",
      ]);
      expect((yield* after.send(room.id, "@ana now", nonce(), [A])).recipients).toEqual([A]);
      yield* after.dispatchPending();
      yield* after.control(room.id, { action: "resume", botId: C, revision: 3 });
      yield* after.send(room.id, "@cy fresh", nonce());
      yield* after.dispatchPending();
      expect(h.sends.at(-1)?.text).not.toContain("the user: all");
    }).pipe(Effect.provide(db)),
);

it.effect(
  "retries one failed delivery once, charging the cap and fencing both the old run and new handoffs",
  () =>
    Effect.gen(function* () {
      const h = harness();
      const rooms = yield* h.make;
      const room = yield* rooms.create({ memberIds: [A, B], maxMessages: 2 });
      const asked = yield* rooms.send(room.id, "please review", nonce());
      yield* rooms.dispatchPending();
      const first = h.runFor(A);
      yield* rooms.onRunFinished(h.finished(first, "", { status: "failed" }));
      const failed = (yield* rooms.detail(room.id)).deliveries.find((d) => d.botId === A)!;
      const retry = {
        action: "retry",
        revision: 0,
        deliveryId: failed.id,
        botId: A,
        confirm: true,
      } as const;
      expect(yield* refused(rooms.control(room.id, { ...retry, botId: B }))).toBe("conflict");
      yield* rooms.onRunFinished(h.finished(h.runFor(B), "looks good"));
      expect(yield* rooms.control(room.id, retry)).toMatchObject({
        state: "paused",
        used: 2,
        held: 1,
      });
      const after = yield* h.make;
      yield* after.control(room.id, retry);
      yield* after.dispatchPending();
      expect(h.sends).toHaveLength(2);
      expect(yield* refused(after.send(room.id, "new", nonce(), [A, B], []))).toBe(
        "replies_waiting",
      );
      yield* after.continue(room.id);
      yield* after.dispatchPending();
      const second = h.runFor(A);
      expect(second).not.toBe(first);
      expect(h.sends[2]?.text).toContain("please review");
      expect(h.sends[2]?.refuseWhileRequestPending).toEqual({ clearedRemoteTaskIds: [] });
      yield* after.onRunFinished(h.finished(first, "late"));
      yield* after.onRunFinished(h.finished(second, "reviewed @ben"));
      yield* after.control(room.id, retry);
      yield* after.dispatchPending();
      const detail = yield* after.detail(room.id);
      expect(h.sends).toHaveLength(3);
      expect(detail.messages.map((m) => m.text)).toEqual([
        "please review",
        "looks good",
        "reviewed @ben",
      ]);
      expect(detail.messages.at(-1)).toMatchObject({ parentId: asked.id, recipients: [] });
      expect(detail.room).toMatchObject({ used: 1, inFlight: 0 });
    }).pipe(Effect.provide(db)),
);

it.effect("refuses duplicate work if a provider has already continued a failed reply", () =>
  Effect.gen(function* () {
    const h = harness();
    const rooms = yield* h.make;
    const room = yield* rooms.create({ memberIds: [A, B] });
    yield* rooms.send(room.id, "@ana check", nonce());
    yield* rooms.dispatchPending();
    const failed = h.finished(h.runFor(A), "", { status: "failed" });
    yield* rooms.onRunFinished(failed);
    const [delivery] = (yield* rooms.detail(room.id)).deliveries;
    const retry = {
      action: "retry",
      botId: A,
      revision: 0,
      deliveryId: delivery!.id,
      confirm: true,
    } as const;
    const continued = h.finished("continued", "done", {
      threadId: failed.threadId,
      usageLimitContinuationOfRunId: failed.id,
    });
    expect(yield* refused(rooms.control(room.id, retry))).toBe("conflict");
    yield* rooms.onRunFinished(continued);
    expect(yield* refused(rooms.control(room.id, retry))).toBe("conflict");
    expect((yield* rooms.detail(room.id)).messages.at(-1)?.text).toBe("done");
    expect(h.sends).toHaveLength(1);
  }).pipe(Effect.provide(db)),
);

it.effect("a lost dispatch acknowledgement cannot start a second run, even after reconnect", () =>
  Effect.gen(function* () {
    const bots = [...roster];
    const h = harness(bots);
    const rooms = yield* h.make;
    const room = yield* rooms.create({ memberIds: [A, B] });
    yield* rooms.send(room.id, "@ana check", nonce());
    yield* rooms.dispatchPending();
    const [delivery] = (yield* rooms.detail(room.id)).deliveries;
    const retry = {
      action: "retry",
      botId: A,
      revision: 0,
      deliveryId: delivery!.id,
      confirm: true,
    } as const;
    const sql = yield* SqlClient.SqlClient;
    // The send committed but the post-send projection read failed.
    yield* sql`UPDATE matter_bot_room_deliveries SET state='failed',run_id=NULL WHERE id=${delivery!.id}`;
    const after = yield* h.make;
    expect(yield* refused(after.control(room.id, retry))).toBe("conflict");
    yield* after.onRunFinished(h.finished(h.runFor(A), "", { status: "failed" }));
    bots[0] = { ...bots[0]!, enabled: false };
    expect(yield* refused(after.control(room.id, retry))).toBe("conflict");
    bots[0] = roster[0]!;
    yield* after.control(room.id, { action: "hold", botId: A, revision: 0 });
    expect(yield* refused(after.control(room.id, { ...retry, revision: 1 }))).toBe("conflict");
    yield* after.control(room.id, { action: "resume", botId: A, revision: 1 });
    expect(yield* refused(after.control(room.id, retry))).toBe("conflict");
    yield* Effect.all(
      [
        after.control(room.id, { ...retry, revision: 2 }),
        after.control(room.id, { ...retry, revision: 2 }),
      ],
      { concurrency: 2 },
    );
    yield* after.dispatchPending();
    expect(h.sends).toHaveLength(2);
    const detail = yield* after.detail(room.id);
    expect(detail.room).toMatchObject({ used: 2, inFlight: 1 });
    expect(detail.deliveries[0]!.id).not.toBe(delivery!.id);
    expect(detail.deliveries[0]!.messageId).toBe(delivery!.messageId);
    yield* after.stop(room.id);
    expect(
      yield* refused(
        after.control(room.id, { ...retry, revision: 3, deliveryId: detail.deliveries[0]!.id }),
      ),
    ).toBe("conflict");
  }).pipe(Effect.provide(db)),
);

it.effect("looks up a lost send only in its original discussion and refuses a changed retry", () =>
  Effect.gen(function* () {
    const h = harness();
    const rooms = yield* h.make;
    const { id } = yield* rooms.create({ memberIds: [A, B] });
    const child = yield* rooms.createDiscussion(id, discussion("Review"));
    const key = nonce();
    const retry = { retryRevision: (yield* rooms.detail(child.id)).replyRevision };
    const original = yield* rooms.send(child.id, "Review draft", key, [A, B], [], retry);
    const after = yield* h.make;
    expect(yield* after.sendReceipt(child.id, key)).toBe(original.id);
    expect(yield* after.sendReceipt(id, key)).toBeNull();
    expect(yield* after.sendReceipt(child.id, nonce())).toBeNull();
    expect(yield* refused(after.send(child.id, "Different message", key, [B, A]))).toBe("conflict");
    expect(yield* refused(after.send(child.id, "Review draft", key, [A]))).toBe("conflict");
    expect((yield* after.send(child.id, "Review draft", key, [B, A], [], retry)).id).toBe(
      original.id,
    );
    expect(yield* refused(after.send(child.id, "Review draft", nonce(), [B, A], [], retry))).toBe(
      "conflict",
    );
    yield* after.dispatchPending();
    expect(h.sends).toHaveLength(2);
    expect((yield* after.detail(child.id)).messages).toHaveLength(1);
  }).pipe(Effect.provide(db)),
);

it.effect(
  "Stop and Continue cannot take over a later round, another discussion, or a replacement",
  () =>
    Effect.gen(function* () {
      const h = harness();
      const rooms = yield* h.make;
      const { id } = yield* rooms.create({ memberIds: [A, B], maxMessages: 1 });
      const child = yield* rooms.createDiscussion(id, discussion("Review"));
      yield* rooms.send(id, "Root", nonce());
      yield* rooms.send(child.id, "First", nonce());
      yield* rooms.dispatchPending();
      const revision = (yield* rooms.detail(child.id)).replyRevision;
      expect(revision).toMatch(/^[a-f0-9]{64}$/);
      expect((yield* rooms.detail(child.id, 1)).replyRevision).toBe(revision);
      expect(yield* refused(rooms.stop(id, revision))).toBe("conflict");
      yield* rooms.send(child.id, "Next", nonce());
      yield* rooms.dispatchPending();
      expect(yield* refused(rooms.stop(child.id, revision))).toBe("conflict");
      expect(yield* refused(rooms.continue(child.id, revision))).toBe("conflict");
      expect(h.interrupts).toEqual([]);
      const current = (yield* rooms.detail(child.id)).replyRevision;
      yield* rooms.continue(child.id, current);
      yield* rooms.dispatchPending();
      expect(yield* refused(rooms.stop(child.id, current))).toBe("conflict");
      const shown = (yield* rooms.detail(child.id)).replyRevision;
      yield* rooms.stop(child.id, shown);
      expect(
        yield* refused(
          rooms.send(child.id, "@ana lost", nonce(), [A], [], { retryRevision: shown }),
        ),
      ).toBe("conflict");
      expect((yield* rooms.detail(child.id)).room.state).toBe("stopped");
      const count = h.interrupts.length;
      expect(count).toBe(3);
      yield* rooms.send(child.id, "@ana Another round", nonce());
      yield* rooms.dispatchPending();
      expect(yield* refused(rooms.stop(child.id, shown))).toBe("conflict");
      expect(h.interrupts).toHaveLength(count);
      expect((yield* rooms.detail(child.id)).room.inFlight).toBe(1);
      expect((yield* rooms.detail(id)).room).toMatchObject({ inFlight: 1, held: 1 });
    }).pipe(Effect.provide(db)),
);

it.effect(
  "a cancelled question never rides along on the next turn of the member who was waiting",
  () =>
    Effect.gen(function* () {
      const h = harness();
      const rooms = yield* h.make;
      const { id } = yield* rooms.create({ memberIds: [A, B], maxMessages: 1 });
      yield* rooms.send(id, "discard this instruction", nonce());
      yield* rooms.dispatchPending();
      yield* rooms.stop(id);
      yield* rooms.send(id, "@ben fresh question", nonce());
      yield* rooms.dispatchPending();
      expect(h.sends.at(-1)?.text).toContain("@ben fresh question");
      expect(h.sends.at(-1)?.text).not.toContain("discard this instruction");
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
    // The user's Stop holds for a bot's own posts too, until the user writes again.
    const refused = yield* rooms.post(room.id, A, "noted @ben").pipe(Effect.flip);
    expect(refused).toMatchObject({ reason: "invalid_request" });
    expect((yield* rooms.detail(room.id)).messages).toHaveLength(1);
    yield* rooms.send(room.id, "@ben carry on", nonce());
    expect((yield* rooms.post(room.id, A, "noted @ben")).recipients).toEqual([B]);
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
        threadId: matterRoomThreadId(room.id, A),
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
    const missed = detail.deliveries.filter((d) => d.state === "failed");
    expect(missed.map((d) => [d.botId, d.messageId])).toEqual([[A, asked.id]]);
    expect(missed[0]!.threadId).toBe(matterRoomThreadId(room.id, A));
    expect(missed[0]!.runId).toBe(h.runFor(A));
    // Paging past the message leaves its outcome out with it.
    const later = yield* rooms.detail(room.id, detail.messages[0]!.seq);
    expect(later.deliveries).toEqual([]);
    const unrelated = yield* rooms.post(room.id, A, "From my other chat");
    expect(unrelated.parentId).toBe(detail.messages.at(-1)!.id);
    expect(
      (yield* rooms.detail(room.id)).deliveries.filter((d) => d.state === "failed"),
    ).toHaveLength(1);
    const posted = yield* rooms.post(
      room.id,
      A,
      "Sorry, late: it's the cache",
      h.finished(h.runFor(A), ""),
    );
    expect(posted.parentId).toBe(asked.id);
    detail = yield* rooms.detail(room.id);
    expect(detail.deliveries.filter((d) => d.state === "failed")).toEqual([]);
  }).pipe(Effect.provide(db)),
);

it.effect("a send is refused when it would reach other bots than the composer showed", () =>
  Effect.gen(function* () {
    const bots = [...roster];
    const h = harness(bots);
    const rooms = yield* h.make;
    const room = yield* rooms.create({ memberIds: [A, B, C] });
    // Ben was paused in another window: the composer here still names all three.
    bots[1] = { ...bots[1]!, enabled: false };
    expect(yield* refused(rooms.send(room.id, "status?", nonce(), [A, B, C]))).toBe("conflict");
    // "@ben" no longer matches a member, which would turn a private ask into a broadcast.
    expect(yield* refused(rooms.send(room.id, "@ben only you", nonce(), [B]))).toBe("conflict");
    expect((yield* rooms.detail(room.id)).messages).toEqual([]);
    const sent = yield* rooms.send(room.id, "status?", nonce(), [C, A]);
    expect(sent.recipients).toEqual([A, C]);
    yield* rooms.dispatchPending();
    // With every member paused or retired nobody would hear it, so nothing is saved.
    bots[0] = { ...bots[0]!, enabled: false };
    bots[2] = { ...bots[2]!, archivedAt: "2026-01-01T00:00:00.000Z" };
    expect(yield* refused(rooms.send(room.id, "anyone?", nonce()))).toBe("conflict");
    bots[2] = { ...bots[2]!, archivedAt: null, enabled: false };
    yield* rooms.onRunFinished(h.finished(h.runFor(C), "@ana late reply"));
    expect((yield* rooms.detail(room.id)).messages).toHaveLength(1);
  }).pipe(Effect.provide(db)),
);

it.effect("an archived room is listed apart, opens read-only and comes back with Restore", () =>
  Effect.gen(function* () {
    const h = harness();
    const rooms = yield* h.make;
    const room = yield* rooms.create({ memberIds: [A, B] });
    const other = yield* rooms.create({ memberIds: [B, C] });
    const asked = yield* rooms.send(room.id, "@ana first", nonce());
    yield* rooms.dispatchPending();
    yield* rooms.onRunFinished(h.finished(h.runFor(A), "", { status: "failed" }));
    yield* rooms.send(room.id, "both of you", nonce());
    yield* rooms.dispatchPending();
    // Replies are still owed, so archiving waits for the user's word, even on a stale window.
    expect(yield* refused(rooms.archive(room.id))).toBe("conflict");
    expect((yield* rooms.detail(room.id)).room).toMatchObject({ archivedAt: null, inFlight: 2 });
    yield* rooms.archive(room.id, true);
    // Archiving stops the work in flight, and only that.
    expect(h.interrupts).toHaveLength(2);
    expect((yield* rooms.list()).map((r) => r.id)).toEqual([other.id]);
    const archived = yield* rooms.listArchived();
    expect(archived.map((r) => r.id)).toEqual([room.id]);
    expect(archived[0]!.archivedAt).not.toBeNull();
    // Its page still reads the transcript; every write and the bots' own tools refuse it.
    const detail = yield* rooms.detail(room.id);
    expect(detail.room).toMatchObject({ state: "stopped", inFlight: 0 });
    expect(detail.messages.map((m) => m.text)).toEqual(["@ana first", "both of you"]);
    // The answer Ana missed before the archive stays on its message.
    expect(detail.deliveries.map((d) => [d.messageId, d.state])).toEqual([[asked.id, "failed"]]);
    expect(
      yield* Effect.all([
        refused(rooms.send(room.id, "anyone?", nonce())),
        refused(rooms.continue(room.id)),
        refused(rooms.stop(room.id)),
        refused(rooms.update(room.id, { title: "Renamed" })),
        refused(rooms.post(room.id, A, "late")),
        refused(rooms.read(room.id, 0, 10)),
      ]),
    ).toEqual(Array.from({ length: 6 }, () => "not_found"));
    expect((yield* rooms.roomsFor(A)).map((r) => r.id)).toEqual([]);

    const restored = yield* rooms.unarchive(room.id);
    expect(restored).toMatchObject({
      id: room.id,
      archivedAt: null,
      state: "running",
      inFlight: 0,
    });
    expect(yield* rooms.listArchived()).toEqual([]);
    expect((yield* rooms.list()).map((r) => r.id).toSorted()).toEqual(
      [room.id, other.id].toSorted(),
    );
    // An answer that lands after the archive is still dropped.
    yield* rooms.onRunFinished(h.finished(h.runFor(B), "late answer"));
    expect((yield* rooms.detail(room.id)).messages).toHaveLength(2);
    // Restoring a room that is open changes nothing: a stopped room stays stopped.
    yield* rooms.stop(room.id);
    expect(yield* rooms.unarchive(room.id)).toMatchObject({ archivedAt: null, state: "stopped" });
    const sent = yield* rooms.send(room.id, "@ana back to it", nonce());
    expect(sent.recipients).toEqual([A]);
    expect((yield* rooms.detail(room.id)).room.state).toBe("running");
    const missing = yield* rooms.unarchive(C).pipe(Effect.flip);
    expect(missing.reason).toBe("not_found");
  }).pipe(Effect.provide(db)),
);
