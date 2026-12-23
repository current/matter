import { describe, expect, it } from "vite-plus/test";

import { timelineRowHistoryEndOrdinal, type MessagesTimelineRow } from "./MessagesTimeline.logic";
import {
  createStatusRowsProjector,
  foldedHistoryRunIds,
  layOutStatusRows,
  statusLineFolds,
  statusLineTally,
} from "./matterStatusRows.matter";

const row = (value: { kind: MessagesTimelineRow["kind"]; id: string } & Record<string, unknown>) =>
  ({ createdAt: "2026-12-22T10:00:00.000Z", ...value }) as unknown as MessagesTimelineRow;
const reply = (id: string, text = id) => row({ kind: "message", id, message: { id, text } });
const turn = (id: string, expanded = false) =>
  row({ kind: "turn-fold", id, runId: `run:${id}`, label: "Worked for 14s", expanded });
const compaction = (id: string) => row({ kind: "context-compaction", id, active: false });
const agent = (id: string, status: string) =>
  row({
    kind: "event",
    id,
    projectedItem: { item: { id, type: "subagent", status, childThreadId: `thread:${id}` } },
  });
const idsOf = (rows: ReadonlyArray<MessagesTimelineRow>) => rows.map(({ id }) => id);
const closed: ReadonlySet<string> = new Set();

describe("layOutStatusRows", () => {
  it("folds the steps between two replies and leaves out what waits on the user", () => {
    const rows = [
      reply("a"),
      turn("turn"),
      agent("done", "completed"),
      agent("running", "running"),
      agent("asks", "completed"),
      compaction("one"),
      reply("b"),
    ];
    const input = {
      style: "one-line",
      expandedIds: closed,
      requests: new Map([["thread:asks", "approval"]]),
    } as const;
    expect(idsOf(layOutStatusRows(rows, input))).toEqual([
      "a",
      "status-line:turn",
      "running",
      "asks",
      "one",
      "b",
    ]);
    expect(idsOf(layOutStatusRows(rows, { ...input, style: "quiet" }))).toEqual(idsOf(rows));
  });

  it("opens to its turn's steps in one click, unless it holds several turns", () => {
    const line = (...members: MessagesTimelineRow[]) => {
      const [first] = layOutStatusRows(members, { style: "one-line", expandedIds: closed });
      if (first?.kind !== "status-line") throw new Error("no line");
      return first;
    };
    expect(statusLineFolds(line(turn("one"), compaction("c"))).runIds).toEqual(["run:one"]);
    expect(statusLineFolds(line(turn("one"), turn("two"))).runIds).toEqual([]);
    // Find and citations open the turn; its line follows.
    expect(line(turn("one", true), compaction("c")).expanded).toBe(true);
    // The line stands for its only turn's row, so opening it doesn't say the time twice.
    const opened = (...members: MessagesTimelineRow[]) =>
      idsOf(layOutStatusRows(members, { style: "one-line", expandedIds: closed })).slice(1);
    expect(opened(turn("one", true), compaction("c"))).toEqual(["c"]);
    expect(opened(turn("one", true), turn("two"))).toEqual(["one", "two"]);
    // Your next message closes the turn, and its line with it.
    const [closedLine] = layOutStatusRows([turn("one"), compaction("c")], {
      style: "one-line",
      expandedIds: new Set(["status-line:one"]),
    });
    expect(closedLine).toMatchObject({ kind: "status-line", expanded: false });
  });

  it("covers its members' missing history and lone tool calls", () => {
    const tool = (id: string, itemType: string, status: string, ordinal: number) =>
      row({
        kind: "work",
        id,
        groupedEntries: [
          { id, itemType, toolLifecycleStatus: status, projectedItem: { item: { ordinal } } },
        ],
      });
    const rows = [
      turn("one"),
      turn("two"),
      tool("done", "command_execution", "completed", 7),
      tool("running", "command_execution", "inProgress", 8),
      tool("ask", "approval_request", "completed", 9),
    ];
    const laidOut = layOutStatusRows(rows, { style: "one-line", expandedIds: closed });
    expect(idsOf(laidOut)).toEqual(["status-line:one", "running", "ask"]);
    expect(timelineRowHistoryEndOrdinal(laidOut[0]!)).toBe(7);
    expect(foldedHistoryRunIds(laidOut[0]!)).toEqual(["run:one", "run:two"]);
  });

  it("puts a running turn's settled steps behind its live row", () => {
    const rows = [reply("a"), agent("done", "completed"), row({ kind: "working", id: "live" })];
    const [, live, ...rest] = layOutStatusRows(rows, { style: "one-line", expandedIds: closed });
    expect(live?.kind === "working" && idsOf(live.steps?.members ?? [])).toEqual(["done"]);
    expect(rest).toEqual([]);
  });

  it("keeps settled rows' identity while a reply streams", () => {
    const project = createStatusRowsProjector();
    const input = { style: "one-line", expandedIds: closed } as const;
    const settled = [reply("a"), turn("turn"), compaction("c")];
    const before = project([...settled, reply("b", "Both")], input);
    const after = project([...settled, reply("b", "Both agents")], input);
    expect(after[0]).toBe(before[0]);
    expect(after[1]).toBe(before[1]);
    expect(after[1]?.kind).toBe("status-line");
    expect(after[2]).not.toBe(before[2]);
  });

  it("keeps failed steps visible outside folded status rows and counts exact failures", () => {
    const failedToggle = row({
      kind: "work-toggle",
      id: "work-toggle:batch",
      groupId: "work-group:batch",
      hiddenCount: 5,
      expanded: false,
      summary: "Ran 5 commands",
      summaryKind: "command",
      hasFailure: true,
      failedCount: 1,
    });
    const failedCmd = row({
      kind: "work",
      id: "cmd-failed",
      groupedEntries: [
        {
          id: "cmd-failed",
          itemType: "command_execution",
          toolLifecycleStatus: "failed",
          tone: "error",
        },
      ],
    });
    const laidOut = layOutStatusRows(
      [
        reply("a"),
        turn("t1"),
        compaction("c1"),
        failedCmd,
        failedToggle,
        row({ kind: "working", id: "live" }),
      ],
      { style: "one-line", expandedIds: closed },
    );
    expect(idsOf(laidOut)).toEqual([
      "a",
      "status-line:t1",
      "cmd-failed",
      "work-toggle:batch",
      "live",
    ]);
    expect(statusLineTally([failedToggle])).toMatchObject({
      failed: 1,
      total: 5,
      steps: { failed: 1, finished: 4 },
    });
  });
});
