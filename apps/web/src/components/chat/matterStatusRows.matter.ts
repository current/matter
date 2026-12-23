import { workEntryDisplayIndicatesToolFailure } from "@t3tools/client-runtime/work-log/presentation";
import type { OrchestrationV2TurnItem } from "@t3tools/contracts";
import { use, useState } from "react";

import { useMatterStatusRowsStyle, type MatterStatusRowsStyle } from "../../matterStatusRows";
import { MatterBotChatPresentationCtx } from "../bots/matter/chat/botChatPresentation";
import {
  computeStableMessagesTimelineRows,
  timelineRowHistoryEndOrdinal,
  type MessagesTimelineRow,
  type StableMessagesTimelineRowsState,
  type StatusLine,
} from "./MessagesTimeline.logic";
import type { WorkLogEntry } from "../../session-logic";
import { matterTimelineGapClass } from "./matterTimelineGap.matter";

type Row = MessagesTimelineRow;
type Requests = ReadonlyMap<string, unknown> | undefined;

const SETTLED = new Set(["completed", "failed", "cancelled", "interrupted"]);

const TOOL_ITEMS = new Set([
  "command_execution",
  "file_change",
  "file_search",
  "web_search",
  "dynamic_tool",
]);

/** A finished tool call, which stands alone only while its turn has no others to group with. */
const isSettledTool = ({ itemType, toolLifecycleStatus }: WorkLogEntry) =>
  itemType !== undefined &&
  TOOL_ITEMS.has(itemType) &&
  (toolLifecycleStatus === "completed" || toolLifecycleStatus === "failed");

/** A row with a failed step stays visible outside folded status lines. */
function hasRowFailure(row: Row): boolean {
  switch (row.kind) {
    case "work-toggle":
      return row.hasFailure || (row.failedCount ?? 0) > 0;
    case "context-compaction":
      return row.failed === true;
    case "work":
      return row.groupedEntries.some((entry) => {
        const item = entry.projectedItem?.item;
        if (item?.type === "notification") return item.outcome === "failed";
        return workEntryDisplayIndicatesToolFailure(entry);
      });
    case "event":
      return (row.subagents ?? [row.projectedItem]).some(
        ({ item }) => item.type === "subagent" && item.status === "failed",
      );
    default:
      return false;
  }
}

/** A settled row that only reports a step. Live, failed, and waiting rows stay visible. */
function isStatusRow(row: Row, requests: Requests): boolean {
  if (hasRowFailure(row)) return false;
  const waits = (threadId: string | null | undefined) =>
    threadId != null && requests?.has(threadId) === true;
  switch (row.kind) {
    case "turn-fold":
    case "attempt-fold":
    case "work-toggle":
      return true;
    case "context-compaction":
      return !row.active;
    case "work":
      return (
        row.groupedEntries.length > 0 &&
        row.groupedEntries.every((entry) => {
          const { itemType, projectedItem } = entry;
          if (itemType !== "notification") return isSettledTool(entry);
          const item = projectedItem?.item;
          return !(
            item?.type === "notification" &&
            "childThreadId" in item.source &&
            waits(item.source.childThreadId)
          );
        })
      );
    case "event":
      return (row.subagents ?? [row.projectedItem]).every(
        ({ item }) =>
          item.type === "subagent" && SETTLED.has(item.status) && !waits(item.childThreadId),
      );
    default:
      return false;
  }
}

const isOpenFold = (row: Row) =>
  (row.kind === "turn-fold" || row.kind === "attempt-fold" || row.kind === "work-toggle") &&
  row.expanded;

/** One stretch of status rows; `rows` also holds what its open folds show, `members` doesn't. */
interface Stretch {
  readonly members: Row[];
  readonly rows: Row[];
  readonly end: number;
}

function stretchFrom(rows: ReadonlyArray<Row>, start: number, requests: Requests): Stretch {
  const members: Row[] = [];
  let end = start;
  for (; end < rows.length; end += 1) {
    const row = rows[end]!;
    const above = members.at(-1);
    const shownByFold =
      above !== undefined &&
      isOpenFold(above) &&
      (row.openFoldId === above.id ||
        (above.kind === "work-toggle" && row.id === `${above.groupId}:details`));
    if (shownByFold) continue;
    if (!isStatusRow(row, requests)) break;
    members.push(row);
  }
  return { members, rows: rows.slice(start, end), end };
}

/** Marks a stretch's "Worked for" row when it has no glyph rows beside it to line up with. */
function markAlone(stretch: Stretch): Row[] {
  const [only] = stretch.members;
  if (stretch.members.length !== 1 || !only) return stretch.rows;
  if (only.kind !== "turn-fold" && only.kind !== "attempt-fold") return stretch.rows;
  return stretch.rows.map((row) => (row === only ? { ...row, alone: true } : row));
}

const withGap = (row: Row, next: Row | undefined): Row => {
  const gapClass = matterTimelineGapClass(row, next);
  return gapClass === row.gapClass ? row : { ...row, gapClass };
};

/**
 * The rows an open line shows, spaced for what follows them. The line already says how long its
 * only turn worked and folds it, so that turn's open "Worked for" row is left out.
 */
function openedRows(line: StatusLine, rows: ReadonlyArray<Row>, following: Row | undefined): Row[] {
  if (!line.expanded) return [];
  const turns = line.members.filter((row) => row.kind === "turn-fold");
  const said = turns.length === 1 && turns[0]!.expanded ? turns[0] : undefined;
  const shown = rows.filter((row) => row !== said);
  return shown.map((row, index) => withGap(row, shown[index + 1] ?? following));
}

/**
 * Lays out the steps between two replies. "Quiet rows" keeps them all; "One line" folds each
 * stretch of two or more into a line, and a running turn's settled steps behind its live row.
 */
export function layOutStatusRows(
  rows: ReadonlyArray<Row>,
  input: {
    readonly style: MatterStatusRowsStyle;
    readonly expandedIds: ReadonlySet<string>;
    readonly requests?: Requests;
  },
): Row[] {
  const lineOf = (members: ReadonlyArray<Row>): StatusLine => {
    const id = `status-line:${members[0]!.id}`;
    // A line with one turn is open while that turn is, whoever opened or closed it (find, a
    // citation, a stopped turn, your next message).
    const oneTurn = members.filter((row) => row.kind === "turn-fold").length === 1;
    const held = !oneTurn && input.expandedIds.has(id);
    return { id, members, expanded: held || members.some(isOpenFold) };
  };
  const next: Row[] = [];
  for (let index = 0; index < rows.length;) {
    const before = stretchFrom(rows, index, input.requests);
    const row = rows[before.end];
    if (input.style === "one-line" && row?.kind === "working") {
      const after = stretchFrom(rows, before.end + 1, input.requests);
      const members = [...before.members, ...after.members];
      const following = rows[after.end];
      if (members.length === 0) next.push(row);
      else {
        const steps = lineOf(members);
        const shown = openedRows(steps, [...before.rows, ...after.rows], following);
        next.push({ ...withGap(row, shown[0] ?? following), steps } as Row, ...shown);
      }
      index = after.end;
      continue;
    }
    const [first] = before.members;
    if (input.style === "one-line" && first && before.members.length > 1) {
      const line = lineOf(before.members);
      const base = {
        ...line,
        kind: "status-line" as const,
        createdAt: first.createdAt ?? "",
        historyEndOrdinal: before.members.reduce<number | undefined>((end, member) => {
          const ordinal = timelineRowHistoryEndOrdinal(member);
          return ordinal === undefined ? end : Math.max(end ?? ordinal, ordinal);
        }, undefined),
      };
      const shown = openedRows(line, before.rows, row);
      next.push(withGap(base, shown[0] ?? row), ...shown);
    } else next.push(...markAlone(before));
    if (row) next.push(row);
    index = before.end + 1;
  }
  return next;
}

const lineIn = (row: Row): StatusLine | undefined =>
  row.kind === "status-line" ? row : row.kind === "working" ? row.steps : undefined;

type Outcome = "finished" | "failed" | "stopped";
const outcomeOf = (status: string): Outcome =>
  status === "failed"
    ? "failed"
    : status === "cancelled" || status === "interrupted"
      ? "stopped"
      : "finished";

/** What a line's steps came to, counted for its words. */
export function statusLineTally(members: ReadonlyArray<Row>) {
  const labels: Array<{ readonly id: string; readonly label: string }> = [];
  // A subagent and the notice that it finished are one agent; the later word wins.
  const agents = new Map<string, Outcome>();
  const commands = { finished: 0, failed: 0, stopped: 0 };
  const steps = { finished: 0, failed: 0 };
  let [updates, compactions, attempts, compactionFailed] = [0, 0, 0, false];
  for (const row of members) {
    switch (row.kind) {
      case "turn-fold":
        labels.push(row);
        break;
      case "attempt-fold":
        attempts += 1;
        break;
      case "work-toggle": {
        const failedSteps = row.failedCount ?? (row.hasFailure ? 1 : 0);
        steps.failed += failedSteps;
        steps.finished += Math.max(0, row.hiddenCount - failedSteps);
        break;
      }
      case "context-compaction":
        if (row.failed) compactionFailed = true;
        else compactions += 1;
        break;
      case "event":
        for (const { item } of row.subagents ?? [row.projectedItem])
          if (item.type === "subagent")
            agents.set(item.childThreadId ?? item.id, outcomeOf(item.status));
        break;
      case "work":
        for (const { id, projectedItem, toolLifecycleStatus } of row.groupedEntries) {
          const item = projectedItem?.item;
          if (item?.type !== "notification") {
            steps[toolLifecycleStatus === "failed" ? "failed" : "finished"] += 1;
            continue;
          }
          const { source } = item;
          const outcome = outcomeOf(item.outcome);
          if (item.outcome === "updated") updates += 1;
          else if (source.kind === "command") commands[outcome] += 1;
          else if (source.kind === "subagent" || source.kind === "delegated_task") {
            const ids =
              source.childThreadId != null
                ? [source.childThreadId]
                : source.kind === "delegated_task"
                  ? source.taskIds
                  : [id];
            for (const agent of ids) agents.set(agent, outcome);
          } else if (outcome === "failed") commands.failed += 1;
          else updates += 1;
        }
        break;
    }
  }
  const agentCounts = { finished: 0, failed: 0, stopped: 0 };
  for (const outcome of agents.values()) agentCounts[outcome] += 1;
  const failed = agentCounts.failed + commands.failed + steps.failed + (compactionFailed ? 1 : 0);
  const total =
    failed +
    agentCounts.finished +
    agentCounts.stopped +
    commands.finished +
    commands.stopped +
    steps.finished +
    updates +
    compactions +
    attempts +
    labels.length;
  return {
    labels,
    agents: agentCounts,
    commands,
    steps,
    updates,
    compactions,
    compactionFailed,
    attempts,
    failed,
    total,
  };
}

/** The folds a click on the line opens or closes with it. One turn opens to its steps at once. */
export function statusLineFolds(line: StatusLine) {
  const turns = line.members.filter((row) => row.kind === "turn-fold");
  if (!line.expanded)
    return {
      runIds: turns.length === 1 ? turns.map((row) => row.runId) : [],
      attemptIds: [],
      groupIds: line.members.flatMap((row) =>
        row.kind === "work-toggle" && (row.hasFailure || (row.failedCount ?? 0) > 0)
          ? [row.groupId]
          : [],
      ),
    };
  return {
    runIds: turns.map((row) => row.runId),
    attemptIds: line.members.flatMap((row) => (row.kind === "attempt-fold" ? [row.attemptId] : [])),
    groupIds: line.members.flatMap((row) => (row.kind === "work-toggle" ? [row.groupId] : [])),
  };
}

/** The runs whose missing history a folded row already stands for. */
export function foldedHistoryRunIds(row: Row): string[] {
  const line = lineIn(row);
  return (line && !line.expanded ? line.members : [row]).flatMap((member) =>
    member.kind === "turn-fold" && !member.expanded ? [member.runId] : [],
  );
}

/** Each row, followed by the rows its closed line holds. */
export const withFoldedStatusRows = (rows: ReadonlyArray<Row>): Row[] =>
  rows.flatMap((row) => {
    const line = lineIn(row);
    return line && !line.expanded ? [row, ...line.members] : [row];
  });

/** The line that holds a timeline entry, open or closed. */
export function statusLineHolding(
  rows: ReadonlyArray<Row>,
  entryId: string,
): StatusLine | undefined {
  const holds = (row: Row) =>
    row.id === entryId ||
    (row.kind === "work" && row.groupedEntries.some((entry) => entry.id === entryId)) ||
    (row.kind === "event" &&
      row.subagents?.some(({ item }) => String(item.id) === entryId) === true);
  for (const row of rows) {
    const line = lineIn(row);
    if (line?.members.some(holds)) return line;
  }
  return undefined;
}

export function createStatusRowsProjector() {
  let source: MessagesTimelineRow[] | null = null;
  let input: Parameters<typeof layOutStatusRows>[1] | null = null;
  let stable: StableMessagesTimelineRowsState = { byId: new Map(), result: [] };
  return (rows: MessagesTimelineRow[], next: Parameters<typeof layOutStatusRows>[1]) => {
    if (
      source !== rows ||
      input?.style !== next.style ||
      input.expandedIds !== next.expandedIds ||
      input.requests !== next.requests
    ) {
      stable = computeStableMessagesTimelineRows(layOutStatusRows(rows, next), stable);
      source = rows;
      input = next;
    }
    return stable.result;
  };
}

/** The timeline's rows in the chosen style; null (tests, bot chats) leaves them as they are. */
export function useMatterStatusRows(
  rows: MessagesTimelineRow[],
  style: MatterStatusRowsStyle | null,
  expandedIds: ReadonlySet<string>,
  requests: Requests,
): MessagesTimelineRow[] {
  const [project] = useState(createStatusRowsProjector);
  return style === null ? rows : project(rows, { style, expandedIds, requests });
}

/** Whether a command's row leaves out that it finished; any other outcome keeps its words. */
export function useMatterQuietOutcome(item: OrchestrationV2TurnItem | undefined): boolean {
  const botChat = use(MatterBotChatPresentationCtx) !== null;
  const style = useMatterStatusRowsStyle();
  return (
    style !== null && !botChat && item?.type === "notification" && item.outcome === "completed"
  );
}
