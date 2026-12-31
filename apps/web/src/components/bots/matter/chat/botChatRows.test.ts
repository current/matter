import type { RunId } from "@t3tools/contracts/baseSchemas";
import { describe, expect, it } from "vite-plus/test";

import type { MessagesTimelineRow } from "../../../chat/MessagesTimeline.logic";
import {
  botChatSourceRows,
  botRowInfo,
  botStepsTarget,
  createBotRowsCache,
  presentBotChatRows,
  type BotRunSummary,
} from "./botChatRows";

type Row = MessagesTimelineRow;
const run = "run-1" as RunId;

const user = (id: string): Row =>
  ({
    kind: "message",
    id: `row:${id}`,
    createdAt: "2026-12-13T10:00:00.000Z",
    message: { id, role: "user", runId: null, createdAt: "2026-12-13T10:00:00.000Z" },
  }) as unknown as Row;
const reply = (id: string, at = "2026-12-13T10:01:00.000Z"): Row =>
  ({
    kind: "message",
    id: `row:${id}`,
    createdAt: at,
    message: { id, role: "assistant", runId: run, createdAt: at },
  }) as unknown as Row;
const work = (id: string, toolName = "read_file", output?: unknown): Row =>
  ({
    kind: "work",
    id,
    createdAt: "2026-12-13T10:00:30.000Z",
    isExpandedToolGroup: false,
    groupedEntries: [
      {
        id: `${id}:entry`,
        createdAt: "2026-12-13T10:00:30.000Z",
        runId: run,
        label: toolName,
        tone: "tool",
        structuredPayload: { type: "dynamic_tool", toolName, status: "completed", output },
      },
    ],
  }) as unknown as Row;
const fold = (expanded: boolean): Row =>
  ({
    kind: "turn-fold",
    id: "turn-fold:run-1",
    createdAt: "2026-12-13T10:00:10.000Z",
    runId: run,
    label: "Worked for 1m",
    expanded,
  }) as unknown as Row;
const working: Row = { kind: "working", id: "working", createdAt: null } as unknown as Row;

const present = (rows: Row[], openSteps: ReadonlySet<string> = new Set()) =>
  presentBotChatRows(
    rows,
    { openSteps, showAllSteps: false },
    new Map<RunId, BotRunSummary>(),
    createBotRowsCache(),
  );
const ids = (rows: ReadonlyArray<Row>) => rows.map((row) => row.id);

describe("presentBotChatRows", () => {
  it("hides a run's steps and its line under its reply until the reader shows them", () => {
    const rows = [user("u1"), fold(false), work("w1"), reply("a1")];
    const out = present(rows);
    expect(ids(out)).toEqual(["row:u1", "row:a1"]);
    expect(botStepsTarget(out[1]!)).toEqual({ segmentKey: "u1", collapsedFoldRunIds: [run] });
    const open = [user("u1"), fold(true), work("w1"), reply("a1")];
    expect(ids(present(open))).toEqual(["row:u1", "row:a1"]);
    const shown = present(open, new Set(["u1"]));
    expect(ids(shown)).toEqual(["row:u1", "turn-fold:run-1", "w1", "row:a1"]);
    expect(botRowInfo(shown[1]!)).toMatchObject({ revealed: true });
  });

  it("offers nothing to show on a reply whose turn used no tools", () => {
    const out = present([user("u1"), reply("a1")]);
    expect(botStepsTarget(out[1]!)).toBeUndefined();
  });

  it("shows each fold's steps by that fold, when a turn holds two (a steer, a wake)", () => {
    const steer = { ...fold(true), id: "turn-fold:run-1:steer:s1" } as Row;
    const rows = [user("u1"), fold(false), work("w1"), reply("a1"), steer, work("w2"), reply("a2")];
    expect(ids(present(rows))).toEqual(["row:u1", "row:a1", "row:a2"]);
    expect(ids(present(rows, new Set(["u1"])))).toEqual([
      "row:u1",
      "turn-fold:run-1",
      "row:a1",
      "turn-fold:run-1:steer:s1",
      "w2",
      "row:a2",
    ]);
  });

  it("keeps bot cards and run errors in the chat with the steps hidden", () => {
    const failed = {
      ...work("err"),
      groupedEntries: [
        {
          id: "err:entry",
          createdAt: "2026-12-13T10:00:40.000Z",
          runId: run,
          label: "Run failed",
          tone: "error",
          projectedItem: { item: { type: "error", status: "failed", parentItemId: null } },
        },
      ],
    } as unknown as Row;
    const output = { matterCard: { cardId: "mbc_aaaaaaaaaaaaaaaa", kind: "weather", revision: 1 } };
    const rows = [
      user("u1"),
      work("w1"),
      work("card", "mcp__t3-code__matter_bot_show", output),
      work("antigravity-card", "Run mcp_t3-code_matter_bot_show", output),
      work("antigravity-card-done", "Run mcp_t3-code_matter_bot_show completed", output),
      work("read", "matter_bot_card_read"),
      failed,
    ];
    expect(ids(present(rows))).toEqual([
      "row:u1",
      "card",
      "antigravity-card",
      "antigravity-card-done",
      "err",
    ]);
  });

  it("draws only the typing row while a run goes, and opens its steps by its message", () => {
    const rows = [user("u1"), working, work("w1"), reply("a1")];
    expect(ids(present(rows))).toEqual(["row:u1", "row:a1", "working"]);
    expect(ids(present([user("u1"), working, work("w1")]))).toEqual(["row:u1", "working"]);
    expect(ids(present(rows, new Set(["u1"])))).toEqual([
      "row:u1",
      "bot-steps:u1",
      "w1",
      "row:a1",
      "working",
    ]);
  });

  it("keeps a folded line for a finished run with nothing else to show its steps", () => {
    const out = present([user("u1"), work("w1")]);
    expect(ids(out)).toEqual(["row:u1", "bot-steps:u1"]);
    expect(botRowInfo(out[1]!)).toMatchObject({ synthetic: true, segmentKey: "u1" });
    expect(ids(present([user("u1"), work("w1")], new Set(["u1"])))).toEqual([
      "row:u1",
      "bot-steps:u1",
      "w1",
    ]);
  });

  it("redraws a reply once its turn gains steps to show", () => {
    const cache = createBotRowsCache();
    const a1 = reply("a1");
    const options = { openSteps: new Set<string>(), showAllSteps: false };
    const before = presentBotChatRows([user("u1"), a1], options, new Map(), cache);
    expect(before[1]).toBe(a1);
    const after = presentBotChatRows([user("u1"), a1, work("w1")], options, new Map(), cache);
    expect(after[1]).not.toBe(a1);
    expect(botStepsTarget(after[1]!)?.segmentKey).toBe("u1");
  });

  it("puts the face on the first of the bot's messages in a group", () => {
    const out = present([
      user("u1"),
      reply("a1"),
      reply("a2"),
      reply("a3", "2026-12-13T11:00:00.000Z"),
    ]);
    expect(out.slice(1).map((row) => botRowInfo(row)?.leadsGroup)).toEqual([true, false, true]);
    // The activity line carries the face; open steps between replies keep one group.
    const open = present(
      [user("u1"), fold(true), work("w1"), reply("a1"), work("w2"), reply("a2")],
      new Set(["u1"]),
    );
    expect(open.map((row) => botRowInfo(row)?.leadsGroup)).toEqual([
      undefined,
      true,
      undefined,
      false,
      undefined,
      false,
    ]);
  });

  it("keeps a long run's replies in the group its activity line opened", () => {
    const summaries = new Map<RunId, BotRunSummary>([
      [
        run,
        {
          counts: { read: 1 },
          hosts: [],
          failed: false,
          startedAt: "2026-12-13T10:00:10.000Z",
          endedAt: "2026-12-13T10:20:00.000Z",
        },
      ],
    ]);
    const out = presentBotChatRows(
      [
        user("u1"),
        fold(true),
        reply("a1", "2026-12-13T10:01:00.000Z"),
        work("w1"),
        reply("a2", "2026-12-13T10:20:00.000Z"),
      ],
      { openSteps: new Set(["u1"]), showAllSteps: false },
      summaries,
      createBotRowsCache(),
    );
    expect(out.map((row) => botRowInfo(row)?.leadsGroup)).toEqual([
      undefined,
      true,
      false,
      undefined,
      false,
    ]);
  });

  it("keeps the unfiltered rows for the AI status phase", () => {
    const rows = [user("u1"), working, work("w1")];
    expect(botChatSourceRows(present(rows))).toBe(rows);
  });

  it("assigns centered time cluster dividers on first message, 20m+ gaps, and day changes", () => {
    const u1 = {
      ...user("u1"),
      createdAt: "2026-12-12T14:29:00.000Z",
      message: {
        id: "u1",
        role: "user",
        runId: null,
        createdAt: "2026-12-12T14:29:00.000Z",
      },
    } as unknown as Row;
    const a1 = reply("a1", "2026-12-12T14:30:00.000Z");
    const u2 = {
      ...user("u2"),
      createdAt: "2026-12-12T14:40:00.000Z",
      message: {
        id: "u2",
        role: "user",
        runId: null,
        createdAt: "2026-12-12T14:40:00.000Z",
      },
    } as unknown as Row;
    const a2 = reply("a2", "2026-12-12T15:05:00.000Z");
    const a3 = reply("a3", "2026-12-13T14:02:00.000Z");

    const out = present([u1, a1, u2, a2, a3]);
    expect(out.map((row) => botRowInfo(row)?.timeDividerAt)).toEqual([
      "2026-12-12T14:29:00.000Z",
      undefined,
      undefined,
      "2026-12-12T15:05:00.000Z",
      "2026-12-13T14:02:00.000Z",
    ]);
  });

  it("keeps a single live typing row at the bottom with no stray Worked line on mid-turn follow-ups", () => {
    const steerUser = (id: string): Row =>
      ({
        kind: "message",
        id: `row:${id}`,
        createdAt: "2026-12-13T10:00:40.000Z",
        message: {
          id,
          role: "user",
          runId: run,
          inputIntent: "steer",
          createdAt: "2026-12-13T10:00:40.000Z",
        },
      }) as unknown as Row;
    const thinking: Row = {
      kind: "thinking",
      id: "live-activity-row",
      createdAt: "2026-12-13T10:00:45.000Z",
    } as unknown as Row;

    // Accepted steer while run is active: working stays after u1 in upstream rows, thinking after u2.
    const accepted = present([user("u1"), working, work("w1"), steerUser("u2"), thinking]);
    expect(ids(accepted)).toEqual(["row:u1", "row:u2", "working"]);
    expect(accepted.some((row) => row.kind === "turn-fold")).toBe(false);
    expect(botRowInfo(accepted[2]!)?.leadsGroup).toBe(true);

    // Pending steer appended at the tail while run is active: typing row still lands at the bottom.
    const pending = present([user("u1"), working, work("w1"), thinking, steerUser("u2")]);
    expect(ids(pending)).toEqual(["row:u1", "row:u2", "working"]);
    expect(pending.some((row) => row.kind === "turn-fold")).toBe(false);

    // Completed steered run with no pre-steer reply: hides both folds under the final reply.
    const steerFold = {
      ...fold(false),
      id: "turn-fold:run-1:steer:u2",
      runId: "run-1:steer:u2" as RunId,
    } as Row;
    const completed = present([user("u1"), fold(false), steerUser("u2"), steerFold, reply("a1")]);
    expect(ids(completed)).toEqual(["row:u1", "row:u2", "row:a1"]);
    expect(botStepsTarget(completed[2]!)).toEqual({
      segmentKey: "u1",
      collapsedFoldRunIds: [run, "run-1:steer:u2" as RunId],
    });
  });
});
