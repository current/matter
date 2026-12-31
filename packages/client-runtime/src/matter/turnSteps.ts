import {
  isOrchestrationV2WorkActive,
  type OrchestrationV2ProjectedTurnItem,
  type OrchestrationV2TurnItem,
} from "@t3tools/contracts/orchestrationV2";
import {
  findTerminalTurnFoldAssistantIndex,
  selectRetainedTurnFoldAssistantIds,
  turnItemFoldReplyEntry,
  type TurnFoldReplyEntry,
} from "@t3tools/shared/turnFoldReplies";
import * as DateTime from "effect/DateTime";
import { type M, msg } from "gt-i18n";

import { createSubagentWakeMatcher, isLiveSubagentTurnItem } from "../state/subagentRuntime.ts";

type Entry = OrchestrationV2ProjectedTurnItem;
type Item = OrchestrationV2TurnItem;

const TOOL_TYPES: ReadonlySet<Item["type"]> = new Set([
  "reasoning",
  "command_execution",
  "file_change",
  "file_search",
  "web_search",
  "dynamic_tool",
]);

/** What a line of folded steps came to, counted for its words. */
export interface MatterStepsTally {
  readonly agentsFailed: number;
  readonly commandsFailed: number;
  readonly stepsFailed: number;
  readonly compactionsFailed: number;
  readonly agentsFinished: number;
  readonly agentsStopped: number;
  readonly commandsFinished: number;
  readonly commandsStopped: number;
  readonly steps: number;
  readonly updates: number;
  readonly compactions: number;
}

type Outcome = "Finished" | "Failed" | "Stopped";

const outcomeOf = (status: string): Outcome =>
  status === "failed"
    ? "Failed"
    : status === "cancelled" || status === "interrupted"
      ? "Stopped"
      : "Finished";

/** Counts settled steps. A subagent and the notice that it finished are one agent. */
export function tallyMatterSteps(items: Iterable<Item>): MatterStepsTally {
  const agents = new Map<string, Outcome>();
  const agentOfTask = new Map<string, string>();
  const tally = {
    agentsFailed: 0,
    commandsFailed: 0,
    stepsFailed: 0,
    compactionsFailed: 0,
    agentsFinished: 0,
    agentsStopped: 0,
    commandsFinished: 0,
    commandsStopped: 0,
    steps: 0,
    updates: 0,
    compactions: 0,
  };
  for (const item of items) {
    if (TOOL_TYPES.has(item.type)) {
      const count = item.deferredWork?.itemCount ?? 1;
      if (item.status === "failed") tally.stepsFailed += count;
      else if (!isOrchestrationV2WorkActive(item.status)) tally.steps += count;
    } else if (item.type === "compaction") {
      tally[item.status === "failed" ? "compactionsFailed" : "compactions"] += 1;
    } else if (item.type === "subagent") {
      const agent = item.childThreadId ?? item.subagentId;
      agentOfTask.set(item.subagentId, agent);
      agents.set(agent, outcomeOf(item.status));
    } else if (item.type === "notification") {
      const { source } = item;
      const outcome = outcomeOf(item.outcome);
      if (item.outcome === "updated") tally.updates += 1;
      else if (source.kind === "command") tally[`commands${outcome}`] += 1;
      else if (source.kind === "subagent" || source.kind === "delegated_task") {
        const ids =
          source.childThreadId != null
            ? [source.childThreadId]
            : source.kind === "delegated_task"
              ? source.taskIds.map((id) => agentOfTask.get(id) ?? id)
              : [item.id];
        for (const id of ids) agents.set(id, outcome);
      } else if (outcome === "Failed") tally.commandsFailed += 1;
      else tally.updates += 1;
    }
  }
  for (const outcome of agents.values()) tally[`agents${outcome}`] += 1;
  return tally;
}

export const matterStepsFailed = (tally: MatterStepsTally): number =>
  tally.agentsFailed + tally.commandsFailed + tally.stepsFailed + tally.compactionsFailed;

export const matterStepsCount = (tally: MatterStepsTally): number =>
  Object.values(tally).reduce((total, count) => total + count, 0);

export type MatterTurnStop = Extract<Item, { type: "run_interrupt_request" }>;

/**
 * "You stopped after 5s", said to the one who did. `guest` is set on a guest's page, where the
 * name they joined with is theirs and everything else a person did is the owner's. Without a
 * request on record (the provider cut the turn, or a restart did) nobody is named, nor when an
 * agent asked.
 */
export function matterStoppedLabel(
  stop: Pick<MatterTurnStop, "stoppedBy" | "stoppedByGuest"> | undefined,
  duration: string | null,
  resolve: M,
  guest?: { readonly name: string | null },
): string {
  if (stop === undefined || stop.stoppedBy) {
    return duration === null
      ? resolve(msg("This response was stopped"))
      : resolve(msg`Stopped after ${{ duration }}`);
  }
  const stopper = stop.stoppedByGuest;
  if (stopper !== undefined && stopper !== guest?.name) {
    return duration === null
      ? resolve(msg`${{ name: stopper }} stopped this response`)
      : resolve(msg`${{ name: stopper }} stopped after ${{ duration }}`);
  }
  if (guest !== undefined && stopper === undefined) {
    return duration === null
      ? resolve(msg("The owner stopped this response"))
      : resolve(msg`The owner stopped after ${{ duration }}`);
  }
  return duration === null
    ? resolve(msg("You stopped this response"))
    : resolve(msg`You stopped after ${{ duration }}`);
}

/** Everything a settled turn did before its answer, folded behind one line. */
export interface MatterTurnSteps {
  /** The first folded item, where the line stands. */
  readonly anchorId: string;
  /** The turn's answer; null when it ended without one. */
  readonly replyId: string | null;
  readonly items: ReadonlyArray<Item>;
  /** How the line opens; null when it holds only notices, whose counts say it all. */
  readonly label: "worked" | "stopped" | "continued" | null;
  /** Who stopped it, when it was. */
  readonly stop?: MatterTurnStop | undefined;
  readonly startedAtMs: number;
  readonly endedAtMs: number;
  /** Time between a turn and the wakes that continued it. */
  readonly idleMs: number;
}

/**
 * As on the Mac, an answer sent within the turn that asked shows only in its question's row. One
 * that started a later turn stays a message, since it is that turn's prompt.
 */
export function withoutAnswerMessages<E extends Entry>(
  entries: ReadonlyArray<E>,
): ReadonlyArray<E> {
  const askedIn = new Map<string, Item["runId"]>();
  for (const { item } of entries) {
    if (item.type === "user_input_request" && item.questionAnswer)
      askedIn.set(`async-answer:${item.questionAnswer.requestId}`, item.runId);
  }
  if (askedIn.size === 0) return entries;
  return entries.filter(
    ({ item }) => item.type !== "user_message" || askedIn.get(item.messageId) !== item.runId,
  );
}

interface Turn {
  readonly startMs: number;
  readonly entries: Array<{
    readonly entry: Entry;
    /** The steer it follows, counted from the turn's prompt. */
    readonly part: number;
    readonly wake: boolean;
  }>;
  readonly steerStarts: number[];
}

const startMs = (item: Item) => DateTime.toEpochMillis(item.startedAt ?? item.updatedAt);
const endMs = (item: Item) => DateTime.toEpochMillis(item.completedAt ?? item.updatedAt);

const isSteer = (item: Item) =>
  item.type === "user_message" &&
  (item.inputIntent === "steer" || item.inputIntent === "promoted_queued_to_steer");

/**
 * Splits entries into turns. A turn never reaches over a message that started another one, and a
 * run a finished subagent woke belongs to the turn that launched the subagent.
 */
function splitTurns(
  entries: ReadonlyArray<Entry>,
  working: boolean,
): { readonly turns: ReadonlyArray<Turn>; readonly newest: Turn | null } {
  const turns: Turn[] = [];
  const wakes = createSubagentWakeMatcher();
  const newestRun = working
    ? entries.findLast(({ item }) => item.runId !== null)?.item.runId
    : null;
  let byRun = new Map<string, Turn>();
  let last: { readonly run: string; readonly turn: Turn } | null = null;
  let promptMs: number | null = null;
  for (const entry of entries) {
    const { item } = entry;
    if (item.type === "user_message") {
      if (isSteer(item) && last !== null) last.turn.steerStarts.push(startMs(item));
      else {
        byRun = new Map();
        last = null;
        promptMs = startMs(item);
      }
      continue;
    }
    if (item.type === "assistant_message" && !item.text.trim() && !item.attachments?.length)
      continue;
    const run: string = item.runId ?? "runless";
    if (item.runId === null && promptMs === null) continue;
    let turn = byRun.get(run);
    let wake = false;
    if (turn === undefined) {
      const launcher = last?.turn.entries.at(0)?.entry.item.runId;
      if (last !== null && launcher && run !== newestRun && wakes.matches(item, launcher)) {
        turn = last.turn;
        wake = true;
      } else {
        turn = {
          startMs: byRun.size === 0 && promptMs !== null ? promptMs : startMs(item),
          entries: [],
          steerStarts: [],
        };
        turns.push(turn);
      }
      byRun.set(run, turn);
    }
    const root = turn.entries.at(0)?.entry.item.runId ?? item.runId;
    if (root !== null) wakes.record(item, root);
    turn.entries.push({ entry, part: turn.steerStarts.length, wake });
    last = { run, turn };
  }
  return { turns, newest: last?.turn ?? null };
}

function keptReplies(turn: Turn) {
  const replies: TurnFoldReplyEntry[] = [];
  let part = 0;
  for (const { entry, part: at, wake } of turn.entries) {
    const { item } = entry;
    if (at !== part) replies.push({ kind: "steer" });
    if (wake) replies.push({ kind: "wake" });
    part = at;
    replies.push(
      item.type === "assistant_message"
        ? {
            kind: "assistant",
            id: item.id,
            text: item.text,
            phase: item.phase,
            delivery: item.delivery,
          }
        : item.type === "user_input_request"
          ? { kind: "question-answer" }
          : turnItemFoldReplyEntry(item),
    );
  }
  const kept = new Set(selectRetainedTurnFoldAssistantIds(replies));
  const terminal = replies[findTerminalTurnFoldAssistantIndex(replies)];
  const replyId = terminal?.kind === "assistant" ? terminal.id : null;
  if (replyId !== null) kept.add(replyId);
  return { kept, replyId };
}

/** Whether a settled turn can fold this item; questions, plans and failures stay in the chat. */
function folds(item: Item, kept: ReadonlySet<string>): boolean {
  switch (item.type) {
    case "assistant_message":
      return !kept.has(item.id) && !(item.attachments?.length ?? 0);
    case "error":
      return item.status !== "failed";
    case "subagent":
      return !isLiveSubagentTurnItem(item);
    case "notification":
    case "compaction":
    case "run_interrupt_result":
      return true;
    default:
      return TOOL_TYPES.has(item.type);
  }
}

const isNotice = (item: Item) => item.type === "notification" || item.type === "compaction";

/**
 * The folds of every settled turn, by the id of each item they hold. As on the Mac, a turn keeps
 * its answer (and the replies `selectRetainedTurnFoldAssistantIds` names) and folds the rest; work
 * after a steer folds under that steer. A running turn has none, nor has a stopped one while it is
 * the newest, nor the newest one while `holdsNewest`. `stays` names the items a client always draws as rows of their own.
 */
export function foldMatterTurnSteps(
  entries: ReadonlyArray<Entry>,
  options: {
    readonly working: boolean;
    readonly holdsNewest?: boolean;
    readonly stays: (entry: Entry) => boolean;
  },
): ReadonlyMap<string, MatterTurnSteps> {
  const byItem = new Map<string, MatterTurnSteps>();
  const { turns, newest } = splitTurns(entries, options.working);
  for (const turn of turns) {
    const items = turn.entries.map(({ entry }) => entry.item);
    const stopped = items.some((item) => item.type === "run_interrupt_result");
    if (turn === newest && (options.working || options.holdsNewest || stopped)) continue;
    if (items.some((item) => item.type === "assistant_message" && item.streaming)) continue;
    const { kept, replyId } = keptReplies(turn);
    for (let part = 0; part <= turn.steerStarts.length; part += 1) {
      const own = turn.entries.filter((each) => each.part === part);
      const held = own.filter(({ entry }) => folds(entry.item, kept) && !options.stays(entry));
      const [first] = held;
      const works = held.some(({ entry }) => !isNotice(entry.item));
      if (first === undefined || (held.length < 2 && !works)) continue;
      const startedAtMs = part === 0 ? turn.startMs : turn.steerStarts[part - 1]!;
      let reached = startedAtMs;
      let idleMs = 0;
      for (const { entry, wake } of own) {
        if (wake) idleMs += Math.max(0, startMs(entry.item) - reached);
        reached = Math.max(reached, endMs(entry.item));
      }
      const steps: MatterTurnSteps = {
        anchorId: first.entry.item.id,
        replyId,
        items: held.map(({ entry }) => entry.item),
        label: !works ? null : part > 0 ? "continued" : stopped ? "stopped" : "worked",
        stop: items.find((item) => item.type === "run_interrupt_request"),
        startedAtMs,
        endedAtMs: reached,
        idleMs,
      };
      for (const { entry } of held) byItem.set(entry.item.id, steps);
    }
  }
  return byItem;
}
