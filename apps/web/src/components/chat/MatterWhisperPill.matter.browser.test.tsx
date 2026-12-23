import type {
  ChildThreadApproval,
  ChildThreadUserInput,
} from "@t3tools/client-runtime/state/thread-requests";
import { EnvironmentId, NodeId, RuntimeRequestId, ThreadId } from "@t3tools/contracts";
import { Atom } from "effect/reactivity";
import * as DateTime from "effect/DateTime";
import { describe, expect, it, onTestFinished, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

const state = vi.hoisted(() => ({
  connected: false,
  subagents: [] as unknown[],
  shells: [] as unknown[],
  servers: [] as unknown[],
  providers: [] as unknown[],
  interrupts: [] as unknown[],
  cloudRuns: [] as unknown[],
  approvalsAtom: null as unknown,
  questions: [] as ReadonlyArray<ChildThreadUserInput>,
}));

vi.mock(import("~/state/environments"), async (importOriginal) => ({
  ...(await importOriginal()),
  useEnvironment: ((id: string) =>
    id === "remote" && state.connected
      ? { label: "Matter Cloud 2", connection: { phase: "connected" } }
      : null) as never,
  useEnvironmentProviders: (() =>
    new Map([
      ["environment", state.providers],
      [
        "remote",
        state.connected
          ? [{ instanceId: "codex-max", driver: "codex", displayName: "Codex Max", models: [] }]
          : [],
      ],
    ])) as never,
  useEnvironmentConnected: (id) => id === "remote" && state.connected,
  useEnvironmentLabel: (id) => (id === "remote" && state.connected ? "Matter Cloud 2" : null),
  usePrimaryEnvironmentId: (() => "environment") as never,
}));
vi.mock(import("~/hooks/useMatterLiveActivity"), () => ({
  useMatterLiveActivity: (ref) =>
    state.connected && ref?.environmentId === "remote" && ref.threadId === "child"
      ? "Searching codebase"
      : null,
}));
vi.mock(import("../cloud/useMatterCloudRuns.matter"), () => ({
  useMatterCloudRuns: (() => state.cloudRuns) as never,
  useMatterCloudRunNudge: () => {},
}));
vi.mock(import("~/state/entities"), async (importOriginal) => ({
  ...(await importOriginal()),
  useQuietThreadProjection: ((ref: unknown) =>
    ref === null ? null : { projection: { subagents: state.subagents } }) as never,
  useThreadRelationshipShells: (() => state.shells) as never,
}));
vi.mock(import("~/portDiscoveryState"), async (importOriginal) => ({
  ...(await importOriginal()),
  useThreadDiscoveredPorts: (() => state.servers) as never,
}));
vi.mock(import("~/state/query"), async (importOriginal) => ({
  ...(await importOriginal()),
  useEnvironmentQuery: (() => ({ data: { tasks: [] }, error: null })) as never,
}));
vi.mock(import("~/state/threads"), async (importOriginal) => {
  const { Atom } = await import("effect/reactivity");
  const empty = Atom.make<ReadonlyArray<ChildThreadApproval>>([]);
  return {
    ...(await importOriginal()),
    childThreadApprovalsAtom: (() => state.approvalsAtom ?? empty) as never,
  };
});
vi.mock(import("./matterChildQuestions.matter"), async (importOriginal) => ({
  ...(await importOriginal()),
  useMatterChildQuestions: (() => state.questions) as never,
}));
vi.mock(import("~/state/session"), async (importOriginal) => ({
  ...(await importOriginal()),
  useEnvironmentScope: (() => true) as never,
}));
vi.mock(import("~/state/use-atom-command"), async (importOriginal) => ({
  ...(await importOriginal()),
  useAtomCommand: (() => async (input: unknown) => {
    state.interrupts.push(input);
    return { _tag: "Success", value: undefined };
  }) as never,
}));

// The drilldowns reuse the details card's own panel; its behavior has its own tests.
vi.mock(import("./ThreadRelationshipsControl"), () => ({
  ThreadRelationshipsPanel: ((props: { showLineage: boolean; showSideChats: boolean }) => (
    <p>{props.showLineage ? "Lineage panel" : "Side chats panel"}</p>
  )) as never,
}));

import { selectActiveRightPanelSurface, useRightPanelStore } from "../../rightPanelStore";
import shellCss from "../../../../../matter/shell.css?inline";
import indexCss from "../../index.css?inline";
import { render } from "../../../test/render";
import { MatterSmoothHeight } from "./MatterSmoothHeight.matter";
import { AppAtomRegistryProvider, appAtomRegistry } from "~/rpc/atomRegistry";
import { MatterWhisperPill, type MatterBackgroundWork } from "./MatterWhisperPill.matter";
import { closeMatterLineagePopover, readMatterLineagePopover } from "./matterThreadRibbon.logic";

const NOW = Date.parse("2026-11-26T12:00:00.000Z");
const ENVIRONMENT = EnvironmentId.make("environment");
const THREAD = ThreadId.make("thread");

function agent(id: string, minutesAgo: number, status = "running") {
  return {
    id: NodeId.make(id),
    threadId: THREAD,
    runId: null,
    origin: "app_owned",
    driver: "claudeAgent",
    providerInstanceId: "claudeAgent",
    childThreadId: ThreadId.make(`child-${id}`),
    nativeTaskRef: null,
    title: `Build ${id}`,
    status,
    startedAt: DateTime.makeUnsafe(NOW - minutesAgo * 60_000),
  };
}

/** A plain function, not a component, so the compiler never caches the row between rerenders. */
function shelf(
  props: { readonly contextRow?: boolean; readonly work?: MatterBackgroundWork } = {},
) {
  return (
    <div data-matter-composer="" data-context-row={props.contextRow || undefined}>
      <MatterWhisperPill
        environmentId={ENVIRONMENT}
        threadId={THREAD}
        backgroundWork={props.work ?? idleWork}
      />
      <div data-slot="composer-host" style={{ height: 80 }} />
    </div>
  );
}

/** The fork's styles, a fixed clock and empty fixtures, all undone when the test ends. */
function withStyles() {
  const style = document.createElement("style");
  style.textContent = `${indexCss}\n${shellCss}`;
  document.head.append(style);
  vi.setSystemTime(NOW);
  return {
    [Symbol.dispose]: () => {
      style.remove();
      vi.useRealTimers();
      closeMatterLineagePopover();
      state.connected = false;
      state.subagents = [];
      state.shells = [];
      state.servers = [];
      state.providers = [];
      state.interrupts = [];
      state.cloudRuns = [];
      state.approvalsAtom = null;
      state.questions = [];
      document.documentElement.classList.remove("dark");
    },
  };
}

const idleWork: MatterBackgroundWork = { tasks: [], onStop: null, stopping: false };

describe("MatterWhisperPill", () => {
  it("renders nothing while idle, leaving a trayless composer bare", async () => {
    using _styles = withStyles();
    state.subagents = [agent("done", 30, "completed")];
    await using screen = await render(shelf());
    expect(screen.container.querySelector("[data-matter-whisper-pill]")).toBeNull();
    const composer = screen.container.querySelector<HTMLElement>("[data-matter-composer]")!;
    expect(getComputedStyle(composer).backgroundColor).toBe("rgba(0, 0, 0, 0)");
  });

  it.each([true, false])(
    "opens a remote agent with its glyph and host (connected %s)",
    async (connected) => {
      using _styles = withStyles();
      const { innerWidth, innerHeight } = window;
      onTestFinished(() => page.viewport(innerWidth, innerHeight));
      await page.viewport(1280, 800);
      state.connected = connected;
      const remoteChild = {
        environmentId: EnvironmentId.make("remote"),
        threadId: ThreadId.make("child"),
        label: "Matter Cloud 2",
      };
      state.subagents = [
        {
          ...agent("remote", 2),
          driver: "remote",
          providerInstanceId: "codex-max",
          childThreadId: null,
          remoteChild,
        },
      ];
      useRightPanelStore.setState(useRightPanelStore.getInitialState());
      await using screen = await render(shelf());
      const phrase = connected ? "Searching codebase · Matter Cloud 2" : "on Matter Cloud 2";
      await expect.element(screen.getByText(phrase)).toBeVisible();
      expect(screen.container.querySelector("[data-matter-whisper-avatar] svg")).toBeTruthy();
      await page.getByRole("button", { name: "Lineage: 1 running" }).click();
      const row = page.getByRole("button", { name: /^Build remote/ });
      await expect.element(row.getByText(phrase).last()).toBeVisible();
      await expect
        .element(row)
        .toHaveAttribute(
          "aria-description",
          connected ? "Open on Matter Cloud 2" : "Read the thread on Matter Cloud 2",
        );
      expect(row.element().querySelector("svg")).toBeTruthy();
      expect(row.element().textContent?.match(/CM/g)?.length ?? 0).toBeLessThan(2);
      await row.click();
      expect(
        selectActiveRightPanelSurface(useRightPanelStore.getState().byThreadKey, {
          environmentId: ENVIRONMENT,
          threadId: THREAD,
        }),
      ).toMatchObject({ kind: "linked-thread", viaEnvironmentId: ENVIRONMENT, ...remoteChild });
      useRightPanelStore.setState(useRightPanelStore.getInitialState());
    },
  );

  it("folds into one 28px shelf row: agents, the newest one's step, the count and the oldest timer", async () => {
    using _styles = withStyles();
    state.subagents = [
      { ...agent("a", 2), title: "Audit composer tokens", progress: "Running tests" },
      agent("b", 18),
      { ...agent("c", 26), driver: "codex", providerInstanceId: "codex" },
      agent("d", 29),
    ];
    await using screen = await render(shelf());
    const toggle = page.getByRole("button", { name: "Lineage: 4 running" });
    await expect.element(toggle).toHaveAttribute("aria-expanded", "false");
    await expect.element(screen.getByText("Audit composer tokens")).toBeVisible();
    await expect.element(screen.getByText("Running tests", { exact: true })).toBeVisible();
    await expect.element(screen.getByText("29m")).toBeVisible();
    const row = screen.container.querySelector<HTMLElement>("[data-matter-whisper-pill]")!;
    expect(row.getBoundingClientRect().height).toBe(28);
    expect(getComputedStyle(row).fontStyle).toBe("normal");
    const avatars = screen.container.querySelectorAll<HTMLElement>("[data-matter-whisper-avatar]");
    expect(Array.from(avatars, (avatar) => avatar.style.zIndex)).toEqual(["2", "1"]);
    // A trayless composer keeps its shelf painted while the row shows.
    const composer = screen.container.querySelector<HTMLElement>("[data-matter-composer]")!;
    expect(getComputedStyle(composer).backgroundColor).toBe("rgb(243, 243, 245)");
  });

  it("separates queued agents from running ones in the composer until admission", async () => {
    using _styles = withStyles();
    state.subagents = [agent("a", 2), agent("b", 18)];
    state.shells = [{ id: "child-a", activityRunWaitingForAccount: true, lineage: {} }];
    await using screen = await render(shelf({ contextRow: true }));
    await page.getByRole("button", { name: "Lineage: 1 running · 1 queued" }).click();
    await expect.element(screen.getByText("Queued", { exact: true })).toBeVisible();
    state.shells = [];
    await screen.rerender(shelf({ contextRow: true }));
    await expect.element(page.getByRole("button", { name: "Lineage: 2 running" })).toBeVisible();
  });

  it("opens into one line per run, with Stop, Stop all, and folds back", async () => {
    using _styles = withStyles();
    state.subagents = [agent("a", 2), agent("b", 18)];
    await using screen = await render(shelf({ contextRow: true }));
    await page.getByRole("button", { name: "Lineage: 2 running" }).click();
    const head = page.getByRole("button", { name: "Lineage: 2 running" });
    await expect.element(head).toHaveAttribute("aria-expanded", "true");
    const lines = screen.container.querySelectorAll<HTMLElement>(
      "[data-matter-live-line] [data-matter-live-line-main]",
    );
    expect(Array.from(lines, (line) => Math.round(line.getBoundingClientRect().height))).toEqual([
      32, 32,
    ]);
    await expect.element(page.getByText("Build a")).toBeVisible();
    await expect.element(page.getByText("Build b")).toBeVisible();

    await page.getByText("Build a").hover();
    await page.getByRole("button", { name: "Stop Build a" }).click();
    expect(state.interrupts).toEqual([
      {
        environmentId: ENVIRONMENT,
        input: { threadId: THREAD, subagentId: NodeId.make("a") },
      },
    ]);

    state.interrupts = [];
    await page.getByRole("button", { name: "Stop all" }).click();
    expect(state.interrupts).toHaveLength(2);

    await head.click();
    await expect
      .element(page.getByRole("button", { name: "Lineage: 2 running" }))
      .toHaveAttribute("aria-expanded", "false");
    expect(screen.container.querySelector("[data-matter-live-line]")).toBeNull();
  });

  it("opens previous agents from the footer in a popover", async () => {
    using _styles = withStyles();
    state.subagents = [agent("a", 2), agent("old", 90, "completed")];
    await using _screen = await render(shelf());
    await page.getByRole("button", { name: "Lineage: 1 running" }).click();
    await page.getByRole("button", { name: "Previous agents 1" }).click();
    await expect.element(page.getByText("Lineage panel")).toBeVisible();
    expect(readMatterLineagePopover()).toMatchObject({ anchor: "pill", view: "previous" });
    await page.getByRole("button", { name: "Side chats 0" }).click();
    await expect.element(page.getByText("Side chats panel")).toBeVisible();
  });

  it("lists background commands too, and Stop all stops the background work", async () => {
    using _styles = withStyles();
    const onStop = vi.fn(async () => {});
    await using _screen = await render(
      shelf({
        work: {
          tasks: [{ taskId: "t", kind: "command", description: "vp run dev" } as never],
          onStop,
          stopping: false,
        },
      }),
    );
    await expect.element(page.getByText("vp run dev")).toBeVisible();
    await page.getByRole("button", { name: "Lineage: 1 running" }).click();
    await page.getByRole("button", { name: "Stop all" }).click();
    expect(onStop).toHaveBeenCalledTimes(1);
  });

  it("lists the chat's live cloud runs, leading with one that needs you", async () => {
    using _styles = withStyles();
    const cloudRun = (id: string, title: string, state: string, threadId = THREAD) => ({
      id,
      title,
      state,
      sourceThreadId: threadId,
      instanceId: "claudeAgent",
      needsAction: null,
      // The user launched it, so a waiting run is theirs to answer.
      waitsOn: state === "needs_input" ? "user" : null,
      startedAt: new Date(NOW - 7 * 60_000).toISOString(),
      updatedAt: new Date(NOW).toISOString(),
    });
    state.cloudRuns = [
      cloudRun("cse_build", "Full test suite", "running"),
      cloudRun("cse_ask", "Schema question", "needs_input"),
      cloudRun("cse_other", "Another chat's run", "running", ThreadId.make("other")),
    ];
    await using screen = await render(shelf());
    await expect.element(screen.getByText("7m")).toBeVisible();
    await expect.element(screen.getByText("Schema question")).toBeVisible();
    const avatar = screen.container.querySelector<HTMLElement>("[data-matter-whisper-avatar]");
    expect(avatar?.hasAttribute("data-cloud")).toBe(true);
    expect(avatar?.hasAttribute("data-needs")).toBe(true);
    await page.getByRole("button", { name: "Lineage: 1 needs you · 1 running" }).click();
    const ask = page.getByRole("link", { name: "Schema question, cloud run, needs you" });
    await expect.element(ask).toHaveAttribute("href", "/cloud/cse_ask?instanceId=claudeAgent");
    const lines = document.querySelectorAll("[data-matter-live-line][data-kind='cloud']");
    expect(Array.from(lines, (line) => line.getAttribute("data-state"))).toEqual([
      "needs_input",
      "running",
    ]);
    await page.getByRole("link", { name: "Full test suite, cloud run" }).click();
    expect(readMatterLineagePopover().threadKey).toBeNull();
  });

  it("shows running dev servers by port, in dark mode too", async () => {
    using _styles = withStyles();
    document.documentElement.classList.add("dark");
    state.servers = [
      { pid: 1, port: 5173, terminal: null, processName: "node" },
      { pid: 2, port: 5799, terminal: null, processName: "node" },
    ];
    await using screen = await render(shelf({ contextRow: true }));
    await expect.element(screen.getByText("Servers on ports 5173, 5799")).toBeInTheDocument();
    const chip = screen.container.querySelector<HTMLElement>("[data-matter-live-server]")!;
    expect(chip.textContent).toBe(":5173+1");
    const composer = screen.container.querySelector<HTMLElement>("[data-matter-composer]")!;
    expect(getComputedStyle(composer).backgroundColor).toBe("rgb(23, 23, 23)");
    await page.getByRole("button", { name: "Lineage: 2 servers" }).click();
    await page.getByRole("button", { name: "Servers on ports 5173, 5799" }).click();
    expect(readMatterLineagePopover().view).toBe("servers");
  });

  it("answers a subagent's approval on its own amber line and opens the row for it", async () => {
    using _styles = withStyles();
    state.subagents = [agent("a", 2), agent("b", 5)];
    state.approvalsAtom = Atom.make<ReadonlyArray<ChildThreadApproval>>([
      {
        thread: { environmentId: ENVIRONMENT, threadId: ThreadId.make("child-a") },
        title: "Child title",
        approval: {
          requestId: RuntimeRequestId.make("approval"),
          requestKind: "command",
          detail: "pnpm add -D expo-blur",
          createdAt: "2026-11-01T00:00:00.000Z",
          responseCapability: "live",
        },
      },
    ]);
    await using screen = await render(shelf({ contextRow: true }));
    await expect.element(page.getByText("1 needs you")).toBeVisible();
    const line = page.getByRole("listitem", { name: "Approval from Build a" });
    await expect.element(line).toBeVisible();
    await expect.element(line.getByText("wants to run")).toBeVisible();
    await expect.element(line.getByText("pnpm add -D expo-blur")).toBeVisible();
    // The approving child gets no second, plain line.
    expect(screen.container.querySelectorAll("[data-matter-live-line]")).toHaveLength(2);
    expect(screen.container.querySelector("[data-matter-live-toggle]")).toBeNull();
    await line.getByRole("button", { name: "Approve", exact: true }).click();
    expect(state.interrupts).toEqual([
      {
        environmentId: ENVIRONMENT,
        input: {
          threadId: ThreadId.make("child-a"),
          requestId: RuntimeRequestId.make("approval"),
          decision: "accept",
        },
      },
    ]);
  });

  it("keeps the approval readable on a narrow shelf and opens the full input before deciding", async () => {
    using _styles = withStyles();
    const title = "Verify Executor search on Matter Bots with Claude Code";
    const remoteChild = {
      environmentId: EnvironmentId.make("remote"),
      threadId: ThreadId.make("child-a"),
      label: "Matter Bots",
    };
    state.subagents = [
      agent("a", 5),
      { ...agent("remote", 2), title, childThreadId: null, remoteChild },
    ];
    const command = `mcp__executor__search: {"query":"${"query".repeat(140)}","limit":5}`;
    state.approvalsAtom = Atom.make<ReadonlyArray<ChildThreadApproval>>([
      {
        thread: remoteChild,
        title: "Child title",
        approval: {
          requestId: RuntimeRequestId.make("approval"),
          requestKind: "command",
          detail: command,
          createdAt: "2026-11-01T00:00:00.000Z",
          responseCapability: "live",
        },
      },
    ]);
    await using screen = await render(shelf({ contextRow: true }));
    const line = page.getByRole("listitem", { name: `Approval from ${title}` });
    const preview = line.getByRole("button", { name: /^mcp__executor__search/ });
    await expect.element(preview).toHaveAttribute("aria-expanded", "false");
    const composer = screen.container.querySelector<HTMLElement>("[data-matter-composer]")!;
    await expect.element(line.getByText("on Matter Bots")).toBeVisible();
    await expect.element(page.getByText("Build a", { exact: true })).toBeVisible();
    expect(composer.querySelectorAll("[data-matter-live-line]")).toHaveLength(2);
    const row = line.element();
    const input = preview.element();
    const actions = row.querySelector("[data-matter-live-line-actions]")!;
    const approve = line.getByRole("button", { name: "Approve", exact: true });
    const decline = line.getByRole("button", { name: "Decline" });
    for (const width of [740, 300]) {
      composer.style.width = `${width}px`;
      expect(row.scrollWidth).toBeLessThanOrEqual(row.clientWidth);
      expect(approve.element().getBoundingClientRect().top).toBe(
        decline.element().getBoundingClientRect().top,
      );
      expect(input.getBoundingClientRect().bottom).toBeLessThan(
        actions.getBoundingClientRect().top,
      );
      expect(actions.getBoundingClientRect().bottom).toBeLessThan(
        row.getBoundingClientRect().bottom,
      );
    }
    await preview.click();
    const collapse = line.getByRole("button", { name: "Hide details" });
    await expect.element(collapse).toHaveAttribute("aria-expanded", "true");
    const detail = row.querySelector("[data-approval-detail]")!;
    expect(detail.textContent).toBe(command);
    expect(detail.scrollWidth).toBeLessThanOrEqual(detail.clientWidth);
    await userEvent.keyboard("{Tab}");
    expect(document.activeElement).toBe(detail);
    await collapse.click();
    await expect.element(preview).toHaveAttribute("aria-expanded", "false");
    expect(state.interrupts).toEqual([]);
    await decline.click();
    expect(state.interrupts).toMatchObject([
      {
        environmentId: remoteChild.environmentId,
        input: { threadId: remoteChild.threadId, decision: "decline" },
      },
    ]);
  });

  it("marks a subagent's question as needing you and points to the composer below", async () => {
    using _styles = withStyles();
    state.subagents = [agent("a", 2), agent("b", 5)];
    state.questions = [
      {
        thread: { environmentId: ENVIRONMENT, threadId: ThreadId.make("child-a") },
        title: "Child title",
        sideChat: false,
        userInput: {
          requestId: RuntimeRequestId.make("question"),
          createdAt: "2026-11-01T00:00:00.000Z",
          responseCapability: "live",
          dismissible: false,
          questions: [
            {
              id: "auth",
              header: "Auth",
              question: "Which auth\napproach?",
              options: [],
              multiSelect: false,
            },
          ],
        },
      },
    ];
    await using screen = await render(shelf({ contextRow: true }));
    // Folded: the question leads, and the row stays folded since the composer answers it.
    await expect.element(page.getByText("Asks you")).toBeVisible();
    await expect.element(page.getByText("1 needs you")).toBeVisible();
    await page.getByRole("button", { name: /^Lineage:/ }).click();
    const line = page.getByRole("listitem", { name: "Question from Build a" });
    await expect.element(line).toBeVisible();
    await expect.element(line.getByText("asks", { exact: true })).toBeVisible();
    await expect.element(line.getByText("Which auth approach?")).toBeVisible();
    await expect.element(line.getByText("Answer below")).toBeVisible();
    expect(line.element().hasAttribute("data-needs")).toBe(true);
    // The asking child gets no second, plain line.
    expect(screen.container.querySelectorAll("[data-matter-live-line]")).toHaveLength(2);
  });

  it("clears its open state once nothing runs, so a later run mounts folded", async () => {
    using _styles = withStyles();
    state.subagents = [agent("a", 2)];
    await using screen = await render(shelf());
    await page.getByRole("button", { name: "Lineage: 1 running" }).click();
    expect(readMatterLineagePopover().threadKey).not.toBeNull();

    state.subagents = [agent("a", 2, "completed")];
    await screen.rerender(shelf());
    await expect.poll(() => readMatterLineagePopover().threadKey).toBeNull();
    expect(screen.container.querySelector("[data-matter-whisper-pill]")).toBeNull();

    state.subagents = [agent("b", 1)];
    await screen.rerender(shelf());
    await expect
      .element(page.getByRole("button", { name: "Lineage: 1 running" }))
      .toHaveAttribute("aria-expanded", "false");
  });

  it("shows bare agent logos when folded and multi-instance badges on the open lines", async () => {
    using _styles = withStyles();
    state.providers = [
      {
        instanceId: "claudeAgent",
        driver: "claudeAgent",
        displayName: "Claude",
        enabled: true,
        installed: true,
        status: "ready",
        availability: "available",
        models: [],
      },
      {
        instanceId: "claude-alt",
        driver: "claudeAgent",
        displayName: "Claude Alt",
        enabled: true,
        installed: true,
        status: "ready",
        availability: "available",
        models: [],
      },
    ];
    state.subagents = [agent("main", 2), { ...agent("alt", 5), providerInstanceId: "claude-alt" }];
    await using screen = await render(shelf());
    const avatars = screen.container.querySelector<HTMLElement>("[data-matter-whisper-avatars]")!;
    expect(avatars.textContent).not.toContain("CL");
    expect(avatars.querySelectorAll("[data-matter-whisper-avatar]")).toHaveLength(1);

    await page.getByRole("button", { name: "Lineage: 2 running" }).click();
    const lines = screen.container.querySelector<HTMLElement>("[data-matter-live-lines]")!;
    expect(lines.textContent).toContain("CL");
    expect(lines.textContent).toContain("CA");
  });

  it("matches the shelf top corner concentrically on the header row in collapsed and expanded states", async () => {
    using _styles = withStyles();
    state.subagents = [agent("a", 2), agent("b", 18)];
    await using screen = await render(shelf({ contextRow: true }));

    const toggle = () => screen.container.querySelector<HTMLElement>("[data-matter-live-toggle]")!;
    const readRadii = () => {
      const style = getComputedStyle(toggle());
      return {
        tl: style.borderTopLeftRadius,
        tr: style.borderTopRightRadius,
        bl: style.borderBottomLeftRadius,
        br: style.borderBottomRightRadius,
      };
    };

    // Default shelf (17px radius, 1px border, 4px pad => 12px concentric top, 8px bottom).
    expect(readRadii()).toEqual({ tl: "12px", tr: "12px", bl: "8px", br: "8px" });

    // Expanded header keeps the same concentric top curve.
    await page.getByRole("button", { name: "Lineage: 2 running" }).click();
    await expect
      .element(page.getByRole("button", { name: "Lineage: 2 running" }))
      .toHaveAttribute("aria-expanded", "true");
    expect(readRadii()).toEqual({ tl: "12px", tr: "12px", bl: "8px", br: "8px" });

    // Pill shelf (22px radius, 1px border, 4px pad => 17px top, 8px bottom — not a full capsule).
    document.documentElement.dataset.matterComposerShape = "pill";
    try {
      expect(readRadii()).toEqual({ tl: "17px", tr: "17px", bl: "8px", br: "8px" });
    } finally {
      delete document.documentElement.dataset.matterComposerShape;
    }

    // Minimal material has no shelf border, so every corner takes the row radius.
    document.documentElement.dataset.matterComposerMaterial = "minimal";
    try {
      expect(readRadii()).toEqual({ tl: "8px", tr: "8px", bl: "8px", br: "8px" });
    } finally {
      delete document.documentElement.dataset.matterComposerMaterial;
    }
  });

  it("glides the hover pill across concentric header and subagent rows, settles cleanly, and fades out on leave", async () => {
    using _styles = withStyles();
    state.subagents = [agent("a", 2), agent("b", 18)];
    await using screen = await render(shelf({ contextRow: true }));

    const toggle = page.getByRole("button", { name: "Lineage: 2 running" });
    await toggle.click();
    await expect.element(toggle).toHaveAttribute("aria-expanded", "true");

    const whisperRow = screen.container.querySelector<HTMLElement>("[data-matter-whisper-row]")!;
    const pill = screen.container.querySelector<HTMLElement>("[data-matter-whisper-hover-pill]")!;
    const header = screen.container.querySelector<HTMLElement>("[data-matter-live-toggle]")!;
    const lines = screen.container.querySelectorAll<HTMLElement>(
      "[data-matter-live-line] [data-matter-live-line-main]",
    );
    const row1 = lines[0]!;
    const row2 = lines[1]!;

    const readRadii = (el: HTMLElement) => {
      const style = getComputedStyle(el);
      return {
        tl: style.borderTopLeftRadius,
        tr: style.borderTopRightRadius,
        bl: style.borderBottomLeftRadius,
        br: style.borderBottomRightRadius,
      };
    };

    const expectRectMatch = (actual: DOMRect, target: DOMRect) => {
      expect(Math.abs(actual.left - target.left)).toBeLessThanOrEqual(0.5);
      expect(Math.abs(actual.top - target.top)).toBeLessThanOrEqual(0.5);
      expect(Math.abs(actual.width - target.width)).toBeLessThanOrEqual(0.5);
      expect(Math.abs(actual.height - target.height)).toBeLessThanOrEqual(0.5);
    };

    // Hovering the top header activates the pill with concentric shelf top radii and suppresses static fill.
    await toggle.hover();
    expect(whisperRow.dataset.hoverGlide).toBe("active");
    expect(pill.dataset.visible).toBe("true");
    expect(getComputedStyle(header).backgroundColor).toBe("rgba(0, 0, 0, 0)");
    expect(readRadii(pill)).toEqual({ tl: "12px", tr: "12px", bl: "8px", br: "8px" });
    expectRectMatch(pill.getBoundingClientRect(), header.getBoundingClientRect());

    // Hovering row 1 glides via rAF, morphs radii to 8px, and stops the loop once settled.
    using rafSpy = vi.spyOn(window, "requestAnimationFrame");
    await page.elementLocator(row1).hover();
    await expect
      .poll(() => ({
        gliding: pill.dataset.gliding,
        settled:
          Math.abs(pill.getBoundingClientRect().top - row1.getBoundingClientRect().top) <= 0.5,
      }))
      .toEqual({ gliding: undefined, settled: true });
    expect(rafSpy.mock.calls.length).toBeGreaterThan(0);
    expectRectMatch(pill.getBoundingClientRect(), row1.getBoundingClientRect());
    expect(readRadii(pill)).toEqual({ tl: "8px", tr: "8px", bl: "8px", br: "8px" });
    expect(getComputedStyle(row1).backgroundColor).toBe("rgba(0, 0, 0, 0)");

    // Hovering row 2 glides down to row 2 and stops scheduling frames once settled.
    rafSpy.mockClear();
    await page.elementLocator(row2).hover();
    await expect
      .poll(() => ({
        gliding: pill.dataset.gliding,
        settled:
          Math.abs(pill.getBoundingClientRect().top - row2.getBoundingClientRect().top) <= 0.5,
      }))
      .toEqual({ gliding: undefined, settled: true });
    expect(rafSpy.mock.calls.length).toBeGreaterThan(0);
    expectRectMatch(pill.getBoundingClientRect(), row2.getBoundingClientRect());
    expect(readRadii(pill)).toEqual({ tl: "8px", tr: "8px", bl: "8px", br: "8px" });

    // Moving the pointer out of the tray fades the pill out cleanly without another glide. Base UI
    // schedules frames of its own for a row's tooltip, so watch the pill rather than every frame.
    const glides = new MutationObserver(() => undefined);
    glides.observe(pill, { attributeFilter: ["data-gliding"] });
    await page
      .elementLocator(screen.container.querySelector("[data-slot='composer-host']")!)
      .hover();
    expect(pill.dataset.visible).toBeUndefined();
    expect(whisperRow.dataset.hoverGlide).toBeUndefined();
    await expect.poll(() => Number(getComputedStyle(pill).opacity)).toBe(0);
    expect(glides.takeRecords()).toEqual([]);

    // Pill shape concentric top corners (17px) are mirrored 1:1 on re-entry.
    document.documentElement.dataset.matterComposerShape = "pill";
    try {
      await toggle.hover();
      expect(readRadii(pill)).toEqual({ tl: "17px", tr: "17px", bl: "8px", br: "8px" });
    } finally {
      delete document.documentElement.dataset.matterComposerShape;
    }
  });

  it("caps forty open runs between a fixed head and footer, holding the lines and the hover pill as runs come", async () => {
    using _styles = withStyles();
    const { innerWidth, innerHeight } = window;
    onTestFinished(() => page.viewport(innerWidth, innerHeight));
    await page.viewport(1000, 600);
    const many = Array.from({ length: 40 }, (_, index) => agent(`n${index}`, index + 2));
    state.subagents = many;
    const chat = () => (
      <div data-chat-canvas="" style={{ position: "relative", height: 560 }}>
        <div style={{ position: "absolute", bottom: 0, width: 700 }}>
          <MatterSmoothHeight>{shelf()}</MatterSmoothHeight>
        </div>
      </div>
    );
    await using screen = await render(chat());
    await page.getByRole("button", { name: "Lineage: 40 running" }).click();
    const find = (selector: string) =>
      screen.container.querySelector<HTMLElement>(`[data-matter-live-active] ${selector}`)!;
    const scroller = find("[data-matter-live-scroll]");
    const row = screen.container.querySelector<HTMLElement>("[data-matter-whisper-pill]")!;
    expect(row.getBoundingClientRect().height).toBeLessThanOrEqual(560 * 0.4 + 1);
    await expect.element(find("[data-matter-live-head]")).toBeInViewport({ ratio: 1 });
    await expect.element(find("[data-matter-live-footer]")).toBeInViewport({ ratio: 1 });

    scroller.scrollTop = 320;
    const line = page.getByRole("button", { name: /^Build n12/ });
    await line.hover();
    const pill = screen.container.querySelector<HTMLElement>("[data-matter-whisper-hover-pill]")!;
    const offLine = () => {
      const hovered = scroller.querySelector("[data-matter-live-line-main]:hover");
      return hovered === null
        ? null
        : Math.abs(pill.getBoundingClientRect().top - hovered.getBoundingClientRect().top);
    };
    await expect.poll(offLine).toBeLessThanOrEqual(0.5);
    const before = line.element().getBoundingClientRect().top;
    state.subagents = [agent("new", 0), ...many];
    await screen.rerender(chat());
    await expect.element(page.getByRole("button", { name: "Lineage: 41 running" })).toBeVisible();
    await expect.poll(() => scroller.querySelector("[data-presence]")).toBeNull();
    expect(Math.abs(line.element().getBoundingClientRect().top - before)).toBeLessThanOrEqual(1);
    await expect.poll(offLine).toBeLessThanOrEqual(0.5);

    find("[data-matter-live-head]").focus();
    await userEvent.keyboard("{Escape}");
    const folded = page.getByRole("button", { name: "Lineage: 41 running" });
    await expect.element(folded).toHaveAttribute("aria-expanded", "false");
    await expect.element(folded).toHaveFocus();
  });

  it("brings a subagent's approval into view in a scrolled row", async () => {
    using _styles = withStyles();
    state.subagents = Array.from({ length: 40 }, (_, index) => agent(`n${index}`, index + 2));
    const approvals = Atom.make<ReadonlyArray<ChildThreadApproval>>([]);
    state.approvalsAtom = approvals;
    await using screen = await render(<AppAtomRegistryProvider>{shelf()}</AppAtomRegistryProvider>);
    await page.getByRole("button", { name: "Lineage: 40 running" }).click();
    const scroller = screen.container.querySelector("[data-matter-live-scroll]")!;
    scroller.scrollTop = 600;
    appAtomRegistry.set(approvals, [
      {
        thread: { environmentId: ENVIRONMENT, threadId: ThreadId.make("child-n30") },
        title: "Child title",
        approval: {
          requestId: RuntimeRequestId.make("approval"),
          requestKind: "command",
          detail: "pnpm add -D expo-blur",
          createdAt: "2026-11-01T00:00:00.000Z",
          responseCapability: "live",
        },
      },
    ]);
    await expect
      .element(page.getByRole("button", { name: "Approve", exact: true }))
      .toBeInViewport({ ratio: 1 });
    await expect
      .poll(() => screen.container.querySelector("[data-matter-live-scroll]")!.scrollTop)
      .toBe(0);
  });

  it("disables hover glide and keeps static CSS hover under prefers-reduced-motion: reduce", async () => {
    using _styles = withStyles();
    const originalMatchMedia = window.matchMedia.bind(window);
    using _matchMedia = vi.spyOn(window, "matchMedia").mockImplementation((query: string) => {
      if (query === "(prefers-reduced-motion: reduce)") {
        return {
          matches: true,
          media: query,
          onchange: null,
          addListener: vi.fn(),
          removeListener: vi.fn(),
          addEventListener: vi.fn(),
          removeEventListener: vi.fn(),
          dispatchEvent: vi.fn(),
        } as unknown as MediaQueryList;
      }
      return originalMatchMedia(query);
    });

    state.subagents = [agent("a", 2), agent("b", 18)];
    await using screen = await render(shelf({ contextRow: true }));

    const toggle = page.getByRole("button", { name: "Lineage: 2 running" });
    await toggle.click();
    await expect.element(toggle).toHaveAttribute("aria-expanded", "true");

    const whisperRow = screen.container.querySelector<HTMLElement>("[data-matter-whisper-row]")!;
    const pill = screen.container.querySelector<HTMLElement>("[data-matter-whisper-hover-pill]")!;
    const lines = screen.container.querySelectorAll<HTMLElement>(
      "[data-matter-live-line] [data-matter-live-line-main]",
    );
    const row1 = lines[0]!;
    const row2 = lines[1]!;

    await page.elementLocator(row1).hover();
    await page.elementLocator(row2).hover();

    expect(whisperRow.dataset.hoverGlide).toBeUndefined();
    expect(pill.dataset.visible).toBeUndefined();
    expect(pill.dataset.gliding).toBeUndefined();
    expect(getComputedStyle(row2).backgroundColor).not.toBe("rgba(0, 0, 0, 0)");
  });
});
