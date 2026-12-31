import { deriveLiveActivitySummary } from "@t3tools/client-runtime/matter/live-activity-summary";
import { toolGroupAction } from "@t3tools/client-runtime/work-log/presentation";
import type { RunId } from "@t3tools/contracts/baseSchemas";
import type { OrchestrationV2TurnItem } from "@t3tools/contracts/orchestrationV2";
import {
  cleanIntentLabel,
  conciseLivePhrase,
  gerundizePhrase,
} from "@t3tools/shared/matterLiveIntent";

import { isMatterBotCardToolItem } from "../cards/matterBotCardEntry";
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
  /** A reply or activity line that opens a group of the bot's rows. */
  readonly leadsGroup?: boolean;
  /** Centered timestamp cluster divider shown above this row when a new time cluster starts. */
  readonly timeDividerAt?: string | undefined;
  /** A fold the bot chat added, for a run upstream left itemized; its toggle is ours. */
  readonly synthetic?: boolean;
  /** The fold of the run still going: its line says what the bot is doing so far. */
  readonly live?: boolean;
  /** A reply with more of its run's open steps after it: the steps' rail runs past it. */
  readonly betweenSteps?: boolean;
  /** A line shown only because the reader revealed its turn's steps from a message: it hides them. */
  readonly revealed?: boolean;
  readonly summary?: BotRunSummary | undefined;
}

const ROW_INFO = new WeakMap<object, BotRowInfo>();
/** The rows before bot-chat filtering, for the AI status phase, which reads the live work rows. */
const SOURCE_ROWS = new WeakMap<ReadonlyArray<Row>, ReadonlyArray<Row>>();

export function botRowInfo(row: object): BotRowInfo | undefined {
  return ROW_INFO.get(row);
}

/**
 * The turn whose hidden steps a bot message reveals ("Show tool calls"), by its row and by its
 * message (the hover actions see only the message). Upstream folds still collapsed are opened too.
 */
export interface BotStepsTarget {
  readonly segmentKey: string;
  readonly collapsedFoldRunIds: ReadonlyArray<RunId>;
}

const STEPS_TARGET = new WeakMap<object, BotStepsTarget>();

export function botStepsTarget(rowOrMessage: object): BotStepsTarget | undefined {
  return STEPS_TARGET.get(rowOrMessage);
}

export function botChatSourceRows<T>(rows: ReadonlyArray<T>): ReadonlyArray<T> {
  return (SOURCE_ROWS.get(rows as unknown as ReadonlyArray<Row>) as ReadonlyArray<T>) ?? rows;
}

function workEntryToolName(entry: WorkLogEntry): string {
  const payload = entry.projectedItem?.item ?? entry.structuredPayload;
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
  const item = entry.projectedItem?.item ?? entry.structuredPayload;
  return !!item && isMatterBotCardToolItem(item);
}

/** What stays in a bot chat with the steps hidden: cards, answered questions and run errors. */
function isKeptEntry(entry: WorkLogEntry): boolean {
  if (isMatterBotCardEntry(entry) || entry.questionAnswer !== undefined) return true;
  const item = entry.projectedItem?.item;
  return item?.type === "error" && item.status === "failed" && item.parentItemId === null;
}

/** Rows that say something to the reader, which can carry the turn's "Show tool calls". */
const CARRIER_KINDS = new Set<Row["kind"]>([
  "message",
  "assistant-meta",
  "sent-message",
  "event",
  "proposed-plan",
  "html-render",
  "mcp-app",
]);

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

function isSteerUserRow(row: Row): boolean {
  return (
    row.kind === "message" &&
    row.message.role === "user" &&
    (row.message.inputIntent === "steer" || row.message.inputIntent === "promoted_queued_to_steer")
  );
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
  if (isMatterBotCardEntry(entry) || name.endsWith("matter_bot_message_user")) return null;
  if (name.endsWith("matter_bot_web_search")) return "web-search";
  if (name.endsWith("matter_bot_web_fetch")) return "browser";
  if (name.endsWith("matter_bot_remember") || name.includes("matter_bot_scratchpad_"))
    return "memory";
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
  const item = entry.projectedItem?.item ?? entry.structuredPayload;
  if (
    item?.type === "dynamic_tool" &&
    item.input &&
    typeof item.input === "object" &&
    "url" in item.input
  )
    candidates.unshift(item.input.url);
  candidates.push(entry.detail, entry.label);
  for (const value of candidates) {
    if (typeof value !== "string") continue;
    const link = value.match(/https?:\/\/[^\s"')]+/i)?.[0];
    if (link && URL.canParse(link)) return new URL(link).hostname.replace(/^www\./, "");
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
    current.timeDividerAt === info.timeDividerAt &&
    current.synthetic === info.synthetic &&
    current.live === info.live &&
    current.betweenSteps === info.betweenSteps &&
    current.revealed === info.revealed &&
    current.summary === info.summary
  ) {
    return;
  }
  ROW_INFO.set(row, info);
}

export const GROUP_GAP_MS = 5 * 60_000;
const TIME_DIVIDER_GAP_MS = 20 * 60_000;

/** Whether a message opens a new time cluster: the first, a new day, or after a long pause. */
export function startsTimeCluster(previousMs: number | null, ms: number): boolean {
  return (
    previousMs === null ||
    ms - previousMs >= TIME_DIVIDER_GAP_MS ||
    new Date(ms).toDateString() !== new Date(previousMs).toDateString()
  );
}

export interface BotRowsCache {
  readonly cards: WeakMap<WorkRow, WorkRow>;
  readonly folds: Map<string, FoldRow>;
  /** Rows redrawn once their turn gains or loses hidden steps, so their actions follow. */
  readonly carriers: WeakMap<Row, { readonly key: string; readonly row: Row }>;
}

export function createBotRowsCache(): BotRowsCache {
  return { cards: new WeakMap(), folds: new Map(), carriers: new WeakMap() };
}

/** The row to draw for `row`, a new object whenever the turn it can reveal changes. */
function carrierRow(cache: BotRowsCache, row: Row, key: string): Row {
  const seen = cache.carriers.get(row);
  if (!seen) {
    cache.carriers.set(row, { key, row });
    return row;
  }
  if (seen.key === key) return seen.row;
  const next = { ...row } as Row;
  cache.carriers.set(row, { key, row: next });
  return next;
}

/**
 * A bot chat's rows: a turn's steps hide until "Show tool calls" on one of its messages opens
 * them (`openSteps`), and a turn with no message to carry that keeps its folded activity line so
 * they stay reachable. Cards, answered questions and run errors always stay.
 */
export function presentBotChatRows(
  rows: ReadonlyArray<Row>,
  presentation: Pick<MatterBotChatPresentation, "openSteps" | "showAllSteps">,
  summaries: ReadonlyMap<RunId, BotRunSummary>,
  cache: BotRowsCache,
): Row[] {
  // Pass 1: each turn's folds, whether it runs, its first step row and what can reveal its steps.
  interface Segment {
    fold: FoldRow | null;
    collapsedFolds: RunId[];
    live: boolean;
    firstStep: Row | null;
    lastStepIndex: number;
    runId: RunId | null;
    carried: boolean;
  }
  const segments = new Map<string, Segment>();
  let key = "";
  let inLiveRun = false;
  const segmentOf = (segmentKey: string) => {
    let segment = segments.get(segmentKey);
    if (!segment) {
      segment = {
        fold: null,
        collapsedFolds: [],
        live: false,
        firstStep: null,
        lastStepIndex: -1,
        runId: null,
        carried: false,
      };
      segments.set(segmentKey, segment);
    }
    return segment;
  };
  for (const [index, row] of rows.entries()) {
    if (row.kind === "message" && row.message.role === "user") {
      // Mid-turn follow-ups stay in the turn they steered so pre-steer work does not split off an
      // orphan activity line or strand the live typing row above the user's latest message.
      if (!isSteerUserRow(row)) {
        key = row.message.id;
      }
      if (inLiveRun) segmentOf(key).live = true;
      continue;
    }
    const segment = segmentOf(key);
    if (row.kind === "turn-fold") {
      segment.fold ??= row;
      if (!row.expanded) segment.collapsedFolds.push(row.runId);
    } else if (row.kind === "working") {
      inLiveRun = true;
      segment.live = true;
    } else if (isStepRow(row)) {
      segment.firstStep ??= row;
      segment.lastStepIndex = index;
      segment.runId ??= rowRunId(row);
      if (row.kind === "work" && row.groupedEntries.some(isKeptEntry)) segment.carried = true;
    } else if (CARRIER_KINDS.has(row.kind)) segment.carried = true;
  }
  const targets = new Map<string, BotStepsTarget>();
  const targetOf = (segmentKey: string, segment: Segment) => {
    if (!segment.fold && !segment.firstStep) return null;
    let target = targets.get(segmentKey);
    if (!target) {
      target = { segmentKey, collapsedFoldRunIds: segment.collapsedFolds };
      targets.set(segmentKey, target);
    }
    return target;
  };

  const out: Row[] = [];
  key = "";
  // When the bot last showed something (an activity line, a reply, a card); the user's turn ends it.
  let botAt: number | null = null;
  // Last timestamped visible row, for centered Grok/iMessage-style time cluster dividers.
  let lastDividerMs: number | null = null;
  const timeDividerFor = (createdAt: string | undefined): string | undefined => {
    if (!createdAt) return undefined;
    const ms = Date.parse(createdAt);
    if (!Number.isFinite(ms)) return undefined;
    const starts = startsTimeCluster(lastDividerMs, ms);
    lastDividerMs = ms;
    return starts ? createdAt : undefined;
  };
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
    const segment = segmentOf(key);
    const target = targetOf(key, segment);
    const drawn = carrierRow(cache, typing, target ? key : "");
    // Its face stands only when nothing of the bot's shows above it in this turn.
    setInfo(drawn, { segmentKey: key, leadsGroup: botAt === null });
    if (target) STEPS_TARGET.set(drawn, target);
    else STEPS_TARGET.delete(drawn);
    out.push(drawn);
    typing = null;
  };
  // A row that can reveal its turn's steps knows which turn, by itself and by its message.
  const pushCarrier = (row: Row, segment: Segment, info: BotRowInfo) => {
    const target = targetOf(key, segment);
    const drawn = carrierRow(cache, row, target ? key : "");
    setInfo(drawn, info);
    for (const holder of [drawn, "message" in drawn ? drawn.message : null]) {
      if (!holder) continue;
      if (target) STEPS_TARGET.set(holder, target);
      else STEPS_TARGET.delete(holder);
    }
    out.push(drawn);
  };
  // A turn can hold several runs' folds (a wake, a steer): steps follow the fold above them.
  let fold: FoldRow | null = null;
  for (const [index, row] of rows.entries()) {
    if (row.kind === "message" && row.message.role === "user") {
      if (!isSteerUserRow(row)) {
        key = row.message.id;
      }
      botAt = null;
      fold = null;
      const timeDividerAt = timeDividerFor(row.message.createdAt ?? row.createdAt);
      setInfo(row, { segmentKey: key, ...(timeDividerAt ? { timeDividerAt } : {}) });
      out.push(row);
      continue;
    }
    const segment = segmentOf(key);
    if (row.kind === "turn-fold") fold = row;
    // Steps are revealed from a message of the turn; a turn with none keeps its folded line.
    const revealed = presentation.showAllSteps || presentation.openSteps.has(key);
    const folded = !segment.carried && !segment.live;
    const lined = revealed || folded;
    // A folded turn's line opens its steps as it always has; a revealed one shows them.
    const shown = folded && fold ? fold.expanded : revealed && (fold ? fold.expanded : true);

    if (row.kind === "turn-fold") {
      if (!lined) continue;
      const summary = summaries.get(row.runId);
      const timeDividerAt = timeDividerFor(row.createdAt);
      setInfo(row, {
        segmentKey: key,
        summary,
        leadsGroup: leads(row.createdAt, summary?.endedAt),
        ...(timeDividerAt ? { timeDividerAt } : {}),
        ...(revealed && segment.carried ? { revealed } : {}),
      });
      out.push(row);
      continue;
    }
    // The live run gets its line too, so a run reads the same before and after it ends.
    if (row === segment.firstStep && !segment.fold && !presentation.showAllSteps && lined) {
      const createdAt = row.createdAt ?? "";
      const endedAt = segment.runId ? summaries.get(segment.runId)?.endedAt : null;
      const at = leads(createdAt, endedAt);
      const timeDividerAt = timeDividerFor(createdAt || undefined);
      out.push(
        syntheticFold(
          cache,
          key,
          segment.runId,
          createdAt,
          shown,
          summaries,
          at,
          segment.live,
          timeDividerAt,
        ),
      );
    }
    if (isStepRow(row)) {
      const card = !shown && row.kind === "work" ? keptOnly(cache, row) : null;
      if (shown) out.push(row);
      else if (card) {
        leads(card.createdAt);
        pushCarrier(card, segment, { segmentKey: key });
      }
      continue;
    }
    if (row.kind === "message" && row.message.role === "assistant") {
      const betweenSteps = shown && segment.lastStepIndex > index;
      const timeDividerAt = timeDividerFor(row.message.createdAt ?? row.createdAt);
      pushCarrier(row, segment, {
        segmentKey: key,
        leadsGroup: leads(row.createdAt),
        ...(timeDividerAt ? { timeDividerAt } : {}),
        ...(betweenSteps ? { betweenSteps } : {}),
      });
      continue;
    }
    if (row.kind === "working") {
      typing = row;
      continue;
    }
    if (row.kind === "sent-message") {
      const timeDividerAt = timeDividerFor(row.createdAt);
      pushCarrier(row, segment, {
        segmentKey: key,
        leadsGroup: leads(row.createdAt),
        ...(timeDividerAt ? { timeDividerAt } : {}),
      });
      continue;
    }
    if (row.kind !== "message" && CARRIER_KINDS.has(row.kind)) {
      pushCarrier(row, segment, { segmentKey: key });
      continue;
    }
    out.push(row);
  }
  flushTyping();
  // Drop folds the cache kept for segments that no longer need one.
  if (cache.folds.size > 200) cache.folds.clear();
  SOURCE_ROWS.set(out, rows);
  return out;
}

function keptOnly(cache: BotRowsCache, row: WorkRow): WorkRow | null {
  if (!row.groupedEntries.some(isKeptEntry)) return null;
  const cached = cache.cards.get(row);
  if (cached) return cached;
  const cards = row.groupedEntries.filter(isKeptEntry);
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
  timeDividerAt?: string,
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
  setInfo(row, {
    segmentKey,
    synthetic: true,
    summary,
    leadsGroup,
    live,
    ...(timeDividerAt ? { timeDividerAt } : {}),
  });
  return row;
}

/**
 * Derives a specific, human-readable live activity phrase from the current turn's unfiltered
 * timeline rows when the thread projection atom has not produced one (e.g., fresh work rows or
 * isolated timeline harnesses).
 */
export function liveBotActivityFromRows(
  rows: ReadonlyArray<Row>,
  m: Parameters<typeof deriveLiveActivitySummary>[2],
): string | null {
  const items: OrchestrationV2TurnItem[] = [];
  let fallbackEntry: WorkLogEntry | null = null;
  for (let index = rows.length - 1; index >= 0; index -= 1) {
    const row = rows[index]!;
    if (row.kind === "message" && row.message.role === "user") break;
    if (row.kind === "work-live") {
      const item = row.entry.projectedItem?.item ?? row.entry.structuredPayload;
      if (item) items.push(item);
      else fallbackEntry ??= row.entry;
    } else if (row.kind === "work") {
      for (let at = row.groupedEntries.length - 1; at >= 0; at -= 1) {
        const entry = row.groupedEntries[at]!;
        const item = entry.projectedItem?.item ?? entry.structuredPayload;
        if (item) items.push(item);
        else fallbackEntry ??= entry;
      }
    } else if (row.kind === "thinking" && row.label) {
      const cleaned = cleanIntentLabel(row.label);
      if (cleaned) return conciseLivePhrase(gerundizePhrase(cleaned));
    }
  }
  if (items.length > 0) {
    items.reverse();
    const summary = deriveLiveActivitySummary(
      { runs: [], visibleTurnItems: items.map((item) => ({ item })) },
      undefined,
      m,
    );
    if (summary?.phrase) return summary.phrase;
  }
  if (fallbackEntry) {
    const raw = fallbackEntry.detail || fallbackEntry.toolTitle || fallbackEntry.label;
    const cleaned = cleanIntentLabel(raw);
    if (cleaned) return conciseLivePhrase(gerundizePhrase(cleaned));
  }
  return null;
}
