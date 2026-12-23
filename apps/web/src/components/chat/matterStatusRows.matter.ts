import { SHOWN_FAILED_STEPS } from "@t3tools/client-runtime/matter/failed-steps";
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

/** A settled row that only reports a step. Live rows and rows waiting on the user are not. */
function isStatusRow(row: Row, requests: Requests): boolean {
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

type Outcome = "finished" | "failed" | "stopped";
const outcomeOf = (status: string): Outcome =>
  status === "failed"
    ? "failed"
    : status === "cancelled" || status === "interrupted"
      ? "stopped"
      : "finished";

/** The subagents a row reports on, and how it says each ended. */
function agentOutcomes(row: Row): Array<readonly [string, Outcome]> {
  if (row.kind === "event")
    return (row.subagents ?? [row.projectedItem]).flatMap(({ item }) =>
      item.type === "subagent"
        ? [[String(item.childThreadId ?? item.id), outcomeOf(item.status)] as const]
        : [],
    );
  if (row.kind !== "work") return [];
  return row.groupedEntries.flatMap(({ id, projectedItem }) => {
    const item = projectedItem?.item;
    if (item?.type !== "notification" || item.outcome === "updated") return [];
    const { source } = item;
    if (source.kind !== "subagent" && source.kind !== "delegated_task") return [];
    const ids =
      source.childThreadId != null
        ? [String(source.childThreadId)]
        : source.kind === "delegated_task"
          ? source.taskIds.map(String)
          : [id];
    return ids.map((agent) => [agent, outcomeOf(item.outcome)] as const);
  });
}

/** The failed steps a closed row holds, each as a row of its own. */
const failedStepRows = (row: Row): Row[] =>
  row.kind === "work" || ("expanded" in row && row.expanded)
    ? []
    : (row.failures?.shown ?? []).map((entry) => ({
        kind: "work",
        id: `failed-step:${entry.id}`,
        createdAt: entry.createdAt,
        groupedEntries: [entry],
        isExpandedToolGroup: false,
        failedStep: true,
      }));

/** Rows that are a failure themselves, which a line never folds; the newest few of a stretch. */
function failedMembers(members: ReadonlyArray<Row>): ReadonlySet<Row> {
  // A subagent and the notice that it ended are one agent; the later row speaks for it.
  const lastWord = new Map<string, Row>();
  for (const row of members) for (const [agent] of agentOutcomes(row)) lastWord.set(agent, row);
  const failed = members.filter((row) => {
    if (row.kind === "context-compaction") return row.failed === true;
    if (row.kind === "work" && (row.failures?.shown.length ?? 0) > 0) return true;
    const agents = agentOutcomes(row);
    if (agents.length > 0)
      return agents.some(([agent, outcome]) => outcome === "failed" && lastWord.get(agent) === row);
    return (
      row.kind === "work" &&
      row.groupedEntries.some(({ projectedItem }) => {
        const item = projectedItem?.item;
        return item?.type === "notification" && item.outcome === "failed";
      })
    );
  });
  return new Set(failed.slice(-SHOWN_FAILED_STEPS));
}

const markFailed = (row: Row): Row => (row.kind === "work" ? { ...row, failedStep: true } : row);

const withGap = (row: Row, next: Row | undefined): Row => {
  const gapClass = matterTimelineGapClass(row, next);
  return gapClass === row.gapClass ? row : { ...row, gapClass };
};
const spaced = (rows: ReadonlyArray<Row>, following: Row | undefined): Row[] =>
  rows.map((row, index) => withGap(row, rows[index + 1] ?? following));

/** Rows as they are, with the failed steps of the closed ones under them. */
function withFailedSteps(
  rows: ReadonlyArray<Row>,
  following: Row | undefined,
  failed: ReadonlySet<Row>,
): Row[] {
  const next = rows.flatMap((row) => [
    failed.has(row) ? markFailed(row) : row,
    ...failedStepRows(row),
  ]);
  return next.length === rows.length ? next : spaced(next, following);
}

/** One stretch of status rows; `rows` also holds what its open folds show, `members` doesn't. */
interface Stretch {
  readonly members: Row[];
  readonly rows: ReadonlyArray<Row>;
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
function markAlone(stretch: Stretch): ReadonlyArray<Row> {
  const [only] = stretch.members;
  if (stretch.members.length !== 1 || !only) return stretch.rows;
  if (only.kind !== "turn-fold" && only.kind !== "attempt-fold") return stretch.rows;
  if (failedStepRows(only).length > 0) return stretch.rows;
  return stretch.rows.map((row) => (row === only ? { ...row, alone: true } : row));
}

/**
 * The rows an open line shows, spaced for what follows them. The line already says how long its
 * only turn worked and folds it, so that turn's open "Worked for" row is left out.
 */
function openedRows(line: StatusLine, rows: ReadonlyArray<Row>, following: Row | undefined): Row[] {
  if (!line.expanded) return [];
  const turns = line.members.filter((row) => row.kind === "turn-fold");
  const said = turns.length === 1 && turns[0]!.expanded ? turns[0] : undefined;
  const shown = rows.filter((row) => row !== said);
  return spaced(withFailedSteps(shown, following, failedMembers(line.members)), following);
}

/**
 * Lays out the steps between two replies. "Quiet rows" keeps them all; "One line" folds each
 * stretch of two or more into a line, and a running turn's settled steps behind its live row.
 * Either way a failed step stays in view under the row that folds the rest.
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
  /** A line and the rows under it: all its steps while it is open, else the failed ones. */
  const foldLine = (stretch: Pick<Stretch, "members" | "rows">, following: Row | undefined) => {
    const { members } = stretch;
    if (members.length === 0) return { line: undefined, folded: 0, shown: [] };
    const line = lineOf(members);
    if (line.expanded)
      return {
        line,
        folded: members.length,
        shown: openedRows(line, stretch.rows, following),
      };
    const failed = failedMembers(members);
    const folded = members.filter((row) => !failed.has(row));
    const shown = members.flatMap((row) =>
      failed.has(row) ? [markFailed(row)] : failedStepRows(row),
    );
    const shownFailures = shown.length - failed.size;
    return {
      line: { ...line, members: folded, ...(shownFailures > 0 ? { shownFailures } : {}) },
      folded: folded.length,
      shown: spaced(shown, following),
    };
  };
  const next: Row[] = [];
  for (let index = 0; index < rows.length;) {
    const before = stretchFrom(rows, index, input.requests);
    const row = rows[before.end];
    if (input.style === "one-line" && row?.kind === "working") {
      const after = stretchFrom(rows, before.end + 1, input.requests);
      const following = rows[after.end];
      const { line, folded, shown } = foldLine(
        {
          members: [...before.members, ...after.members],
          rows: [...before.rows, ...after.rows],
        },
        following,
      );
      const live = withGap(row, shown[0] ?? following);
      next.push(line && folded > 0 ? ({ ...live, steps: line } as Row) : live, ...shown);
      index = after.end;
      continue;
    }
    if (before.members.length > 0) {
      const { line, folded, shown } =
        input.style === "one-line"
          ? foldLine(before, row)
          : { line: undefined, folded: 0, shown: [] };
      if (line && folded > 1) {
        const base = {
          ...line,
          kind: "status-line" as const,
          createdAt: before.members[0]!.createdAt ?? "",
          historyEndOrdinal: before.members.reduce<number | undefined>((end, member) => {
            const ordinal = timelineRowHistoryEndOrdinal(member);
            return ordinal === undefined ? end : Math.max(end ?? ordinal, ordinal);
          }, undefined),
        };
        next.push(withGap(base, shown[0] ?? row), ...shown);
      } else next.push(...withFailedSteps(markAlone(before), row, failedMembers(before.members)));
    }
    if (row) next.push(...withFailedSteps([row], rows[before.end + 1], new Set()));
    index = before.end + 1;
  }
  return next;
}

const lineIn = (row: Row): StatusLine | undefined =>
  row.kind === "status-line" ? row : row.kind === "working" ? row.steps : undefined;

/** What a line's steps came to, counted for its words. */
export function statusLineTally({ members, shownFailures = 0 }: StatusLine) {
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
        steps.failed += row.failures?.count ?? 0;
        break;
      case "attempt-fold":
        attempts += 1;
        break;
      case "work-toggle":
        steps.failed += row.failures?.count ?? 0;
        steps.finished += row.hiddenCount - (row.failures?.count ?? 0);
        break;
      case "context-compaction":
        if (row.failed) compactionFailed = true;
        else compactions += 1;
        break;
      case "event":
        for (const [agent, outcome] of agentOutcomes(row)) agents.set(agent, outcome);
        break;
      case "work":
        for (const [agent, outcome] of agentOutcomes(row)) agents.set(agent, outcome);
        for (const { projectedItem } of row.groupedEntries) {
          const item = projectedItem?.item;
          if (item?.type !== "notification") {
            steps[row.failures ? "failed" : "finished"] += 1;
            continue;
          }
          const { kind } = item.source;
          const outcome = outcomeOf(item.outcome);
          if (item.outcome === "updated") updates += 1;
          else if (kind === "command") commands[outcome] += 1;
          else if (kind === "subagent" || kind === "delegated_task") continue;
          else if (outcome === "failed") commands.failed += 1;
          else updates += 1;
        }
        break;
    }
  }
  const agentCounts = { finished: 0, failed: 0, stopped: 0 };
  for (const outcome of agents.values()) agentCounts[outcome] += 1;
  const others =
    agentCounts.failed +
    commands.failed +
    (compactionFailed ? 1 : 0) +
    agentCounts.finished +
    agentCounts.stopped +
    commands.finished +
    commands.stopped +
    steps.finished +
    updates +
    compactions +
    attempts +
    labels.length;
  // Failed steps in view speak for themselves, unless the line would then have nothing to say.
  if (others + steps.failed > shownFailures) steps.failed -= shownFailures;
  const failed = agentCounts.failed + commands.failed + steps.failed + (compactionFailed ? 1 : 0);
  const total = others + steps.failed;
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
      groupIds: [],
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
