import {
  EnvironmentId,
  NodeId,
  ProviderDriverKind,
  ProviderInstanceId,
  ProviderTurnId,
  RunId,
  ThreadId,
  TurnItemId,
  type OrchestrationV2ProjectedTurnItem,
  type OrchestrationV2TurnItem,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import { describe, expect, it } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import shellCss from "../../../../../matter/shell.css?inline";
import indexCss from "../../index.css?inline";
import { render } from "../../../test/render";
import { TooltipProvider } from "../ui/tooltip";
import { MatterSubagentBatch } from "./MatterSubagentBatch.matter";
import { MatterSubagentRowContent } from "./MatterSubagentRows.matter";
import {
  TimelineRowCtx,
  type TimelineRow,
  type TimelineRowSharedState,
} from "./timelineRowContext";
import { WorkDisclosure } from "./TimelineWorkGroupRows";

const ENVIRONMENT = EnvironmentId.make("environment");
const THREAD = ThreadId.make("thread");
const RUN = RunId.make("run-1");
const TURN = ProviderTurnId.make("turn-1");
const STARTED_AT = DateTime.makeUnsafe("2026-12-19T18:02:00.000Z");
const COMPLETED_AT = DateTime.makeUnsafe("2026-12-19T18:05:12.000Z");

function subagentItem(input: {
  readonly id: string;
  readonly title: string;
  readonly status: OrchestrationV2TurnItem["status"];
  readonly driver?: string;
  readonly result?: string | null;
  readonly progress?: string;
  readonly startedAt?: DateTime.Utc | null;
  readonly completedAt?: DateTime.Utc | null;
}): OrchestrationV2ProjectedTurnItem {
  const driver = ProviderDriverKind.make(input.driver ?? "claudeAgent");
  const item: Extract<OrchestrationV2TurnItem, { type: "subagent" }> = {
    id: TurnItemId.make(input.id),
    threadId: THREAD,
    runId: RUN,
    nodeId: null,
    providerThreadId: null,
    providerTurnId: TURN,
    nativeItemRef: null,
    parentItemId: null,
    ordinal: 1,
    status: input.status,
    title: input.title,
    startedAt: input.startedAt === undefined ? STARTED_AT : input.startedAt,
    completedAt:
      input.completedAt !== undefined
        ? input.completedAt
        : input.status === "completed" || input.status === "failed"
          ? COMPLETED_AT
          : null,
    updatedAt: COMPLETED_AT,
    type: "subagent",
    subagentId: NodeId.make(input.id),
    origin: "app_owned",
    driver,
    providerInstanceId: ProviderInstanceId.make(input.driver ?? "claudeAgent"),
    childThreadId: ThreadId.make(`child-${input.id}`),
    prompt: `Work on ${input.title}`,
    ...(input.progress !== undefined ? { progress: input.progress } : {}),
    result: input.result ?? null,
  };
  return {
    position: 1,
    visibility: "local",
    sourceThreadId: THREAD,
    sourceItemId: item.id,
    item,
  };
}

function batchRow(
  id: string,
  subagents: ReadonlyArray<OrchestrationV2ProjectedTurnItem>,
): Extract<TimelineRow, { kind: "event" }> {
  return {
    kind: "event",
    id,
    createdAt: DateTime.formatIso(STARTED_AT),
    projectedItem: subagents[0]!,
    subagents,
  };
}

function timelineCtx(options?: {
  readonly subagentRequests?: TimelineRowSharedState["subagentRequests"];
  readonly onOpenThread?: TimelineRowSharedState["onOpenThread"];
}): TimelineRowSharedState {
  return {
    pendingApprovals: new Map(),
    respondingRequestIds: [],
    canOperateThread: true,
    onRespondToApproval: undefined,
    citationRequest: null,
    onReplyToResponse: undefined,
    listRef: { current: null },
    timestampFormat: "24-hour",
    routeThreadKey: `${ENVIRONMENT}:${THREAD}`,
    threadRef: { environmentId: ENVIRONMENT, threadId: THREAD },
    markdownCwd: undefined,
    resolvedTheme: "light",
    workspaceRoot: "/repo",
    skills: [],
    runs: [],
    activeThreadEnvironmentId: ENVIRONMENT,
    onRevertToTurnCount: () => {},
    onUseArtifactTemplate: () => {},
    onSendAppMessage: undefined,
    onAppFullscreenChange: () => {},
    onRunShellCommand: undefined,
    findActive: false,
    onImageExpand: () => {},
    onOpenToolDiff: undefined,
    renderHtmlRender: undefined,
    turnItemSource: undefined,
    subagentRequests: options?.subagentRequests,
    workflowOpening: null,
    onForkFromRun: undefined,
    onOpenThread: options?.onOpenThread ?? (() => {}),
    onToggleTurnFold: () => {},
    onToggleAttemptFold: () => {},
    onFileOpen: () => {},
    onFileDownload: () => {},
    openPullRequest: () => {},
    onToggleWorkGroup: () => {},
    onToggleWorkEntry: () => {},
    onCancelWorktreeSetup: null,
    retryableWorkspacePreparationRunIds: new Set(),
    onRetryWorkspacePreparation: null,
    onWorktreeSetupWorkLocally: null,
    onOpenWorktreeSetupTerminal: null,
    workGroupViewState: {
      scrollPositions: new Map(),
      expandedEntries: new Set(),
    },
  };
}

function withStyles() {
  const style = document.createElement("style");
  style.textContent = `${indexCss}\n${shellCss}`;
  document.head.append(style);
  return {
    [Symbol.dispose]: () => {
      style.remove();
    },
  };
}

function wrapTimeline(node: React.ReactNode, options?: Parameters<typeof timelineCtx>[0]) {
  return (
    <TooltipProvider>
      <TimelineRowCtx value={timelineCtx(options)}>{node}</TimelineRowCtx>
    </TooltipProvider>
  );
}

describe("MatterSubagentBatch & MatterSubagentRowContent", () => {
  it("renders an active batch calmly with inline names, start time, and zero shimmer", async () => {
    using _styles = withStyles();
    const openedThreads: string[] = [];
    const members = [
      subagentItem({ id: "a", title: "Teardown Rakazo repo", status: "running" }),
      subagentItem({ id: "b", title: "Audit API routes", status: "running", driver: "codex" }),
    ];
    await using screen = await render(
      wrapTimeline(<MatterSubagentBatch row={batchRow("batch-1", members)} />, {
        onOpenThread: (threadId) => {
          openedThreads.push(threadId);
        },
      }),
    );

    const trigger = screen.getByRole("button", { name: "2 subagents" });
    await expect.element(trigger).toHaveAttribute("aria-expanded", "false");
    await expect.element(screen.getByText("Teardown Rakazo repo, Audit API routes")).toBeVisible();
    await expect.element(screen.getByText("Started")).toBeVisible();
    expect(screen.container.textContent).not.toContain("2 running");
    expect(screen.container.querySelector("[data-matter-shimmer]")).toBeNull();

    // Expanding hides the redundant header preview and reveals clickable children.
    await trigger.click();
    await expect.element(trigger).toHaveAttribute("aria-expanded", "true");
    expect(screen.container.querySelector("[data-matter-subagent-preview]")).toBeNull();
    expect(screen.container.querySelector("[data-matter-shimmer]")).toBeNull();

    await page.getByRole("button", { name: "Open Teardown Rakazo repo" }).click();
    expect(openedThreads).toEqual(["child-a"]);
  });

  it("shows batch-scoped progress, attention blockers, failures, and settled durations", async () => {
    using _styles = withStyles();
    const partial = [
      subagentItem({
        id: "p1",
        title: "Verify i18n",
        status: "completed",
        result: "All 11 locales synced",
      }),
      subagentItem({ id: "p2", title: "Check dark mode", status: "running" }),
      subagentItem({ id: "p3", title: "Measure FPS", status: "running" }),
    ];
    const blocked = [
      subagentItem({ id: "b1", title: "Migrate schema", status: "running" }),
      subagentItem({ id: "b2", title: "Update types", status: "running" }),
    ];
    const failed = [
      subagentItem({ id: "f1", title: "Run e2e suite", status: "failed", result: "Timed out" }),
      subagentItem({ id: "f2", title: "Check types", status: "completed", result: "0 errors" }),
    ];
    const settled = [
      subagentItem({ id: "s1", title: "Audit sidebar", status: "completed", result: "Clean" }),
      subagentItem({ id: "s2", title: "Audit header", status: "completed", result: "Clean" }),
    ];

    await using screen = await render(
      wrapTimeline(
        <div>
          <MatterSubagentBatch row={batchRow("partial", partial)} />
          <MatterSubagentBatch row={batchRow("blocked", blocked)} />
          <MatterSubagentBatch row={batchRow("failed", failed)} />
          <MatterSubagentBatch row={batchRow("settled", settled)} />
        </div>,
        {
          subagentRequests: new Map([[ThreadId.make("child-b1"), "approval"]]),
        },
      ),
    );

    await expect.element(screen.getByText("Verify i18n, Check dark mode, +1")).toBeVisible();
    await expect.element(screen.getByText("1/3 done")).toBeVisible();
    await expect.element(screen.getByText("1 needs you")).toBeVisible();
    await expect.element(screen.getByText("1 failed")).toBeVisible();
    await expect.element(screen.getByText("3m 12s").first()).toBeVisible();
    expect(screen.container.querySelector("[data-matter-shimmer]")).toBeNull();
  });

  it("keeps standalone, batch-member, completion arrival, and WorkDisclosure rows free of shimmer", async () => {
    using _styles = withStyles();
    await using screen = await render(
      wrapTimeline(
        <div>
          <div data-v2-item-type="subagent">
            <MatterSubagentRowContent
              childThreadId="child-solo"
              environmentId={ENVIRONMENT}
              providerInstanceId={ProviderInstanceId.make("claudeAgent")}
              driver={ProviderDriverKind.make("claudeAgent")}
              remote={undefined}
              title="Benchmark scroll FPS"
              detail="Reading files"
              status="running"
              startedTimestamp="12:08"
              mode="timeline"
              elapsed={null}
              openable
            />
          </div>
          <div data-v2-item-type="subagent">
            <MatterSubagentRowContent
              childThreadId="child-member"
              environmentId={ENVIRONMENT}
              providerInstanceId={ProviderInstanceId.make("codex")}
              driver={ProviderDriverKind.make("codex")}
              remote={undefined}
              title="Inspect web chat"
              detail="Searching codebase"
              status="running"
              mode="batch-member"
              elapsed={null}
              openable
            />
          </div>
          <div data-v2-item-type="subagent">
            <MatterSubagentRowContent
              childThreadId="child-done"
              environmentId={ENVIRONMENT}
              providerInstanceId={ProviderInstanceId.make("claudeAgent")}
              driver={ProviderDriverKind.make("claudeAgent")}
              remote={undefined}
              title="Audit Matter new chat"
              detail="Verdict: Looks clean"
              status="completed"
              event={{ label: "Finished", timestamp: "12:06" }}
              mode="timeline"
              elapsed={null}
              openable
            />
          </div>
          <WorkDisclosure
            expanded={false}
            onToggle={() => {}}
            agents={{ running: 2 }}
            label="Worked for 1m 28s"
          />
        </div>,
      ),
    );

    await expect.element(screen.getByText("Benchmark scroll FPS")).toBeVisible();
    await expect.element(screen.getByText("Started")).toBeVisible();
    await expect.element(screen.getByText("12:08")).toBeVisible();
    // Standalone scrollback rows stay calm without streaming live step flicker.
    expect(screen.container.textContent).not.toContain("Reading files");

    // Expanded batch members show calm step text and Running without shimmer.
    await expect.element(screen.getByText("Inspect web chat")).toBeVisible();
    await expect.element(screen.getByText("Searching codebase")).toBeVisible();
    await expect.element(screen.getByText("Running")).toBeVisible();

    await expect.element(screen.getByText("Audit Matter new chat")).toBeVisible();
    await expect.element(screen.getByText("Finished")).toBeVisible();
    await expect.element(screen.getByText("12:06")).toBeVisible();

    await expect.element(screen.getByText("2 active agents")).toBeVisible();
    expect(screen.container.querySelector("[data-matter-shimmer]")).toBeNull();
  });
});
