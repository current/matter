import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { RunId } from "@t3tools/contracts/baseSchemas";
import { describe, expect, it } from "vite-plus/test";

import { mSource as m } from "gt-react-native";
import { makeThreadShellFixture } from "../../../test-fixtures";
import { MATTER_MARK_READ_MENU_ID } from "@t3tools/client-runtime/matter/thread-menu";
import { withMatterMarkReadMenuAction } from "./matterMarkRead";
import {
  matterTimelineRowAccessibilityLabel,
  matterTimelineStateLabel,
} from "./matterTimelineCopy";
import type { MatterTimelineRowInfo } from "./matterTimelineList";

const running: MatterTimelineRowInfo = {
  density: "full",
  tone: "running",
  needsKind: null,
  timeText: "25m",
  unread: false,
  quiet: false,
  projectName: "matter",
  branchLabel: null,
  worktree: false,
  goal: false,
  pullRequestNumber: null,
  pullRequestState: null,
};

const label = (quietFor: string | null) =>
  matterTimelineRowAccessibilityLabel(
    {
      title: "Fix the build",
      info: running,
      timeText: running.timeText,
      providerName: "Claude",
      pinned: false,
      hasQueuedMessages: false,
      quietFor,
    },
    m,
  );

describe("No activity", () => {
  it("names a quiet working run No activity instead of Working", () => {
    expect(matterTimelineStateLabel(running, m)).toBe("Working");
    expect(matterTimelineStateLabel(running, m, "4m")).toBe("No activity");
    expect(matterTimelineStateLabel({ tone: "background", needsKind: null }, m, "4m")).toBe(
      "Waiting",
    );
  });

  it("tells a screen reader how long it has been quiet, not how long it has run", () => {
    expect(label(null)).toBe("Fix the build, Working, 25m, matter, Claude");
    expect(label("4m")).toBe("Fix the build, No activity, 4m, matter, Claude");
  });
});

const finished = (lastVisitedAt: string): EnvironmentThreadShell =>
  makeThreadShellFixture({
    latestRun: {
      runId: RunId.make("run"),
      status: "completed",
      requestedAt: "2026-06-10T10:00:00.000Z",
      startedAt: "2026-06-10T10:00:00.000Z",
      completedAt: "2026-06-10T11:00:00.000Z",
      assistantMessageId: null,
    },
    lastVisitedAt,
  });

describe("withMatterMarkReadMenuAction", () => {
  const menu = [
    { id: "rename", title: "Rename" },
    { id: "mark-unread", title: "Mark unread" },
  ];

  it("offers Mark as read in Mark unread's place on an unread row", () => {
    expect(
      withMatterMarkReadMenuAction(finished("2026-06-10T10:30:00.000Z"), menu, m).map(
        (action) => action.id,
      ),
    ).toEqual(["rename", MATTER_MARK_READ_MENU_ID]);
  });

  it("leaves a read row's menu alone", () => {
    expect(
      withMatterMarkReadMenuAction(finished("2026-06-10T11:30:00.000Z"), menu, m).map(
        (action) => action.id,
      ),
    ).toEqual(["rename", "mark-unread"]);
  });
});
