import {
  CHAT_ACTIVITY,
  CHAT_PROSE,
  CHAT_ROW_FOOT,
  chatRowLead,
  type ChatRowShape,
} from "./chatSpacing";
import { chatArtifactRevision, type ChatRevision } from "./chatArtifactRows";
import { hideBotTurnItem } from "@t3tools/shared/orchestrationV2Timeline";
import { sentMessageFromToolItem } from "@t3tools/shared/toolOutput";
import { steerReceipt, type SteerReceipt } from "@t3tools/client-runtime/matter/steer-receipt";
import type { MatterAiStatusPhase } from "@t3tools/client-runtime/matter/ai-status";
import {
  placeSideAnswers,
  readSideAnswer,
  sideAnswerMessageId,
  takeSideAnswers,
} from "@t3tools/client-runtime/matter/side-answer";
import {
  foldMatterTurnSteps,
  matterStepsCount,
  tallyMatterSteps,
  withoutAnswerMessages,
  type MatterStepsTally,
  type MatterTurnSteps,
} from "@t3tools/client-runtime/matter/turn-steps";
import type { ThreadHistoryRow } from "@t3tools/client-runtime/state/thread-history-merge";
import { isMatterReminder } from "@t3tools/client-runtime/work-log/thread-feed";
import { MessageId } from "@t3tools/contracts/baseSchemas";
import type { OrchestrationV2ProjectedTurnItem } from "@t3tools/contracts/orchestrationV2";
import * as DateTime from "effect/DateTime";

import {
  BOT_GROUP_GAP_MS,
  encodeBotActivity,
  isMatterBotCardItem,
  isMatterBotCardReceipt,
} from "./bot/botChatRows";
import { chatUserWaitMs, isUserWaitItem } from "./cards/chatAiStatus";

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

/** What a chat says about itself between messages: quiet rows here, left out of a bot's chat. */
const NOTICE_TYPES: ReadonlySet<string> = new Set([
  "notification",
  "compaction",
  "error",
  "run_interrupt_result",
  "handoff",
  "fork",
  "thread_created",
]);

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
  /** How much of that span the agent didn't work: a question or approval waited, or a wake did. */
  readonly waitedMs: number;
  /** A step is still running. */
  readonly live: boolean;
  readonly open: boolean;
  /** How a settled turn's line opens; null when it holds only notices. Unset inside a turn. */
  readonly label?: MatterTurnSteps["label"];
  readonly stop?: MatterTurnSteps["stop"];
  readonly tally: MatterStepsTally;
  /** Earlier deferred work inside a running turn, kept folded apart from its live steps. */
  readonly earlier?: boolean;
  /** Source item IDs of deferred-work anchors whose omitted steps load when expanded. */
  readonly deferredWorkItemIds?: ReadonlyArray<string>;
  /** A bot chat's activity line: its steps by phase (`encodeBotActivity`) and how many failed. */
  readonly activity?: string;
  readonly failed?: number;
}

type SentSpacing = {
  readonly joinsPrevious?: true;
  readonly joinsNext?: true;
};

export const SENT_ROW_LEAD = 14;

/** A bot's bubbles on the flat Duo in landscape: each row holds the gap above it, none below. */
export const STAGE_BUBBLE_GAP = 8;

export function sentSpacing(row: ChatRow | undefined, bot = false, stage = false) {
  const sent = row?.kind === "user" || row?.kind === "pending" ? row : undefined;
  if (!bot) return { paddingTop: row?.lead ?? 0, paddingBottom: CHAT_ROW_FOOT.sent };
  return {
    paddingTop:
      sent?.timeDividerMs !== undefined
        ? 0
        : sent?.afterCard
          ? 10
          : sent?.joinsPrevious
            ? stage
              ? STAGE_BUBBLE_GAP
              : 2
            : SENT_ROW_LEAD,
    paddingBottom: stage ? 0 : 2,
  };
}

export type ChatRow = {
  readonly timeDividerMs?: number;
  readonly afterCard?: true;
  /** In an agent's chat, the padding above the row (`chatRowLead`). */
  readonly lead?: number;
  /** The open group that shows this row; a folded one leaves it out. */
  readonly groupKey?: string;
} & (
  | (SentSpacing & {
      readonly kind: "user";
      readonly key: string;
      readonly entry: ChatTurnEntry;
      readonly item: ChatUserItem;
      /**
       * Sent as a steer: the newest message carries its receipt; an earlier steer says only that
       * it was one, as Messages keeps a receipt only under the newest message.
       */
      readonly steer: SteerReceipt | "earlier" | null;
    })
  | (SentSpacing & {
      readonly kind: "pending";
      readonly key: string;
      readonly message: ChatPendingMessage;
    })
  | {
      readonly kind: "assistant";
      readonly key: string;
      readonly entry: ChatTurnEntry;
      readonly item: ChatAssistantItem;
      /** The turn's last reply, done streaming: it carries the turn's actions. */
      readonly final: boolean;
      /** With work details hidden, its turn's work, which a tap on it unfolds or folds. */
      readonly groups: ReadonlyArray<ChatWorkGroup>;
      /** A side answer, posted beside a running turn: it is nobody's reply but its message's. */
      readonly sideAnswer?: {
        /** Names the message only where that message isn't right above it. */
        readonly quote: string;
      };
      /** In a bot chat, the first of a run of the bot's messages: it carries the name. */
      readonly botLead?: boolean;
      /** In a bot chat, the last of a run of the bot's messages: it carries the avatar. */
      readonly botLast?: boolean;
    }
  | {
      readonly kind: "card";
      readonly artifact?: ChatRevision;
      /** Subagents launched together, whose rows (`groupKey`) show under this one while open. */
      readonly batch?: {
        readonly key: string;
        readonly open: boolean;
        readonly entries: ReadonlyArray<ChatTurnEntry>;
      };
      /** One of an open batch's rows. */
      readonly member?: true;
      readonly key: string;
      readonly entry: ChatTurnEntry;
    }
  | { readonly kind: "work-group"; readonly key: string; readonly group: ChatWorkGroup }
  | {
      readonly kind: "work";
      readonly key: string;
      readonly entry: ChatTurnEntry;
      readonly groupKey: string;
      readonly last: boolean;
      /** One of the newest steps, shown under its folded group (`openTail`). */
      readonly tail?: true;
    }
);

export function reactionMessageId(entry: ChatTurnEntry, threadId: string) {
  const { item } = entry;
  if (
    entry.visibility !== "local" ||
    entry.sourceThreadId !== threadId ||
    item.threadId !== threadId ||
    item.parentItemId !== null ||
    item.status !== "completed" ||
    entry.memoryUpkeep
  )
    return null;
  if (item.type === "assistant_message")
    return !item.streaming && (!item.phase || item.phase === "final_answer")
      ? item.messageId
      : null;
  return item.type === "user_message" &&
    item.createdBy === "user" &&
    !item.scheduledTaskId &&
    !item.messageId.startsWith("scheduled-task-message:") &&
    !item.senderThreadId
    ? item.messageId
    : null;
}

export interface ChatRowOptions {
  readonly artifactThreadId?: string | null;
  readonly hasCard: (type: string) => boolean;
  /** The reader's own fold choices by group key; a group without one uses its default. */
  readonly folds: ReadonlyMap<string, boolean>;
  /** The thread is working, so its trailing work group is live and open. */
  readonly working: boolean;
  /** The newest turn has ended with no room to fold its steps, so they stay as they ran. */
  readonly holdsSteps?: boolean;
  /** By message id: the row of the spoken words a message takes over, whose key it keeps. */
  readonly spokenRows?: ReadonlyMap<string, string>;
  /**
   * Hide Work Details: a folded group drops its header when the reply after it owns it (a tap on
   * the reply unfolds it) or when it is the live one (the status line unfolds it), and the live
   * group starts folded.
   */
  readonly hideWork?: boolean;
  /**
   * How many of a running turn's newest steps stand under its folded line, which counts the ones
   * before them: a subagent's own chat has nothing else to show while it works.
   */
  readonly openTail?: number;
  /** Messages left out of `entries` because they wait in the queue. */
  readonly queued?: ReadonlySet<string>;
  /**
   * A bot's chat: each run of work is one activity line, folded until the reader shows its steps,
   * the live one standing in the status line, and bot cards stay rows of their own.
   */
  readonly bot?: {
    readonly direct?: boolean;
    readonly phaseOf: (item: TurnItem) => MatterAiStatusPhase | null;
  } | null;
}

export interface ChatTranscriptRows {
  readonly rows: ReadonlyArray<ChatRow>;
  /** The turn's trailing group while the thread works, shown or not. */
  readonly live: ChatWorkGroup | null;
  /** Groups whose header is left out, so rows that join when one unfolds grow in. */
  readonly hidden: ReadonlySet<string>;
  /** Messages a folded turn leaves out, with the group that shows each. */
  readonly folded: ReadonlyMap<string, string>;
  /**
   * In a bot's chat, when its newest run of messages last spoke, while nothing the reader sent
   * follows it: a status line that soon after continues that run. Null otherwise.
   */
  readonly botTailMs: number | null;
}

const RUNNING_STATUSES: ReadonlySet<string> = new Set(["pending", "running"]);
const NO_GROUPS: ReadonlyArray<ChatWorkGroup> = [];
const NO_TURN_STEPS: ReadonlyMap<string, MatterTurnSteps> = new Map();

const sentMessageOf = (item: TurnItem) =>
  item.type === "dynamic_tool" && item.status === "completed"
    ? sentMessageFromToolItem(item)
    : undefined;

function itemStartMs(item: TurnItem): number {
  return DateTime.toEpochMillis(item.startedAt ?? item.updatedAt);
}

function itemEndMs(item: TurnItem): number {
  return DateTime.toEpochMillis(item.completedAt ?? item.updatedAt);
}

function workAnchorIdOf(entry: ChatTurnEntry): string | undefined {
  return (entry as ThreadHistoryRow).workAnchorId;
}

function splitWorkRun(
  run: ReadonlyArray<ChatTurnEntry>,
  splitEarlier: boolean,
): ReadonlyArray<{ readonly entries: ReadonlyArray<ChatTurnEntry>; readonly earlier: boolean }> {
  if (
    !splitEarlier ||
    !run.some(
      (entry) => entry.item.deferredWork !== undefined || workAnchorIdOf(entry) !== undefined,
    )
  ) {
    return [{ entries: run, earlier: false }];
  }
  const chunks: Array<{ readonly entries: ChatTurnEntry[]; readonly earlier: boolean }> = [];
  let currentKey: string | null = null;
  for (const entry of run) {
    const anchorKey =
      entry.item.deferredWork !== undefined
        ? `deferred:${entry.sourceItemId}`
        : workAnchorIdOf(entry) !== undefined
          ? `anchor:${workAnchorIdOf(entry)}`
          : null;
    const previous = chunks.at(-1);
    if (previous !== undefined && currentKey === anchorKey) {
      previous.entries.push(entry);
    } else {
      chunks.push({ entries: [entry], earlier: anchorKey !== null });
      currentKey = anchorKey;
    }
  }
  return chunks;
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
  return buildChatTranscriptRows(entries, pending, options).rows;
}

export function buildChatTranscriptRows(
  allEntries: ReadonlyArray<ChatTurnEntry>,
  pending: ReadonlyArray<ChatPendingMessage>,
  options: ChatRowOptions,
): ChatTranscriptRows {
  // Side answers go back in under their messages once the turn's own rows stand.
  const side = takeSideAnswers(
    withoutAnswerMessages(allEntries),
    (entry) => sideAnswerMessageId(entry.item),
    (entry) => (entry.item.type === "user_message" ? entry.item.messageId : null),
  );
  const toQueued: ChatTurnEntry[] = [];
  const entries = !options.queued?.size
    ? side.rest
    : side.rest.filter((entry) => {
        const messageId = sideAnswerMessageId(entry.item);
        if (messageId === null || !options.queued!.has(messageId)) return true;
        toQueued.push(entry);
        return false;
      });
  const rows: ChatRow[] = [];
  const bot = options.bot ?? null;
  const hideWork = options.hideWork === true;
  const hidden = new Set<string>();
  let liveGroup: ChatWorkGroup | null = null;
  let run: ChatTurnEntry[] = [];

  // Hide Work Details: each reply owns the work that led to it (back to the turn's previous
  // reply), and a turn's last reply also owns the work after it. A turn runs from one message the
  // reader sent to the next.
  let unowned: ChatWorkGroup[] = [];
  let lastReply: string | null = null;
  const owned = new Map<string, ChatWorkGroup[]>();
  const own = (replyKey: string, groups: ReadonlyArray<ChatWorkGroup>) => {
    if (groups.length > 0) owned.set(replyKey, [...(owned.get(replyKey) ?? []), ...groups]);
  };
  const endTurn = () => {
    if (lastReply !== null) own(lastReply, unowned);
    unowned = [];
    lastReply = null;
  };

  const undelivered = pending.filter(
    (message) =>
      !entries.some(
        ({ item }) => item.type === "user_message" && item.messageId === message.messageId,
      ),
  );
  // Until the server's copy of a new message lands, the turn above it is already over.
  const newest = entries.at(-1)?.item;
  const turnRuns =
    options.working &&
    !(
      undelivered.length > 0 &&
      newest?.type === "assistant_message" &&
      !newest.streaming &&
      newest.phase !== "commentary"
    );
  const artifactOf = (entry: ChatTurnEntry) =>
    !bot && options.artifactThreadId
      ? chatArtifactRevision(entry, options.artifactThreadId)
      : undefined;
  const turnSteps =
    bot === null
      ? foldMatterTurnSteps(entries, {
          working: turnRuns,
          holdsNewest: options.holdsSteps === true && undelivered.length === 0,
          stays: (entry) =>
            hideBotTurnItem(entry.item) ||
            artifactOf(entry) !== undefined ||
            (!isWorkLogItem(entry.item) && messageRow(entry, options) === null) ||
            sentMessageOf(entry.item) !== undefined,
        })
      : NO_TURN_STEPS;
  const folded = new Map<string, string>();

  const userWaits = entries.filter(({ item }) => isUserWaitItem(item));

  const flushRun = (trailing: boolean, nextItem?: TurnItem) => {
    if (run.length === 0) return;
    const chunks = splitWorkRun(run, trailing && options.working);
    chunks.forEach(({ entries: chunk, earlier }, chunkIndex) => {
      const first = chunk[0]!.item;
      const key = `work:${first.id}`;
      const isLastChunk = chunkIndex === chunks.length - 1;
      const deferredWorkItemIds = chunk.flatMap((entry) =>
        entry.item.deferredWork ? [String(entry.sourceItemId)] : [],
      );
      const hasDeferred = deferredWorkItemIds.length > 0;
      // Between steps nothing runs, yet the turn's newest group is still being worked on.
      const live =
        !earlier &&
        (chunk.some((entry) => RUNNING_STATUSES.has(entry.item.status)) ||
          (trailing && isLastChunk && options.working));
      const open = options.folds.get(key) === true;
      const tailCount = options.openTail ?? 0;
      const tail =
        live && trailing && isLastChunk && !hideWork && !hasDeferred && tailCount > 0
          ? chunk.slice(-tailCount)
          : [];
      const runEndedAtMs = Math.max(...chunk.map((entry) => itemEndMs(entry.item)));
      const sameRunNextStartMs =
        hasDeferred &&
        isLastChunk &&
        nextItem !== undefined &&
        nextItem.runId !== null &&
        nextItem.runId === first.runId
          ? itemStartMs(nextItem)
          : null;
      const startedAtMs = itemStartMs(first);
      const endedAtMs =
        sameRunNextStartMs === null ? runEndedAtMs : Math.max(runEndedAtMs, sameRunNextStartMs);
      const group: ChatWorkGroup = {
        key,
        count: chunk.reduce((total, entry) => total + (entry.item.deferredWork?.itemCount ?? 1), 0),
        startedAtMs,
        endedAtMs,
        waitedMs: chatUserWaitMs(userWaits, startedAtMs, endedAtMs),
        live,
        open,
        tally: tallyMatterSteps(
          chunk.slice(0, chunk.length - tail.length).map((entry) => entry.item),
        ),
        ...(earlier ? { earlier: true } : {}),
        ...(hasDeferred ? { deferredWorkItemIds } : {}),
        ...(bot === null
          ? {}
          : {
              activity: hasDeferred
                ? ""
                : encodeBotActivity(
                    chunk.flatMap((entry) => {
                      const phase = bot.phaseOf(entry.item);
                      return phase === null ? [] : [phase];
                    }),
                  ),
              failed: chunk.filter((entry) => entry.item.status === "failed").length,
            }),
      };
      if (trailing && isLastChunk && live) liveGroup = group;
      unowned.push(group);
      rows.push({ kind: "work-group", key, group });
      if (open && !hasDeferred) {
        chunk.forEach((entry, index) =>
          rows.push({
            kind: "work",
            key: `item:${entry.item.id}`,
            entry,
            groupKey: key,
            last: index === chunk.length - 1,
          }),
        );
      } else {
        tail.forEach((entry, index) =>
          rows.push({
            kind: "work",
            key: `item:${entry.item.id}`,
            entry,
            groupKey: key,
            last: index === tail.length - 1,
            tail: true,
          }),
        );
      }
    });
    run = [];
  };

  const openTurnSteps = (steps: MatterTurnSteps) => {
    const deferred = entries.filter(
      ({ item }) => item.deferredWork !== undefined && turnSteps.get(item.id) === steps,
    );
    const key = `work:${steps.anchorId}`;
    const group: ChatWorkGroup = {
      key,
      count: steps.items.reduce((total, item) => total + (item.deferredWork?.itemCount ?? 1), 0),
      startedAtMs: steps.startedAtMs,
      endedAtMs: steps.endedAtMs,
      waitedMs: steps.idleMs + chatUserWaitMs(userWaits, steps.startedAtMs, steps.endedAtMs),
      live: false,
      open: options.folds.get(key) === true,
      label: steps.label,
      stop: steps.stop,
      tally: tallyMatterSteps(steps.items),
      ...(deferred.length > 0
        ? { deferredWorkItemIds: deferred.map((entry) => String(entry.sourceItemId)) }
        : {}),
    };
    rows.push({ kind: "work-group", key, group });
    // The turn's answer owns its steps, whichever reply comes first after them.
    if (steps.replyId !== null) own(`item:${steps.replyId}`, [group]);
  };

  for (const entry of entries) {
    const item = entry.item;
    if (hideBotTurnItem(item)) continue;
    const artifact = artifactOf(entry);
    if (artifact !== undefined) {
      flushRun(false, item);
      rows.push({ kind: "card", key: `item:${item.id}`, entry, artifact });
      continue;
    }
    const steps = turnSteps.get(item.id);
    if (steps !== undefined) {
      const groupKey = `work:${steps.anchorId}`;
      if (steps.anchorId === item.id) openTurnSteps(steps);
      if (options.folds.get(groupKey) !== true) {
        if (item.type === "assistant_message") folded.set(item.messageId, groupKey);
      } else if (item.deferredWork === undefined) {
        const row = isWorkLogItem(item) ? null : messageRow(entry, options);
        rows.push(
          row === null
            ? { kind: "work", key: `item:${item.id}`, entry, groupKey, last: false }
            : { ...row, groupKey },
        );
      }
      continue;
    }
    if (
      isWorkLogItem(item) &&
      sentMessageOf(item) === undefined &&
      !(bot !== null && isMatterBotCardItem(item))
    ) {
      run.push(entry);
      continue;
    }
    const row = messageRow(entry, options);
    if (row === null) continue;
    flushRun(false, item);
    if (row.kind === "user" && !(bot?.direct && isSteerUserItem(row.item))) endTurn();
    if (row.kind === "assistant" && !row.sideAnswer && row.item.text.trim().length > 0) {
      own(row.key, unowned);
      unowned = [];
      lastReply = row.key;
    }
    rows.push(row);
  }
  flushRun(undelivered.length === 0);
  endTurn();
  for (const message of undelivered) {
    rows.push({ kind: "pending", key: `msg:${message.messageId}`, message });
  }
  // The queue shows its messages elsewhere, so their answers wait at the end and name them.
  for (const entry of toQueued) rows.push(...sideAnswerRows(entry, false));

  // An owned group hides while folded, and so does the live one, which the status line unfolds.
  // Work in a turn with no reply keeps its header, so nothing becomes unreachable. A running
  // turn's line waits for a settled step to count: the status line shows the one that runs.
  const ownedKeys = new Set([...owned.values()].flat().map((group) => group.key));
  const botTail = { ms: null as number | null };
  const visible = rows.flatMap((row): ChatRow[] => {
    if (row.kind === "work-group") {
      if (
        !row.group.open &&
        (hideWork
          ? ownedKeys.has(row.key) || row.group === liveGroup || (bot !== null && !row.group.failed)
          : bot === null && row.group === liveGroup && matterStepsCount(row.group.tally) === 0)
      ) {
        hidden.add(row.key);
        return [];
      }
      return [row];
    }
    if (hideWork && row.kind === "assistant") {
      const groups = owned.get(row.key);
      return [groups === undefined ? row : { ...row, groups }];
    }
    return [row];
  });

  const paired = placeSideAnswers(
    bot === null ? batchSubagents(visible, options.folds) : visible,
    new Map(
      [...side.answers].map(([id, own]) => [id, own.flatMap((e) => sideAnswerRows(e, true))]),
    ),
    (row) => (row.kind === "user" ? row.item.messageId : null),
    (row) => row,
  );
  const shown =
    bot === null ? [...paired] : botRows(paired, liveGroup, hidden, botTail, bot.direct === true);
  const marked = markSentRows(markFinalReplies(shown, options.working));
  return {
    rows: bot === null ? marked.map((row, index) => spaced(row, marked[index - 1])) : marked,
    live: liveGroup,
    hidden,
    folded,
    botTailMs: botTail.ms,
  };
}

const REQUEST_TYPES: ReadonlySet<string> = new Set([
  "approval_request",
  "user_input_request",
  "secret_request",
]);

/** How a row counts for the space around it. */
export function chatRowShape(row: ChatRow): ChatRowShape {
  if (row.kind === "user" || row.kind === "pending") return "sent";
  if (row.kind === "assistant") return "reply";
  if (row.kind !== "card") return "activity";
  if (row.artifact !== undefined) return "block";
  const { type, status } = row.entry.item;
  if (type === "subagent" || NOTICE_TYPES.has(type)) return "activity";
  const settled = status !== "pending" && status !== "running" && status !== "waiting";
  return REQUEST_TYPES.has(type) && settled ? "activity" : "block";
}

/** Each row's spaced copy, so a pass that changes nothing hands back the same rows. */
const spacedRows = new WeakMap<ChatRow, ChatRow>();

function spaced(row: ChatRow, above: ChatRow | undefined): ChatRow {
  const joins = (row.kind === "user" || row.kind === "pending") && row.joinsPrevious === true;
  const lead = chatRowLead(above ? chatRowShape(above) : null, chatRowShape(row), joins);
  const kept = spacedRows.get(row);
  if (kept?.lead === lead) return kept;
  const next = { ...row, lead };
  spacedRows.set(row, next);
  return next;
}

/** Folds each run of two or more subagents into one row, which keeps the first one's place. */
function batchSubagents(
  rows: ReadonlyArray<ChatRow>,
  folds: ReadonlyMap<string, boolean>,
): ReadonlyArray<ChatRow> {
  const isAgent = (row: ChatRow | undefined) =>
    row?.kind === "card" && row.entry.item.type === "subagent";
  const batched: ChatRow[] = [];
  for (let index = 0; index < rows.length;) {
    let end = index;
    while (isAgent(rows[end])) end += 1;
    const agents = rows.slice(index, end).flatMap((row) => (row.kind === "card" ? [row] : []));
    const [first] = agents;
    if (first === undefined || agents.length < 2) {
      batched.push(...rows.slice(index, Math.max(end, index + 1)));
      index = Math.max(end, index + 1);
      continue;
    }
    const key = `agents:${first.entry.item.id}`;
    const open = folds.get(key) === true;
    batched.push({ ...first, batch: { key, open, entries: agents.map((row) => row.entry) } });
    if (open) {
      for (const { entry } of agents) {
        const agent = `agent:${entry.item.id}`;
        batched.push({ kind: "card", key: agent, entry, groupKey: key, member: true });
      }
    }
    index = end;
  }
  return batched;
}

/**
 * A bot chat's rows: the live run's line hides while folded, since the status line stands in for
 * it, and each run of the bot's messages leads with its name and ends on its avatar, as Messages
 * sets a group chat. A message the reader sends, or a long pause, starts a new run.
 */
function botRows(
  rows: ReadonlyArray<ChatRow>,
  liveGroup: ChatWorkGroup | null,
  hidden: Set<string>,
  tail: { ms: number | null },
  direct: boolean,
): ChatRow[] {
  let lastBotMs: number | null = null;
  let previousMs: number | null = null;
  let afterCard = false;
  let dayStart = 0;
  let dayEnd = 0;
  const shown = rows.flatMap((original): ChatRow[] => {
    let row = original;
    if (row.kind === "work-group" && row.group === liveGroup && !row.group.open) {
      hidden.add(row.key);
      return [];
    }
    if (direct && row.kind !== "work" && row.kind !== "work-group") {
      const at = row.kind === "pending" ? row.message.createdAtMs : itemStartMs(row.entry.item);
      if (previousMs === null || at - previousMs >= 20 * 60_000 || at < dayStart || at >= dayEnd) {
        // Reuse local day bounds across the cluster on each streamed update, including DST days.
        const day = new Date(at);
        dayStart = day.setHours(0, 0, 0, 0);
        dayEnd = day.setDate(day.getDate() + 1);
        row = { ...row, timeDividerMs: at };
        lastBotMs = null;
      } else if (afterCard) {
        row = { ...row, afterCard: true };
      }
      previousMs = at;
      afterCard = row.kind === "card";
    }
    if (row.kind === "user" || row.kind === "pending" || (direct && row.kind === "card"))
      lastBotMs = null;
    if (row.kind !== "assistant") return [row];
    const atMs = itemStartMs(row.item);
    const botLead = lastBotMs === null || atMs - lastBotMs >= BOT_GROUP_GAP_MS;
    lastBotMs = atMs;
    return [{ ...row, botLead }];
  });
  tail.ms = lastBotMs;
  let continues = false;
  for (let index = shown.length - 1; index >= 0; index--) {
    const row = shown[index];
    if (row === undefined) continue;
    if (row.kind === "user" || row.kind === "pending" || (direct && row.kind === "card"))
      continues = false;
    if (row.kind !== "assistant") continue;
    shown[index] = { ...row, botLast: !continues };
    continues = row.botLead !== true;
  }
  return shown;
}

const windowLeads = new WeakMap<ChatRow, ChatRow>();

/**
 * A bot chat's window that opens mid-run names the bot over its first bubble, since the run's
 * lead is out of view. The copy is kept per row, so the window keeps its rows' identities.
 */
export function leadAtWindowStart(rows: ReadonlyArray<ChatRow>): ReadonlyArray<ChatRow> {
  // A run whose work shows above its first message keeps its name above the window, never between them.
  const row = rows.find((each) => each.kind !== "card");
  if (row === undefined || row.kind !== "assistant" || row.botLead !== false) return rows;
  let lead = windowLeads.get(row);
  if (lead === undefined) {
    lead = { ...row, botLead: true };
    windowLeads.set(row, lead);
  }
  return rows.map((each) => (each === row ? (lead ?? each) : each));
}

function ownMessageTime(row: ChatRow): number | null {
  if (row.kind === "pending") return row.message.context?.guest ? null : row.message.createdAtMs;
  if (row.kind !== "user") return null;
  const { item } = row;
  return item.createdBy === "user" &&
    !item.senderThreadId &&
    !item.scheduledTaskId &&
    !item.context?.guest &&
    !row.entry.memoryUpkeep &&
    !item.messageId.startsWith("scheduled-task-message:")
    ? itemStartMs(item)
    : null;
}

function markSentRows(rows: ChatRow[]): ReadonlyArray<ChatRow> {
  const newest = rows.findLastIndex((row) => row.kind === "user" || row.kind === "pending");
  let last: number | null = null;
  rows.forEach((original, index) => {
    let row = original;
    const at = ownMessageTime(row);
    const previous = rows[index - 1];
    if (
      row.timeDividerMs === undefined &&
      at !== null &&
      last !== null &&
      Math.abs(at - last) < BOT_GROUP_GAP_MS &&
      (row.kind === "user" || row.kind === "pending") &&
      (previous?.kind === "user" || previous?.kind === "pending")
    ) {
      rows[index - 1] = { ...previous, joinsNext: true };
      row = { ...row, joinsPrevious: true };
      rows[index] = row;
    }
    last = at;
    if (row.kind !== "user" || row.steer === null || index === newest) return;
    // A steer that opened its own turn reads as any other message once it isn't the newest.
    const sentNext = row.steer !== "earlier" && row.steer.kind === "sent-next";
    rows[index] = { ...row, steer: sentNext ? null : "earlier" };
  });
  return rows;
}

export function isSteerUserItem(item: ChatUserItem): boolean {
  return item.inputIntent === "steer" || item.inputIntent === "promoted_queued_to_steer";
}

function userSteer(item: ChatUserItem): SteerReceipt | null {
  return steerReceipt({
    inputIntent: item.inputIntent,
    status: item.status,
    startedAtMs: item.startedAt === null ? null : DateTime.toEpochMillis(item.startedAt),
    completedAtMs: item.completedAt === null ? null : DateTime.toEpochMillis(item.completedAt),
    steerUnread: item.steerUnread,
  });
}

/**
 * `next`, keeping each row of `previous` that holds the same values, and `previous` itself when no
 * row changed, so a streamed token re-renders only the row it reaches.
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

const sameGroupField = (x: unknown, y: unknown): boolean =>
  Object.is(x, y) ||
  (isFields(x) && isFields(y) && sameFields(x, y, Object.is)) ||
  (Array.isArray(x) &&
    Array.isArray(y) &&
    x.length === y.length &&
    x.every((value, index) => Object.is(value, y[index])));

// Entries and items come from the projection; groups and waiting messages are rebuilt each pass.
const sameRow = (a: ChatRow, b: ChatRow) =>
  sameFields(
    a,
    b,
    (x, y) =>
      x === y ||
      (isFields(x) && isFields(y) && sameFields(x, y, sameGroupField)) ||
      // A reply's groups (Hide Work Details) are rebuilt each pass too.
      (Array.isArray(x) &&
        Array.isArray(y) &&
        x.length === y.length &&
        x.every((value, index) => {
          const other: unknown = y[index];
          return isFields(value) && isFields(other) && sameFields(value, other, sameGroupField);
        })),
  );

function sameFields(a: Fields, b: Fields, same: (x: unknown, y: unknown) => boolean): boolean {
  const keys = Object.keys(b);
  return keys.length === Object.keys(a).length && keys.every((key) => same(a[key], b[key]));
}

/** Each turn's last reply ends it; while the thread works, its newest turn has not ended. */
function markFinalReplies(rows: ChatRow[], working: boolean): ChatRow[] {
  let turnEnded = !working;
  for (let index = rows.length - 1; index >= 0; index -= 1) {
    const row = rows[index]!;
    if (row.kind === "user" || row.kind === "pending") {
      turnEnded = true;
    } else if (row.kind === "assistant" && !row.sideAnswer) {
      if (turnEnded && !row.item.streaming) rows[index] = { ...row, final: true };
      turnEnded = false;
    }
  }
  return rows;
}

const sideAnswerRowsUnder = new WeakMap<ChatTurnEntry, ChatRow[]>();
const sideAnswerRowsApart = new WeakMap<ChatTurnEntry, ChatRow[]>();

/** A side answer's row. It never streams, so it keeps its identity while the turn beside it does. */
function sideAnswerRows(entry: ChatTurnEntry, underItsMessage: boolean): ChatRow[] {
  const cache = underItsMessage ? sideAnswerRowsUnder : sideAnswerRowsApart;
  const kept = cache.get(entry);
  if (kept !== undefined) return kept;
  const { item } = entry;
  const side = readSideAnswer(item);
  const rows: ChatRow[] =
    item.type !== "assistant_message" || side === null || !side.text.trim()
      ? []
      : [
          {
            kind: "assistant",
            key: `item:${item.id}`,
            entry,
            item: { ...item, text: side.text },
            final: false,
            groups: NO_GROUPS,
            sideAnswer: { quote: underItsMessage ? "" : side.sideAnswer.quote },
          },
        ];
  cache.set(entry, rows);
  return rows;
}

function messageRow(entry: ChatTurnEntry, options: ChatRowOptions): ChatRow | null {
  const item = entry.item;
  if (item.type === "system_notice" && !isMatterReminder(item)) return null;
  if (options.bot && NOTICE_TYPES.has(item.type)) return null;
  if (options.hasCard(item.type) || (options.bot && isMatterBotCardReceipt(item)))
    return { kind: "card", key: `item:${item.id}`, entry };
  if (item.type === "user_message") {
    return item.text.trim().length > 0 || item.attachments.length > 0
      ? {
          kind: "user",
          key: `msg:${options.spokenRows?.get(item.messageId) ?? item.messageId}`,
          entry,
          item,
          steer: options.bot?.direct ? null : userSteer(item),
        }
      : null;
  }
  if (item.type === "assistant_message") {
    if (sideAnswerMessageId(item) !== null) return sideAnswerRows(entry, false)[0] ?? null;
    return item.text.trim().length > 0 || (item.attachments?.length ?? 0) > 0
      ? { kind: "assistant", key: `item:${item.id}`, entry, item, final: false, groups: NO_GROUPS }
      : null;
  }
  if (item.type === "dynamic_tool" && item.status === "completed") {
    const sentMessage = sentMessageFromToolItem(item);
    if (sentMessage !== undefined && sentMessage.trim().length > 0) {
      const synthetic: ChatAssistantItem = {
        id: item.id,
        threadId: item.threadId,
        runId: item.runId,
        nodeId: item.nodeId,
        providerThreadId: item.providerThreadId,
        providerTurnId: item.providerTurnId,
        nativeItemRef: item.nativeItemRef,
        parentItemId: item.parentItemId,
        ordinal: item.ordinal,
        status: "completed",
        title: null,
        startedAt: item.startedAt,
        completedAt: item.completedAt,
        updatedAt: item.updatedAt,
        type: "assistant_message",
        messageId: MessageId.make(item.id),
        text: sentMessage,
        streaming: false,
        phase: "commentary",
      };
      return {
        kind: "assistant",
        key: `item:${item.id}`,
        entry,
        item: synthetic,
        final: false,
        groups: NO_GROUPS,
      };
    }
  }
  return null;
}

/** A row whose last change is older than this when it arrives came in a sync, not live. */
const SYNCED_AGE_MS = 10_000;

/** When a row last changed; a message the reader sends is always new. */
function rowChangedMs(row: ChatRow): number {
  switch (row.kind) {
    case "pending":
      return Number.POSITIVE_INFINITY;
    case "work-group":
      return row.group.endedAtMs;
    default:
      return DateTime.toEpochMillis(row.entry.item.updatedAt);
  }
}

/**
 * The rows that grow in as they arrive while the chat shows: a message the reader sends (even into
 * an empty chat), live rows, and the steps of a group the reader unfolds (with its header, when
 * `hiddenBefore` left it out). Rows the chat opened with, earlier history paged in above, and rows
 * a sync brings (the app reopening) draw in place, as Messages draws them.
 */
export function arrivedRowKeys(
  previous: ReadonlyArray<ChatRow>,
  next: ReadonlyArray<ChatRow>,
  arrived: ReadonlySet<string>,
  nowMs: number,
  hiddenBefore: ReadonlySet<string> = new Set(),
): ReadonlySet<string> {
  const seen = new Set(previous.map((row) => row.key));
  // Groups that showed folded or hidden: rows that join them are the reader's unfold.
  const folded = new Set([
    ...hiddenBefore,
    ...previous.flatMap((row) =>
      row.kind === "work-group"
        ? [row.key]
        : row.kind === "card" && row.batch !== undefined
          ? [row.batch.key]
          : [],
    ),
  ]);
  // The newest steps under a folded line come and go as the turn runs.
  const opened = (row: ChatRow) => (row.kind === "work" && row.tail ? undefined : row.groupKey);
  for (const row of previous) folded.delete(opened(row) ?? "");
  // With nothing in common (a first load) only a sent message is new at the end.
  const firstSeen = next.findIndex((row) => seen.has(row.key));
  const result = new Set<string>();
  next.forEach((row, index) => {
    const isNew =
      !seen.has(row.key) &&
      (row.kind === "pending" ||
        (firstSeen !== -1 &&
          index > firstSeen &&
          (folded.has(opened(row) ?? "") ||
            (row.kind === "work-group" && folded.has(row.key)) ||
            nowMs - rowChangedMs(row) < SYNCED_AGE_MS)));
    if (arrived.has(row.key) || isNew) result.add(row.key);
  });
  return result.size === arrived.size && [...result].every((key) => arrived.has(key))
    ? arrived
    : result;
}

/** A body character's width in ems, set narrow so a guessed line count comes out short. */
const LOW_CHAR_EM = 0.45;

function lowLineCount(text: string, width: number): number {
  const perLine = Math.max(1, Math.floor(width / (CHAT_PROSE.fontSize * LOW_CHAR_EM)));
  let lines = 0;
  for (const paragraph of text.split("\n")) {
    lines += Math.max(1, Math.ceil(paragraph.length / perLine));
  }
  return lines;
}

/**
 * A low guess at a row's height before it lays out. A chat's first page mounts the rows these
 * guesses need to fill it, so a short guess costs a row too many, never a gap.
 */
export function lowRowHeight(row: ChatRow, columnWidth: number): number {
  const shape = chatRowShape(row);
  const space = row.lead === undefined ? 0 : row.lead + CHAT_ROW_FOOT[shape];
  switch (row.kind) {
    case "user":
    case "pending":
      return (
        space +
        CHAT_PROSE.lineHeight *
          lowLineCount(row.kind === "user" ? row.item.text : row.message.text, columnWidth)
      );
    case "assistant":
      return space + CHAT_PROSE.lineHeight * lowLineCount(row.item.text, columnWidth);
    case "card":
      return space + (shape === "block" ? 60 : CHAT_ACTIVITY.height);
    case "work-group":
    case "work":
      return space + CHAT_ACTIVITY.height;
  }
}

/** Where a chat's first page starts: the newest rows that fill `height`, at most `limit` of them. */
export function openingFirstIndex(
  rows: ReadonlyArray<ChatRow>,
  height: number,
  columnWidth: number,
  limit: number,
): number {
  let filled = 0;
  let index = rows.length;
  while (index > 0 && rows.length - index < limit && filled < height) {
    index -= 1;
    filled += lowRowHeight(rows[index]!, columnWidth);
  }
  return index;
}
