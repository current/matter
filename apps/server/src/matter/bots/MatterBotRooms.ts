// oxlint-disable effecttsgo/node-builtin-import -- Derive a stable, bounded revision from the set of outstanding deliveries.
import { stripNoResponseReply } from "./turns/silentReply.ts";
import * as NodeCrypto from "node:crypto";
import { randomUuidV4 } from "@t3tools/provider-core/server/randomUuid";
import { CommandId, MessageId, RunId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { ChatFileAttachment } from "@t3tools/contracts/chatAttachment";
import {
  MATTER_BOT_ROOM_DEFAULT_MAX_MESSAGES,
  MATTER_BOT_ROOM_DEFAULT_MAX_ROUNDS,
  matterBotRoomDefault,
  matterBotRoomMentions,
  matterRoomThreadBinding,
  matterRoomThreadId,
  MatterBotRoomAttachments,
  type MatterBotDiscussionCreateRequest,
  type MatterBotRoom,
  type MatterBotRoomContextRequest,
  type MatterBotRoomControlRequest,
  type MatterBotRoomCreateRequest,
  type MatterBotRoomDelivery,
  type MatterBotRoomDetail,
  type MatterBotRoomGoalRequest,
  type MatterBotRoomMessage,
  type MatterBotRoomState,
  type MatterBotRoomUpdateRequest,
} from "@t3tools/contracts/matterBotRooms";
import { matterBotMainThreadId, type MatterBot } from "@t3tools/contracts/matterNativeBots";
import {
  isMatterBotDirectChat,
  isMatterRoomThread,
  type OrchestrationV2Run,
} from "@t3tools/contracts/orchestrationV2";
import * as KeyedLock from "@t3tools/shared/KeyedLock";
import * as DateTime from "effect/DateTime";
import * as Schema from "effect/Schema";
import * as Effect from "effect/Effect";
import * as Schedule from "effect/Schedule";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";
import * as SqlClient from "effect/sql/SqlClient";
import { parseThreadSegmentFromAttachmentId } from "../../attachmentStore.ts";
import {
  attachmentIsPendingUpload,
  claimPendingAttachments,
  releaseClaimedAttachments,
} from "../../orchestration-v2/AttachmentClaims.ts";
import { discussionTools } from "../../orchestration-v2/BotProviderToolPolicy.ts";
import * as EventSink from "../../orchestration-v2/EventSink.ts";
import { MatterRoomDelivery } from "../../orchestration-v2/Orchestrator.ts";
import * as Threads from "../../orchestration-v2/ThreadManagementService.ts";
import { MatterBotError } from "./MatterBotStore.ts";
import { messageReactions, type ReactionChange } from "./matterBotReactions.ts";
import { roomGoals } from "./matterRoomGoals.ts";
import { verifyRoomFileTurn, type RoomFileProof } from "./matterRoomFileTurn.ts";
import {
  deliveryText,
  isPass,
  recipientsFor,
  roomDeliveryWindow,
  withinCaps,
} from "./matterBotRoomLogic.ts";

/** What rooms need from MatterBotService; passed in to keep one coordinator per service. */
export interface RoomBots {
  readonly all: Effect.Effect<readonly MatterBot[], MatterBotError>;
  readonly ensureRoomThread: (
    id: string,
    roomId: string,
    title: string,
  ) => Effect.Effect<ThreadId, MatterBotError>;
  readonly ensureMainThread: (id: string) => Effect.Effect<ThreadId, MatterBotError>;
}

interface RoomFileTarget {
  readonly roomId: string;
  readonly messageSeq: number;
  readonly proof: RoomFileProof;
}

interface RoomRow {
  readonly root_id: string;
  readonly room_title: string;
  readonly root_archived_at: string | null;
  readonly linked: number;
  readonly open_discussions: number;
  readonly id: string;
  readonly title: string;
  readonly member_ids: string;
  readonly responder: string | null;
  readonly held_bot_ids: string | null;
  readonly revision: number | null;
  readonly state: MatterBotRoomState;
  readonly max_messages: number;
  readonly max_rounds: number;
  readonly used: number;
  readonly round_base: number;
  readonly created_at: string;
  readonly archived_at: string | null;
}
interface RoomViewRow extends RoomRow {
  readonly read_seq: number | null;
  readonly unread_count: number;
  readonly first_unread: number | null;
  readonly in_flight: number;
  readonly held: number;
  readonly last_seq: number | null;
  readonly last_at: string | null;
  readonly last_text: string | null;
}
interface MessageRow {
  readonly id: string;
  readonly room_id: string;
  readonly seq: number;
  readonly speaker: string;
  readonly text: string;
  readonly parent_id: string | null;
  readonly files?: string | null;
  readonly goal_coordinator_id?: string | null;
  readonly expected_revision?: string | null;
  readonly depth: number;
  readonly recipients: string;
  readonly created_at: string;
}
interface DeliveryRow {
  readonly goal?: number;
  readonly id: string;
  readonly room_id: string;
  readonly message_id: string;
  readonly bot_id: string;
  readonly state: MatterBotRoomDelivery["state"];
  readonly thread_id: string | null;
  readonly run_id: string | null;
  readonly created_at: string;
}

/** Commands and message ids of room deliveries; a run's user message names its delivery. */
const ROOM_COMMAND_PREFIX = "matter-room:";
const UNSETTLED = ["pending", "held", "dispatched"] as const;
const MAX_TEXT = 32000;

const isBotError = Schema.is(MatterBotError);
const encodeIds = (ids: readonly string[]) => JSON.stringify(ids);
const storage = (cause: unknown) => new MatterBotError({ reason: "storage", cause });
const threadError = (cause: unknown) => new MatterBotError({ reason: "thread", cause });
const parseIds = (json: string): string[] => {
  try {
    const value: unknown = JSON.parse(json);
    return Array.isArray(value) ? value.filter((v): v is string => typeof v === "string") : [];
  } catch {
    return [];
  }
};
const roomFilesJson = Schema.fromJsonString(MatterBotRoomAttachments);
const decodeRoomFiles = Schema.decodeUnknownSync(roomFilesJson);
const encodeRoomFiles = Schema.encodeSync(roomFilesJson);
const parseRoomFiles = Schema.decodeUnknownEffect(MatterBotRoomAttachments);
const toMessage = (row: MessageRow): MatterBotRoomMessage => ({
  id: row.id,
  roomId: row.room_id,
  seq: row.seq,
  speaker: row.speaker,
  text: row.text,
  parentId: row.parent_id,
  ...(row.goal_coordinator_id ? { goalCoordinatorId: row.goal_coordinator_id } : {}),
  ...(row.files ? { attachments: decodeRoomFiles(row.files) } : {}),
  recipients: parseIds(row.recipients),
  createdAt: row.created_at,
});
function sameSubmission(
  row: MessageRow,
  text: string,
  replyTo: string | null,
  files: MatterBotRoomAttachments,
  expected: readonly string[] | undefined,
) {
  const original = toMessage(row);
  return (
    original.text === text &&
    original.parentId === replyTo &&
    (!expected ||
      (expected.length === original.recipients.length &&
        original.recipients.every((id) => expected.includes(id)))) &&
    (original.attachments?.length ?? 0) === files.length &&
    files.every((file, index) => {
      const old = original.attachments?.[index];
      return (
        old?.type === file.type &&
        old.sizeBytes === file.sizeBytes &&
        old.mimeType === file.mimeType.toLowerCase() &&
        old.name === file.name
      );
    })
  );
}

const toDelivery = (row: DeliveryRow): MatterBotRoomDelivery => ({
  id: row.id,
  messageId: row.message_id,
  ...(row.goal ? { goal: true } : {}),
  botId: row.bot_id,
  state: row.state,
  threadId: row.thread_id,
  runId: row.run_id,
});
// A pending delivery can start while the command travels. It is still the same work.
// A held delivery that was released, a replacement, and a later round are different work.
function replyRevision(
  room: Pick<MatterBotRoom, "id" | "lastSeq" | "state" | "controls">,
  deliveries: readonly Pick<DeliveryRow, "id" | "state">[],
) {
  const active = deliveries.flatMap(({ id, state }) =>
    state === "held" ? ["held:" + id] : state === "pending" || state === "dispatched" ? [id] : [],
  );
  return NodeCrypto.createHash("sha256")
    .update(
      JSON.stringify([room.id, room.lastSeq, room.state, room.controls?.revision, active.sort()]),
    )
    .digest("hex");
}

const runLineage = (run: OrchestrationV2Run) =>
  [
    run.id,
    run.restartContinuationOfRunId,
    run.manualContinuationOfRunId,
    run.usageLimitContinuationOfRunId,
  ].filter((id): id is RunId => id !== undefined);
const controlsOf = (row: RoomRow) => ({
  heldBotIds: parseIds(row.held_bot_ids ?? "[]"),
  revision: row.revision ?? 0,
});
const toRoom = (row: RoomViewRow): MatterBotRoom => ({
  id: row.id,
  title: row.title,
  memberIds: parseIds(row.member_ids),
  discussion: {
    rootId: row.root_id,
    roomTitle: row.room_title,
    linked: !!row.linked,
    hasOpenDiscussions: !!row.open_discussions,
  },
  defaultResponder: matterBotRoomDefault(row.responder ?? undefined, parseIds(row.member_ids)),
  controls: controlsOf(row),
  state: row.state,
  maxMessages: row.max_messages,
  maxRounds: row.max_rounds,
  used: row.used,
  inFlight: row.in_flight,
  held: row.held,
  lastSeq: row.last_seq ?? 0,
  ...(row.read_seq !== null
    ? {
        read: {
          throughSeq: row.read_seq,
          unreadCount: row.unread_count,
          firstUnreadSeq: row.first_unread,
        },
      }
    : {}),
  lastMessageAt: row.last_at,
  lastMessagePreview: row.last_text === null ? null : row.last_text.slice(0, 160),
  createdAt: row.created_at,
  archivedAt: row.archived_at,
});

export const makeRooms = Effect.fn("MatterBotRooms.make")(function* (bots: RoomBots) {
  const sql = yield* SqlClient.SqlClient;
  const threads = yield* Threads.ThreadManagementService;
  const goals = roomGoals(sql);
  const messageFields = sql`SELECT m.*, f.files, g.bot_id AS goal_coordinator_id,g.expected_revision
    FROM matter_bot_room_messages m LEFT JOIN matter_bot_room_files f ON f.message_id=m.id
    LEFT JOIN matter_bot_room_goal_turns g ON g.message_id=m.id AND g.coordinator=1`;
  // Room decisions are serialized; sends to bot threads happen outside the lock and are fenced.
  const lock = yield* Semaphore.make(1);
  const attempts = yield* KeyedLock.make<string>();
  const now = DateTime.now.pipe(Effect.map(DateTime.formatIso));
  const tx = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
    sql.withTransaction(effect).pipe(Effect.mapError((e) => (isBotError(e) ? e : storage(e))));

  // All send, replay and read paths use the same policy. A missing root must never fall back to a child.
  const columns = sql`r.id,r.title,r.state,r.used,r.round_base,r.created_at,r.archived_at,
    root.id AS root_id,root.title AS room_title,root.archived_at AS root_archived_at,
    root.member_ids,root.max_messages,root.max_rounds,c.held_bot_ids,c.revision,p.responder,
    EXISTS(SELECT 1 FROM matter_bot_room_discussions s WHERE s.root_id=root.id) AS linked,
    EXISTS(SELECT 1 FROM matter_bot_room_discussions s JOIN matter_bot_rooms child ON child.id=s.room_id
      WHERE s.root_id=root.id AND child.archived_at IS NULL) AS open_discussions`;
  const source = sql`FROM matter_bot_rooms r
    LEFT JOIN matter_bot_room_discussions l ON l.room_id=r.id
    JOIN matter_bot_rooms root ON root.id=COALESCE(l.root_id,r.id)
      AND NOT EXISTS(SELECT 1 FROM matter_bot_room_discussions up WHERE up.room_id=root.id)
      AND (root.archived_at IS NULL OR r.archived_at IS NOT NULL)
    LEFT JOIN matter_bot_room_controls c ON c.room_id=root.id
    LEFT JOIN matter_bot_room_routing p ON p.room_id=root.id`;

  /** Open rooms, or the archived ones; with an id, that room either way. */
  const viewRows = (id?: string, archived = false, viewer?: string) =>
    sql<RoomViewRow>`SELECT ${columns},
      CASE WHEN ${viewer ?? null} IS NOT NULL THEN COALESCE(v.seq,0) END AS read_seq,
      CASE WHEN ${viewer ?? null} IS NOT NULL THEN
        (SELECT COUNT(*) FROM matter_bot_room_messages m WHERE m.room_id=r.id AND m.seq>COALESCE(v.seq,0) AND m.speaker!='user') ELSE 0 END AS unread_count,
      CASE WHEN ${viewer ?? null} IS NOT NULL THEN
        (SELECT MIN(seq) FROM matter_bot_room_messages m WHERE m.room_id=r.id AND m.seq>COALESCE(v.seq,0) AND m.speaker!='user') END AS first_unread,
      (SELECT COUNT(*) FROM matter_bot_room_deliveries d WHERE d.room_id=r.id AND d.state IN ('pending','dispatched')) AS in_flight,
      (SELECT COUNT(*) FROM matter_bot_room_deliveries d WHERE d.room_id=r.id AND d.state='held') AS held,
      (SELECT MAX(seq) FROM matter_bot_room_messages m WHERE m.room_id=r.id) AS last_seq,
      (SELECT created_at FROM matter_bot_room_messages m WHERE m.room_id=r.id ORDER BY seq DESC LIMIT 1) AS last_at,
      (SELECT text FROM matter_bot_room_messages m WHERE m.room_id=r.id ORDER BY seq DESC LIMIT 1) AS last_text
      ${source}
      LEFT JOIN matter_bot_room_readers v ON v.room_id=r.id AND v.viewer=${viewer ?? null}
      WHERE ${id !== undefined ? sql`r.id=${id}` : archived ? sql`r.archived_at IS NOT NULL` : sql`r.archived_at IS NULL`}`;
  /** An archived room is found only where it may be read: its page, which offers Restore. */
  const view = (id: string, archived = false, viewer?: string) =>
    viewRows(id, archived, viewer).pipe(
      Effect.mapError(storage),
      Effect.flatMap(([row]) =>
        row && (archived || row.archived_at === null)
          ? Effect.succeed(toRoom(row))
          : Effect.fail(new MatterBotError({ reason: "not_found" })),
      ),
    );
  const roomRow = Effect.fn(function* (id: string, archived = false) {
    const [row] = yield* sql<RoomRow>`SELECT ${columns} ${source} WHERE r.id=${id}`;
    if (!row || (!archived && row.archived_at))
      return yield* new MatterBotError({ reason: "not_found" });
    return row;
  });
  const saveResponder = Effect.fn(function* (
    id: string,
    responder: string,
    ids: readonly string[],
  ) {
    if (matterBotRoomDefault(responder, ids) !== responder)
      return yield* new MatterBotError({ reason: "invalid_request" });
    yield* sql`INSERT INTO matter_bot_room_routing(room_id,responder) VALUES(${id},${responder})
      ON CONFLICT(room_id) DO UPDATE SET responder=excluded.responder`;
  });
  const saveControls = (id: string, heldBotIds: readonly string[]) =>
    sql`INSERT INTO matter_bot_room_controls(room_id,revision,held_bot_ids)
      VALUES (${id},1,${encodeIds(heldBotIds)})
      ON CONFLICT(room_id) DO UPDATE SET revision=revision+1, held_bot_ids=excluded.held_bot_ids`;

  /** Held handles stay known for routing, even when their bot is also paused globally. */
  const membersOf = Effect.fn(function* (room: RoomRow) {
    const { heldBotIds } = controlsOf(room);
    const all = yield* bots.all;
    return parseIds(room.member_ids).flatMap((id) => {
      const bot = all.find(
        (b) => b.id === id && !b.archivedAt && (b.enabled || heldBotIds.includes(id)),
      );
      return bot ? [bot] : [];
    });
  });
  const validMembers = Effect.fn(function* (ids: readonly string[]) {
    const unique = [...new Set(ids)];
    const all = yield* bots.all;
    if (
      unique.length !== ids.length ||
      unique.some((id) => !all.some((b) => b.id === id && !b.archivedAt))
    )
      return yield* new MatterBotError({ reason: "invalid_request" });
    return unique.map((id) => all.find((b) => b.id === id)!);
  });

  const insertMessage = Effect.fn(function* (input: {
    roomId: string;
    speaker: string;
    text: string;
    parentId: string | null;
    depth: number;
    recipients: readonly string[];
    source: string;
  }) {
    const id = yield* randomUuidV4;
    const at = yield* now;
    const text = input.text.slice(0, MAX_TEXT);
    const [row] = yield* sql<MessageRow>`INSERT INTO matter_bot_room_messages
      (id,room_id,seq,speaker,text,parent_id,depth,recipients,source,created_at)
      SELECT ${id},${input.roomId},COALESCE(MAX(seq),0)+1,${input.speaker},${text},${input.parentId},${input.depth},${encodeIds(input.recipients)},${input.source},${at}
      FROM matter_bot_room_messages WHERE room_id=${input.roomId}
      ON CONFLICT(source) DO NOTHING RETURNING *`;
    return row ?? null;
  });
  /** Records each recipient before anything is sent: pending within the caps, held past them. */
  const plan = Effect.fn(function* (room: RoomRow, message: MessageRow, recipients: string[]) {
    let used = room.used;
    let held = false;
    const at = yield* now;
    for (const botId of recipients) {
      const ok = withinCaps(
        {
          used,
          roundBase: room.round_base,
          maxMessages: room.max_messages,
          maxRounds: room.max_rounds,
        },
        message.depth,
      );
      if (ok) used++;
      else held = true;
      yield* sql`INSERT INTO matter_bot_room_deliveries(id,room_id,message_id,bot_id,state,created_at)
        VALUES (${yield* randomUuidV4},${room.id},${message.id},${botId},${ok ? "pending" : "held"},${at})
        ON CONFLICT(message_id,bot_id) DO NOTHING`;
    }
    yield* sql`UPDATE matter_bot_rooms SET used=${used}, state=CASE WHEN ${held ? 1 : 0}=1 THEN 'paused' ELSE state END WHERE id=${room.id}`;
  });

  const interrupt = Effect.fn("MatterBotRooms.interrupt")(function* (
    row: Pick<DeliveryRow, "id" | "thread_id" | "run_id">,
  ) {
    if (!row.thread_id) return;
    const threadId = ThreadId.make(row.thread_id);
    const shell = yield* threads.getThreadShell(threadId);
    if (!shell) return;
    // On restart a queued run may have committed before its id was saved in the room.
    const runId =
      row.run_id ??
      (yield* threads.getThreadRecords(threadId, ["runs"], {
        runForMessageId: MessageId.make(`${ROOM_COMMAND_PREFIX}${row.id}`),
      })).runs.find((run) => run.userMessageId === `${ROOM_COMMAND_PREFIX}${row.id}`)?.id;
    if (!runId) return;
    yield* threads.interruptThread({
      projectId: shell.projectId,
      threadId,
      runId: RunId.make(runId),
      commandId: CommandId.make(`matter-room-stop:${row.id}`),
      followRestart: true,
      reason: "The room delivery was cancelled.",
    });
  });

  // "cancelling" is private to the outbox. It fences late replies before interrupting and
  // survives a crash between the two. An in-progress send records its run before we look it up.
  const finishStops = Effect.fn("MatterBotRooms.finishStops")(function* (
    roomId?: string,
    includeDiscussions = false,
  ) {
    const rows = yield* sql<{ id: string }>`SELECT id FROM matter_bot_room_deliveries
      WHERE state='cancelling' AND (${roomId ?? null} IS NULL OR room_id=${roomId ?? null}
        OR (${includeDiscussions ? 1 : 0}=1 AND room_id IN (
          SELECT room_id FROM matter_bot_room_discussions WHERE root_id=${roomId ?? null}
        )))`.pipe(Effect.mapError(storage));
    for (const { id } of rows) {
      yield* attempts
        .withLock(
          id,
          Effect.gen(function* () {
            const [row] = yield* sql<
              Pick<DeliveryRow, "id" | "thread_id" | "run_id">
            >`SELECT id,thread_id,run_id
          FROM matter_bot_room_deliveries WHERE id=${id} AND state='cancelling'`;
            if (!row) return;
            yield* interrupt(row);
            yield* sql`UPDATE matter_bot_room_deliveries SET state='cancelled' WHERE id=${id} AND state='cancelling'`;
          }),
        )
        .pipe(Effect.ignoreCause({ log: true }));
    }
  });

  const cancelMembers = Effect.fn(function* (id: string, botIds: readonly string[]) {
    if (!botIds.length) return;
    yield* sql`UPDATE matter_bot_room_deliveries
      SET state=CASE WHEN thread_id IS NULL THEN 'cancelled' ELSE 'cancelling' END
      WHERE room_id=${id} AND bot_id IN ${sql.in(botIds)} AND state IN ('pending','held','dispatched','interrupted')`;
    yield* sql`UPDATE matter_bot_rooms SET state='running' WHERE id=${id} AND state='paused'
      AND NOT EXISTS (SELECT 1 FROM matter_bot_room_deliveries WHERE room_id=${id} AND state='held')`;
    // A cancelled, never-sent ask must not hitch a ride on the first turn after Resume.
    for (const botId of botIds) {
      yield* sql`INSERT INTO matter_bot_room_seen(room_id,bot_id,seq)
        SELECT ${id},${botId},COALESCE(MAX(seq),0) FROM matter_bot_room_messages WHERE room_id=${id}
        ON CONFLICT(room_id,bot_id) DO UPDATE SET seq=MAX(seq,excluded.seq)`;
    }
  });

  const isRetry = Effect.fn(function* (id: string) {
    const [retry] = yield* sql`SELECT 1 FROM matter_bot_room_retries WHERE replacement_id=${id}`;
    return Boolean(retry);
  });

  const sendDelivery = Effect.fn("MatterBotRooms.sendDelivery")(function* (delivery: DeliveryRow) {
    const room = yield* roomRow(delivery.room_id);
    const [message] =
      yield* sql<MessageRow>`${messageFields} WHERE m.id=${delivery.message_id} AND m.room_id=${room.id}`;
    const members = yield* membersOf(room);
    const bot = members.find((m) => m.id === delivery.bot_id);
    if (!message || !bot || controlsOf(room).heldBotIds.includes(bot.id))
      return yield* new MatterBotError({ reason: "not_found" });
    const title = room.root_id === room.id ? room.title : `${room.room_title} · ${room.title}`;
    const commandId = CommandId.make(`${ROOM_COMMAND_PREFIX}${delivery.id}`);
    const mainId = matterBotMainThreadId(bot.id);
    const dedicatedId = matterRoomThreadId(room.id, bot.id);
    if (
      delivery.thread_id !== null &&
      delivery.thread_id !== mainId &&
      delivery.thread_id !== dedicatedId
    )
      return yield* new MatterBotError({ reason: "conflict" });
    // A previous host may have committed a Main send just before losing its acknowledgement.
    const legacy = delivery.thread_id === mainId && (yield* threads.hasAcceptedReceipt(commandId));
    const threadId = legacy
      ? yield* bots.ensureMainThread(bot.id)
      : yield* bots.ensureRoomThread(bot.id, room.id, title);
    const shell = yield* threads.getThreadShell(threadId).pipe(Effect.mapError(threadError));
    if (
      !shell ||
      shell.id !== threadId ||
      shell.handoff?.state === "departing" ||
      (bot.projectId != null && shell.projectId !== bot.projectId) ||
      (legacy
        ? threadId !== mainId || !isMatterBotDirectChat(shell, mainId)
        : !isMatterRoomThread(shell, room.id, bot.id))
    )
      return yield* new MatterBotError({ reason: "thread" });
    const [seen] = yield* sql<{
      seq: number;
    }>`SELECT seq FROM matter_bot_room_seen WHERE room_id=${room.id} AND bot_id=${bot.id}`;
    const retry = yield* isRetry(delivery.id);
    // A retry brings the original ask and its ancestors, never an unrelated unsent backlog.
    const since = retry || message.goal_coordinator_id ? message.seq - 1 : (seen?.seq ?? 0);
    // Only what this bot was sent, and the threads under it: never a turn addressed to others.
    // What came since its last turn and the messages those answer decide that, so the read
    // stays that small however long the room has run.
    const routed = yield* sql<
      Pick<MessageRow, "id" | "seq" | "speaker" | "parent_id" | "recipients">
    >`WITH RECURSIVE needed(id) AS (
        SELECT id FROM matter_bot_room_messages
          WHERE room_id=${room.id} AND seq>${since} AND seq<=${message.seq}
        UNION
        SELECT m.parent_id FROM matter_bot_room_messages m JOIN needed ON m.id=needed.id
          WHERE m.room_id=${room.id} AND m.parent_id IS NOT NULL AND m.speaker != 'user'
      )
      SELECT id,seq,speaker,parent_id,recipients FROM matter_bot_room_messages AS m
      WHERE m.room_id=${room.id} AND id IN (SELECT id FROM needed) AND NOT EXISTS (
        SELECT 1 FROM matter_bot_room_deliveries d
        WHERE d.message_id=m.id AND d.bot_id=${bot.id} AND d.state IN ('cancelled','cancelling')
      ) ORDER BY seq`;
    const missed = roomDeliveryWindow(
      bot.id,
      routed.map((row) => ({
        id: row.id,
        seq: row.seq,
        speaker: row.speaker,
        // A user quote carries only the selected excerpt. It doesn't forward the earlier thread.
        parentId: row.speaker === "user" ? null : row.parent_id,
        recipients: parseIds(row.recipients),
      })),
      since,
    ).map((row) => row.id);
    // A delivery sent after a later one still carries its own message.
    const ids = missed.includes(message.id) ? missed : [...missed, message.id];
    const window = yield* sql<
      MessageRow & {
        reply_seq: number | null;
        reply_text: string | null;
        reply_speaker: string | null;
      }
    >`
      SELECT m.*, q.seq AS reply_seq, substr(q.text,1,801) AS reply_text, q.speaker AS reply_speaker
      FROM matter_bot_room_messages m
      LEFT JOIN matter_bot_room_messages q ON m.speaker='user' AND q.id=m.parent_id AND q.room_id=m.room_id
      WHERE m.room_id=${room.id} AND m.id IN ${sql.in(ids.slice(-30))} ORDER BY m.seq`;
    const coordinator = message.goal_coordinator_id;
    const contributions =
      coordinator === bot.id ? yield* goals.contributions(room.id, message.id) : [];
    if (
      coordinator &&
      (legacy ||
        !parseIds(message.recipients).includes(bot.id) ||
        (coordinator === bot.id &&
          contributions.length + 1 !== parseIds(message.recipients).length))
    )
      return yield* new MatterBotError({ reason: "conflict" });
    const all = yield* bots.all;
    const current = all.find((item) => item.id === bot.id && item.enabled && !item.archivedAt);
    if (
      !current ||
      current.mainThreadId !== mainId ||
      (current.projectId !== null && current.projectId !== shell.projectId)
    )
      return yield* new MatterBotError({ reason: "conflict" });
    // A hold or Stop may have cancelled this row while the thread was opening.
    const [pending] = yield* sql<{ id: string }>`UPDATE matter_bot_room_deliveries
      SET thread_id=${threadId} WHERE id=${delivery.id} AND state='pending' AND thread_id IS ${delivery.thread_id} RETURNING id`;
    if (!pending) return;
    const mentions = matterBotRoomMentions(message.text, [current]);
    const groupReplyOptional = !coordinator && !mentions.ids.includes(current.id) && !mentions.all;
    const canReadRoom = discussionTools(current).includes("matter_room_read");
    const sent = yield* threads
      .sendToThread({
        threadId,
        projectId: shell.projectId,
        modelSelection: {
          instanceId: current.providerInstanceId,
          model: current.model,
          options: current.options,
        },
        commandId,
        messageId: MessageId.make(commandId),
        groupReplyOptional,
        text: deliveryText({
          optional: groupReplyOptional,
          roomId: room.id,
          title,
          self: current,
          members: parseIds(room.member_ids).flatMap((id) => all.filter((b) => b.id === id)),
          ...(coordinator
            ? { goal: coordinator === bot.id ? ("coordinator" as const) : ("contributor" as const) }
            : {}),
          messages: coordinator
            ? [
                ...contributions.map((c) => ({
                  ...c,
                  text: c.text.length > 2000 ? c.text.slice(0, 1999) + "…" : c.text,
                })),
                message,
              ]
            : window.map((item) => ({
                ...item,
                ...(item.reply_seq !== null && item.reply_speaker && item.reply_text
                  ? {
                      quote: {
                        seq: item.reply_seq,
                        speaker: item.reply_speaker,
                        text: item.reply_text,
                      },
                    }
                  : {}),
              })),
          omitted: ids.length - window.length,
        }).replace(
          /^(<matter_room [^\n]*\nMembers: [^\n]*\n\d+ earlier messages? omitted); matter_room_read has them\./,
          canReadRoom ? "$&" : "$1.",
        ),
        // A bot can return a file to the room reader. Mentions forward the caption only.
        attachments:
          message.speaker === "user" && message.files ? decodeRoomFiles(message.files) : [],
        mode: "queue",
        ...(retry ? { refuseWhileRequestPending: { clearedRemoteTaskIds: [] } } : {}),
        createdBy: "system",
        creationSource: "server",
      })
      .pipe(
        Effect.provideService(MatterRoomDelivery, { threadId, commandId }),
        Effect.mapError(threadError),
      );
    if (sent.run.threadId !== threadId) return yield* new MatterBotError({ reason: "conflict" });
    yield* tx(
      Effect.gen(function* () {
        yield* sql`UPDATE matter_bot_room_deliveries
          SET state=CASE WHEN state='pending' THEN 'dispatched' ELSE state END,
              thread_id=${threadId}, run_id=${sent.run.id}
          WHERE id=${delivery.id} AND state IN ('pending','cancelling')`;
        yield* sql`INSERT INTO matter_bot_room_seen(room_id,bot_id,seq) VALUES (${room.id},${bot.id},${message.seq})
          ON CONFLICT(room_id,bot_id) DO UPDATE SET seq=MAX(seq,excluded.seq)`;
      }),
    );
  });
  /** Sends every recorded, unsent delivery. A replay reuses the command id, so it starts no second turn. */
  const dispatchPending = Effect.fn("MatterBotRooms.dispatchPending")(function* (
    roomId?: string,
    retryOf?: string,
  ) {
    if (roomId === undefined) yield* finishStops();
    const pending = yield* sql<DeliveryRow>`SELECT * FROM matter_bot_room_deliveries
      WHERE state='pending' AND (${roomId ?? null} IS NULL OR room_id=${roomId ?? null})
      AND (${retryOf ?? null} IS NULL OR id=(SELECT replacement_id FROM matter_bot_room_retries WHERE delivery_id=${retryOf ?? null}))
      ORDER BY created_at, id`.pipe(Effect.mapError(storage));
    for (const delivery of pending) {
      yield* attempts.withLock(
        delivery.id,
        sendDelivery(delivery).pipe(
          Effect.catch((error) =>
            Effect.logWarning("Matter room delivery failed", {
              delivery: delivery.id,
              reason: isBotError(error) ? error.reason : String(error),
            }).pipe(
              Effect.andThen(
                sql`UPDATE matter_bot_room_deliveries SET state='failed' WHERE id=${delivery.id} AND state='pending'`,
              ),
              Effect.ignore,
            ),
          ),
        ),
      );
    }
  });
  const dispatchLater = (roomId: string, retryOf?: string) =>
    dispatchPending(roomId, retryOf).pipe(
      Effect.ignoreCause({ log: true }),
      Effect.forkDetach,
      Effect.asVoid,
    );

  const list = Effect.fn("MatterBotRooms.list")(function* (viewer?: string) {
    const rows = yield* viewRows(undefined, false, viewer).pipe(Effect.mapError(storage));
    return rows
      .map(toRoom)
      .sort((a, b) =>
        (b.lastMessageAt ?? b.createdAt).localeCompare(a.lastMessageAt ?? a.createdAt),
      );
  });
  const listArchived = Effect.fn("MatterBotRooms.listArchived")(function* () {
    const rows = yield* viewRows(undefined, true).pipe(Effect.mapError(storage));
    return rows.map(toRoom).sort((a, b) => (b.archivedAt ?? "").localeCompare(a.archivedAt ?? ""));
  });
  /** An archived room still opens, read-only: every write goes through `roomRow`, which refuses it. */
  const detail = Effect.fn("MatterBotRooms.detail")(function* (
    id: string,
    after = 0,
    viewer?: string,
  ) {
    const room = yield* view(id, true, viewer);
    const messages = yield* sql<MessageRow>`${messageFields}
      WHERE m.room_id=${id} AND m.seq>${after} ORDER BY m.seq`.pipe(Effect.mapError(storage));
    const deliveries = yield* sql<DeliveryRow>`SELECT d.*,
      EXISTS(SELECT 1 FROM matter_bot_room_goal_turns g WHERE g.message_id=d.message_id AND g.bot_id=d.bot_id) AS goal
      FROM matter_bot_room_deliveries d
      WHERE room_id=${id} AND (state IN ${sql.in(UNSETTLED)} OR (state IN ('interrupted','failed')
        AND message_id IN (SELECT id FROM matter_bot_room_messages WHERE room_id=${id} AND seq>${after})))
      ORDER BY created_at, id`.pipe(Effect.mapError(storage));
    return {
      room,
      messages: messages.map(toMessage),
      deliveries: deliveries.map(toDelivery),
      ...(viewer
        ? {
            reactions: yield* messageReactions(sql, { roomId: id }, viewer).read.pipe(
              Effect.mapError(storage),
            ),
          }
        : {}),
      goals: yield* goals.recent(id).pipe(Effect.mapError(storage)),
      checksRecipients: true,
      acceptsContext: true,
      replyRevision: replyRevision(room, deliveries),
    } satisfies MatterBotRoomDetail;
  });
  const react = Effect.fn("MatterBotRooms.react")(
    function* (id: string, viewer: string, change: ReactionChange) {
      yield* roomRow(id);
      return yield* messageReactions(sql, { roomId: id }, viewer).set(change);
    },
    tx,
    lock.withPermit,
  );
  const markRead = Effect.fn("MatterBotRooms.markRead")(function* (
    id: string,
    viewer: string,
    throughSeq: number,
  ) {
    const room = yield* view(id, true);
    if (!Number.isSafeInteger(throughSeq) || throughSeq < 1 || throughSeq > room.lastSeq)
      return yield* new MatterBotError({ reason: "invalid_request" });
    yield* sql`INSERT INTO matter_bot_room_readers(room_id,viewer,seq) VALUES(${id},${viewer},${throughSeq})
      ON CONFLICT(room_id,viewer) DO UPDATE SET seq=MAX(seq,excluded.seq)`.pipe(
      Effect.mapError(storage),
    );
    return yield* view(id, true, viewer);
  });
  const create = Effect.fn("MatterBotRooms.create")(function* (input: MatterBotRoomCreateRequest) {
    const members = yield* validMembers(input.memberIds);
    const id = yield* randomUuidV4;
    const title = input.title?.trim() || members.map((m) => m.name).join(", ");
    yield* tx(
      Effect.gen(function* () {
        if (input.defaultResponder)
          yield* saveResponder(id, input.defaultResponder, input.memberIds);
        yield* sql`INSERT INTO matter_bot_rooms(id,title,member_ids,state,max_messages,max_rounds,created_at)
      VALUES (${id},${title.slice(0, 128)},${encodeIds(members.map((m) => m.id))},'running',
      ${input.maxMessages ?? MATTER_BOT_ROOM_DEFAULT_MAX_MESSAGES},${input.maxRounds ?? MATTER_BOT_ROOM_DEFAULT_MAX_ROUNDS},${yield* now})`;
      }),
    );
    return yield* view(id);
  });
  const createDiscussion = Effect.fn("MatterBotRooms.createDiscussion")(function* (
    rootId: string,
    input: MatterBotDiscussionCreateRequest,
  ) {
    const id = yield* lock.withPermit(
      tx(
        Effect.gen(function* () {
          const root = yield* roomRow(rootId);
          if (root.root_id !== rootId) return yield* new MatterBotError({ reason: "conflict" });
          const title = input.title.trim();
          if (!title || title.length > 128)
            return yield* new MatterBotError({ reason: "invalid_request" });
          const [prior] = yield* sql<{
            room_id: string;
            root_id: string;
            original_title: string;
            original_revision: number;
          }>`SELECT room_id,root_id,original_title,original_revision
        FROM matter_bot_room_discussions WHERE nonce=${input.clientNonce}`;
          if (prior) {
            if (
              prior.root_id !== rootId ||
              prior.original_title !== title ||
              prior.original_revision !== input.expectedRevision
            )
              return yield* new MatterBotError({ reason: "conflict" });
            const child = yield* roomRow(prior.room_id);
            return child.id;
          }
          const { revision, heldBotIds } = controlsOf(root);
          if (revision !== input.expectedRevision)
            return yield* new MatterBotError({ reason: "conflict" });
          const id = yield* randomUuidV4;
          yield* sql`INSERT INTO matter_bot_rooms(id,title,member_ids,state,max_messages,max_rounds,created_at)
        VALUES (${id},${title},'[]','running',${root.max_messages},${root.max_rounds},${yield* now})`;
          yield* sql`INSERT INTO matter_bot_room_discussions(room_id,root_id,nonce,original_title,original_revision)
        VALUES (${id},${rootId},${input.clientNonce},${title},${revision})`;
          yield* saveControls(rootId, heldBotIds);
          return id;
        }),
      ),
    );
    return yield* view(id);
  });

  const cancelParticipation = Effect.fn(function* (room: RoomRow, ids: readonly string[]) {
    if (!ids.length) return;
    yield* cancelMembers(room.root_id, ids);
    if (!room.linked) return;
    const children = yield* sql<{
      room_id: string;
    }>`SELECT room_id FROM matter_bot_room_discussions WHERE root_id=${room.root_id}`;
    for (const { room_id } of children) yield* cancelMembers(room_id, ids);
  });

  const update = Effect.fn("MatterBotRooms.update")(function* (
    id: string,
    patch: MatterBotRoomUpdateRequest,
  ) {
    yield* lock.withPermit(
      tx(
        Effect.gen(function* () {
          const room = yield* roomRow(id);
          if (
            (room.linked || patch.applyToRoom !== undefined) &&
            (patch.applyToRoom !== room.root_id || patch.expectedRevision === undefined)
          )
            return yield* new MatterBotError({ reason: "conflict" });
          const members = patch.memberIds
            ? encodeIds((yield* validMembers(patch.memberIds)).map((m) => m.id))
            : room.member_ids;
          const { revision, heldBotIds } = controlsOf(room);
          if (patch.expectedRevision !== undefined && patch.expectedRevision !== revision)
            return yield* new MatterBotError({ reason: "conflict" });
          const ids = parseIds(members);
          const responder =
            patch.defaultResponder ?? matterBotRoomDefault(room.responder ?? undefined, ids);
          const routingChanged = responder !== (room.responder ?? "everyone");
          if (routingChanged) yield* saveResponder(room.root_id, responder, ids);
          if (members !== room.member_ids) {
            yield* cancelParticipation(
              room,
              parseIds(room.member_ids).filter((botId) => !ids.includes(botId)),
            );
          }
          const title = patch.title?.trim() || room.title;
          const maxMessages = patch.maxMessages ?? room.max_messages;
          const maxRounds = patch.maxRounds ?? room.max_rounds;
          const rulesChanged =
            members !== room.member_ids ||
            routingChanged ||
            maxMessages !== room.max_messages ||
            maxRounds !== room.max_rounds;
          if (rulesChanged) yield* goals.rulesChanged(room.root_id);
          if (rulesChanged || title !== room.title)
            yield* saveControls(
              room.root_id,
              heldBotIds.filter((botId) => ids.includes(botId)),
            );
          if (title !== room.title)
            yield* sql`UPDATE matter_bot_rooms SET title=${title} WHERE id=${id}`;
          yield* sql`UPDATE matter_bot_rooms SET member_ids=${members}, max_messages=${maxMessages}, max_rounds=${maxRounds} WHERE id=${room.root_id}`;
        }),
      ),
    );
    if (patch.memberIds) yield* finishStops(patch.applyToRoom ?? id, true);
    return yield* view(id);
  });

  const retry = Effect.fn("MatterBotRooms.retry")(function* (
    room: RoomRow,
    input: Extract<MatterBotRoomControlRequest, { action: "retry" }>,
  ) {
    const { botId, deliveryId } = input;
    const [receipt] = yield* sql`SELECT 1 FROM matter_bot_room_retries
      WHERE delivery_id=${deliveryId} AND room_id=${room.id} AND bot_id=${botId}`;
    if (receipt) return;
    const { revision, heldBotIds } = controlsOf(room);
    const [failed] = yield* sql<DeliveryRow & { depth: number }>`SELECT d.*, m.depth
      FROM matter_bot_room_deliveries d JOIN matter_bot_room_messages m ON m.id=d.message_id
      WHERE d.room_id=${room.id} AND d.bot_id=${botId} AND d.id=${deliveryId} AND d.state='failed'
        AND NOT EXISTS (SELECT 1 FROM matter_bot_room_goal_turns WHERE message_id=d.message_id)`;
    if (
      !failed ||
      !input.confirm ||
      revision !== input.revision ||
      room.state === "stopped" ||
      heldBotIds.includes(botId) ||
      !(yield* membersOf(room)).some((m) => m.id === botId)
    )
      return yield* new MatterBotError({ reason: "conflict" });
    // A send can fail after committing. Only a known failure or an unaccepted command is safe.
    if (
      !failed.run_id &&
      (yield* threads.hasAcceptedReceipt(CommandId.make(`${ROOM_COMMAND_PREFIX}${deliveryId}`)))
    )
      return yield* new MatterBotError({ reason: "conflict" });
    if (failed.thread_id && failed.run_id) {
      const { runs } = yield* threads
        .getThreadRecords(ThreadId.make(failed.thread_id), ["runs"])
        .pipe(Effect.mapError(threadError));
      if (
        !runs.some((run) => run.id === failed.run_id && run.status === "failed") ||
        runs.some(
          (run) =>
            run.restartContinuationOfRunId === failed.run_id ||
            run.manualContinuationOfRunId === failed.run_id ||
            run.usageLimitContinuationOfRunId === failed.run_id,
        )
      )
        return yield* new MatterBotError({ reason: "conflict" });
    }
    const ready = withinCaps(
      {
        used: room.used,
        roundBase: room.round_base,
        maxMessages: room.max_messages,
        maxRounds: room.max_rounds,
      },
      failed.depth,
    );
    const replacement = yield* randomUuidV4;
    // Keep the unique message/recipient slot, but fence the old command and all its late events.
    yield* sql`INSERT INTO matter_bot_room_retries(delivery_id,room_id,bot_id,replacement_id)
      VALUES (${deliveryId},${room.id},${botId},${replacement})`;
    yield* sql`UPDATE matter_bot_room_deliveries SET id=${replacement}, state=${ready ? "pending" : "held"},
      thread_id=NULL, run_id=NULL, created_at=${yield* now} WHERE id=${deliveryId}`;
    yield* sql`UPDATE matter_bot_rooms SET used=used+${ready ? 1 : 0},
      state=${ready ? room.state : "paused"} WHERE id=${room.id}`;
  });

  const control = Effect.fn("MatterBotRooms.control")(function* (
    id: string,
    input: MatterBotRoomControlRequest,
  ) {
    yield* lock.withPermit(
      tx(
        Effect.gen(function* () {
          const room = yield* roomRow(id);
          const { botId } = input;
          if (!parseIds(room.member_ids).includes(botId))
            return yield* new MatterBotError({ reason: "not_found" });
          if (input.action === "retry") return yield* retry(room, input);
          const { heldBotIds, revision } = controlsOf(room);
          if (
            (room.linked || input.applyToRoom !== undefined) &&
            input.applyToRoom !== room.root_id
          )
            return yield* new MatterBotError({ reason: "conflict" });
          const hold = input.action === "hold";
          if (heldBotIds.includes(botId) === hold) return;
          if (revision !== input.revision) return yield* new MatterBotError({ reason: "conflict" });
          yield* saveControls(
            room.root_id,
            hold ? [...heldBotIds, botId] : heldBotIds.filter((b) => b !== botId),
          );
          yield* goals.rulesChanged(room.root_id);
          if (hold) yield* cancelParticipation(room, [botId]);
        }),
      ),
    );
    if (input.action === "hold") yield* finishStops(input.applyToRoom ?? id, true);
    if (input.action === "retry") yield* dispatchLater(id, input.deliveryId);
    return yield* view(id);
  });

  /** The user speaks: a new budget, held deliveries superseded, the message routed. */
  const send = Effect.fn("MatterBotRooms.send")(function* (
    id: string,
    text: string,
    nonce: string,
    /** Who the composer said this reaches; a send that would reach anyone else is refused. */
    expected?: readonly string[],
    /** The held deliveries the composer said this replaces; any other held reply refuses the send. */
    replaces?: readonly string[],
    context?: {
      replyTo?: string | null;
      attachments?: MatterBotRoomAttachments;
      retryRevision?: string | undefined;
      goal?: MatterBotRoomGoalRequest;
    },
  ) {
    const message = yield* lock.withPermit(
      tx(
        Effect.gen(function* () {
          const source = `user:${nonce}`;
          const goal = context?.goal;
          const [existing] = yield* sql<MessageRow>`${messageFields} WHERE m.source=${source}`;
          if (existing) {
            if (
              existing.room_id !== id ||
              (existing.goal_coordinator_id ?? undefined) !== goal?.coordinatorId ||
              (goal &&
                (existing.expected_revision !== goal.expectedRevision ||
                  existing.recipients !==
                    encodeIds([goal.coordinatorId, ...goal.contributorIds]))) ||
              !sameSubmission(
                existing,
                text,
                context?.replyTo ?? null,
                context?.attachments ?? [],
                expected,
              )
            )
              return yield* new MatterBotError({ reason: "conflict" });
            return existing;
          }
          const room = yield* roomRow(id);
          if (context?.retryRevision !== undefined) {
            if (room.state === "stopped") return yield* new MatterBotError({ reason: "conflict" });
            yield* checkReplies(room, context.retryRevision, "retry");
          }
          if (context?.replyTo) {
            const [target] =
              yield* sql`SELECT 1 FROM matter_bot_room_messages WHERE room_id=${id} AND id=${context.replyTo}`;
            if (!target) return yield* new MatterBotError({ reason: "conflict" });
          }
          const members = yield* membersOf(room);
          const { heldBotIds } = controlsOf(room);
          const recipients = goal
            ? [goal.coordinatorId, ...goal.contributorIds]
            : recipientsFor("user", text, members, heldBotIds, room.responder ?? undefined);
          if (goal) {
            yield* checkReplies(room, goal.expectedRevision, "goal");
            if (
              new Set(recipients).size !== recipients.length ||
              recipients.length > room.max_messages ||
              (recipients.length > 1 && room.max_rounds < 2) ||
              recipients.some(
                (botId) =>
                  heldBotIds.includes(botId) ||
                  !members.some((bot) => bot.id === botId && bot.enabled),
              )
            )
              return yield* new MatterBotError({ reason: "conflict" });
          }
          // A bot paused or retired since the composer was drawn must not change who hears this unseen.
          if (
            recipients.length === 0 ||
            (expected &&
              (expected.length !== recipients.length ||
                recipients.some((botId) => !expected.includes(botId))))
          )
            return yield* new MatterBotError({ reason: "conflict" });
          // A cap reached since the composer was drawn: its held replies are never dropped unseen.
          if (replaces) {
            const held = yield* sql<{
              id: string;
            }>`SELECT id FROM matter_bot_room_deliveries WHERE room_id=${id} AND state='held'`;
            if (held.some((d) => !replaces.includes(d.id)))
              return yield* new MatterBotError({ reason: "replies_waiting" });
          }
          yield* goals.stopWaiting(id);
          yield* sql`UPDATE matter_bot_room_deliveries SET state='cancelled' WHERE room_id=${id} AND state='held'`;
          yield* sql`UPDATE matter_bot_rooms SET used=0, round_base=0, state='running' WHERE id=${id}`;
          const row = yield* insertMessage({
            roomId: id,
            speaker: "user",
            text,
            parentId: context?.replyTo ?? null,
            depth: 0,
            recipients,
            source,
          });
          if (!row) return yield* new MatterBotError({ reason: "conflict" });
          const files = context?.attachments?.length ? encodeRoomFiles(context.attachments) : null;
          if (files)
            yield* sql`INSERT INTO matter_bot_room_files (message_id,files) VALUES (${row.id},${files})`;
          if (goal) yield* goals.record(id, row.id, goal);
          const first = goal?.contributorIds.length ? [...goal.contributorIds] : recipients;
          yield* plan({ ...room, used: 0, round_base: 0, state: "running" }, row, first);
          return { ...row, files, goal_coordinator_id: goal?.coordinatorId ?? null };
        }),
      ),
    );
    yield* dispatchLater(id);
    return toMessage(message);
  });

  const startGoal = Effect.fn("MatterBotRooms.startGoal")(function* (
    id: string,
    input: MatterBotRoomGoalRequest,
  ) {
    return yield* send(id, input.text, input.clientNonce, undefined, [], { goal: input });
  });

  // A failed commit acknowledgement alone does not prove the files are safe to delete.
  const releaseIfUnpublished = Effect.fn(function* (
    source: string,
    files: MatterBotRoomAttachments,
    release: ReturnType<typeof releaseClaimedAttachments>,
  ) {
    const stored = yield* sql<{ files: string }>`SELECT f.files FROM matter_bot_room_files f
      JOIN matter_bot_room_messages m ON m.id=f.message_id WHERE m.source=${source}`.pipe(
      Effect.orElseSucceed(() => null),
    );
    if (stored && !stored.some((row) => files.some((file) => row.files.includes(file.id))))
      yield* release;
  });

  const sendWithContext = Effect.fn("MatterBotRooms.sendWithContext")(function* (
    id: string,
    input: MatterBotRoomContextRequest,
  ) {
    const { text, clientNonce, recipientIds, heldIds, attachments } = input;
    const replyTo = input.replyTo ?? null;
    if (
      (!replyTo && !attachments.length) ||
      attachments.some((file) => !attachmentIsPendingUpload(file) || file.source !== undefined)
    )
      return yield* new MatterBotError({ reason: "invalid_request" });
    const prior = yield* sql<MessageRow>`SELECT m.*,f.files FROM matter_bot_room_messages m
      LEFT JOIN matter_bot_room_files f ON f.message_id=m.id WHERE m.source=${"user:" + clientNonce}`.pipe(
      Effect.mapError(storage),
    );
    if (prior[0]) {
      if (
        prior[0].room_id !== id ||
        !sameSubmission(prior[0], text, replyTo, attachments, recipientIds)
      )
        return yield* new MatterBotError({ reason: "conflict" });
      return toMessage(prior[0]);
    }
    if (!attachments.length)
      return yield* send(id, text, clientNonce, recipientIds, heldIds, {
        replyTo,
        attachments,
        retryRevision: input.retryRevision,
      });
    // Each room owns one durable copy. The claim can outlive a pending upload or a held delivery.
    yield* roomRow(id).pipe(Effect.mapError((e) => (isBotError(e) ? e : storage(e))));
    return yield* Effect.uninterruptibleMask((restore) =>
      Effect.gen(function* () {
        const claimed = yield* restore(
          claimPendingAttachments({ threadId: "matter-room-" + id, attachments }),
          // oxlint-disable-next-line t3code/require-error-cause -- wire error with no cause field; clients match on the reason
        ).pipe(Effect.mapError(() => new MatterBotError({ reason: "invalid_request" })));
        const release = releaseClaimedAttachments(claimed.claimedPaths);
        const owned = yield* parseRoomFiles(claimed.attachments).pipe(
          // oxlint-disable-next-line t3code/require-error-cause -- wire error with no cause field; clients match on the reason
          Effect.mapError(() => new MatterBotError({ reason: "invalid_request" })),
          Effect.onError(() => release),
        );
        const saved = yield* send(id, text, clientNonce, recipientIds, heldIds, {
          replyTo,
          attachments: owned,
          retryRevision: input.retryRevision,
        }).pipe(Effect.onError(() => releaseIfUnpublished("user:" + clientNonce, owned, release)));
        if (saved.attachments?.[0]?.id !== owned[0]?.id) yield* release;
        return saved;
      }),
    );
  });

  /** A bot speaks, from its finished turn or the post tool; `delivery` is what it answers. */
  const speak = Effect.fn(function* (input: {
    room: RoomRow;
    botId: string;
    text: string;
    source: string;
    delivery: DeliveryRow | null;
  }) {
    const { room } = input;
    const [parent] = input.delivery
      ? yield* sql<MessageRow>`${messageFields} WHERE m.id=${input.delivery.message_id} AND m.room_id=${room.id}`
      : yield* sql<MessageRow>`SELECT * FROM matter_bot_room_messages WHERE room_id=${room.id} ORDER BY seq DESC LIMIT 1`;
    const goal = input.delivery && parent?.goal_coordinator_id;
    if (goal && input.delivery && !["pending", "dispatched"].includes(input.delivery.state))
      return yield* new MatterBotError({ reason: "conflict" });
    // A fixed audience outlives both a targeted retry and any @mentions in goal answers.
    const routed =
      !goal && room.state !== "stopped" && !(input.delivery && (yield* isRetry(input.delivery.id)));
    const recipients = routed
      ? recipientsFor(input.botId, input.text, yield* membersOf(room), controlsOf(room).heldBotIds)
      : [];
    const row = yield* insertMessage({
      roomId: room.id,
      speaker: input.botId,
      text: input.text,
      parentId: parent?.id ?? null,
      depth: (parent?.depth ?? 0) + 1,
      recipients,
      source: input.source,
    });
    if (input.delivery)
      yield* sql`UPDATE matter_bot_room_deliveries SET state='answered' WHERE id=${input.delivery.id}`;
    if (row && routed) yield* plan(room, row, recipients);
    if (row && goal && parent) {
      const next = yield* goals.answered(parent.id, input.botId, row.id);
      if (
        next &&
        room.state === "running" &&
        room.used < room.max_messages &&
        room.max_rounds >= 2 &&
        !controlsOf(room).heldBotIds.includes(next) &&
        (yield* membersOf(room)).some((bot) => bot.id === next && bot.enabled)
      ) {
        yield* plan(room, { ...parent, depth: 1 }, [next]);
      }
    }
    return row;
  });

  const fileTarget = Effect.fn("MatterBotRooms.fileTarget")(function* (input: RoomFileTarget) {
    const { proof, roomId, messageSeq } = input;
    const { run, botId } = proof;
    const room = yield* roomRow(roomId);
    const controls = controlsOf(room);
    const bot = (yield* membersOf(room)).find((item) => item.id === botId);
    if (
      !bot?.enabled ||
      !bot.grants.messageBots ||
      bot.mainThreadId !== matterBotMainThreadId(botId) ||
      (run.threadId !== bot.mainThreadId && run.threadId !== matterRoomThreadId(roomId, botId)) ||
      controls.heldBotIds.includes(botId) ||
      room.state === "stopped"
    )
      return yield* new MatterBotError({ reason: "forbidden" });
    const [delivery] = yield* sql<DeliveryRow>`SELECT d.* FROM matter_bot_room_deliveries d
      JOIN matter_bot_room_messages m ON m.id=d.message_id AND m.room_id=d.room_id
      WHERE d.room_id=${roomId} AND d.bot_id=${botId} AND d.thread_id=${run.threadId}
        AND d.run_id=${run.id} AND d.state='dispatched' AND m.speaker='user' AND m.seq=${messageSeq}`;
    if (!delivery || run.userMessageId !== ROOM_COMMAND_PREFIX + delivery.id)
      return yield* new MatterBotError({ reason: "conflict" });
    yield* verifyRoomFileTurn(proof).pipe(Effect.provideService(SqlClient.SqlClient, sql));
    return { room, delivery, revision: controls.revision };
  });
  const prepareFileReply = (input: RoomFileTarget) =>
    lock.withPermit(tx(fileTarget(input).pipe(Effect.map((target) => target.revision))));

  const postFileReply = Effect.fn("MatterBotRooms.postFileReply")(function* (
    input: RoomFileTarget & { revision: number; text: string; attachment: ChatFileAttachment },
    release: ReturnType<typeof releaseClaimedAttachments>,
  ) {
    const source = "room-file:" + input.proof.run.userMessageId.slice(ROOM_COMMAND_PREFIX.length);
    const saved = yield* lock
      .withPermit(
        tx(
          Effect.gen(function* () {
            if (
              isPass(input.text) ||
              input.text.length > MAX_TEXT ||
              input.attachment.source ||
              parseThreadSegmentFromAttachmentId(input.attachment.id) !==
                "matter-room-" + input.roomId
            )
              return yield* new MatterBotError({ reason: "invalid_request" });
            const { room, delivery, revision } = yield* fileTarget(input);
            if (revision !== input.revision)
              return yield* new MatterBotError({ reason: "conflict" });
            const row = yield* speak({
              room,
              botId: input.proof.botId,
              text: input.text,
              source,
              delivery,
            });
            if (!row) return yield* new MatterBotError({ reason: "conflict" });
            const files = encodeRoomFiles([input.attachment]);
            yield* sql`INSERT INTO matter_bot_room_files (message_id,files) VALUES (${row.id},${files})`;
            return toMessage({ ...row, files });
          }),
        ),
      )
      .pipe(Effect.onError(() => releaseIfUnpublished(source, [input.attachment], release)));
    yield* dispatchLater(input.roomId);
    return saved;
  });

  const runText = Effect.fn(function* (run: OrchestrationV2Run) {
    const shell = yield* threads.getThreadShell(run.threadId);
    if (!shell) return "";
    const records = yield* threads.getProjectThreadRecords(
      { projectId: shell.projectId, threadId: run.threadId },
      ["turnItems"],
      { turnItemRunId: run.id },
    );
    const texts = records.turnItems.flatMap((item) =>
      item.runId === run.id &&
      item.type === "assistant_message" &&
      item.phase !== "commentary" &&
      item.phase !== "partial_answer" &&
      !item.streaming &&
      item.text.trim()
        ? [item.text.trim()]
        : [],
    );
    return texts.at(-1) ?? "";
  }, Effect.mapError(threadError));

  /**
   * A bot's turn ended. Only a delivery still waiting may post, so a cancelled, answered or
   * replayed run posts nothing. A restart or usage-limit continuation adopts its delivery.
   */
  const onRunFinished = Effect.fn("MatterBotRooms.onRunFinished")(function* (
    run: OrchestrationV2Run,
  ) {
    const byMessage = run.userMessageId.startsWith(ROOM_COMMAND_PREFIX)
      ? run.userMessageId.slice(ROOM_COMMAND_PREFIX.length)
      : "";
    const ancestors = runLineage(run);
    const roomId = yield* lock.withPermit(
      Effect.gen(function* () {
        const [delivery] = yield* sql<DeliveryRow>`SELECT * FROM matter_bot_room_deliveries
          WHERE (id=${byMessage} OR run_id IN ${sql.in(ancestors)})
          AND state IN ('pending','dispatched','interrupted','failed') LIMIT 1`.pipe(
          Effect.mapError(storage),
        );
        if (
          !delivery ||
          delivery.thread_id !== run.threadId ||
          (run.threadId !== matterBotMainThreadId(delivery.bot_id) &&
            run.threadId !== matterRoomThreadId(delivery.room_id, delivery.bot_id))
        )
          return null;
        if (delivery.state === "failed" && delivery.run_id === run.id) return null;
        if (
          (delivery.state === "failed" || delivery.state === "interrupted") &&
          (yield* sql`SELECT 1 FROM matter_bot_room_goal_turns WHERE message_id=${delivery.message_id}`)
            .length
        )
          return null;
        const room = yield* roomRow(delivery.room_id).pipe(
          Effect.mapError((e) => (isBotError(e) ? e : storage(e))),
        );
        if (
          !parseIds(room.member_ids).includes(delivery.bot_id) ||
          controlsOf(room).heldBotIds.includes(delivery.bot_id)
        )
          return null;
        const adopt = (state: DeliveryRow["state"]) =>
          sql`UPDATE matter_bot_room_deliveries SET state=${state}, thread_id=${run.threadId}, run_id=${run.id} WHERE id=${delivery.id}`.pipe(
            Effect.mapError(storage),
          );
        if (run.status !== "completed") {
          yield* adopt(run.status === "failed" ? "failed" : "interrupted");
          return null;
        }
        if (
          !(yield* bots.all).some(
            (bot) => bot.id === delivery.bot_id && bot.enabled && !bot.archivedAt,
          )
        ) {
          yield* adopt("cancelled");
          return null;
        }
        const text = stripNoResponseReply(yield* runText(run)).assembled;
        if (isPass(text)) {
          yield* adopt("passed");
          return null;
        }
        return yield* tx(
          Effect.gen(function* () {
            yield* adopt("dispatched");
            yield* speak({
              room,
              botId: delivery.bot_id,
              text,
              source: `run:${run.id}`,
              delivery,
            });
            return room.id;
          }),
        );
      }),
    );
    if (roomId) yield* dispatchPending(roomId);
  });

  const checkReplies = Effect.fn(function* (
    room: RoomRow,
    expected: string,
    action: "control" | "retry" | "goal" = "control",
  ) {
    const [latest] = yield* sql<{
      seq: number;
    }>`SELECT COALESCE(MAX(seq),0) AS seq FROM matter_bot_room_messages WHERE room_id=${room.id}`;
    const work = yield* sql<
      Pick<DeliveryRow, "id" | "state">
    >`SELECT id,state FROM matter_bot_room_deliveries WHERE room_id=${room.id} AND state IN ${sql.in(UNSETTLED)}`;
    if (
      (action === "control" && !work.length) ||
      (action === "goal" && work.length > 0) ||
      !latest ||
      replyRevision(
        { id: room.id, lastSeq: latest.seq, state: room.state, controls: controlsOf(room) },
        work,
      ) !== expected
    ) {
      return yield* new MatterBotError({ reason: "conflict" });
    }
  });

  const sendReceipt = Effect.fn("MatterBotRooms.sendReceipt")(function* (
    id: string,
    nonce: string,
  ) {
    const [saved] = yield* sql<{
      id: string;
    }>`SELECT id FROM matter_bot_room_messages WHERE room_id=${id} AND speaker='user' AND source=${"user:" + nonce}`.pipe(
      Effect.mapError(storage),
    );
    return saved?.id ?? null;
  });

  const cont = Effect.fn("MatterBotRooms.continue")(function* (id: string, expected?: string) {
    yield* lock.withPermit(
      tx(
        Effect.gen(function* () {
          const room = yield* roomRow(id);
          if (expected !== undefined) {
            if (room.state !== "paused") return yield* new MatterBotError({ reason: "conflict" });
            yield* checkReplies(room, expected);
          }
          if (room.state !== "paused") return;
          const held = yield* sql<DeliveryRow & { depth: number }>`SELECT d.*, m.depth AS depth
            FROM matter_bot_room_deliveries d JOIN matter_bot_room_messages m ON m.id=d.message_id
            WHERE d.room_id=${id} AND d.state='held' ORDER BY d.created_at, d.id`;
          const roundBase = held.reduce((min, d) => Math.min(min, d.depth), Infinity);
          const caps = {
            used: 0,
            roundBase: Number.isFinite(roundBase) ? roundBase : 0,
            maxMessages: room.max_messages,
            maxRounds: room.max_rounds,
          };
          let stillHeld = false;
          for (const delivery of held) {
            if (withinCaps(caps, delivery.depth)) {
              caps.used++;
              yield* sql`UPDATE matter_bot_room_deliveries SET state='pending' WHERE id=${delivery.id}`;
            } else stillHeld = true;
          }
          yield* sql`UPDATE matter_bot_rooms SET used=${caps.used}, round_base=${caps.roundBase},
            state=${stillHeld ? "paused" : "running"} WHERE id=${id}`;
        }),
      ),
    );
    yield* dispatchLater(id);
    return yield* view(id);
  });

  /**
   * Stop all: nothing recorded is sent, running turns are interrupted, and late answers are dropped.
   * Archiving stops the same work but keeps missed answers on their messages, so Restore brings
   * the room back as it read. Unless forced it refuses a room with replies still owed, so the
   * user is asked first even when a send landed after their window last read the room.
   */
  const stop = Effect.fn("MatterBotRooms.stop")(function* (
    id: string,
    archive = false,
    force = true,
    expected?: string,
  ) {
    yield* lock.withPermit(
      tx(
        Effect.gen(function* () {
          const room = yield* roomRow(id);
          if (expected !== undefined) yield* checkReplies(room, expected);
          if (archive && room.root_id === id && room.open_discussions)
            return yield* new MatterBotError({ reason: "conflict" });
          yield* saveControls(room.root_id, controlsOf(room).heldBotIds);
          yield* goals.stopWaiting(id);
          if (archive && !force) {
            const [owed] = yield* sql<{ n: number }>`SELECT COUNT(*) AS n
              FROM matter_bot_room_deliveries
              WHERE room_id=${id} AND state IN ('pending','held','dispatched')`;
            if ((owed?.n ?? 0) > 0) return yield* new MatterBotError({ reason: "conflict" });
          }
          yield* sql`UPDATE matter_bot_room_deliveries
            SET state=CASE WHEN thread_id IS NULL THEN 'cancelled' ELSE 'cancelling' END
            WHERE room_id=${id} AND (state IN ('pending','held','dispatched')
              OR (state IN ('interrupted','failed') AND ${archive ? 0 : 1}=1))`;
          yield* sql`UPDATE matter_bot_rooms SET state='stopped' WHERE id=${id}`;
          if (archive)
            yield* sql`UPDATE matter_bot_rooms SET archived_at=${yield* now} WHERE id=${id}`;
        }),
      ),
    );
    yield* finishStops(id);
    return archive ? null : yield* view(id);
  });

  /** Restores an archived room as an idle one: archiving already ended the work it had in flight. */
  const unarchive = Effect.fn("MatterBotRooms.unarchive")(function* (id: string) {
    yield* lock.withPermit(
      tx(
        Effect.gen(function* () {
          const room = yield* roomRow(id, true);
          if (!room.archived_at) return;
          if (room.root_id !== room.id && room.root_archived_at)
            return yield* new MatterBotError({ reason: "conflict" });
          yield* sql`UPDATE matter_bot_rooms SET archived_at=NULL, state='running' WHERE id=${id}`;
          if (room.linked) yield* saveControls(room.root_id, controlsOf(room).heldBotIds);
        }),
      ),
    );
    return yield* view(id);
  });

  const roomsFor = Effect.fn("MatterBotRooms.roomsFor")(function* (botId: string) {
    return (yield* list()).filter((room) => room.memberIds.includes(botId));
  });
  const read = Effect.fn("MatterBotRooms.read")(function* (
    id: string,
    after: number,
    limit: number,
    viewerBotId?: string,
  ) {
    const room = yield* view(id);
    if (viewerBotId && !room.memberIds.includes(viewerBotId))
      return yield* new MatterBotError({ reason: "forbidden" });
    const rows = yield* sql<MessageRow>`SELECT * FROM (SELECT * FROM matter_bot_room_messages
      WHERE room_id=${id} AND seq>${after} ORDER BY seq DESC LIMIT ${limit}) ORDER BY seq`.pipe(
      Effect.mapError(storage),
    );
    return { room, messages: rows.map(toMessage) };
  }, lock.withPermit);
  // A bot's Main can be working on several discussions. Only the calling turn may replace its reply.
  const post = Effect.fn("MatterBotRooms.post")(function* (
    id: string,
    botId: string,
    text: string,
    run?: OrchestrationV2Run,
  ) {
    const message = yield* lock.withPermit(
      tx(
        Effect.gen(function* () {
          const room = yield* roomRow(id);
          if (
            !parseIds(room.member_ids).includes(botId) ||
            controlsOf(room).heldBotIds.includes(botId)
          )
            return yield* new MatterBotError({ reason: "forbidden" });
          const byMessage = run?.userMessageId?.startsWith(ROOM_COMMAND_PREFIX)
            ? run.userMessageId.slice(ROOM_COMMAND_PREFIX.length)
            : "";
          const [active] = run
            ? yield* sql<DeliveryRow>`SELECT * FROM matter_bot_room_deliveries
            WHERE id=${byMessage} OR run_id IN ${sql.in(runLineage(run))} LIMIT 1`
            : [];
          if (
            active &&
            (active.room_id !== id ||
              active.bot_id !== botId ||
              active.thread_id !== run?.threadId ||
              !["pending", "dispatched", "interrupted", "failed"].includes(active.state))
          )
            return yield* new MatterBotError({ reason: "conflict" });
          const binding = run && matterRoomThreadBinding(run.threadId);
          if (
            (byMessage && !active) ||
            (binding && (!active || binding.roomId !== id || binding.botId !== botId))
          )
            return yield* new MatterBotError({ reason: "conflict" });
          if (room.state === "stopped")
            return yield* new MatterBotError({
              reason: "invalid_request",
              cause: "The user stopped this room. Post again only after they write in it.",
            });
          const [missed] =
            !active && !room.linked
              ? yield* sql<DeliveryRow>`SELECT * FROM matter_bot_room_deliveries
            WHERE room_id=${id} AND bot_id=${botId} AND state IN ('interrupted','failed')
              AND thread_id=${matterBotMainThreadId(botId)}
            ORDER BY created_at DESC LIMIT 1`
              : [];
          return yield* speak({
            room,
            botId,
            text,
            source: `post:${yield* randomUuidV4}`,
            delivery: active ?? missed ?? null,
          });
        }),
      ),
    );
    yield* dispatchLater(id);
    if (!message) return yield* new MatterBotError({ reason: "conflict" });
    return toMessage(message);
  });

  return {
    list,
    listArchived,
    detail,
    react,
    markRead,
    create,
    createDiscussion,
    update,
    send: (
      id: string,
      text: string,
      nonce: string,
      expected?: readonly string[],
      replaces?: readonly string[],
      guard?: { retryRevision?: string | undefined },
    ) => send(id, text, nonce, expected, replaces, { retryRevision: guard?.retryRevision }),
    startGoal,
    sendWithContext,
    sendReceipt,
    prepareFileReply,
    postFileReply,
    control,
    continue: cont,
    stop: (id: string, expected?: string) => stop(id, false, true, expected),
    archive: (id: string, force = false) => stop(id, true, force).pipe(Effect.asVoid),
    unarchive,
    roomsFor,
    read,
    post,
    onRunFinished,
    dispatchPending: () => dispatchPending(),
  };
});
export type MatterBotRooms = Effect.Success<ReturnType<typeof makeRooms>>;

/**
 * Follows finished runs from a durable cursor, so answers that land while the server is down
 * are posted once after it starts. Recorded deliveries that were never confirmed are sent
 * again first with their original command ids.
 */
export const makeRoomFollower = Effect.fn("MatterBotRooms.makeFollower")(function* (
  rooms: MatterBotRooms,
) {
  const events = yield* EventSink.EventSinkV2;
  const sql = yield* SqlClient.SqlClient;
  const run = Effect.gen(function* () {
    const [row] = yield* sql<{
      cursor: number;
    }>`SELECT cursor FROM matter_bot_room_router WHERE id=1`;
    const cursor = row?.cursor ?? (yield* events.latestSequence());
    if (!row) yield* sql`INSERT INTO matter_bot_room_router(id,cursor) VALUES(1,${cursor})`;
    yield* rooms.dispatchPending().pipe(Effect.ignoreCause({ log: true }));
    yield* events.stream({ afterSequence: cursor, eventType: "run.updated" }).pipe(
      Stream.runForEach((stored) =>
        Effect.gen(function* () {
          const { event } = stored;
          if (event.type === "run.updated" && Threads.isTerminalRunStatus(event.payload.status))
            yield* rooms
              .onRunFinished(event.payload)
              .pipe(
                Effect.retry({ times: 2, schedule: Schedule.spaced("1 second") }),
                Effect.ignoreCause({ log: true }),
              );
          yield* sql`UPDATE matter_bot_room_router SET cursor=${stored.sequence} WHERE id=1 AND cursor<${stored.sequence}`;
        }),
      ),
    );
  });
  // oxlint-disable-next-line t3code/no-unbounded-retry -- durable room router; resumes from its cursor until the service's scope closes
  return run.pipe(Effect.retry(Schedule.spaced("5 seconds")));
});
