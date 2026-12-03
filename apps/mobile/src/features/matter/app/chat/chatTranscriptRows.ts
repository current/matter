import type { OrchestrationV2ProjectedTurnItem } from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";

export type ChatTurnEntry = OrchestrationV2ProjectedTurnItem;
type TurnItem = ChatTurnEntry["item"];
export type ChatUserItem = Extract<TurnItem, { type: "user_message" }>;
export type ChatAssistantItem = Extract<TurnItem, { type: "assistant_message" }>;

/** Thinking and tool calls: the work a turn does between messages, folded into one group. */
const WORK_LOG_TYPES: ReadonlySet<string> = new Set([
  "reasoning",
  "command_execution",
  "file_change",
  "file_search",
  "web_search",
  "dynamic_tool",
]);

export function isWorkLogItem(item: TurnItem): boolean {
  return WORK_LOG_TYPES.has(item.type);
}

/** A message the outbox holds until the server takes it. */
export interface ChatPendingMessage {
  readonly messageId: string;
  readonly text: string;
  /** What it replies to, so the row keeps its reply header when the server's copy arrives. */
  readonly context: ChatUserItem["context"];
  readonly attachmentCount: number;
  readonly createdAtMs: number;
  /** The server took it; its own copy hasn't arrived yet. */
  readonly acknowledged: boolean;
  /** Sent while a turn runs, so it waits for that turn to end. */
  readonly queued: boolean;
}

export interface ChatWorkGroup {
  readonly key: string;
  readonly count: number;
  readonly startedAtMs: number;
  readonly endedAtMs: number;
  /** A step is still running. */
  readonly live: boolean;
  readonly open: boolean;
}

export type ChatRow =
  | {
      readonly kind: "user";
      readonly key: string;
      readonly entry: ChatTurnEntry;
      readonly item: ChatUserItem;
    }
  | { readonly kind: "pending"; readonly key: string; readonly message: ChatPendingMessage }
  | {
      readonly kind: "assistant";
      readonly key: string;
      readonly entry: ChatTurnEntry;
      readonly item: ChatAssistantItem;
      /** The turn's last reply, done streaming: it carries the turn's actions. */
      readonly final: boolean;
    }
  | { readonly kind: "card"; readonly key: string; readonly entry: ChatTurnEntry }
  | { readonly kind: "work-group"; readonly key: string; readonly group: ChatWorkGroup }
  | {
      readonly kind: "work";
      readonly key: string;
      readonly entry: ChatTurnEntry;
      readonly groupKey: string;
      readonly last: boolean;
      /** Its group just folded: the step stays while it springs shut. */
      readonly closing: boolean;
    };

export interface ChatRowOptions {
  readonly hasCard: (type: string) => boolean;
  /** The reader's own fold choices by group key; a group without one uses its default. */
  readonly folds: ReadonlyMap<string, boolean>;
  /** The thread is working, so its trailing work group starts open. */
  readonly working: boolean;
  /** Groups that just folded, whose steps stay as rows until they have sprung shut. */
  readonly closing?: ReadonlySet<string>;
}

const RUNNING_STATUSES: ReadonlySet<string> = new Set(["pending", "running"]);

function itemStartMs(item: TurnItem): number {
  return DateTime.toEpochMillis(item.startedAt ?? item.updatedAt);
}

function itemEndMs(item: TurnItem): number {
  return DateTime.toEpochMillis(item.completedAt ?? item.updatedAt);
}

/**
 * The transcript's rows. User rows are keyed by message id, so a sent message keeps its row when
 * the outbox hands it to the server. Runs of work-log items become one "Worked for" group whose
 * steps are rows of their own only while it is open, so a folded group costs one row.
 */
export function buildChatRows(
  entries: ReadonlyArray<ChatTurnEntry>,
  pending: ReadonlyArray<ChatPendingMessage>,
  options: ChatRowOptions,
): ReadonlyArray<ChatRow> {
  const rows: ChatRow[] = [];
  const delivered = new Set<string>();
  let run: ChatTurnEntry[] = [];

  const flushRun = (trailing: boolean) => {
    if (run.length === 0) return;
    const first = run[0]!.item;
    const key = `work:${first.id}`;
    // Between steps nothing runs, yet the turn's newest group is still being worked on.
    const live =
      run.some((entry) => RUNNING_STATUSES.has(entry.item.status)) || (trailing && options.working);
    const open = options.folds.get(key) ?? (trailing && options.working);
    rows.push({
      kind: "work-group",
      key,
      group: {
        key,
        count: run.length,
        startedAtMs: itemStartMs(first),
        endedAtMs: Math.max(...run.map((entry) => itemEndMs(entry.item))),
        live,
        open,
      },
    });
    if (open || options.closing?.has(key)) {
      run.forEach((entry, index) =>
        rows.push({
          kind: "work",
          key: `item:${entry.item.id}`,
          entry,
          groupKey: key,
          last: index === run.length - 1,
          closing: !open,
        }),
      );
    }
    run = [];
  };

  for (const entry of entries) {
    const item = entry.item;
    if (isWorkLogItem(item)) {
      run.push(entry);
      continue;
    }
    if (item.type === "user_message") delivered.add(item.messageId);
    const row = messageRow(entry, options);
    if (row === null) continue;
    flushRun(false);
    rows.push(row);
  }
  const undelivered = pending.filter((message) => !delivered.has(message.messageId));
  flushRun(undelivered.length === 0);
  for (const message of undelivered) {
    rows.push({ kind: "pending", key: `msg:${message.messageId}`, message });
  }
  return markFinalReplies(rows, options.working);
}

/** The work groups `rows` draws open. */
export function openWorkGroupKeys(rows: ReadonlyArray<ChatRow>): ReadonlySet<string> {
  const keys = new Set<string>();
  for (const row of rows) if (row.kind === "work-group" && row.group.open) keys.add(row.key);
  return keys;
}

/**
 * `next`, keeping each row of `previous` that holds the same values, and `previous` itself when no
 * row changed. The list treats every new data array as a change and follows its end again, and a
 * follow asked for while another glides waits for that one to settle, which stalls a reply's end.
 */
export function reuseChatRows(
  previous: ReadonlyArray<ChatRow>,
  next: ReadonlyArray<ChatRow>,
): ReadonlyArray<ChatRow> {
  const byKey = new Map(previous.map((row) => [row.key, row]));
  let changed = previous.length !== next.length;
  const rows = next.map((row, index) => {
    const before = byKey.get(row.key);
    const kept = before !== undefined && sameRow(before, row) ? before : row;
    if (kept !== previous[index]) changed = true;
    return kept;
  });
  return changed ? rows : previous;
}

type Fields = Readonly<Record<string, unknown>>;

const isFields = (value: unknown): value is Fields =>
  typeof value === "object" && value !== null && !Array.isArray(value);

// Entries and items come from the projection; groups and waiting messages are rebuilt each pass.
const sameRow = (a: ChatRow, b: ChatRow) =>
  sameFields(
    a,
    b,
    (x, y) => x === y || (isFields(x) && isFields(y) && sameFields(x, y, Object.is)),
  );

function sameFields(a: Fields, b: Fields, same: (x: unknown, y: unknown) => boolean): boolean {
  const keys = Object.keys(b);
  return keys.length === Object.keys(a).length && keys.every((key) => same(a[key], b[key]));
}

/** Each turn's last reply ends it; while the thread works, its newest turn has not ended. */
function markFinalReplies(rows: ChatRow[], working: boolean): ReadonlyArray<ChatRow> {
  let turnEnded = !working;
  for (let index = rows.length - 1; index >= 0; index -= 1) {
    const row = rows[index]!;
    if (row.kind === "user" || row.kind === "pending") {
      turnEnded = true;
    } else if (row.kind === "assistant") {
      if (turnEnded && !row.item.streaming) rows[index] = { ...row, final: true };
      turnEnded = false;
    }
  }
  return rows;
}

function messageRow(entry: ChatTurnEntry, options: ChatRowOptions): ChatRow | null {
  const item = entry.item;
  if (options.hasCard(item.type)) return { kind: "card", key: `item:${item.id}`, entry };
  if (item.type === "user_message") {
    return item.text.trim().length > 0 || item.attachments.length > 0
      ? { kind: "user", key: `msg:${item.messageId}`, entry, item }
      : null;
  }
  if (item.type === "assistant_message") {
    return item.text.trim().length > 0 || (item.attachments?.length ?? 0) > 0
      ? { kind: "assistant", key: `item:${item.id}`, entry, item, final: false }
      : null;
  }
  return null;
}

/**
 * The rows that have arrived at the end of the chat while it showed, newest included: rows the
 * reader watched come in grow in even when their own timestamps are old (a replay, a resumed
 * stream). Rows of the first load and earlier history paged in above draw at rest.
 */
const NONE_ARRIVED: ReadonlySet<string> = new Set();

export function arrivedRowKeys(
  previous: ReadonlyArray<ChatRow>,
  next: ReadonlyArray<ChatRow>,
  arrived: ReadonlySet<string>,
): ReadonlySet<string> {
  const seen = new Set(previous.map((row) => row.key));
  const firstSeen = next.findIndex((row) => seen.has(row.key));
  // Nothing in common: a first load or another chat, which draws at rest.
  if (firstSeen === -1) return arrived.size === 0 ? arrived : NONE_ARRIVED;
  const result = new Set<string>();
  next.forEach((row, index) => {
    if (arrived.has(row.key) || (index > firstSeen && !seen.has(row.key))) result.add(row.key);
  });
  return result.size === arrived.size && [...result].every((key) => arrived.has(key))
    ? arrived
    : result;
}
