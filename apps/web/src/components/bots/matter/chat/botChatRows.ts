import { toolGroupAction } from "@t3tools/client-runtime/work-log/presentation";
import type { RunId } from "@t3tools/contracts";

import type { TimelineEntry, WorkLogEntry } from "../../../../session-logic";
import type { MessagesTimelineRow } from "../../../chat/MessagesTimeline.logic";
import type { MatterBotChatPresentation } from "./botChatPresentation";

type Row = MessagesTimelineRow;
type FoldRow = Extract<Row, { kind: "turn-fold" }>;
type WorkRow = Extract<Row, { kind: "work" }>;

/** What a run did, as its activity line says it. */
export interface BotRunSummary {
  readonly counts: Readonly<Partial<Record<BotRunVerb, number>>>;
  readonly hosts: ReadonlyArray<string>;
  readonly failed: boolean;
  readonly startedAt: string | null;
  readonly endedAt: string | null;
}

export type BotRunVerb =
  | "read"
  | "edit"
  | "command"
  | "web-search"
  | "file-search"
  | "browser"
  | "helper"
  | "memory"
  | "email"
  | "message"
  | "tool";

/** How a row shows in a bot chat, beyond what upstream put on it. */
export interface BotRowInfo {
  /** The user message that started this row's run; "" before the first one. */
  readonly segmentKey: string;
  /** A reply or activity line that opens a group of the bot's rows: avatar, name and time. */
  readonly leadsGroup?: boolean;
  /** A fold the bot chat added, for a run upstream left itemized; its toggle is ours. */
  readonly synthetic?: boolean;
  /** The fold of the run still going: its line says what the bot is doing so far. */
  readonly live?: boolean;
  /** A reply with more of its run's open steps after it: the steps' rail runs past it. */
  readonly betweenSteps?: boolean;
  readonly summary?: BotRunSummary | undefined;
}

const ROW_INFO = new WeakMap<object, BotRowInfo>();
/** The rows before bot-chat filtering, for the AI status phase, which reads the live work rows. */
const SOURCE_ROWS = new WeakMap<ReadonlyArray<Row>, ReadonlyArray<Row>>();

export function botRowInfo(row: object): BotRowInfo | undefined {
  return ROW_INFO.get(row);
}

export function botChatSourceRows<T>(rows: ReadonlyArray<T>): ReadonlyArray<T> {
  return (SOURCE_ROWS.get(rows as unknown as ReadonlyArray<Row>) as ReadonlyArray<T>) ?? rows;
}

const CARD_TOOL = /(^|[_.:])matter_bot_card/;

function workEntryToolName(entry: WorkLogEntry): string {
  const payload = entry.structuredPayload;
  if (payload?.type === "dynamic_tool" && payload.toolName) return payload.toolName;
  const data = entry.toolData;
  if (data && typeof data === "object") {
    const record = data as Record<string, unknown>;
    if (typeof record.toolName === "string") return record.toolName;
    if (typeof record.tool === "string") return record.tool;
  }
  return entry.toolTitle ?? "";
}

/** Bot cards are the bot's words to the reader, so they never fold into a run's steps. */
export function isMatterBotCardEntry(entry: WorkLogEntry): boolean {
  return CARD_TOOL.test(workEntryToolName(entry));
}

const HIDDEN_KINDS = new Set<Row["kind"]>([
  "work",
  "work-live",
  "work-toggle",
  "thinking",
  "viewed-images",
  "context-compaction",
  "attempt-fold",
]);

function isStepRow(row: Row): boolean {
  if (HIDDEN_KINDS.has(row.kind)) return !(row.kind === "context-compaction" && row.active);
  return row.kind === "event" && row.projectedItem.item.type === "subagent";
}

function rowRunId(row: Row): RunId | null {
  switch (row.kind) {
    case "work":
      return row.groupedEntries.find((entry) => entry.runId)?.runId ?? null;
    case "work-live":
      return row.entry.runId ?? null;
    case "work-toggle":
      return row.runId ?? null;
    case "event":
      return row.projectedItem.item.runId;
    default:
      return null;
  }
}

function verbOf(entry: WorkLogEntry): BotRunVerb | null {
  if (entry.itemType === "reasoning" || entry.tone === "thinking" || entry.tone === "info") {
    return null;
  }
  const name = workEntryToolName(entry).toLowerCase();
  if (CARD_TOOL.test(name)) return null;
  if (name.includes("memory") || name.includes("recall")) return "memory";
  if (name.includes("email") || name.includes("gmail")) return "email";
  if (
    name.includes("slack") ||
    name.includes("telegram") ||
    name.includes("discord") ||
    name.includes("imessage") ||
    name.includes("matter_bot_message") ||
    name.includes("matter_room_post")
  ) {
    return "message";
  }
  switch (toolGroupAction(entry)) {
    case "read":
      return "read";
    case "edit":
      return "edit";
    case "command":
      return "command";
    case "search":
      return "web-search";
    case "code-search":
    case "file-search":
      return "file-search";
    case "browser":
      return "browser";
    case "thread-create":
      return "helper";
    default:
      return entry.tone === "tool" || entry.tone === "error" ? "tool" : null;
  }
}

const URL_KEYS = ["url", "href", "uri", "page"];

/** The site a browser step was on, when its input names one. */
export function workEntryHost(entry: WorkLogEntry): string | null {
  const data = entry.toolData;
  const record =
    data && typeof data === "object"
      ? ((data as Record<string, unknown>).input ?? data)
      : undefined;
  const candidates =
    record && typeof record === "object"
      ? URL_KEYS.map((key) => (record as Record<string, unknown>)[key])
      : [];
  candidates.push(entry.detail, entry.label);
  for (const value of candidates) {
    if (typeof value !== "string") continue;
    const match = value.match(/https?:\/\/([^/\s"')]+)/);
    if (match?.[1]) return match[1].replace(/^www\./, "");
  }
  return null;
}

/** The run id upstream gives the fold of a run's work after a steer (MessagesTimeline.logic). */
function botSteerRunId(runId: RunId, steerEntryId: string): RunId {
  return `${runId}:steer:${steerEntryId}` as RunId;
}

/** Each run's summary, from its work entries (folded runs keep theirs out of the rows). */
export function summarizeBotRuns(
  entries: ReadonlyArray<TimelineEntry>,
): ReadonlyMap<RunId, BotRunSummary> {
  const byRun = new Map<
    RunId,
    {
      counts: Partial<Record<BotRunVerb, number>>;
      hosts: string[];
      failed: boolean;
      startedAt: string | null;
      endedAt: string | null;
    }
  >();
  const touch = (runId: RunId, at: string) => {
    let run = byRun.get(runId);
    if (!run) {
      run = { counts: {}, hosts: [], failed: false, startedAt: at, endedAt: at };
      byRun.set(runId, run);
    }
    if (run.startedAt === null || at < run.startedAt) run.startedAt = at;
    if (run.endedAt === null || at > run.endedAt) run.endedAt = at;
    return run;
  };
  // A steer splits its run: what follows it is summed under the key of upstream's "Continued"
  // fold, so that line says what the run did after the steer instead of repeating the run's line.
  const steered = new Map<RunId, RunId>();
  const keyOf = (runId: RunId) => steered.get(runId) ?? runId;
  for (const timelineEntry of entries) {
    if (timelineEntry.kind === "message") {
      const { message } = timelineEntry;
      const runId = message.runId;
      if (!runId) continue;
      if (message.role === "assistant") {
        touch(keyOf(runId), message.updatedAt ?? timelineEntry.createdAt);
      } else if (
        message.role === "user" &&
        (message.inputIntent === "steer" || message.inputIntent === "promoted_queued_to_steer")
      ) {
        steered.set(runId, botSteerRunId(runId, timelineEntry.id));
      }
      continue;
    }
    if (timelineEntry.kind !== "work") continue;
    const entry = timelineEntry.entry;
    if (!entry.runId) continue;
    const runId = keyOf(entry.runId);
    const run = touch(runId, entry.createdAt);
    const verb = verbOf(entry);
    if (verb) run.counts[verb] = (run.counts[verb] ?? 0) + 1;
    if (verb === "browser") {
      const host = workEntryHost(entry);
      if (host && !run.hosts.includes(host)) run.hosts.push(host);
    }
    if (entry.tone === "error" || entry.toolLifecycleStatus === "failed") run.failed = true;
  }
  return byRun;
}

function setInfo(row: object, info: BotRowInfo) {
  const current = ROW_INFO.get(row);
  if (
    current &&
    current.segmentKey === info.segmentKey &&
    current.leadsGroup === info.leadsGroup &&
    current.synthetic === info.synthetic &&
    current.live === info.live &&
    current.betweenSteps === info.betweenSteps &&
    current.summary === info.summary
  ) {
    return;
  }
  ROW_INFO.set(row, info);
}

const GROUP_GAP_MS = 5 * 60_000;

export interface BotRowsCache {
  readonly cards: WeakMap<WorkRow, WorkRow>;
  readonly folds: Map<string, FoldRow>;
}

export function createBotRowsCache(): BotRowsCache {
  return { cards: new WeakMap(), folds: new Map() };
}

/**
 * A bot chat's rows: each run's steps fold away behind its activity line (upstream's turn fold, or
 * one added here for a run upstream leaves itemized) unless the reader opened them, and the bot's
 * replies are grouped for avatars. Bot cards always stay.
 */
export function presentBotChatRows(
  rows: ReadonlyArray<Row>,
  presentation: Pick<MatterBotChatPresentation, "openSteps" | "showAllSteps">,
  summaries: ReadonlyMap<RunId, BotRunSummary>,
  cache: BotRowsCache,
): Row[] {
  // Pass 1: each run segment's fold, whether it runs, and its first step row.
  interface Segment {
    fold: FoldRow | null;
    live: boolean;
    firstStep: Row | null;
    lastStepIndex: number;
    runId: RunId | null;
  }
  const segments = new Map<string, Segment>();
  let key = "";
  const segmentOf = (segmentKey: string) => {
    let segment = segments.get(segmentKey);
    if (!segment) {
      segment = { fold: null, live: false, firstStep: null, lastStepIndex: -1, runId: null };
      segments.set(segmentKey, segment);
    }
    return segment;
  };
  for (const [index, row] of rows.entries()) {
    if (row.kind === "message" && row.message.role === "user") {
      key = row.message.id;
      continue;
    }
    const segment = segmentOf(key);
    if (row.kind === "turn-fold") segment.fold ??= row;
    else if (row.kind === "working") segment.live = true;
    else if (isStepRow(row)) {
      segment.firstStep ??= row;
      segment.lastStepIndex = index;
      segment.runId ??= rowRunId(row);
    }
  }

  const out: Row[] = [];
  key = "";
  // When the bot last showed something (an activity line, a reply, a card); the user's turn ends it.
  let botAt: number | null = null;
  // An activity line hands on its run's last moment, so a long run's reply stays in its group.
  const leads = (createdAt: string | undefined, endedAt?: string | null) => {
    const at = createdAt ? Date.parse(createdAt) : Number.NaN;
    const startsGroup = botAt === null || !(at - botAt <= GROUP_GAP_MS);
    const last = endedAt ? Date.parse(endedAt) : at;
    if (!Number.isNaN(last)) botAt = botAt === null ? last : Math.max(botAt, last);
    return startsGroup;
  };
  // Upstream heads a live run with its working row; a messenger shows the typing row last.
  let typing: Row | null = null;
  const flushTyping = () => {
    if (!typing) return;
    // Its face stands only when nothing of the bot's shows above it in this turn.
    setInfo(typing, { segmentKey: key, leadsGroup: botAt === null });
    out.push(typing);
    typing = null;
  };
  // A turn can hold several runs' folds (a wake, a steer): steps follow the fold above them.
  let fold: FoldRow | null = null;
  for (const [index, row] of rows.entries()) {
    if (row.kind === "message" && row.message.role === "user") {
      flushTyping();
      key = row.message.id;
      botAt = null;
      fold = null;
    }
    const segment = segmentOf(key);
    if (row.kind === "turn-fold") fold = row;
    const shown =
      presentation.showAllSteps || (fold ? fold.expanded : presentation.openSteps.has(key));

    if (row.kind === "turn-fold") {
      const summary = summaries.get(row.runId);
      setInfo(row, {
        segmentKey: key,
        summary,
        leadsGroup: leads(row.createdAt, summary?.endedAt),
      });
    }
    // The live run gets its line too, so a run reads the same before and after it ends.
    if (row === segment.firstStep && !segment.fold && !presentation.showAllSteps) {
      const createdAt = row.createdAt ?? "";
      const endedAt = segment.runId ? summaries.get(segment.runId)?.endedAt : null;
      const at = leads(createdAt, endedAt);
      out.push(
        syntheticFold(cache, key, segment.runId, createdAt, shown, summaries, at, segment.live),
      );
    }
    if (isStepRow(row) && !shown) {
      const card = row.kind === "work" ? cardsOnly(cache, row) : null;
      if (card) {
        setInfo(card, { segmentKey: key });
        out.push(card);
        leads(card.createdAt);
      }
      continue;
    }
    if (row.kind === "message" && row.message.role === "assistant") {
      const betweenSteps = shown && segment.lastStepIndex > index;
      setInfo(row, {
        segmentKey: key,
        leadsGroup: leads(row.createdAt),
        ...(betweenSteps ? { betweenSteps } : {}),
      });
    } else if (row.kind === "working") {
      typing = row;
      continue;
    } else if (row.kind === "sent-message") {
      setInfo(row, { segmentKey: key, leadsGroup: botAt === null });
    }
    out.push(row);
  }
  flushTyping();
  // Drop folds the cache kept for segments that no longer need one.
  if (cache.folds.size > 200) cache.folds.clear();
  SOURCE_ROWS.set(out, rows);
  return out;
}

function cardsOnly(cache: BotRowsCache, row: WorkRow): WorkRow | null {
  if (!row.groupedEntries.some(isMatterBotCardEntry)) return null;
  const cached = cache.cards.get(row);
  if (cached) return cached;
  const cards = row.groupedEntries.filter(isMatterBotCardEntry);
  const next: WorkRow =
    cards.length === row.groupedEntries.length
      ? row
      : { ...row, id: `${row.id}:cards`, groupedEntries: cards };
  cache.cards.set(row, next);
  return next;
}

function syntheticFold(
  cache: BotRowsCache,
  segmentKey: string,
  runId: RunId | null,
  createdAt: string,
  expanded: boolean,
  summaries: ReadonlyMap<RunId, BotRunSummary>,
  leadsGroup: boolean,
  live: boolean,
): FoldRow {
  const id = `bot-steps:${segmentKey}`;
  const summary = runId ? summaries.get(runId) : undefined;
  const cached = cache.folds.get(id);
  const row: FoldRow =
    cached && cached.expanded === expanded && cached.runId === (runId ?? cached.runId)
      ? cached
      : {
          kind: "turn-fold",
          id,
          createdAt,
          runId: runId ?? ("" as RunId),
          label: "",
          expanded,
        };
  cache.folds.set(id, row);
  setInfo(row, { segmentKey, synthetic: true, summary, leadsGroup, live });
  return row;
}
