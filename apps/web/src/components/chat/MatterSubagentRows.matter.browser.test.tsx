import type {
  RuntimeSubagent,
  WorkflowOpening,
} from "@t3tools/client-runtime/state/subagentRuntime";
import {
  EnvironmentId,
  MessageId,
  NodeId,
  ProviderTurnId,
  RunId,
  ThreadId,
  TurnItemId,
} from "@t3tools/contracts/baseSchemas";
import type {
  OrchestrationV2ProjectedTurnItem,
  OrchestrationV2TurnItem,
} from "@t3tools/contracts/orchestrationV2";
import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import * as DateTime from "effect/DateTime";
import { describe, expect, it } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import shellCss from "../../../../../matter/shell.css?inline";
import indexCss from "../../index.css?inline";
import { render } from "../../../test/render";
import { formatShortTimestamp } from "../../timestampFormat";
import { TooltipProvider } from "../ui/tooltip";
import { MatterSubagentBatch } from "./MatterSubagentBatch.matter";
import { MatterSubagentRowContent } from "./MatterSubagentRows.matter";
import { MatterWorkflowOpeningBlock } from "./MatterWorkflowOpening.matter";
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
  readonly timestampFormat?: TimelineRowSharedState["timestampFormat"];
}): TimelineRowSharedState {
  return {
    readAloudEnabled: false,
    pendingApprovals: new Map(),
    respondingRequestIds: [],
    canOperateThread: true,
    onRespondToApproval: undefined,
    citationRequest: null,
    onReplyToResponse: undefined,
    onCiteAssistantText: undefined,
    onAskAssistantTextInSideChat: undefined,
    listRef: { current: null },
    timestampFormat: options?.timestampFormat ?? "24-hour",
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
    onToggleStatusLine: () => {},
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

function workflowMember(input: {
  readonly id: string;
  readonly title: string;
  readonly status: RuntimeSubagent["status"];
  readonly progress?: string | null;
  readonly result?: string | null;
  readonly startedAt?: string | null;
  readonly completedAt?: string | null;
}): RuntimeSubagent {
  const startedAt =
    input.startedAt === undefined ? DateTime.formatIso(STARTED_AT) : input.startedAt;
  const completedAt =
    input.completedAt !== undefined
      ? input.completedAt
      : input.status === "completed" || input.status === "failed"
        ? DateTime.formatIso(COMPLETED_AT)
        : null;
  return {
    id: input.id,
    kind: "workflow_agent",
    title: input.title,
    role: null,
    model: "claude-sonnet-4-6",
    effort: null,
    status: input.status,
    activationCount: 1,
    usage: null,
    progress: input.progress ?? null,
    lastToolName: null,
    result: input.result ?? null,
    error: null,
    outputFile: null,
    parentAgentId: "wf-1",
    agentIndex: 0,
    phaseIndex: 0,
    phaseTitle: "Audit",
    attempt: 1,
    workflowName: "Release readiness audit",
    phases: [],
    runHandles: null,
    childThreadId: `wf-child-${input.id}`,
    recentActivity: [],
    firstSeenAt: DateTime.formatIso(STARTED_AT),
    startedAt,
    completedAt,
    updatedAt: DateTime.formatIso(COMPLETED_AT),
  };
}

function makeWorkflowOpening(input: {
  readonly messageId: string;
  readonly name: string;
  readonly status: RuntimeSubagent["status"];
  readonly members: ReadonlyArray<RuntimeSubagent>;
}): WorkflowOpening {
  const workflow: RuntimeSubagent = {
    ...workflowMember({
      id: `wf-${input.messageId}`,
      title: input.name,
      status: input.status,
    }),
    kind: "workflow",
    parentAgentId: null,
    agentIndex: null,
    phaseIndex: null,
    phaseTitle: null,
    childThreadId: null,
    workflowName: input.name,
    phases: [{ index: 0, title: "Audit" }],
  };
  const settledCount = input.members.filter(
    (member) =>
      member.status === "completed" ||
      member.status === "failed" ||
      member.status === "cancelled" ||
      member.status === "interrupted",
  ).length;
  return {
    messageId: MessageId.make(input.messageId),
    name: input.name,
    description: null,
    script: "await runAudit();",
    driver: ProviderDriverKind.make("claudeAgent"),
    providerInstanceId: ProviderInstanceId.make("claudeAgent"),
    group: {
      workflow,
      phases: [
        {
          index: 0,
          title: "Audit",
          members: input.members,
          state: settledCount === input.members.length ? "done" : "running",
          settledCount,
        },
      ],
      unphasedMembers: [],
    },
  };
}

function withStyles(options?: { readonly dark?: boolean; readonly native?: boolean }) {
  const style = document.createElement("style");
  style.textContent = `${indexCss}\n${shellCss}`;
  document.head.append(style);
  const root = document.documentElement;
  const hadDark = root.classList.contains("dark");
  const hadNative = root.hasAttribute("data-matter-native");
  if (options?.dark) root.classList.add("dark");
  else root.classList.remove("dark");
  if (options?.native) root.setAttribute("data-matter-native", "");
  else root.removeAttribute("data-matter-native");
  return {
    [Symbol.dispose]: () => {
      style.remove();
      if (hadDark) root.classList.add("dark");
      else root.classList.remove("dark");
      if (hadNative) root.setAttribute("data-matter-native", "");
      else root.removeAttribute("data-matter-native");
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

    // Accessible descriptions include the localized "needs you" count when blocked.
    const triggers = screen.container.querySelectorAll<HTMLButtonElement>(
      "[data-subagent-group] > button",
    );
    expect(triggers[0]?.getAttribute("aria-description")).toBe("2 working · 1 done");
    expect(triggers[1]?.getAttribute("aria-description")).toBe("1 needs you · 2 working");
    expect(triggers[2]?.getAttribute("aria-description")).toBe("1 done · 1 failed");
    expect(triggers[3]?.getAttribute("aria-description")).toBe("2 done");
  });

  it("renders static start timestamps on running workflows (zero ticking timers) and settled durations once done", async () => {
    using _styles = withStyles({ native: true });
    const expectedStart = formatShortTimestamp(DateTime.formatIso(STARTED_AT), "24-hour");
    const runningWorkflow = makeWorkflowOpening({
      messageId: "wf-running",
      name: "Release readiness audit",
      status: "running",
      members: [
        workflowMember({
          id: "m1",
          title: "Check WCAG contrast",
          status: "running",
          progress: "Inspecting chat-worklog tokens",
        }),
        workflowMember({
          id: "m2",
          title: "Verify i18n catalogs",
          status: "completed",
          result: "All 11 locales synced",
        }),
      ],
    });
    const completedWorkflow = makeWorkflowOpening({
      messageId: "wf-done",
      name: "Nightly smoke suite",
      status: "completed",
      members: [
        workflowMember({
          id: "m3",
          title: "Check desktop build",
          status: "completed",
          result: "0 warnings",
        }),
      ],
    });

    await using screen = await render(
      wrapTimeline(
        <div>
          <MatterWorkflowOpeningBlock
            anchorKey="wf-running"
            opening={runningWorkflow}
            environmentId={ENVIRONMENT}
            onOpenThread={() => {}}
          />
          <MatterWorkflowOpeningBlock
            anchorKey="wf-done"
            opening={completedWorkflow}
            environmentId={ENVIRONMENT}
            onOpenThread={() => {}}
          />
        </div>,
      ),
    );

    const sections = screen.container.querySelectorAll<HTMLElement>("[data-workflow-opening]");
    const runningSection = sections[0]!;
    const completedSection = sections[1]!;

    // Running workflow header renders static "Started HH:MM" and mounts no AgentElapsed timer.
    const runningHeader = runningSection.querySelector<HTMLButtonElement>(
      "[data-subagent-group] > button",
    )!;
    expect(runningHeader.textContent).toContain("Started");
    expect(runningHeader.textContent).toContain(expectedStart);
    expect(runningHeader.querySelector("[data-matter-wl-duration]")).toBeNull();
    expect(runningHeader.querySelector(".tabular-nums")).toBeNull();

    // Running workflow member renders static "Running" (no ticking timer); completed member keeps settled duration.
    const memberRows = runningSection.querySelectorAll<HTMLElement>(
      "[data-v2-item-type='subagent']",
    );
    expect(memberRows[0]?.textContent).toContain("Running");
    expect(memberRows[0]?.querySelector("[data-matter-subagent-time]")).toBeNull();
    expect(memberRows[1]?.textContent).toContain("3m 12s");

    // Completed workflow header keeps its settled final duration.
    const completedHeader = completedSection.querySelector<HTMLButtonElement>(
      "[data-subagent-group] > button",
    )!;
    expect(completedHeader.querySelector("[data-matter-wl-duration]")?.textContent).toBe("3m 12s");
  });

  it("keeps disclosure chevrons unclipped at narrow viewport widths across batch, standalone, and workflow rows", async () => {
    using _styles = withStyles({ dark: true, native: true });
    const members = [
      subagentItem({
        id: "narrow-a",
        title: "Teardown Rakazo repository architecture",
        status: "running",
      }),
      subagentItem({
        id: "narrow-b",
        title: "Audit API authentication and route handlers",
        status: "running",
        driver: "codex",
      }),
    ];
    const runningWorkflow = makeWorkflowOpening({
      messageId: "wf-narrow",
      name: "Cross-provider UI/UX audit across web and desktop",
      status: "running",
      members: [
        workflowMember({
          id: "nm1",
          title: "Verify narrow layout truncation",
          status: "running",
          progress: "Measuring bounding boxes",
        }),
      ],
    });

    for (const width of [390, 420]) {
      await using screen = await render(
        wrapTimeline(
          <div style={{ width: `${width}px`, paddingInline: "12px", boxSizing: "border-box" }}>
            <MatterSubagentBatch row={batchRow(`narrow-batch-${width}`, members)} />
            <button type="button" data-v2-item-type="subagent">
              <MatterSubagentRowContent
                childThreadId="child-narrow-solo"
                environmentId={ENVIRONMENT}
                providerInstanceId={ProviderInstanceId.make("claudeAgent")}
                driver={ProviderDriverKind.make("claudeAgent")}
                remote={undefined}
                title="Audit Matter new chat layout hierarchy"
                detail="Verdict: Clean visual rhythm, no layout shift across widths"
                status="completed"
                event={{ label: "Finished", timestamp: "12:06" }}
                mode="timeline"
                elapsed={null}
                openable
              />
            </button>
            <MatterWorkflowOpeningBlock
              anchorKey={`wf-narrow-${width}`}
              opening={runningWorkflow}
              environmentId={ENVIRONMENT}
              onOpenThread={() => {}}
            />
          </div>,
        ),
      );

      // Every group header chevron must remain inside both its heading and trigger button bounds.
      for (const trigger of screen.container.querySelectorAll<HTMLButtonElement>(
        "[data-subagent-group] > button",
      )) {
        const triggerRect = trigger.getBoundingClientRect();
        const heading = trigger.querySelector<HTMLElement>("[data-matter-subagent-heading]")!;
        const headingRect = heading.getBoundingClientRect();
        const chevron = trigger.querySelector<SVGElement>("[data-matter-subagent-chevron]")!;
        const chevronRect = chevron.getBoundingClientRect();
        expect(chevronRect.width).toBeGreaterThanOrEqual(12);
        expect(chevronRect.height).toBeGreaterThanOrEqual(12);
        expect(chevronRect.left).toBeGreaterThanOrEqual(headingRect.left - 0.5);
        expect(chevronRect.right).toBeLessThanOrEqual(headingRect.right + 0.5);
        expect(chevronRect.right).toBeLessThanOrEqual(triggerRect.right + 0.5);
      }

      // Every standalone/child row trailing chevron must remain inside its button bounds.
      for (const rowButton of screen.container.querySelectorAll<HTMLButtonElement>(
        "button[data-v2-item-type='subagent']",
      )) {
        const rowRect = rowButton.getBoundingClientRect();
        const chevron = rowButton.querySelector<HTMLElement>("[data-matter-wl-chevron]")!;
        const chevronRect = chevron.getBoundingClientRect();
        expect(chevronRect.width).toBeGreaterThanOrEqual(14);
        expect(chevronRect.right).toBeLessThanOrEqual(rowRect.right + 0.5);
      }
    }
  });

  it("keeps mixed-status workflow chevrons strictly unclipped inside the heading box at 366px width", async () => {
    const mixedWorkflow = makeWorkflowOpening({
      messageId: "wf-mixed-366",
      name: "Cross-provider UI/UX audit across web and desktop",
      status: "running",
      members: [
        workflowMember({
          id: "mix-run",
          title: "Verify narrow layout truncation",
          status: "running",
          progress: "Measuring bounding boxes",
        }),
        workflowMember({
          id: "mix-fail",
          title: "Check desktop build",
          status: "failed",
          result: "Timed out",
        }),
        workflowMember({
          id: "mix-stop",
          title: "Audit i18n catalogs",
          status: "cancelled",
        }),
      ],
    });

    for (const native of [true, false]) {
      using _styles = withStyles({ dark: true, native });
      for (const width of [366, 280]) {
        await using screen = await render(
          wrapTimeline(
            <div style={{ width: `${width}px`, boxSizing: "border-box" }}>
              <MatterWorkflowOpeningBlock
                anchorKey={`wf-mixed-${native ? "native" : "plain"}-${width}`}
                opening={mixedWorkflow}
                environmentId={ENVIRONMENT}
                onOpenThread={() => {}}
              />
            </div>,
            { timestampFormat: "12-hour" },
          ),
        );

        const trigger = screen.container.querySelector<HTMLButtonElement>(
          "[data-subagent-group] > button",
        )!;
        const triggerRect = trigger.getBoundingClientRect();
        const heading = trigger.querySelector<HTMLElement>("[data-matter-subagent-heading]")!;
        const headingRect = heading.getBoundingClientRect();
        const chevron = trigger.querySelector<SVGElement>("[data-matter-subagent-chevron]")!;
        const chevronRect = chevron.getBoundingClientRect();
        expect(chevronRect.width).toBeGreaterThanOrEqual(12);
        expect(chevronRect.height).toBeGreaterThanOrEqual(12);
        expect(chevronRect.left).toBeGreaterThanOrEqual(headingRect.left);
        expect(chevronRect.right).toBeLessThanOrEqual(headingRect.right);
        expect(chevronRect.right).toBeLessThanOrEqual(triggerRect.right);

        // Screen-reader tally text stays present even when narrow breakpoints collapse secondary counts.
        expect(trigger.textContent).toContain("3 agents");
        expect(trigger.textContent).toContain("1 running");
        expect(trigger.textContent).toContain("1 failed");
        expect(trigger.textContent).toContain("1 stopped");

        if (width === 366) {
          const failedCount = trigger.querySelector<HTMLElement>(
            "[data-matter-subagent-count][data-tone='failed']",
          )!;
          const stoppedCount = trigger.querySelector<HTMLElement>(
            "[data-matter-subagent-count][data-tone='stopped']",
          )!;
          expect(failedCount.getBoundingClientRect().width).toBeGreaterThan(20);
          expect(stoppedCount.getBoundingClientRect().width).toBeGreaterThan(20);
        }
      }

      // At wide widths, the workflow name absorbs truncation before the tally shrinks.
      await using wideScreen = await render(
        wrapTimeline(
          <div style={{ width: "640px", boxSizing: "border-box" }}>
            <MatterWorkflowOpeningBlock
              anchorKey={`wf-mixed-wide-${native ? "native" : "plain"}`}
              opening={mixedWorkflow}
              environmentId={ENVIRONMENT}
              onOpenThread={() => {}}
            />
          </div>,
          { timestampFormat: "12-hour" },
        ),
      );
      const wideTally = wideScreen.container.querySelector<HTMLElement>(
        "[data-matter-workflow-tally]",
      )!;
      expect(wideTally.scrollWidth).toBeLessThanOrEqual(wideTally.clientWidth);
    }
  });

  it("clears 4.5:1 WCAG AA contrast for secondary previews, details, and timestamps in light and dark modes", async () => {
    const channelLuminance = (value: number) => {
      const normalized = value / 255;
      return normalized <= 0.04045 ? normalized / 12.92 : ((normalized + 0.055) / 1.055) ** 2.4;
    };
    const relativeLuminance = (r: number, g: number, b: number) =>
      0.2126 * channelLuminance(r) + 0.7152 * channelLuminance(g) + 0.0722 * channelLuminance(b);
    const measureContrast = (element: Element, surface: string) => {
      const canvas = document.createElement("canvas");
      canvas.width = 1;
      canvas.height = 1;
      const ctx2d = canvas.getContext("2d")!;
      ctx2d.fillStyle = surface;
      ctx2d.fillRect(0, 0, 1, 1);
      const [bgR, bgG, bgB] = ctx2d.getImageData(0, 0, 1, 1).data;
      const style = getComputedStyle(element);
      ctx2d.globalAlpha = Number.parseFloat(style.opacity || "1");
      ctx2d.fillStyle = style.color;
      ctx2d.fillRect(0, 0, 1, 1);
      const [fgR, fgG, fgB] = ctx2d.getImageData(0, 0, 1, 1).data;
      const l1 = relativeLuminance(fgR!, fgG!, fgB!);
      const l2 = relativeLuminance(bgR!, bgG!, bgB!);
      return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
    };

    const cases = [
      { dark: false, surface: "#fcfcfc" },
      { dark: false, surface: "#ffffff" },
      { dark: true, surface: "#141414" },
      { dark: true, surface: "#000000" },
    ] as const;

    for (const { dark, surface } of cases) {
      using _styles = withStyles({ dark, native: true });
      const activeMembers = [
        subagentItem({ id: "c-a", title: "Teardown Rakazo repo", status: "running" }),
        subagentItem({ id: "c-b", title: "Audit API routes", status: "running", driver: "codex" }),
      ];
      const doneWorkflow = makeWorkflowOpening({
        messageId: `wf-contrast-${dark ? "dark" : "light"}`,
        name: "Release readiness audit",
        status: "completed",
        members: [
          workflowMember({
            id: "cm1",
            title: "Audit tokens",
            status: "completed",
            result: "Clean",
          }),
        ],
      });
      await using screen = await render(
        wrapTimeline(
          <div style={{ background: surface }}>
            <MatterSubagentBatch row={batchRow("contrast-batch", activeMembers)} />
            <div data-v2-item-type="subagent">
              <MatterSubagentRowContent
                childThreadId="child-contrast"
                environmentId={ENVIRONMENT}
                providerInstanceId={ProviderInstanceId.make("claudeAgent")}
                driver={ProviderDriverKind.make("claudeAgent")}
                remote={undefined}
                title="Audit Matter new chat"
                detail="Verdict: Clean visual rhythm"
                status="completed"
                event={{ label: "Finished", timestamp: "12:06" }}
                mode="timeline"
                elapsed={null}
                openable
              />
            </div>
            <MatterWorkflowOpeningBlock
              anchorKey="wf-contrast"
              opening={doneWorkflow}
              environmentId={ENVIRONMENT}
              onOpenThread={() => {}}
            />
          </div>,
        ),
      );

      for (const selector of [
        "[data-matter-subagent-preview]",
        "[data-matter-subagent-detail]",
        "[data-matter-subagent-time]",
        "[data-matter-wl-duration]",
        "[data-matter-workflow-name]",
      ]) {
        const nodes = screen.container.querySelectorAll(selector);
        expect(nodes.length).toBeGreaterThan(0);
        for (const node of nodes) {
          expect(measureContrast(node, surface)).toBeGreaterThanOrEqual(4.5);
        }
      }
    }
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
