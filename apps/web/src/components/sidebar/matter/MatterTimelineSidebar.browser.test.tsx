import { act, render } from "../../../../test/render";
import {
  EnvironmentId,
  MATTER_ADDON_MANIFESTS,
  ProjectId,
  ProviderDriverKind,
  ProviderInstanceId,
  RunId,
  ThreadId,
  type AddonEntry,
  type ThreadPullRequestLink,
} from "@t3tools/contracts";
import {
  compileResolvedKeybindingsConfig,
  DEFAULT_RESOLVED_KEYBINDINGS,
} from "@t3tools/shared/keybindings";
import { Atom } from "effect/reactivity";
import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "../../../index.css";
// The rail's look, and the hit areas its rows click through, live in the fork stylesheets.
import "../../../../../../matter/sidebar.css";
import "../../../../../../matter/timeline-sidebar.css";
import "../../../../../../matter/timeline-feed.css";
import { resetAddonStoreForTests } from "../../../addons/addonStore";
import type { SidebarProjectSnapshot } from "../../../sidebarProjectGrouping";
import { environmentThreadDetails } from "../../../state/threads";
import {
  makeStreamingWorkTimelineFixture,
  makeThreadFixture,
  makeThreadProjectionFixture,
  withStreamedText,
  type ThreadFixtureOverrides,
} from "../../../test-fixtures";
import { resetBotsStoreForTests } from "../../bots/botsStore";
import { SidebarProvider } from "../../ui/sidebar";

vi.mock(import("../../../addons/matterApi"), async (original) => ({
  ...(await original()),
  useMatterApiConfig: () => ({ baseUrl: "http://server.test", headers: {} }),
}));

const openCommandPalette = vi.hoisted(() => vi.fn());
vi.mock(import("../../../commandPaletteBus"), async (original) => ({
  ...(await original()),
  openCommandPalette,
}));

// Desktop opens rows' menus natively; a non-null local API with a desktop bridge says so.
const localApi = vi.hoisted(() => ({ current: null as object | null }));
vi.mock(import("../../../localApi"), async (original) => ({
  ...(await original()),
  readLocalApi: (() => localApi.current) as never,
}));

const quietRun = vi.hoisted(() => ({ since: null as string | null }));
vi.mock(import("../../../hooks/useQuietRunSince"), async (original) => ({
  ...(await original()),
  useQuietRunSince: () => quietRun.since,
}));

vi.mock(import("../../../state/environments"), async (original) => ({
  ...(await original()),
  usePrimaryEnvironmentId: () => EnvironmentId.make("local"),
  useEnvironmentProviders: (() => new Map()) as never,
}));

import { MatterBrandMenu } from "./MatterRailParts";
import type { MatterChildItem } from "./matterFinalSidebar.logic";
import { MatterTimelineSidebar } from "./MatterTimelineSidebar";
import { toMatterThreadItem, type MatterThreadItem } from "./matterSidebar.logic";
import { MATTER_TIMELINE_SUBAGENTS_STORAGE_KEY } from "./matterSidebarStore";
import type { MatterSidebarModel, MatterSidebarProject } from "./useMatterSidebarModel";

const FOLDS_STORAGE_KEY = "mattr:sidebar:timeline-folds:v1";
const TIMELINE_SORT_STORAGE_KEY = "mattr:sidebar:timeline-sort:v1";

// Sections follow local calendar days, so every fixture time is a local wall-clock time.
const local = (day: number, hour: number, minute = 0) =>
  new Date(2026, 2, day, hour, minute).toISOString();
const NOW_ISO = local(20, 12);
const NOW_MS = Date.parse(NOW_ISO);
const environmentId = EnvironmentId.make("local");

const MATTER: MatterSidebarProject = {
  key: `${environmentId}:matter`,
  name: "Matter",
  group: {
    environmentId,
    id: ProjectId.make("Matter"),
    title: "Matter",
    workspaceRoot: "/repo/matter",
    faviconPath: null,
    projectIcon: { kind: "monogram", text: "M", color: "blue" },
    memberProjectRefs: [{ environmentId, projectId: ProjectId.make("Matter") }],
  } as unknown as SidebarProjectSnapshot,
};

function thread(title: string, overrides: ThreadFixtureOverrides = {}) {
  return toMatterThreadItem(
    makeThreadFixture({
      environmentId,
      id: ThreadId.make(title),
      projectId: ProjectId.make(MATTER.key),
      title,
      createdAt: local(1, 9),
      latestUserMessageAt: local(20, 9),
      ...overrides,
    }),
    MATTER,
    NOW_ISO,
  );
}

const running = {
  runtime: {
    status: "running" as const,
    activeRunId: RunId.make("run"),
    activityStartedAt: local(20, 11, 48),
    providerInstanceId: ProviderInstanceId.make("codex"),
    providerName: "Codex",
    lastError: null,
    updatedAt: NOW_ISO,
  },
};

const mergedPullRequest: ThreadPullRequestLink = {
  host: "github.com",
  repository: "current/matter",
  number: 1270,
  url: "https://github.com/current/matter/pull/1270",
  source: "manual",
  linkedAt: local(15, 8),
  stack: null,
  snapshot: {
    state: "merged",
    title: "PR 1270",
    headBranch: "t3/old-fix",
    baseBranch: "main",
    isDraft: false,
    updatedAt: null,
    syncedAt: local(15, 8),
  },
};

const asks = thread("Sign the build", {
  hasPendingApprovals: true,
  latestUserMessageAt: local(12, 9),
});
const working: MatterThreadItem = {
  ...thread("Port the composer", {
    ...running,
    branch: "t3/composer-port",
    worktreePath: "/worktrees/matter/composer-port",
  }),
  driver: ProviderDriverKind.make("codex"),
};
const waiting = thread("Replay the evals", {
  runtime: { ...running.runtime, status: "idle", activeRunId: null },
  pendingBackgroundTasks: [{ taskId: "replay", kind: "command", awaited: true }],
});
const today = thread("Sidebar pass");
const lastWeek = thread("Old fix", {
  latestUserMessageAt: local(15, 10),
  pullRequests: [mergedPullRequest],
});
const lastMonth = thread("February audit", { latestUserMessageAt: local(3, 10) });
const items = [today, lastMonth, working, lastWeek, asks];

const subagent = (title: string, overrides: ThreadFixtureOverrides = running): MatterChildItem => ({
  ...thread(title, {
    lineage: {
      rootThreadId: ThreadId.make(working.title),
      parentThreadId: ThreadId.make(working.title),
      relationshipToParent: "subagent",
    },
    ...overrides,
  }),
  ancestorKey: working.key,
});

function model(overrides: Partial<MatterSidebarModel> = {}): MatterSidebarModel {
  return {
    items,
    children: [],
    cloudRuns: new Map(),
    projects: [MATTER],
    activeThreadKey: today.key,
    nowMs: NOW_MS,
    keybindings: DEFAULT_RESOLVED_KEYBINDINGS,
    menu: null,
    renamingKey: null,
    actions: {
      openThread: vi.fn(),
      newThread: vi.fn(),
      openThreadMenu: vi.fn(),
      openProjectMenu: vi.fn(),
      closeMenu: vi.fn(),
      startRename: vi.fn(),
      cancelRename: vi.fn(),
      commitRename: vi.fn(),
      reorderPinned: vi.fn(),
    },
    ...overrides,
  };
}

const json = (body: unknown) =>
  new Response(JSON.stringify(body), { headers: { "content-type": "application/json" } });

const addons: ReadonlyArray<AddonEntry> = MATTER_ADDON_MANIFESTS.map((manifest) => ({
  manifest,
  state: {
    id: manifest.id,
    enabled: false,
    enablementSource: "default",
    updatedAt: null,
    status: { kind: "disabled" },
  },
}));

function useServer(storage: Record<string, unknown> = {}) {
  const realFetch = globalThis.fetch;
  window.localStorage.clear();
  for (const [key, value] of Object.entries(storage)) {
    window.localStorage.setItem(key, JSON.stringify(value));
  }
  resetAddonStoreForTests();
  resetBotsStoreForTests();
  vi.stubGlobal(
    "fetch",
    vi.fn<typeof fetch>(async (input, init) => {
      const url = new URL(String(input));
      if (!url.pathname.startsWith("/api/mattr/")) return realFetch(input, init);
      if (url.pathname === "/api/mattr/addons") return json({ addons });
      return new Response("not found", { status: 404 });
    }),
  );
  return {
    [Symbol.dispose]: () => {
      vi.unstubAllGlobals();
      window.localStorage.clear();
      resetAddonStoreForTests();
      resetBotsStoreForTests();
    },
  };
}

const renderTimeline = (current: MatterSidebarModel = model()) =>
  render(
    <SidebarProvider>
      <MatterTimelineSidebar model={current} />
    </SidebarProvider>,
  );

const row = (container: HTMLElement, item: { key: string }) =>
  container.querySelector<HTMLElement>(`[data-matter-timeline-row="${item.key}"]`);

function visibleConnector(sub: HTMLElement) {
  const paths = [...sub.querySelectorAll<SVGPathElement>(".mts-conn path")].filter(
    (path) => getComputedStyle(path).display !== "none",
  );
  expect(paths).toHaveLength(1);
  return paths[0]!;
}

const sectionIds = (container: HTMLElement) =>
  [...container.querySelectorAll<HTMLElement>("[data-matter-timeline-section]")].map((section) =>
    section.getAttribute("data-matter-timeline-section"),
  );

describe("MatterTimelineSidebar", () => {
  it("leads with what waits on you and what is working, then files the rest by date", async () => {
    using _server = useServer();
    await using screen = await renderTimeline();
    await expect
      .element(
        page.getByRole("region", { name: "Needs you" }).getByRole("button", {
          name: "Sign the build",
        }),
      )
      .toBeVisible();
    expect(sectionIds(screen.container)).toEqual(["needs", "working", "today", "week", "days30"]);
    await expect
      .element(
        page.getByRole("region", { name: "Active" }).getByRole("button", {
          name: "Port the composer",
        }),
      )
      .toBeVisible();
    await expect
      .element(
        page.getByRole("region", { name: "Previous 7 days" }).getByRole("button", {
          name: "Old fix",
        }),
      )
      .toBeVisible();
  });

  it("says what a row waits on and how long it has run", async () => {
    using _server = useServer();
    await using screen = await renderTimeline();
    await expect.element(page.getByRole("button", { name: "Sign the build" })).toBeVisible();
    const asksRow = row(screen.container, asks)!;
    expect(asksRow.getAttribute("data-state")).toBe("needs");
    expect(asksRow.querySelector(".mlf-st")?.textContent).toBe("Approval");
    const workingRow = row(screen.container, working)!;
    expect(workingRow.querySelector(".mlf-st")?.textContent).toBe("12m");
    expect(workingRow.querySelector(".mts-spin")).not.toBeNull();
    expect(workingRow.querySelector(".mts-l2 .mlf-st")?.textContent).toBe("Working");
    expect(row(screen.container, today)!.querySelector(".mts-age")?.textContent).toBe("3h");
  });

  it("shows each running thread's own step alongside its title", async () => {
    using _server = useServer();
    const fixture = makeStreamingWorkTimelineFixture("reasoning");
    const detail = (text: string) =>
      Atom.make({
        environmentId,
        projection: {
          ...makeThreadProjectionFixture(),
          visibleTurnItems: withStreamedText(
            fixture.visibleTurnItems,
            fixture.streamingItemId,
            text,
            fixture.time(8),
          ),
        },
      });
    const main = detail("**Drafting the post**");
    const child = detail("### Checking contrast");
    using _details = vi
      .spyOn(environmentThreadDetails, "threadAtom")
      .mockImplementation((ref) => (ref.threadId === working.ref.threadId ? main : child));
    await using screen = await renderTimeline(model({ children: [subagent("QA review")] }));
    expect(row(screen.container, working)?.querySelector(".mts-l2 .mlf-st")?.textContent).toBe(
      "Drafting the post",
    );
    expect(
      screen.container.querySelector("[data-matter-timeline-subagent] .mts-step")?.textContent,
    ).toBe("Checking contrast");
  });

  it("says No activity on a working row whose agent has gone quiet", async () => {
    using _server = useServer();
    quietRun.since = local(20, 11, 50);
    using _quiet = { [Symbol.dispose]: () => (quietRun.since = null) };
    await using screen = await renderTimeline();
    await expect.element(page.getByRole("button", { name: "Port the composer" })).toBeVisible();
    const workingRow = row(screen.container, working)!;
    const state = workingRow.querySelector(".mts-l2 .mlf-st");
    expect(state?.textContent).toBe("No activity");
    expect(state?.getAttribute("data-tone")).toBe("quiet");
    // Line 1 counts from when the agent went quiet, not from the run's start.
    expect(workingRow.querySelector(".mts-l1 .mlf-st")?.textContent).toBe("10m");
    expect(workingRow.querySelector(".sr-only")?.textContent).toContain("No activity, 10m");
    expect(row(screen.container, today)!.textContent).not.toContain("No activity");
  });

  it("keeps a quiet run's subagent count out of its No activity label", async () => {
    using _server = useServer({ [MATTER_TIMELINE_SUBAGENTS_STORAGE_KEY]: false });
    quietRun.since = local(20, 11, 50);
    using _quiet = { [Symbol.dispose]: () => (quietRun.since = null) };
    await using screen = await renderTimeline(
      model({ children: [subagent("Agent one"), subagent("Agent two")] }),
    );
    await expect.element(page.getByRole("button", { name: "Port the composer" })).toBeVisible();
    const workingRow = row(screen.container, working)!;
    const state = workingRow.querySelector(".mts-l2 .mlf-st");
    expect(state?.textContent).toBe("No activity");
    expect(state?.getAttribute("data-tone")).toBe("quiet");
    expect(workingRow.querySelector(".sr-only")?.textContent).toContain(
      "No activity, 10m, 2 subagents running",
    );
  });

  it("swaps a row's status for its actions on hover only where the actions button exists", async () => {
    using _server = useServer();
    // Desktop width, where the sidebar isn't the mobile sheet that always shows the button.
    await page.viewport(1280, 900);
    const ageVisibility = (container: HTMLElement) =>
      getComputedStyle(row(container, today)!.querySelector(".mts-age")!).visibility;
    {
      await using screen = await renderTimeline();
      await userEvent.hover(page.getByRole("button", { name: "Sidebar pass" }));
      await expect
        .element(page.getByRole("button", { name: "Actions for Sidebar pass" }))
        .toBeVisible();
      expect(ageVisibility(screen.container)).toBe("hidden");
    }
    localApi.current = {};
    window.desktopBridge = {} as NonNullable<typeof window.desktopBridge>;
    try {
      await using screen = await renderTimeline();
      await userEvent.hover(page.getByRole("button", { name: "Sidebar pass" }));
      expect(screen.container.querySelector(".mts-more")).toBeNull();
      expect(ageVisibility(screen.container)).toBe("visible");
    } finally {
      localApi.current = null;
      delete window.desktopBridge;
    }
  });

  it("keeps recent rows on two lines and history on one", async () => {
    using _server = useServer();
    await using screen = await renderTimeline();
    await expect.element(page.getByRole("button", { name: "Old fix" })).toBeVisible();
    const workingRow = row(screen.container, working)!;
    expect(workingRow.getAttribute("data-density")).toBe("full");
    expect(workingRow.querySelector('[data-matter-workspace="worktree"]')).not.toBeNull();
    expect(workingRow.querySelector(".mts-l1 .mlf-proj-icon")).not.toBeNull();
    expect(workingRow.querySelector(".mts-l2 .mlf-l2-provider")).not.toBeNull();
    expect(workingRow.querySelector(".mts-proj")?.textContent).toBe("Matter");
    expect(workingRow.querySelector(".mts-br")?.textContent).toBe("composer-port");

    const oldRow = row(screen.container, lastWeek)!;
    expect(oldRow.getAttribute("data-density")).toBe("compact");
    expect(oldRow.querySelector(".mts-l2")).toBeNull();
    expect(oldRow.querySelector('.mlf-pr-mark[data-state="merged"]')).not.toBeNull();
    expect(oldRow.getBoundingClientRect().height).toBeLessThan(
      workingRow.getBoundingClientRect().height,
    );
  });

  it("folds older sections by default, with a count, and saves a fold", async () => {
    using _server = useServer();
    await using screen = await renderTimeline();
    const older = page.getByRole("button", { name: "Previous 30 days, 1" });
    await expect.element(older).toHaveAttribute("aria-expanded", "false");
    expect(row(screen.container, lastMonth)).toBeNull();

    await older.click();
    await expect.element(older).toHaveAttribute("aria-expanded", "true");
    await expect.element(page.getByRole("button", { name: "February audit" })).toBeVisible();
    expect(JSON.parse(window.localStorage.getItem(FOLDS_STORAGE_KEY) ?? "{}")).toEqual({
      days30: true,
    });

    await page.getByRole("button", { name: "Today, 1" }).click();
    expect(JSON.parse(window.localStorage.getItem(FOLDS_STORAGE_KEY) ?? "{}")).toEqual({
      days30: true,
      today: false,
    });
  });

  it("keeps the open thread on screen inside a folded section", async () => {
    using _server = useServer({ [FOLDS_STORAGE_KEY]: { today: false } });
    const other = thread("Second today");
    await using screen = await renderTimeline(model({ items: [...items, other] }));
    await expect
      .element(page.getByRole("button", { name: "Sidebar pass" }))
      .toHaveAttribute("aria-current", "page");
    expect(row(screen.container, other)).toBeNull();
    await expect
      .element(page.getByRole("button", { name: "Today, 2" }))
      .toHaveAttribute("aria-expanded", "false");
  });

  it("keeps a thread's subagents to a few rows and opens the rest on request", async () => {
    using _server = useServer();
    const children = [
      subagent("Agent one"),
      subagent("Agent two"),
      subagent("Agent three"),
      subagent("Agent four"),
      subagent("Agent five"),
      subagent("Agent asks", { hasPendingUserInput: true }),
      subagent("Agent done", {}),
    ];
    await using screen = await renderTimeline(model({ children }));
    await expect
      .element(page.getByRole("list", { name: "Subagents of Port the composer" }))
      .toBeVisible();
    const shown = () =>
      [...screen.container.querySelectorAll<HTMLElement>("[data-matter-timeline-subagent]")].map(
        (sub) => sub.querySelector(".mts-st")?.textContent,
      );
    expect(shown()).toEqual(["Agent asks", "Agent one", "Agent two"]);
    expect(
      screen.container.querySelector("[data-matter-timeline-subagent] .mts-step")?.textContent,
    ).toBe("Question");
    // A waiting subagent raises its thread into Needs you.
    expect(row(screen.container, working)!.querySelector(".mlf-st")?.textContent).toBe("Subagent");

    const moreRow = screen.container.querySelector<HTMLElement>(".mlf-more")!;
    const moreLabel = moreRow.querySelector<HTMLElement>(".mts-st")!;
    const moreChevron = moreRow.querySelector<SVGSVGElement>(".mts-cr")!;
    const expectChevronAligned = async (expectedRotate: string) => {
      await vi.waitFor(() => {
        expect(visibleConnector(moreRow).dataset.conn).toBe("elbow");
        const style = getComputedStyle(moreChevron);
        expect(style.transformOrigin).toBe("7px 7px");
        expect(style.flex).toBe("0 0 auto");
        expect(style.rotate).toBe(expectedRotate);

        const rowRect = moreRow.getBoundingClientRect();
        const labelRect = moreLabel.getBoundingClientRect();
        const chevronRect = moreChevron.getBoundingClientRect();
        const rowCenterY = rowRect.top + rowRect.height / 2;
        const labelCenterY = labelRect.top + labelRect.height / 2;
        const chevronCenterY = chevronRect.top + chevronRect.height / 2;

        expect(Math.abs(chevronCenterY - labelCenterY)).toBeLessThanOrEqual(1);
        expect(Math.abs(chevronCenterY - rowCenterY)).toBeLessThanOrEqual(1);
        expect(chevronRect.left - labelRect.right).toBeGreaterThanOrEqual(3);
        expect(chevronRect.left - labelRect.right).toBeLessThanOrEqual(5);
      });
    };

    const more = page.getByRole("button", { name: "Show 3 more running subagents" });
    await expectChevronAligned("90deg");
    await more.click();
    await expect.element(page.getByRole("button", { name: "Agent five" })).toBeVisible();
    expect(shown()).toHaveLength(6);
    expect(screen.container.textContent).not.toContain("Agent done");
    await expectChevronAligned("-90deg");
    await vi.waitFor(() =>
      expect(moreRow.parentElement!.querySelector("[data-presence]")).toBeNull(),
    );
    const toggle = moreRow.querySelector("button")!;
    const below = moreRow.closest(".mlf-rows > li")!.nextElementSibling!;
    const positions = () => [toggle.getBoundingClientRect().top, below.getBoundingClientRect().top];
    const frames = [positions()];
    await act(async () => toggle.click());
    const closing = moreRow
      .parentElement!.getAnimations({ subtree: true })
      .filter(
        (animation) =>
          animation instanceof CSSAnimation && animation.animationName === "mts-sub-close",
      );
    expect(closing).toHaveLength(3);
    const end = Number(closing[0]!.effect!.getComputedTiming().endTime);
    for (const animation of closing) animation.pause();

    // Step the CSS clock so even a slow runner samples the last layout before React removes the rows.
    // oxlint-disable-next-line t3code/no-frame-waits-in-browser-tests -- frame-by-frame geometry is the behavior under test.
    const nextFrame = () => new Promise<number>((resolve) => requestAnimationFrame(resolve));
    for (let step = 0; step <= 18; step++) {
      for (const animation of closing)
        animation.currentTime = Math.min((end * step) / 18, end - 0.1);
      await nextFrame();
      frames.push(positions());
    }
    for (const animation of closing) animation.finish();
    const beforeRemoval = positions();
    frames.push(beforeRemoval);
    do {
      await nextFrame();
      frames.push(positions());
    } while (shown().length > 3);
    for (let i = 0; i < 10; i++) {
      await nextFrame();
      frames.push(positions());
    }

    expect(beforeRemoval).toEqual(positions());
    for (const [index, frame] of frames.entries()) {
      if (index === 0) continue;
      expect(frame[0]!).toBeLessThanOrEqual(frames[index - 1]![0]!);
      expect(frame[1]!).toBeLessThanOrEqual(frames[index - 1]![1]!);
    }
    await expect.element(page.getByRole("button", { name: "Agent five" })).not.toBeInTheDocument();
    await expectChevronAligned("90deg");
  });

  it("shortens verbose nested subagent titles and aligns tree connectors on one seamless axis", async () => {
    using _server = useServer();
    const children = [
      subagent("Fix all 4 Duo audit findings (340163fee0)"),
      subagent("Raycast-grade shimmer and live status"),
      subagent("Independent live audit of Settings"),
    ];
    await using screen = await renderTimeline(model({ children, activeThreadKey: working.key }));
    const firstButton = page.getByRole("button", {
      name: "Fix all 4 Duo audit findings (340163fee0)",
    });
    await expect.element(firstButton).toBeVisible();
    await firstButton.hover();
    await expect
      .element(page.getByText("Fix all 4 Duo audit findings (340163fee0)", { exact: true }))
      .toBeVisible();

    const subRows = [
      ...screen.container.querySelectorAll<HTMLElement>("[data-matter-timeline-subagent]"),
    ];
    expect(subRows.map((sub) => sub.querySelector(".mts-st")?.textContent)).toEqual([
      "Duo audit findings",
      "Raycast shimmer",
      "Settings audit",
    ]);

    const parentBottom = row(screen.container, working)!.getBoundingClientRect().bottom;
    const connectors = subRows.map((sub, index) => {
      const path = visibleConnector(sub);
      const svg = path.ownerSVGElement!;
      const rect = path.getBoundingClientRect();
      const rowRect = sub.getBoundingClientRect();
      const filled = (x: number, y: number) => path.isPointInFill(new DOMPoint(x, y));
      expect(Math.abs(rect.top + 15.5 - (rowRect.top + rowRect.height / 2))).toBeLessThanOrEqual(
        0.5,
      );
      expect(filled(8, 15.5)).toBe(true);
      expect(filled(8, 14.9)).toBe(false);
      expect(filled(8, 16.1)).toBe(false);
      // The last row bends away from the trunk. All earlier junctions are square.
      const last = index === subRows.length - 1;
      expect(filled(1.5, 14)).toBe(last);
      expect(filled(0.5, 15.5)).toBe(!last);
      expect(filled(0.5, 29.5)).toBe(!last);
      if (index === 0) {
        const inset = getComputedStyle(svg).clipPath.match(/^inset\(([\d.]+)px/);
        expect(rect.top + Number(inset?.[1])).toBeCloseTo(parentBottom + 2, 1);
      }
      return rect;
    });
    expect(new Set(connectors.map((conn) => conn.left)).size).toBe(1);
    expect(connectors[1]!.top).toBeCloseTo(connectors[0]!.bottom, 1);
    expect(connectors[2]!.top).toBeCloseTo(connectors[1]!.bottom, 1);
  });

  it("gives an open finished subagent its own row, unless subagents are off", async () => {
    const done = subagent("Agent done", {});
    {
      using _server = useServer();
      await using screen = await renderTimeline(
        model({ children: [done], activeThreadKey: done.key }),
      );
      await expect
        .element(page.getByRole("button", { name: "Agent done" }))
        .toHaveAttribute("aria-current", "page");
      expect(visibleConnector(screen.container).dataset.conn).toBe("elbow");
      expect(row(screen.container, working)!.hasAttribute("data-active")).toBe(false);
    }
    {
      using _server = useServer({ [MATTER_TIMELINE_SUBAGENTS_STORAGE_KEY]: false });
      await using screen = await renderTimeline(
        model({ children: [done], activeThreadKey: done.key }),
      );
      await expect.element(page.getByRole("button", { name: "Port the composer" })).toBeVisible();
      expect(screen.container.querySelector("[data-matter-timeline-subagent]")).toBeNull();
      expect(row(screen.container, working)!.hasAttribute("data-active")).toBe(true);
    }
  });

  it("nests a chat's live cloud runs like active subagents, behind the same switch", async () => {
    const cloudRuns = new Map([
      [
        working.key,
        [
          {
            id: "cse_build",
            title: "Full test suite",
            state: "running" as const,
            sourceThreadId: ThreadId.make(working.title),
            instanceId: "claudeAgent",
            needsAction: null,
            waitsOn: null,
            startedAt: new Date(NOW_MS - 12 * 60_000).toISOString(),
            updatedAt: new Date(NOW_MS).toISOString(),
          },
        ],
      ],
    ]);
    {
      using _server = useServer();
      await using screen = await renderTimeline(model({ cloudRuns }));
      await expect
        .element(page.getByRole("link", { name: "Full test suite, cloud run, working for 12m" }))
        .toHaveAttribute("href", "/cloud/cse_build?instanceId=claudeAgent");
      const cloud = screen.container.querySelector("[data-matter-cloud-run]");
      expect(cloud?.closest("ul")?.getAttribute("aria-label")).toBe(
        "Subagents of Port the composer",
      );
      expect(cloud?.querySelector(".mts-step")?.textContent).toBe("Working in the cloud");
    }
    {
      using _server = useServer({ [MATTER_TIMELINE_SUBAGENTS_STORAGE_KEY]: false });
      await using screen = await renderTimeline(model({ cloudRuns }));
      await expect.element(page.getByRole("button", { name: "Port the composer" })).toBeVisible();
      expect(screen.container.querySelector("[data-matter-cloud-run]")).toBeNull();
    }
  });

  it("counts a thread's running subagents beside its state while they aren't nested", async () => {
    const agents = [subagent("Agent one"), subagent("Agent two"), subagent("Agent done", {})];
    {
      using _server = useServer({ [MATTER_TIMELINE_SUBAGENTS_STORAGE_KEY]: false });
      await using screen = await renderTimeline(model({ children: agents }));
      const thread = page.getByRole("button", { name: "Port the composer" });
      await expect.element(thread).toBeVisible();
      expect(row(screen.container, working)!.querySelector(".sr-only")?.textContent).toContain(
        "2 subagents running",
      );
      const label = row(screen.container, working)!.querySelector(".mts-l2 .mlf-st");
      expect(label?.textContent).toBe("Working+2");
    }
    {
      using _server = useServer();
      await using screen = await renderTimeline(model({ children: agents }));
      await expect
        .element(page.getByRole("list", { name: "Subagents of Port the composer" }))
        .toBeVisible();
      const label = row(screen.container, working)!.querySelector(".mts-l2 .mlf-st");
      expect(label?.textContent).toBe("Working");
    }
  });

  it("sorts and toggles subagents from the view options menu", async () => {
    using _server = useServer();
    await using screen = await renderTimeline(model({ children: [subagent("Agent one")] }));
    const options = page.getByRole("button", { name: /^View options/ });
    await expect.element(options).toHaveAttribute("data-sort", "updated");

    await options.click();
    await page.getByRole("menuitemradio", { name: "Created" }).click();
    await expect.element(options).toHaveAttribute("data-sort", "created");
    expect(window.localStorage.getItem(TIMELINE_SORT_STORAGE_KEY)).toBe('"created"');
    expect(screen.container.querySelector(".mts-so-lab")?.textContent).toBe("Created");

    await options.click();
    await page.getByRole("menuitemcheckbox", { name: "Active subagents" }).click();
    expect(window.localStorage.getItem(MATTER_TIMELINE_SUBAGENTS_STORAGE_KEY)).toBe("false");
    await expect.element(page.getByRole("button", { name: "Agent one" })).not.toBeInTheDocument();
  });

  it("moves through rows in feed order with Thread Previous, Next and Jump", async () => {
    using _server = useServer();
    using _platform = vi.spyOn(navigator, "platform", "get").mockReturnValue("Linux x86_64");
    const current = model({
      children: [subagent("Audit adapters")],
      keybindings: compileResolvedKeybindingsConfig([
        { key: "mod+shift+[", command: "thread.previous" },
        { key: "mod+shift+]", command: "thread.next" },
        { key: "mod+1", command: "thread.jump.1" },
        { key: "mod+3", command: "thread.jump.3" },
        { key: "mod+6", command: "thread.jump.6" },
      ]),
    });
    await using screen = await renderTimeline(current);
    await expect.element(page.getByRole("button", { name: "Audit adapters" })).toBeVisible();
    const opened = vi.mocked(current.actions.openThread);
    const titleOfLastOpened = () => opened.mock.lastCall?.[0].title;

    // Needs you, Active with its subagent, Today, then the open Previous 7 days; the folded
    // Previous 30 days section lists nothing.
    await userEvent.keyboard("{Control>}{Shift>}]{/Shift}{/Control}");
    expect(titleOfLastOpened()).toBe(lastWeek.title);
    await userEvent.keyboard("{Control>}{Shift>}[[{/Shift}{/Control}");
    expect(titleOfLastOpened()).toBe("Audit adapters");
    await userEvent.keyboard("{Control>}1{/Control}");
    expect(titleOfLastOpened()).toBe(asks.title);
    await userEvent.keyboard("{Control>}3{/Control}");
    expect(titleOfLastOpened()).toBe("Audit adapters");
    await userEvent.keyboard("{Control>}6{/Control}");
    expect(opened).toHaveBeenCalledTimes(4);

    // Holding the jump modifier swaps each numbered row's status for its shortcut.
    let now = NOW_MS;
    using _clock = vi.spyOn(Date, "now").mockImplementation(() => (now += 1000));
    await userEvent.keyboard("{Control>}");
    await act(() => {});
    await vi.waitFor(() => {
      const hints = [...screen.container.querySelectorAll("[data-jump-hint]")];
      expect(hints.map((hint) => hint.textContent)).toEqual(["Ctrl+1", "Ctrl+3"]);
    });
    expect(row(screen.container, asks)!.querySelector("[data-jump-hint]")).not.toBeNull();
    await userEvent.keyboard("{/Control}");
    await vi.waitFor(() => expect(screen.container.querySelector("[data-jump-hint]")).toBeNull());
  });

  it("walks rows and folds with the arrow keys and opens the focused row", async () => {
    using _server = useServer();
    const current = model();
    await using _screen = await renderTimeline(current);
    const first = page.getByRole("button", { name: "Sign the build" });
    await expect.element(first).toBeVisible();
    (first.element() as HTMLElement).focus();

    await userEvent.keyboard("{ArrowDown}");
    await expect.element(page.getByRole("button", { name: "Active, 1" })).toHaveFocus();
    await userEvent.keyboard("{ArrowDown}");
    await expect.element(page.getByRole("button", { name: "Port the composer" })).toHaveFocus();
    await userEvent.keyboard("{Enter}");
    expect(current.actions.openThread).toHaveBeenCalledWith(working);

    await userEvent.keyboard("{End}");
    await expect.element(page.getByRole("button", { name: "Previous 30 days, 1" })).toHaveFocus();
    await userEvent.keyboard("{Home}");
    await expect.element(first).toHaveFocus();
  });

  it("opens the thread menu on right-click and filters to Needs you", async () => {
    using _server = useServer();
    const current = model();
    await using screen = await renderTimeline(current);
    await expect.element(page.getByRole("button", { name: "Old fix" })).toBeVisible();
    row(screen.container, lastWeek)!.dispatchEvent(
      new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 80, clientY: 120 }),
    );
    expect(current.actions.openThreadMenu).toHaveBeenCalledWith(lastWeek, { x: 80, y: 120 });
    const needs = page.getByRole("button", { name: /^Needs you, \d+ waiting$/ });
    await needs.click();
    expect(sectionIds(screen.container)).toEqual(["needs"]);
    await needs.click();
    await expect.element(page.getByRole("button", { name: "Old fix" })).toBeVisible();

    await page.getByRole("button", { name: "View options" }).click();
    await page.getByRole("menuitemcheckbox", { name: "Show waiting threads" }).click();
    await userEvent.keyboard("{Escape}");
    await expect
      .element(page.getByRole("button", { name: "Clear Needs you filter" }))
      .toBeVisible();
    expect(sectionIds(screen.container)).toEqual(["needs"]);
  });

  it("files snoozed and settled threads last, folded, and unsettles from the menu", async () => {
    using _server = useServer();
    const settled = thread("Merged and settled", {
      settledOverride: "settled",
      settledAt: local(20, 10),
    });
    const snoozed = thread("Back tomorrow", {
      snoozedUntil: local(21, 9),
      snoozedAt: local(20, 8),
    });
    const current = model({ items: [...items, settled, snoozed] });
    await using screen = await renderTimeline(current);
    const settledFold = page.getByRole("button", { name: "Settled, 1" });
    await expect.element(settledFold).toHaveAttribute("aria-expanded", "false");
    await expect
      .element(page.getByRole("button", { name: "Snoozed, 1" }))
      .toHaveAttribute("aria-expanded", "false");
    expect(sectionIds(screen.container).slice(-2)).toEqual(["snoozed", "settled"]);
    expect(row(screen.container, settled)).toBeNull();

    await settledFold.click();
    await expect.element(page.getByRole("button", { name: "Merged and settled" })).toBeVisible();
    row(screen.container, settled)!.dispatchEvent(
      new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 80, clientY: 120 }),
    );
    expect(current.actions.openThreadMenu).toHaveBeenCalledWith(settled, { x: 80, y: 120 });
  });

  it("lists a thread waiting on background work under Active, marked Waiting", async () => {
    using _server = useServer();
    await using screen = await renderTimeline(model({ items: [...items, waiting] }));
    await expect
      .element(
        page.getByRole("region", { name: "Active" }).getByRole("button", {
          name: "Replay the evals",
        }),
      )
      .toBeVisible();
    const waitingRow = row(screen.container, waiting)!;
    expect(waitingRow.getAttribute("data-state")).toBe("background");
    expect(waitingRow.querySelector(".mts-spin")).toBeNull();
    expect(waitingRow.querySelector(".mlf-wait")).not.toBeNull();
    expect(waitingRow.querySelector(".mts-l2 .mlf-st")?.textContent).toBe("Waiting");
  });

  it("adds projects from the scope menu and opens the project menu from a row's icon", async () => {
    using _server = useServer();
    const current = model();
    await using screen = await renderTimeline(current);
    await page.getByRole("button", { name: "Activity scope: All activity" }).click();
    await page.getByRole("menuitem", { name: "Add project" }).click();
    expect(openCommandPalette).toHaveBeenCalledWith({ open: "add-project" });

    row(screen.container, lastWeek)!
      .querySelector(".mlf-proj-icon")!
      .dispatchEvent(
        new MouseEvent("contextmenu", {
          bubbles: true,
          cancelable: true,
          clientX: 40,
          clientY: 120,
        }),
      );
    expect(current.actions.openProjectMenu).toHaveBeenCalledWith(MATTER.key, { x: 40, y: 120 });
    expect(current.actions.openThreadMenu).not.toHaveBeenCalled();
  });

  it("leads with the provider once the list shows one project", async () => {
    using _server = useServer({ "mattr:sidebar:inbox-project:v1": MATTER.key });
    await using screen = await renderTimeline();
    await expect.element(page.getByRole("button", { name: "Port the composer" })).toBeVisible();
    const workingRow = row(screen.container, working)!;
    expect(workingRow.querySelector(".mlf-proj-icon")).toBeNull();
    expect(workingRow.querySelector(".mlf-l2-provider")).toBeNull();
    expect(workingRow.querySelector(".mts-proj")).toBeNull();
  });
});

describe("Matter menu", () => {
  it("toggles active subagents and offers no layout choice", async () => {
    using _server = useServer();
    await using _screen = await render(<MatterBrandMenu onNavigate={() => {}} />);
    await page.getByRole("button", { name: "Matter menu" }).click();
    await expect.element(page.getByRole("menuitemradio")).not.toBeInTheDocument();
    await page.getByRole("menuitemcheckbox", { name: "Show active subagents" }).click();
    expect(window.localStorage.getItem(MATTER_TIMELINE_SUBAGENTS_STORAGE_KEY)).toBe("false");
  });
});
