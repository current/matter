import { mFallback } from "gt-i18n";
import { describe, expect, it } from "vite-plus/test";

import {
  resolveWorkEntryToolPresentation,
  summarizeToolGroup,
  type WorkLogPresentationEntry,
} from "../work-log/presentation.ts";
import { matterDesignToolSummaryLabel, resolveMatterDesignToolId } from "./designTools.ts";

const entry = (
  id: string,
  label: string,
  fields: Partial<WorkLogPresentationEntry> = {},
): WorkLogPresentationEntry => ({
  id,
  createdAt: "2026-11-30T00:00:00.000Z",
  tone: "tool",
  itemType: "dynamic_tool",
  label,
  toolLifecycleStatus: "completed",
  toolSource: { key: "t3-code", name: "T3 Code", kind: "integration" },
  ...fields,
});

describe("Matter Design tool rows", () => {
  it.each([
    "mcp__t3-code__design_put_frame",
    "mcp__t3_code__design_put_frame",
    "t3-code.design_put_frame",
    "t3-code · design_put_frame completed",
    "design_put_frame",
  ])("recognizes %s", (label) => {
    expect(resolveMatterDesignToolId(label)).toBe("design_put_frame");
  });

  it("ignores other servers and unknown tools", () => {
    expect(resolveMatterDesignToolId("mcp__figma__design_put_frame")).toBeNull();
    expect(resolveMatterDesignToolId("mcp__t3-code__design_nope")).toBeNull();
  });

  it("names each call by its status", () => {
    const frame = entry("a", "mcp__t3-code__design_put_frame");
    expect(resolveWorkEntryToolPresentation(frame)).toEqual({
      displayName: "Added a frame",
      icon: "t3-code",
    });
    expect(
      resolveWorkEntryToolPresentation({ ...frame, toolLifecycleStatus: "inProgress" })
        ?.displayName,
    ).toBe("Adding a frame");
    expect(
      resolveWorkEntryToolPresentation({ label: "Tool call", toolTitle: "design_screenshot" })
        ?.displayName,
    ).toBe("Took a screenshot");
  });

  it("summarizes a work group by design action instead of the integration", () => {
    const { summary } = summarizeToolGroup([
      entry("1", "mcp__t3-code__design_guide"),
      entry("2", "mcp__t3-code__design_edit_layers"),
      entry("3", "mcp__t3-code__design_edit_layers"),
      entry("4", "mcp__t3-code__design_edit_layers"),
      entry("5", "mcp__t3-code__design_screenshot"),
      entry("6", "mcp__t3-code__design_screenshot"),
    ]);
    expect(summary).toBe("Edited layers ×3 · Took a screenshot ×2 · +1 more");
    expect(summary).not.toContain("integration");
  });

  it("groups the digits of a large count", () => {
    expect(matterDesignToolSummaryLabel("design_screenshot", 1234, mFallback)).toBe(
      "Took 1,234 screenshots",
    );
  });

  it("names a lone design call without a count", () => {
    expect(summarizeToolGroup([entry("1", "mcp__t3-code__design_finish")]).summary).toBe(
      "Finished the design",
    );
  });
});
