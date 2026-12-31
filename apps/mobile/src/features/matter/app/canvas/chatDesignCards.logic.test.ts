import type { ThreadId } from "@t3tools/contracts/baseSchemas";
import type {
  CanvasTurnActivity,
  CanvasWork,
  CanvasWorkSummary,
} from "@t3tools/contracts/matterDesign/canvasLibrary";
import type { DesignFrame } from "@t3tools/contracts/matterDesign/designCanvas";
import type { OrchestrationV2ProjectedTurnItem } from "@t3tools/contracts/orchestrationV2";
import { describe, expect, it } from "vite-plus/test";

import {
  designToolCompletionCount,
  inlineDesignRunIds,
  selectFooterDesignCards,
  selectTurnFrames,
  singleFramePreviewHeight,
} from "./chatDesignCards.logic";

const THREAD = "thread-1" as ThreadId;

function entry(
  item: Record<string, unknown>,
  overrides: Partial<OrchestrationV2ProjectedTurnItem> = {},
): OrchestrationV2ProjectedTurnItem {
  return {
    visibility: "local",
    sourceThreadId: THREAD,
    ...overrides,
    item: {
      threadId: THREAD,
      status: "completed",
      ...item,
    },
  } as unknown as OrchestrationV2ProjectedTurnItem;
}

function frame(id: string, width = 390, height = 844): DesignFrame {
  return { id, title: id, width, height } as unknown as DesignFrame;
}

function activity(overrides: Partial<CanvasTurnActivity> = {}): CanvasTurnActivity {
  return {
    threadId: THREAD,
    turnId: "run-1",
    workId: "work-1",
    workTitle: "Checkout",
    pageId: "page-1",
    pageTitle: "Main",
    createdFrameIds: ["f1"],
    updatedFrameIds: [],
    firstFrameId: "f1",
    createdAt: "2026-12-16T00:00:00Z",
    updatedAt: "2026-12-16T00:00:00Z",
    restorable: true,
    restoredAt: null,
    ...overrides,
  } as unknown as CanvasTurnActivity;
}

function summary(id: string): CanvasWorkSummary {
  return {
    id,
    kind: "work",
    title: id,
    frameCount: 2,
    updatedAt: "2026-12-16T00:00:00Z",
    preview: null,
  } as unknown as CanvasWorkSummary;
}

describe("designToolCompletionCount", () => {
  it("counts completed Matter Design dynamic tool calls across provider naming formats", () => {
    const entries = [
      entry({
        type: "dynamic_tool",
        toolName: "mcp__t3-code__design_put_frame",
        status: "completed",
      }),
      entry({ type: "dynamic_tool", toolName: "t3_code.design_screenshot", status: "completed" }),
      entry({ type: "dynamic_tool", title: "design_finish", status: "completed" }),
      entry({ type: "dynamic_tool", toolName: "design_edit_layers", status: "running" }),
      entry({
        type: "dynamic_tool",
        toolName: "mcp__figma__design_put_frame",
        status: "completed",
      }),
      entry({ type: "assistant_message", text: "Done", attachments: [] }),
    ];
    expect(designToolCompletionCount(entries)).toBe(3);
  });
});

describe("selectTurnFrames", () => {
  it("selects frames created or updated by the turn and falls back to firstFrameId", () => {
    const work = {
      pages: [
        {
          id: "page-1",
          title: "Main",
          frames: [frame("f0"), frame("f1"), frame("f2")],
        },
      ],
    } as unknown as CanvasWork;

    const changed = selectTurnFrames(
      work,
      activity({ createdFrameIds: ["f1"], updatedFrameIds: ["f2"] }),
    );
    expect(changed.frames.map((item) => item.id)).toEqual(["f1", "f2"]);

    const fallback = selectTurnFrames(
      work,
      activity({ createdFrameIds: [], updatedFrameIds: [], firstFrameId: "f2" }),
    );
    expect(fallback.frames.map((item) => item.id)).toEqual(["f2"]);
  });
});

describe("selectFooterDesignCards", () => {
  it("keeps finished inline runs out of the footer and surfaces live runs and orphan linked works", () => {
    const entries = [
      entry({ type: "user_message", text: "Design screen 1", attachments: [], runId: "run-1" }),
      entry({
        type: "assistant_message",
        text: "Done screen 1",
        attachments: [],
        streaming: false,
        runId: "run-1",
      }),
      entry({ type: "user_message", text: "Design screen 2", attachments: [], runId: "run-2" }),
      entry({
        type: "dynamic_tool",
        toolName: "design_put_frame",
        status: "completed",
        runId: "run-2",
      }),
    ];

    expect([...inlineDesignRunIds(entries, THREAD, true)]).toEqual(["run-1"]);

    const result = selectFooterDesignCards({
      activities: [
        activity({ turnId: "run-1", workId: "work-1" }),
        activity({ turnId: "run-2", workId: "work-2" }),
      ],
      linkedWorks: [summary("work-1"), summary("work-legacy")],
      entries,
      threadId: THREAD,
      working: true,
    });

    expect(result.activities.map((item) => item.turnId)).toEqual(["run-2"]);
    expect(result.linkedWorks.map((item) => item.id)).toEqual(["work-legacy"]);
  });

  it("ignores activities belonging to a different thread", () => {
    const entries = [entry({ type: "dynamic_tool", toolName: "design_put_frame", runId: "run-1" })];
    const result = selectFooterDesignCards({
      activities: [activity({ threadId: "other-thread" as ThreadId, turnId: "run-1" })],
      linkedWorks: [],
      entries,
      threadId: THREAD,
      working: false,
    });
    expect(result.activities).toEqual([]);
  });
});

describe("singleFramePreviewHeight", () => {
  it("clamps preview heights for tall phone frames and wide desktop frames", () => {
    expect(singleFramePreviewHeight(frame("phone", 390, 844), 320)).toBe(230);
    expect(singleFramePreviewHeight(frame("banner", 1440, 200), 320)).toBe(150);
    expect(singleFramePreviewHeight(frame("card", 400, 240), 320)).toBe(192);
  });
});
