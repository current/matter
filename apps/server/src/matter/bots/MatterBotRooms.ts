import { randomUuidV4 } from "@t3tools/provider-core/server/randomUuid";
import {
  CommandId,
  MATTER_BOT_ROOM_DEFAULT_MAX_MESSAGES,
  MATTER_BOT_ROOM_DEFAULT_MAX_ROUNDS,
  MessageId,
  RunId,
  ThreadId,
  type MatterBot,
  type MatterBotRoom,
  type MatterBotRoomCreateRequest,
  type MatterBotRoomDelivery,
  type MatterBotRoomDetail,
  type MatterBotRoomMessage,
  type MatterBotRoomState,
  type MatterBotRoomUpdateRequest,
  type OrchestrationV2Run,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import * as Schema from "effect/Schema";
import * as Effect from "effect/Effect";
import * as Schedule from "effect/Schedule";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";
import * as SqlClient from "effect/sql/SqlClient";
import * as EventSink from "../../orchestration-v2/EventSink.ts";
import * as Threads from "../../orchestration-v2/ThreadManagementService.ts";
import { MatterBotError } from "./MatterBotStore.ts";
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
  readonly ensureMainThread: (id: string) => Effect.Effect<ThreadId, MatterBotError>;
}

interface RoomRow {
  readonly id: string;
  readonly title: string;
  readonly member_ids: string;
  readonly state: MatterBotRoomState;
  readonly max_messages: number;
  readonly max_rounds: number;
  readonly used: number;
  readonly round_base: number;
  readonly created_at: string;
  readonly archived_at: string | null;
}
interface RoomViewRow extends RoomRow {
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
  readonly depth: number;
  readonly recipients: string;
  readonly created_at: string;
}
interface DeliveryRow {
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
const toMessage = (row: MessageRow): MatterBotRoomMessage => ({
  id: row.id,
  roomId: row.room_id,
  seq: row.seq,
  speaker: row.speaker,
  text: row.text,
  parentId: row.parent_id,
  recipients: parseIds(row.recipients),
  createdAt: row.created_at,
});
const toDelivery = (row: DeliveryRow): MatterBotRoomDelivery => ({
  id: row.id,
  messageId: row.message_id,
  botId: row.bot_id,
  state: row.state,
  threadId: row.thread_id,
  runId: row.run_id,
});
const toRoom = (row: RoomViewRow): MatterBotRoom => ({
  id: row.id,
  title: row.title,
  memberIds: parseIds(row.member_ids),
  state: row.state,
  maxMessages: row.max_messages,
  maxRounds: row.max_rounds,
  used: row.used,
  inFlight: row.in_flight,
  held: row.held,
  lastSeq: row.last_seq ?? 0,
  lastMessageAt: row.last_at,
  lastMessagePreview: row.last_text === null ? null : row.last_text.slice(0, 160),
  createdAt: row.created_at,
  archivedAt: row.archived_at,
});

export const makeRooms = Effect.fn("MatterBotRooms.make")(function* (bots: RoomBots) {
  const sql = yield* SqlClient.SqlClient;
  const threads = yield* Threads.ThreadManagementService;
  // Room decisions are serialized; sends to bot threads happen outside the lock and are fenced.
  const lock = yield* Semaphore.make(1);
  const now = DateTime.now.pipe(Effect.map(DateTime.formatIso));
  const tx = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
    sql.withTransaction(effect).pipe(Effect.mapError((e) => (isBotError(e) ? e : storage(e))));

  /** Open rooms, or the archived ones; with an id, that room either way. */
  const viewRows = (id?: string, archived = false) =>
    sql<RoomViewRow>`SELECT r.*,
      (SELECT COUNT(*) FROM matter_bot_room_deliveries d WHERE d.room_id=r.id AND d.state IN ('pending','dispatched')) AS in_flight,
      (SELECT COUNT(*) FROM matter_bot_room_deliveries d WHERE d.room_id=r.id AND d.state='held') AS held,
      (SELECT MAX(seq) FROM matter_bot_room_messages m WHERE m.room_id=r.id) AS last_seq,
      (SELECT created_at FROM matter_bot_room_messages m WHERE m.room_id=r.id ORDER BY seq DESC LIMIT 1) AS last_at,
      (SELECT text FROM matter_bot_room_messages m WHERE m.room_id=r.id ORDER BY seq DESC LIMIT 1) AS last_text
      FROM matter_bot_rooms r WHERE CASE WHEN ${id ?? null} IS NULL
        THEN (r.archived_at IS NOT NULL)=${archived ? 1 : 0} ELSE r.id=${id ?? null} END`;
  /** An archived room is found only where it may be read: its page, which offers Restore. */
  const view = (id: string, archived = false) =>
    viewRows(id).pipe(
      Effect.mapError(storage),
      Effect.flatMap(([row]) =>
        row && (archived || row.archived_at === null)
          ? Effect.succeed(toRoom(row))
          : Effect.fail(new MatterBotError({ reason: "not_found" })),
      ),
    );
  const roomRow = Effect.fn(function* (id: string) {
    const [row] = yield* sql<RoomRow>`SELECT * FROM matter_bot_rooms WHERE id=${id}`;
    if (!row || row.archived_at) return yield* new MatterBotError({ reason: "not_found" });
    return row;
  });
  /** Live, enabled members in the room's order. */
  const membersOf = Effect.fn(function* (room: Pick<RoomRow, "member_ids">) {
    const all = yield* bots.all;
    return parseIds(room.member_ids).flatMap((id) => {
      const bot = all.find((b) => b.id === id && !b.archivedAt && b.enabled);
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

  const interrupt = Effect.fn("MatterBotRooms.interrupt")(
    function* (row: Pick<DeliveryRow, "id" | "thread_id" | "run_id">) {
      if (!row.thread_id || !row.run_id) return;
      const threadId = ThreadId.make(row.thread_id);
      const shell = yield* threads.getThreadShell(threadId);
      if (!shell) return;
      yield* threads.interruptThread({
        projectId: shell.projectId,
        threadId,
        runId: RunId.make(row.run_id),
        commandId: CommandId.make(`matter-room-stop:${row.id}`),
        reason: "The room was stopped.",
      });
    },
    Effect.ignoreCause({ log: true }),
  );

  const sendDelivery = Effect.fn("MatterBotRooms.sendDelivery")(function* (delivery: DeliveryRow) {
    const room = yield* roomRow(delivery.room_id);
    const [message] =
      yield* sql<MessageRow>`SELECT * FROM matter_bot_room_messages WHERE id=${delivery.message_id}`;
    const members = yield* membersOf(room);
    const bot = members.find((m) => m.id === delivery.bot_id);
    if (!message || !bot) return yield* new MatterBotError({ reason: "not_found" });
    const threadId = yield* bots.ensureMainThread(bot.id);
    const shell = yield* threads.getThreadShell(threadId).pipe(Effect.mapError(threadError));
    if (!shell) return yield* new MatterBotError({ reason: "not_found" });
    const [seen] = yield* sql<{
      seq: number;
    }>`SELECT seq FROM matter_bot_room_seen WHERE room_id=${room.id} AND bot_id=${bot.id}`;
    const since = seen?.seq ?? 0;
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
          WHERE m.parent_id IS NOT NULL
      )
      SELECT id,seq,speaker,parent_id,recipients FROM matter_bot_room_messages
      WHERE id IN (SELECT id FROM needed) ORDER BY seq`;
    const missed = roomDeliveryWindow(
      bot.id,
      routed.map((row) => ({
        id: row.id,
        seq: row.seq,
        speaker: row.speaker,
        parentId: row.parent_id,
        recipients: parseIds(row.recipients),
      })),
      since,
    ).map((row) => row.id);
    // A delivery sent after a later one still carries its own message.
    const ids = missed.includes(message.id) ? missed : [...missed, message.id];
    const window = yield* sql<MessageRow>`SELECT * FROM matter_bot_room_messages
      WHERE id IN ${sql.in(ids.slice(-30))} ORDER BY seq`;
    const all = yield* bots.all;
    const commandId = CommandId.make(`${ROOM_COMMAND_PREFIX}${delivery.id}`);
    const sent = yield* threads
      .sendToThread({
        threadId,
        projectId: shell.projectId,
        modelSelection: {
          instanceId: bot.providerInstanceId,
          model: bot.model,
          options: bot.options,
        },
        commandId,
        messageId: MessageId.make(commandId),
        text: deliveryText({
          roomId: room.id,
          title: room.title,
          self: bot,
          members: parseIds(room.member_ids).flatMap((id) => all.filter((b) => b.id === id)),
          messages: window,
          omitted: ids.length - window.length,
        }),
        attachments: [],
        mode: "queue",
        createdBy: "system",
        creationSource: "server",
      })
      .pipe(Effect.mapError(threadError));
    const confirmed = yield* tx(
      Effect.gen(function* () {
        const rows = yield* sql<{ id: string }>`UPDATE matter_bot_room_deliveries
          SET state='dispatched', thread_id=${threadId}, run_id=${sent.run.id}
          WHERE id=${delivery.id} AND state='pending' RETURNING id`;
        yield* sql`INSERT INTO matter_bot_room_seen(room_id,bot_id,seq) VALUES (${room.id},${bot.id},${message.seq})
          ON CONFLICT(room_id,bot_id) DO UPDATE SET seq=MAX(seq,excluded.seq)`;
        if (rows.length) return "dispatched" as const;
        const [current] =
          yield* sql<DeliveryRow>`SELECT * FROM matter_bot_room_deliveries WHERE id=${delivery.id}`;
        return current?.state ?? "cancelled";
      }),
    );
    // Stop all won the race with this send: the turn it just queued must not run.
    if (confirmed === "cancelled")
      yield* interrupt({ id: delivery.id, thread_id: threadId, run_id: sent.run.id });
  });
  /** Sends every recorded, unsent delivery. A replay reuses the command id, so it starts no second turn. */
  const dispatchPending = Effect.fn("MatterBotRooms.dispatchPending")(function* (roomId?: string) {
    const pending = (yield* sql<DeliveryRow>`SELECT * FROM matter_bot_room_deliveries
      WHERE state='pending' ORDER BY created_at, id`.pipe(Effect.mapError(storage))).filter(
      (d) => roomId === undefined || d.room_id === roomId,
    );
    for (const delivery of pending) {
      yield* sendDelivery(delivery).pipe(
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
      );
    }
  });
  const dispatchLater = (roomId: string) =>
    dispatchPending(roomId).pipe(
      Effect.ignoreCause({ log: true }),
      Effect.forkDetach,
      Effect.asVoid,
    );

  const list = Effect.fn("MatterBotRooms.list")(function* () {
    const rows = yield* viewRows().pipe(Effect.mapError(storage));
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
  const detail = Effect.fn("MatterBotRooms.detail")(function* (id: string, after = 0) {
    const room = yield* view(id, true);
    const messages = yield* sql<MessageRow>`SELECT * FROM matter_bot_room_messages
      WHERE room_id=${id} AND seq>${after} ORDER BY seq`.pipe(Effect.mapError(storage));
    const deliveries = yield* sql<DeliveryRow>`SELECT * FROM matter_bot_room_deliveries
      WHERE room_id=${id} AND (state IN ${sql.in(UNSETTLED)} OR (state IN ('interrupted','failed')
        AND message_id IN (SELECT id FROM matter_bot_room_messages WHERE room_id=${id} AND seq>${after})))
      ORDER BY created_at, id`.pipe(Effect.mapError(storage));
    return {
      room,
      messages: messages.map(toMessage),
      deliveries: deliveries.map(toDelivery),
      checksRecipients: true,
    } satisfies MatterBotRoomDetail;
  });
  const create = Effect.fn("MatterBotRooms.create")(function* (input: MatterBotRoomCreateRequest) {
    const members = yield* validMembers(input.memberIds);
    const id = yield* randomUuidV4;
    const title = input.title?.trim() || members.map((m) => m.name).join(", ");
    yield* sql`INSERT INTO matter_bot_rooms(id,title,member_ids,state,max_messages,max_rounds,created_at)
      VALUES (${id},${title.slice(0, 128)},${encodeIds(members.map((m) => m.id))},'running',
      ${input.maxMessages ?? MATTER_BOT_ROOM_DEFAULT_MAX_MESSAGES},${input.maxRounds ?? MATTER_BOT_ROOM_DEFAULT_MAX_ROUNDS},${yield* now})`.pipe(
      Effect.mapError(storage),
    );
    return yield* view(id);
  });
  const update = Effect.fn("MatterBotRooms.update")(function* (
    id: string,
    patch: MatterBotRoomUpdateRequest,
  ) {
    yield* lock.withPermit(
      tx(
        Effect.gen(function* () {
          const room = yield* roomRow(id);
          const members = patch.memberIds
            ? encodeIds((yield* validMembers(patch.memberIds)).map((m) => m.id))
            : room.member_ids;
          yield* sql`UPDATE matter_bot_rooms SET title=${patch.title?.trim() || room.title},
            member_ids=${members}, max_messages=${patch.maxMessages ?? room.max_messages},
            max_rounds=${patch.maxRounds ?? room.max_rounds} WHERE id=${id}`;
        }),
      ),
    );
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
  ) {
    const message = yield* lock.withPermit(
      tx(
        Effect.gen(function* () {
          const source = `user:${nonce}`;
          const [existing] =
            yield* sql<MessageRow>`SELECT * FROM matter_bot_room_messages WHERE source=${source}`;
          if (existing) {
            if (existing.room_id !== id) return yield* new MatterBotError({ reason: "conflict" });
            return existing;
          }
          const room = yield* roomRow(id);
          const recipients = recipientsFor("user", text, yield* membersOf(room));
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
          yield* sql`UPDATE matter_bot_room_deliveries SET state='cancelled' WHERE room_id=${id} AND state='held'`;
          yield* sql`UPDATE matter_bot_rooms SET used=0, round_base=0, state='running' WHERE id=${id}`;
          const row = yield* insertMessage({
            roomId: id,
            speaker: "user",
            text,
            parentId: null,
            depth: 0,
            recipients,
            source,
          });
          if (!row) return yield* new MatterBotError({ reason: "conflict" });
          yield* plan({ ...room, used: 0, round_base: 0, state: "running" }, row, recipients);
          return row;
        }),
      ),
    );
    yield* dispatchLater(id);
    return toMessage(message);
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
      ? yield* sql<MessageRow>`SELECT * FROM matter_bot_room_messages WHERE id=${input.delivery.message_id}`
      : yield* sql<MessageRow>`SELECT * FROM matter_bot_room_messages WHERE room_id=${room.id} ORDER BY seq DESC LIMIT 1`;
    const routed = room.state !== "stopped";
    const recipients = routed ? recipientsFor(input.botId, input.text, yield* membersOf(room)) : [];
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
    return row;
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
      item.runId === run.id && item.type === "assistant_message" && item.text.trim()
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
    const ancestors = [
      run.id,
      run.restartContinuationOfRunId,
      run.manualContinuationOfRunId,
      run.usageLimitContinuationOfRunId,
    ].filter((id): id is RunId => id !== undefined);
    const roomId = yield* lock.withPermit(
      Effect.gen(function* () {
        const [delivery] = yield* sql<DeliveryRow>`SELECT * FROM matter_bot_room_deliveries
          WHERE (id=${byMessage} OR run_id IN ${sql.in(ancestors)})
          AND state IN ('pending','dispatched','interrupted') LIMIT 1`.pipe(
          Effect.mapError(storage),
        );
        if (!delivery) return null;
        const adopt = (state: DeliveryRow["state"]) =>
          sql`UPDATE matter_bot_room_deliveries SET state=${state}, thread_id=${run.threadId}, run_id=${run.id} WHERE id=${delivery.id}`.pipe(
            Effect.mapError(storage),
          );
        if (run.status !== "completed") {
          yield* adopt("interrupted");
          return null;
        }
        const text = yield* runText(run);
        if (isPass(text)) {
          yield* adopt("passed");
          return null;
        }
        return yield* tx(
          Effect.gen(function* () {
            yield* adopt("dispatched");
            const room = yield* roomRow(delivery.room_id);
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

  const cont = Effect.fn("MatterBotRooms.continue")(function* (id: string) {
    yield* lock.withPermit(
      tx(
        Effect.gen(function* () {
          const room = yield* roomRow(id);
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
  ) {
    const cancelled = yield* lock.withPermit(
      tx(
        Effect.gen(function* () {
          yield* roomRow(id);
          if (archive && !force) {
            const [owed] = yield* sql<{ n: number }>`SELECT COUNT(*) AS n
              FROM matter_bot_room_deliveries
              WHERE room_id=${id} AND state IN ('pending','held','dispatched')`;
            if ((owed?.n ?? 0) > 0) return yield* new MatterBotError({ reason: "conflict" });
          }
          const rows =
            yield* sql<DeliveryRow>`UPDATE matter_bot_room_deliveries SET state='cancelled'
            WHERE room_id=${id} AND (state IN ('pending','held','dispatched')
              OR (state='interrupted' AND ${archive ? 0 : 1}=1)) RETURNING *`;
          yield* sql`UPDATE matter_bot_rooms SET state='stopped' WHERE id=${id}`;
          if (archive)
            yield* sql`UPDATE matter_bot_rooms SET archived_at=${yield* now} WHERE id=${id}`;
          return rows;
        }),
      ),
    );
    yield* Effect.forEach(cancelled, interrupt, { discard: true });
    return archive ? null : yield* view(id);
  });

  /** Restores an archived room as an idle one: archiving already ended the work it had in flight. */
  const unarchive = Effect.fn("MatterBotRooms.unarchive")(function* (id: string) {
    yield* lock.withPermit(
      sql`UPDATE matter_bot_rooms SET archived_at=NULL, state='running'
        WHERE id=${id} AND archived_at IS NOT NULL`.pipe(Effect.mapError(storage)),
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
  ) {
    const room = yield* view(id);
    const rows = yield* sql<MessageRow>`SELECT * FROM (SELECT * FROM matter_bot_room_messages
      WHERE room_id=${id} AND seq>${after} ORDER BY seq DESC LIMIT ${limit}) ORDER BY seq`.pipe(
      Effect.mapError(storage),
    );
    return { room, messages: rows.map(toMessage) };
  });
  /**
   * A member posts on its own: it answers its waiting delivery here, if it has one, or else
   * the latest turn it didn't finish, so a missed reply that comes later is shown as answered.
   */
  const post = Effect.fn("MatterBotRooms.post")(function* (
    id: string,
    botId: string,
    text: string,
  ) {
    const message = yield* lock.withPermit(
      tx(
        Effect.gen(function* () {
          const room = yield* roomRow(id);
          if (!parseIds(room.member_ids).includes(botId))
            return yield* new MatterBotError({ reason: "forbidden" });
          const [delivery] = yield* sql<DeliveryRow>`SELECT * FROM matter_bot_room_deliveries
            WHERE room_id=${id} AND bot_id=${botId} AND state IN ('dispatched','interrupted')
            ORDER BY state='dispatched' DESC, created_at DESC LIMIT 1`;
          return yield* speak({
            room,
            botId,
            text,
            source: `post:${yield* randomUuidV4}`,
            delivery: delivery ?? null,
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
    create,
    update,
    send,
    continue: cont,
    stop: (id: string) => stop(id),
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
  return run.pipe(Effect.retry(Schedule.spaced("5 seconds")));
});
