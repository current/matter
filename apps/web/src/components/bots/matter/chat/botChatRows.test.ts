import type { RunId } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import type { MessagesTimelineRow } from "../../../chat/MessagesTimeline.logic";
import {
  botChatSourceRows,
  botRowInfo,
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
const work = (id: string, toolName = "read_file"): Row =>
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
        structuredPayload: { type: "dynamic_tool", toolName },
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
  it("folds a run's steps behind its activity line until the reader opens them", () => {
    const rows = [user("u1"), fold(false), work("w1"), reply("a1")];
    expect(ids(present(rows))).toEqual(["row:u1", "turn-fold:run-1", "row:a1"]);
    const open = [user("u1"), fold(true), work("w1"), reply("a1")];
    expect(ids(present(open))).toEqual(["row:u1", "turn-fold:run-1", "w1", "row:a1"]);
  });

  it("shows each fold's steps by that fold, when a turn holds two (a steer, a wake)", () => {
    const steer = { ...fold(true), id: "turn-fold:run-1:steer:s1" } as Row;
    const rows = [user("u1"), fold(false), work("w1"), reply("a1"), steer, work("w2"), reply("a2")];
    expect(ids(present(rows))).toEqual([
      "row:u1",
      "turn-fold:run-1",
      "row:a1",
      "turn-fold:run-1:steer:s1",
      "w2",
      "row:a2",
    ]);
  });

  it("keeps bot cards in the chat with their run folded", () => {
    const rows = [user("u1"), work("w1"), work("card", "mcp__t3__matter_bot_card_email"), working];
    expect(ids(present(rows))).toEqual(["row:u1", "bot-steps:u1", "card", "working"]);
  });

  it("draws the typing row last, and opens the live run's steps by its message", () => {
    const rows = [user("u1"), working, work("w1"), reply("a1")];
    expect(ids(present(rows))).toEqual(["row:u1", "bot-steps:u1", "row:a1", "working"]);
    expect(ids(present(rows, new Set(["u1"])))).toEqual([
      "row:u1",
      "bot-steps:u1",
      "w1",
      "row:a1",
      "working",
    ]);
  });

  it("adds an activity line for a finished run upstream left itemized", () => {
    const out = present([user("u1"), work("w1"), reply("a1")]);
    expect(ids(out)).toEqual(["row:u1", "bot-steps:u1", "row:a1"]);
    expect(botRowInfo(out[1]!)).toMatchObject({ synthetic: true, segmentKey: "u1" });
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
    const open = present([
      user("u1"),
      fold(true),
      work("w1"),
      reply("a1"),
      work("w2"),
      reply("a2"),
    ]);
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
      { openSteps: new Set(), showAllSteps: false },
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
});
