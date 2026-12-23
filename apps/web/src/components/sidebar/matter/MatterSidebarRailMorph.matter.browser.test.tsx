import {
  MATTER_ADDON_MANIFESTS,
  NO_BOT_PROVIDER_CAPABILITIES,
  ProjectId,
  type AddonEntry,
  type BotIdentity,
  type BotProviderDescriptor,
  type ThreadId,
} from "@t3tools/contracts";
import { DEFAULT_RESOLVED_KEYBINDINGS } from "@t3tools/shared/keybindings";
import type * as Context from "effect/Context";
import { useState, type CSSProperties } from "react";
import { describe, expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import {
  ENVIRONMENT_ID,
  installFakeEnvironment,
  type FakeDriver,
  type FakeThread,
} from "../../../../test/fakeEnvironment";
import { act, render, stubGlobal } from "../../../../test/render";
import "../../../index.css";
import "../../../../../../matter/shell.css";
import { resetAddonStoreForTests } from "../../../addons/addonStore";
import { AppAtomRegistryProvider, appAtomRegistry } from "../../../rpc/atomRegistry";
import { environmentSummaries } from "../../../state/presentation";
import type { SidebarProjectSnapshot } from "../../../sidebarProjectGrouping";
import { makeThreadFixture } from "../../../test-fixtures";
import { COLLAPSED_SIDEBAR_TITLEBAR_INSET_CLASS } from "../../../workspaceTitlebar";
import { WorkspacePageHeader } from "../../WorkspacePageHeader";
import { resetBotsStoreForTests } from "../../bots/botsStore";
import { resetClaudeCloudStoreForTests } from "../../cloud/claudeCloudStore";
import { StatusBarLead } from "../../matter/statusbar/MatterStatusBar";
import {
  Sidebar,
  SidebarInset,
  SidebarProvider,
  SidebarTrigger,
  useSidebar,
} from "../../ui/sidebar";

// oxlint-disable-next-line t3code/no-mock-soup-in-tests -- swaps ConnectionDriver for the in-process fakeDriver harness
vi.mock(
  "../../../../../../packages/client-runtime/src/connection/driver.ts",
  async (importOriginal) => {
    const [actual, { fakeDriver }, Layer] = await Promise.all([
      importOriginal<{ readonly ConnectionDriver: Context.Key<unknown, FakeDriver> }>(),
      import("../../../../test/fakeEnvironment"),
      import("effect/Layer"),
    ]);
    return { ...actual, layer: Layer.succeed(actual.ConnectionDriver, fakeDriver) };
  },
);

import { SidebarChromeHeader } from "../SidebarChrome";
import { MatterAttentionCycling } from "./MatterAttentionCycling.matter";
import { usePublishRailPins } from "./MatterRailPins";
import { MatterSidebarRailContent } from "./MatterSidebarRail";
import { MatterTimelineSidebar } from "./MatterTimelineSidebar";
import { toMatterThreadItem } from "./matterSidebar.logic";
import type { MatterSidebarModel, MatterSidebarProject } from "./useMatterSidebarModel";

const json = (body: unknown) =>
  new Response(JSON.stringify(body), { headers: { "content-type": "application/json" } });

const BOT_PROVIDER: BotProviderDescriptor = {
  providerId: "grok-bot",
  addonId: "grok-bot",
  displayName: "Grok Bot",
  transport: "local-app-bridge",
  experimental: true,
  status: { kind: "connected" },
  capabilities: NO_BOT_PROVIDER_CAPABILITIES,
  officialAppUrl: null,
};

const MORPH_THREADS: ReadonlyArray<FakeThread> = [];

function stubCrewServer(bots: ReadonlyArray<BotIdentity>): Disposable {
  const environment = installFakeEnvironment(MORPH_THREADS);
  const realFetch = globalThis.fetch;
  resetAddonStoreForTests();
  resetBotsStoreForTests();
  resetClaudeCloudStoreForTests();
  const addons: ReadonlyArray<AddonEntry> = MATTER_ADDON_MANIFESTS.map((manifest) => {
    const enabled = bots.length > 0 && manifest.id === "grok-bot";
    return {
      manifest,
      state: {
        id: manifest.id,
        enabled,
        enablementSource: enabled ? "user" : "default",
        updatedAt: null,
        status: enabled ? { kind: "connected" } : { kind: "disabled" },
      },
    };
  });
  const fetchStub = stubGlobal(
    "fetch",
    vi.fn<typeof fetch>(async (input, init) => {
      const url = new URL(String(input), window.location.origin);
      if (!url.pathname.startsWith("/api/mattr/")) return realFetch(input, init);
      switch (url.pathname) {
        case "/api/mattr/addons":
          return json({ addons });
        case "/api/mattr/bots/providers":
          return json({ providers: bots.length > 0 ? [BOT_PROVIDER] : [] });
        case "/api/mattr/bots/bots":
          return json({ bots });
        case "/api/mattr/bots/pending":
          return json({ requests: [] });
        case "/api/mattr/bots/events":
          return new Response(new ReadableStream(), {
            headers: { "content-type": "text/event-stream" },
          });
        case "/api/mattr/claude-cloud/remote-sessions":
          return json({ sessions: [], problems: [] });
        case "/api/mattr/aside/sessions":
          return json({ sessions: [] });
        default:
          return new Response("not found", { status: 404 });
      }
    }),
  );
  return {
    [Symbol.dispose]: () => {
      fetchStub[Symbol.dispose]();
      environment[Symbol.dispose]();
      resetAddonStoreForTests();
      resetBotsStoreForTests();
      resetClaudeCloudStoreForTests();
      localStorage.removeItem("mattr:statusbar:v1");
      delete document.documentElement.dataset.matterNative;
    },
  };
}

const NOW_ISO = new Date(2026, 2, 20, 12, 0).toISOString();
const NOW_MS = Date.parse(NOW_ISO);
const environmentId = ENVIRONMENT_ID;

const MATTER_PROJECT: MatterSidebarProject = {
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

function makeBot(id: string, name: string, status: BotIdentity["status"]): BotIdentity {
  return {
    providerId: "grok-bot",
    accountScopeId: "acct",
    remoteBotId: id,
    name,
    avatar: null,
    status,
    unreadCount: 0,
    defaultConversationId: null,
    officialAppUrl: null,
    metadata: {
      avatar: { kind: "mascot", shape: 1, eye: 1, color: "blue" },
      lastActivityAt: NOW_ISO,
    },
  };
}

function makePopulatedCrewBots(): BotIdentity[] {
  return [
    makeBot("bot-working", "Atlas", "working"),
    makeBot("bot-needs", "Beacon", "waiting_for_user"),
    makeBot("bot-idle-1", "Cinder", "idle"),
    makeBot("bot-idle-2", "Drift", "idle"),
    makeBot("bot-idle-3", "Echo", "idle"),
    makeBot("bot-idle-4", "Fern", "idle"),
  ];
}

function createSidebarModel(): MatterSidebarModel {
  const item = toMatterThreadItem(
    makeThreadFixture({
      environmentId,
      id: "thread-morph-1" as ThreadId,
      projectId: ProjectId.make(MATTER_PROJECT.key),
      title: "Polish sidebar morph",
      createdAt: NOW_ISO,
      latestUserMessageAt: NOW_ISO,
    }),
    MATTER_PROJECT,
    NOW_ISO,
  );
  return {
    items: [item],
    children: [],
    cloudRuns: new Map(),
    projects: [MATTER_PROJECT],
    activeThreadKey: null,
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
      commitRename: vi.fn(),
      cancelRename: vi.fn(),
      reorderPinned: vi.fn(),
    },
  };
}

/** Pinned threads of one project, in Pinned's order. */
function withPinnedThreads(titles: ReadonlyArray<string>): MatterSidebarModel {
  const model = createSidebarModel();
  const pinned = titles.map((title, index) =>
    toMatterThreadItem(
      makeThreadFixture({
        environmentId,
        id: `thread-pin-${index}` as ThreadId,
        projectId: ProjectId.make(MATTER_PROJECT.key),
        title,
        createdAt: NOW_ISO,
        latestUserMessageAt: NOW_ISO,
        pinnedAt: NOW_ISO,
        pinOrderKey: `a${index}`,
      }),
      MATTER_PROJECT,
      NOW_ISO,
    ),
  );
  return {
    ...model,
    items: [...pinned.toReversed(), ...model.items],
    activeThreadKey: pinned[0]!.key,
  };
}

function MorphHarness({
  model: seededModel,
  defaultOpen = true,
  withStatusBar = false,
  withTitlebar = false,
  onReady,
}: {
  model?: MatterSidebarModel;
  defaultOpen?: boolean;
  withStatusBar?: boolean;
  withTitlebar?: boolean;
  onReady: (api: { setOpen: (next: boolean) => void }) => void;
}) {
  const [ownModel] = useState(createSidebarModel);
  const model = seededModel ?? ownModel;
  return (
    <AppAtomRegistryProvider>
      <SidebarProvider
        defaultOpen={defaultOpen}
        data-matter-statusbar-host={withStatusBar ? "" : undefined}
        className="h-dvh! min-h-0!"
        style={{ "--sidebar-width": "256px" } as CSSProperties}
      >
        <MorphHarnessInner
          withTitlebar={withTitlebar}
          model={model}
          withStatusBar={withStatusBar}
          onReady={onReady}
        />
      </SidebarProvider>
    </AppAtomRegistryProvider>
  );
}

function MorphHarnessInner({
  model,
  withStatusBar,
  withTitlebar,
  onReady,
}: {
  model: MatterSidebarModel;
  withStatusBar: boolean;
  withTitlebar: boolean;
  onReady: (api: { setOpen: (next: boolean) => void }) => void;
}) {
  const { open, setOpen } = useSidebar();
  usePublishRailPins(model);
  onReady({ setOpen });
  return (
    <>
      <Sidebar side="left" collapsible="offcanvas" data-app-sidebar="">
        <div
          className="relative flex min-h-0 flex-1 flex-col"
          data-matter-sidebar-layout="timeline"
        >
          {withTitlebar ? (
            <SidebarChromeHeader isElectron />
          ) : (
            <div className="h-[38px] shrink-0" data-matter-chrome-header="" />
          )}
          <MatterTimelineSidebar model={model} />
        </div>
      </Sidebar>
      {withTitlebar ? (
        <div
          className="fixed top-0 left-0 z-40 w-(--sidebar-width)"
          data-matter-collapsed-header=""
          data-state={open ? "open" : "closed"}
          inert={open}
        >
          <SidebarChromeHeader isElectron />
        </div>
      ) : null}
      <SidebarInset>
        {withTitlebar ? (
          <>
            <header
              data-chat-header
              className={`flex px-5 ${COLLAPSED_SIDEBAR_TITLEBAR_INSET_CLASS}`}
            >
              <span>Matter / Polish sidebar morph</span>
            </header>
            <WorkspacePageHeader electron>
              <span>Tasks</span>
            </WorkspacePageHeader>
            <div
              data-right-panel-tabbar
              className={`flex pl-2 ${COLLAPSED_SIDEBAR_TITLEBAR_INSET_CLASS}`}
            >
              <span>Preview</span>
            </div>
          </>
        ) : null}
        <div className="p-4">Main content</div>
      </SidebarInset>
      <MatterAttentionCycling />
      <MatterSidebarRailContent open={open} />
      {withStatusBar ? <StatusBarLead /> : null}
      <div
        className="pointer-events-none fixed top-0 left-2 z-50 flex h-[38px] items-center"
        data-sidebar-control=""
      >
        <SidebarTrigger aria-label="Toggle main sidebar" />
      </div>
    </>
  );
}

function rectCenter(rect: DOMRect) {
  return {
    x: rect.left + rect.width / 2,
    y: rect.top + rect.height / 2,
  };
}

function isFiniteAnimation(animation: Animation): boolean {
  const endTime = animation.effect?.getComputedTiming().endTime;
  return typeof endTime === "number" && Number.isFinite(endTime);
}

function finishAllAnimations(root: Element) {
  for (const animation of root.getAnimations({ subtree: true })) {
    if (!isFiniteAnimation(animation)) continue;
    if (animation.playState !== "finished") {
      animation.finish();
    }
  }
}

function seekAllAnimations(root: Element, timeMs: number) {
  for (const animation of root.getAnimations({ subtree: true })) {
    if (!isFiniteAnimation(animation)) continue;
    const endTime = Number(animation.effect?.getComputedTiming().endTime ?? 0);
    if (timeMs >= endTime) {
      if (animation.playState !== "finished") {
        animation.finish();
      }
      continue;
    }
    animation.pause();
    animation.currentTime = timeMs;
  }
}

function countVisibleMorphCopies(wrapper: HTMLElement, morphId: string): number {
  let visible = 0;
  for (const element of wrapper.querySelectorAll<HTMLElement | SVGElement>(
    `[data-matter-morph-id="${CSS.escape(morphId)}"]`,
  )) {
    const rect = element.getBoundingClientRect();
    if (rect.width <= 0.5 || rect.height <= 0.5) continue;
    const style = getComputedStyle(element);
    if (style.display === "none" || style.visibility !== "visible") continue;
    let effectiveOpacity = 1;
    for (let node: Element | null = element; node && node !== wrapper; node = node.parentElement) {
      effectiveOpacity *= Number.parseFloat(getComputedStyle(node).opacity);
    }
    if (effectiveOpacity > 0.01) visible += 1;
  }
  return visible;
}

async function flushMicrotasks() {
  await Promise.resolve();
  await Promise.resolve();
}

describe("MatterSidebarRail shared-element FLIP morph", () => {
  it("keeps titlebar content clear of stationary history buttons across toggles and reversals", async () => {
    await page.viewport(1200, 800);
    using _env = stubCrewServer([]);
    let control: { setOpen: (next: boolean) => void } | null = null;
    await using screen = await render(
      <MorphHarness
        withTitlebar
        onReady={(api) => {
          control = api;
        }}
      />,
      { router: "/tasks" },
    );
    const wrapper = screen.container.querySelector<HTMLElement>('[data-slot="sidebar-wrapper"]')!;
    wrapper.style.setProperty("--workspace-controls-left", "89px");
    wrapper.style.setProperty("--panel-animation-duration", "260ms");
    const titles = Array.from(
      wrapper.querySelectorAll(
        "main :is([data-chat-header], [data-workspace-page-header], [data-right-panel-tabbar]) > span",
      ),
    );
    const buttons = Array.from(wrapper.querySelectorAll("[data-matter-history-controls] > button"));
    const historyRects = () =>
      buttons
        .filter((button) =>
          button.checkVisibility({ opacityProperty: true, visibilityProperty: true }),
        )
        .map((button) => button.getBoundingClientRect());
    const history = historyRects();
    expect(history).toHaveLength(2);
    expect(titles).toHaveLength(3);
    // Expanded header hides its duplicate wordmark with display: none so history buttons sit right
    // beside the sidebar toggle (89px controls-left + 28px toggle + 4px control gap + 2px margin).
    expect(history[0]!.left).toBeCloseTo(123, 0);
    const expandedBrand = wrapper.querySelector<HTMLAnchorElement>(
      '[data-matter-sidebar-layout] [data-matter-chrome-header] a[href="/"]',
    )!;
    expect(getComputedStyle(expandedBrand).display).toBe("none");
    expect(expandedBrand.getBoundingClientRect().width).toBe(0);

    const positions = () => titles.map((title) => title.getBoundingClientRect().left);
    const expanded = positions();
    const toggle = async (open: boolean) => {
      await act(async () => {
        control!.setOpen(open);
      });
    };
    await toggle(false);
    finishAllAnimations(wrapper);
    await flushMicrotasks();
    const collapsed = positions();
    const collapsedBrand = wrapper.querySelector<HTMLAnchorElement>(
      '[data-matter-collapsed-header] a[href="/"]',
    )!;
    const collapsedBrandRect = collapsedBrand.getBoundingClientRect();
    expect(collapsedBrandRect.width).toBeGreaterThan(0);
    expect(collapsedBrandRect.left - history[1]!.right).toBeCloseTo(8, 0);
    for (const left of collapsed) {
      expect(left).toBeGreaterThan(collapsedBrandRect.right);
    }

    const glide = async (open: boolean, until = 260) => {
      const start = positions();
      let previous = start;
      const target = open ? expanded : collapsed;
      await toggle(open);
      for (const ms of [0, 16, 33, 50, 85, 120, 180, 230, 260]) {
        if (ms > until) break;
        seekAllAnimations(wrapper, ms);
        const visible = historyRects();
        expect(visible.map((rect) => rect.left)).toEqual(history.map((rect) => rect.left));
        const current = positions();
        current.forEach((left, i) => {
          expect(left).toBeGreaterThan(visible[1]!.right);
          expect(left).toBeGreaterThanOrEqual(Math.min(start[i]!, target[i]!) - 2);
          expect(left).toBeLessThanOrEqual(Math.max(start[i]!, target[i]!) + 2);
          if (ms === 0) expect(left).toBeCloseTo(start[i]!, 1);
          // Each of the three lengths is independently rounded to layout pixels.
          const direction = Math.sign(target[i]! - start[i]!);
          expect((left - previous[i]!) * direction).toBeGreaterThanOrEqual(-0.05);
        });
        previous = current;
      }
      await flushMicrotasks();
      if (until === 260) expect(positions()).toEqual(target);
    };

    await glide(true);
    await glide(false, 50);
    await glide(true);
    wrapper.dataset.panelAnimations = "true";
    await glide(false);
    await glide(true, 120);
    await glide(false);
    expect(titles.flatMap((title) => title.parentElement!.getAnimations())).toHaveLength(0);
  });

  it("glides shared icons from open-sidebar coordinates to rail coordinates on collapse and reverses on expand with zero duplicate visible glyphs", async () => {
    await page.viewport(1200, 800);
    using _env = stubCrewServer([]);

    let control: { setOpen: (next: boolean) => void } | null = null;
    await using screen = await render(
      <MorphHarness
        defaultOpen
        onReady={(api) => {
          control = api;
        }}
      />,
      { router: "/tasks" },
    );

    const wrapper = screen.container.querySelector<HTMLElement>('[data-slot="sidebar-wrapper"]')!;
    const sidebarContainer = wrapper.querySelector<HTMLElement>('[data-slot="sidebar-container"]')!;
    const timelineRoot = wrapper.querySelector<HTMLElement>('[data-matter-sidebar="timeline"]')!;
    const rail = wrapper.querySelector<HTMLElement>("[data-matter-sidebar-rail]")!;

    expect(wrapper.hasAttribute("data-matter-rail-host")).toBe(true);

    const sharedIds = ["new-thread", "search", "needs", "tasks", "automations", "settings"];
    for (const [id, supported] of [
      ["issues", environmentSummaries.issuesSupportedAtom],
      ["pull-requests", environmentSummaries.pullRequestsSupportedAtom],
    ] as const) {
      if (appAtomRegistry.get(supported)) sharedIds.push(id);
      else expect(wrapper.querySelector(`[data-matter-morph-id="${id}"]`)).toBeNull();
    }

    // Record exact resting open-sidebar coordinates and active glyph color.
    const openRestingCenters = new Map<string, { x: number; y: number }>();
    for (const id of sharedIds) {
      const openEl = sidebarContainer.querySelector<HTMLElement | SVGElement>(
        `[data-matter-morph-id="${id}"]`,
      )!;
      openRestingCenters.set(id, rectCenter(openEl.getBoundingClientRect()));
    }
    const openTasksRestingColor = getComputedStyle(
      sidebarContainer.querySelector<SVGElement>('[data-matter-morph-id="tasks"]')!,
    ).color;

    // Trigger collapse (open: true -> false).
    await act(async () => {
      control!.setOpen(false);
    });

    expect(wrapper.dataset.matterMorph).toBe("collapsing");
    // Stationary container anchored at left: 0 (not sliding offscreen to -256px).
    expect(sidebarContainer.getBoundingClientRect().left).toBeCloseTo(0, 1);
    expect(timelineRoot.getAnimations().length).toBeGreaterThan(0);

    // Every shared rail icon starts at the exact open-sidebar icon's coordinates, while the open
    // sidebar duplicate is hidden immediately (zero double-icon ghosting).
    for (const id of sharedIds) {
      const openEl = sidebarContainer.querySelector<HTMLElement | SVGElement>(
        `[data-matter-morph-id="${id}"]`,
      )!;
      const railEl = rail.querySelector<HTMLElement | SVGElement>(
        `[data-matter-morph-id="${id}"]`,
      )!;
      expect(openEl.hasAttribute("data-morph-hidden")).toBe(true);
      expect(getComputedStyle(openEl).opacity).toBe("0");
      expect(getComputedStyle(openEl).visibility).toBe("hidden");

      const anims = railEl.getAnimations();
      expect(anims.length).toBeGreaterThan(0);
      anims[0]!.currentTime = 0;
      const startCenter = rectCenter(railEl.getBoundingClientRect());
      const openCenter = openRestingCenters.get(id)!;
      expect(Math.abs(startCenter.x - openCenter.x)).toBeLessThanOrEqual(1.5);
      expect(Math.abs(startCenter.y - openCenter.y)).toBeLessThanOrEqual(1.5);
    }

    // Active glyph starts at the open-sidebar color (no frame-0 ink snap).
    const railTasksGlyph = rail.querySelector<SVGElement>('[data-matter-morph-id="tasks"]')!;
    railTasksGlyph.getAnimations()[0]!.currentTime = 0;
    expect(getComputedStyle(railTasksGlyph).color).toBe(openTasksRestingColor);

    // Collapse content fade clears quickly (~75ms front-loaded ease-out) before icons cross.
    seekAllAnimations(wrapper, 33);
    const openNavRow = timelineRoot.querySelector<HTMLElement>(".mts-nav > .mts-ni")!;
    expect(Number.parseFloat(getComputedStyle(openNavRow).opacity)).toBeLessThan(0.25);

    // Active page highlight pill (`tasks`) sits inside timelineRoot at z-index: -1 above
    // .mts-nav::before (z-index: -2) and below icons/text, never occluded by .mts-nav.
    const navCard = timelineRoot.querySelector<HTMLElement>(".mts-nav")!;
    const morphPill = timelineRoot.querySelector<HTMLElement>(".msr-morph-pill");
    expect(morphPill).not.toBeNull();
    expect(getComputedStyle(timelineRoot).isolation).toBe("isolate");
    expect(getComputedStyle(morphPill!).zIndex).toBe("-1");
    expect(getComputedStyle(navCard, "::before").zIndex).toBe("-2");
    expect(getComputedStyle(navCard).zIndex).toBe("auto");
    expect(getComputedStyle(navCard).opacity).toBe("1");
    for (const sampleMs of [33, 130, 250]) {
      seekAllAnimations(wrapper, sampleMs);
      expect(morphPill!.getBoundingClientRect().width).toBeGreaterThan(20);
      expect(getComputedStyle(morphPill!).visibility).toBe("visible");
    }
    expect(
      sidebarContainer
        .querySelector('[aria-current="page"]')
        ?.hasAttribute("data-morph-pill-hidden"),
    ).toBe(true);
    expect(
      rail.querySelector('[aria-current="page"]')?.hasAttribute("data-morph-pill-hidden"),
    ).toBe(true);

    // Finish collapse and verify clean settled state.
    finishAllAnimations(wrapper);
    await flushMicrotasks();

    expect(wrapper.dataset.matterMorph).toBeUndefined();
    expect(wrapper.querySelector(".msr-morph-pill")).toBeNull();
    expect(wrapper.querySelectorAll("[data-morph-hidden]").length).toBe(0);
    expect(wrapper.querySelectorAll("[data-morph-pill-hidden]").length).toBe(0);

    // Record exact resting collapsed rail coordinates and active glyph color.
    const railRestingCenters = new Map<string, { x: number; y: number }>();
    for (const id of sharedIds) {
      const railEl = rail.querySelector<HTMLElement | SVGElement>(
        `[data-matter-morph-id="${id}"]`,
      )!;
      railRestingCenters.set(id, rectCenter(railEl.getBoundingClientRect()));
    }
    const railTasksRestingColor = getComputedStyle(railTasksGlyph).color;

    // Trigger expand (open: false -> true).
    await act(async () => {
      control!.setOpen(true);
    });

    expect(wrapper.dataset.matterMorph).toBe("expanding");
    const expandPill = timelineRoot.querySelector<HTMLElement>(".msr-morph-pill");
    expect(expandPill).not.toBeNull();

    // Expand pill paints above .mts-nav::before (z-index: -2) and .mts-nav never creates a
    // stacking context or animates box-shadow on the main thread.
    expect(getComputedStyle(expandPill!).zIndex).toBe("-1");
    expect(getComputedStyle(navCard, "::before").zIndex).toBe("-2");
    expect(getComputedStyle(navCard).zIndex).toBe("auto");
    expect(getComputedStyle(navCard).backgroundColor).toBe("rgba(0, 0, 0, 0)");
    const navAnimations = navCard
      .getAnimations({ subtree: true })
      .filter((anim) => (anim.effect as KeyframeEffect | null)?.target === navCard);
    expect(navAnimations.length).toBeGreaterThan(0);
    for (const anim of navAnimations) {
      const keyframes = (anim.effect as KeyframeEffect | null)?.getKeyframes() ?? [];
      for (const kf of keyframes) {
        expect(kf.boxShadow).toBeUndefined();
      }
      expect((anim.effect as KeyframeEffect | null)?.pseudoElement).toBe("::before");
    }
    for (const sampleMs of [33, 130, 250]) {
      seekAllAnimations(wrapper, sampleMs);
      expect(expandPill!.getBoundingClientRect().width).toBeGreaterThan(20);
      expect(getComputedStyle(expandPill!).visibility).toBe("visible");
    }

    // Every shared open icon starts at its exact 38px rail coordinate while rail duplicates hide.
    for (const id of sharedIds) {
      const openEl = sidebarContainer.querySelector<HTMLElement | SVGElement>(
        `[data-matter-morph-id="${id}"]`,
      )!;
      const railEl = rail.querySelector<HTMLElement | SVGElement>(
        `[data-matter-morph-id="${id}"]`,
      )!;
      const railButton = railEl.closest<HTMLElement>(".msr-i")!;
      expect(
        railEl.hasAttribute("data-morph-hidden") || railButton.hasAttribute("data-morph-hidden"),
      ).toBe(true);
      expect(
        getComputedStyle(railEl).visibility === "hidden" ||
          getComputedStyle(railButton).visibility === "hidden",
      ).toBe(true);

      const anims = openEl.getAnimations();
      expect(anims.length).toBeGreaterThan(0);
      anims[0]!.currentTime = 0;
      const startCenter = rectCenter(openEl.getBoundingClientRect());
      const railCenter = railRestingCenters.get(id)!;
      expect(Math.abs(startCenter.x - railCenter.x)).toBeLessThanOrEqual(1.5);
      expect(Math.abs(startCenter.y - railCenter.y)).toBeLessThanOrEqual(1.5);
    }

    // Active glyph on expand starts at the rail's active ink color (no frame-0 snap).
    const openTasksGlyph = sidebarContainer.querySelector<SVGElement>(
      '[data-matter-morph-id="tasks"]',
    )!;
    openTasksGlyph.getAnimations()[0]!.currentTime = 0;
    expect(getComputedStyle(openTasksGlyph).color).toBe(railTasksRestingColor);

    finishAllAnimations(wrapper);
    await flushMicrotasks();

    expect(wrapper.dataset.matterMorph).toBeUndefined();
    expect(wrapper.querySelector(".msr-morph-pill")).toBeNull();
    expect(wrapper.querySelectorAll("[data-morph-hidden]").length).toBe(0);
    expect(wrapper.getAnimations({ subtree: true }).length).toBe(0);
  });

  it("keeps Crew faces strictly single-copy on expand and 150ms reversal, fires zero opacity CSS transitions on .mcb-rail-face, and keeps idle bot rings at opacity 0", async () => {
    await page.viewport(1200, 800);
    using _crew = stubCrewServer(makePopulatedCrewBots());

    let control: { setOpen: (next: boolean) => void } | null = null;
    await using screen = await render(
      <MorphHarness
        defaultOpen
        onReady={(api) => {
          control = api;
        }}
      />,
      { router: "/tasks" },
    );

    const wrapper = screen.container.querySelector<HTMLElement>('[data-slot="sidebar-wrapper"]')!;
    const rail = wrapper.querySelector<HTMLElement>("[data-matter-sidebar-rail]")!;

    // Wait for Crew faces to populate in both open sidebar and collapsed rail (5 faces at 800px height).
    await vi.waitFor(() => {
      expect(rail.querySelectorAll<HTMLElement>(".mcb-face").length).toBe(5);
      expect(rail.querySelectorAll(".mcb-ring").length).toBe(5);
    });
    const railFaces = Array.from(rail.querySelectorAll<HTMLElement>(".mcb-face"));
    const botIds = railFaces.map((face) => face.dataset.matterMorphId!);
    const idleFaces = railFaces.filter((face) => !face.hasAttribute("data-ring"));
    const activeFaces = railFaces.filter((face) => face.hasAttribute("data-ring"));
    expect(idleFaces.length).toBeGreaterThanOrEqual(3);
    expect(activeFaces.length).toBeGreaterThanOrEqual(2);

    // 1. Collapse: idle bots MUST keep .mcb-ring at opacity 0 throughout; active bots animate ring.
    await act(async () => {
      control!.setOpen(false);
    });
    for (const sampleMs of [33, 130, 200]) {
      seekAllAnimations(wrapper, sampleMs);
      for (const face of idleFaces) {
        const ring = face.querySelector<SVGElement>(".mcb-ring")!;
        expect(Number.parseFloat(getComputedStyle(ring).opacity)).toBe(0);
        expect(ring.getAnimations().length).toBe(0);
      }
    }
    seekAllAnimations(wrapper, 200);
    for (const face of activeFaces) {
      const ring = face.querySelector<SVGElement>(".mcb-ring")!;
      expect(Number.parseFloat(getComputedStyle(ring).opacity)).toBeGreaterThan(0.5);
    }

    finishAllAnimations(wrapper);
    await flushMicrotasks();

    // 2. Expand: at 33ms every Crew face has EXACTLY 1 visible copy (never 2, never 0) and ZERO
    //    CSS opacity transitions fire on .mcb-rail-face.
    await act(async () => {
      control!.setOpen(true);
    });
    const railFaceOpacityTransitionsOnExpand = rail
      .getAnimations({ subtree: true })
      .filter(
        (anim) =>
          anim instanceof CSSTransition &&
          anim.transitionProperty === "opacity" &&
          (anim.effect as KeyframeEffect | null)?.target instanceof Element &&
          ((anim.effect as KeyframeEffect).target as Element).classList.contains("mcb-rail-face"),
      );
    expect(railFaceOpacityTransitionsOnExpand).toHaveLength(0);

    // Active Crew rings carry through expansion (visible at frame 0, fading smoothly out)
    // and stay centered on their moving open avatar (0px ring/avatar coordinate drift).
    const activeRailFace = rail.querySelector<HTMLElement>(".mcb-face[data-ring]")!;
    const activeBotId = activeRailFace.dataset.matterMorphId!;
    const activeOpenFace = wrapper
      .querySelector<HTMLElement>('[data-slot="sidebar-container"]')!
      .querySelector<HTMLElement>(`[data-matter-morph-id="${CSS.escape(activeBotId)}"]`)!;
    const activeRailRing = activeRailFace.querySelector<SVGElement>(".mcb-ring")!;
    expect(activeRailRing).not.toBeNull();
    for (const sampleMs of [0, 33]) {
      seekAllAnimations(wrapper, sampleMs);
      expect(getComputedStyle(activeRailRing).visibility).toBe("visible");
      const ringCenter = rectCenter(activeRailRing.getBoundingClientRect());
      const openCenter = rectCenter(activeOpenFace.getBoundingClientRect());
      expect(Math.abs(ringCenter.x - openCenter.x)).toBeLessThanOrEqual(1.5);
      expect(Math.abs(ringCenter.y - openCenter.y)).toBeLessThanOrEqual(1.5);
    }
    seekAllAnimations(wrapper, 0);
    expect(Number.parseFloat(getComputedStyle(activeRailRing).opacity)).toBeGreaterThan(0.5);

    seekAllAnimations(wrapper, 33);
    for (const id of botIds) {
      expect(countVisibleMorphCopies(wrapper, id)).toBe(1);
    }

    // 3. Reverse mid-flight at 150ms of expand -> collapse: every Crew face STILL has EXACTLY 1
    //    visible copy (never 0, never 2) and ZERO opacity transitions fire on .mcb-rail-face!
    seekAllAnimations(wrapper, 150);
    await act(async () => {
      control!.setOpen(false);
    });
    const railFaceOpacityTransitionsOnReverse = rail
      .getAnimations({ subtree: true })
      .filter(
        (anim) =>
          anim instanceof CSSTransition &&
          anim.transitionProperty === "opacity" &&
          (anim.effect as KeyframeEffect | null)?.target instanceof Element &&
          ((anim.effect as KeyframeEffect).target as Element).classList.contains("mcb-rail-face"),
      );
    expect(railFaceOpacityTransitionsOnReverse).toHaveLength(0);

    for (const sampleMs of [0, 33]) {
      seekAllAnimations(wrapper, sampleMs);
      for (const id of botIds) {
        expect(countVisibleMorphCopies(wrapper, id)).toBe(1);
      }
    }

    // Reverse at 120ms of collapse -> expand: active ring resumes from its exact live opacity
    // AND stays centered on the live avatar (no 47px jump above the face).
    seekAllAnimations(wrapper, 120);
    const liveRingAt120 = Number.parseFloat(getComputedStyle(activeRailRing).opacity);
    expect(liveRingAt120).toBeGreaterThan(0.1);
    await act(async () => {
      control!.setOpen(true);
    });
    seekAllAnimations(wrapper, 0);
    expect(getComputedStyle(activeRailRing).visibility).toBe("visible");
    expect(Number.parseFloat(getComputedStyle(activeRailRing).opacity)).toBeCloseTo(
      liveRingAt120,
      1,
    );
    const revRingCenter = rectCenter(activeRailRing.getBoundingClientRect());
    const revOpenCenter = rectCenter(activeOpenFace.getBoundingClientRect());
    expect(Math.abs(revRingCenter.x - revOpenCenter.x)).toBeLessThanOrEqual(1.5);
    expect(Math.abs(revRingCenter.y - revOpenCenter.y)).toBeLessThanOrEqual(1.5);

    finishAllAnimations(wrapper);
    await vi.waitFor(() => {
      expect(wrapper.dataset.matterMorph).toBeUndefined();
    });

    const railFaceOpacityTransitionsAtCleanup = rail
      .getAnimations({ subtree: true })
      .filter(
        (anim) =>
          anim instanceof CSSTransition &&
          anim.transitionProperty === "opacity" &&
          (anim.effect as KeyframeEffect | null)?.target instanceof Element &&
          ((anim.effect as KeyframeEffect).target as Element).classList.contains("mcb-rail-face"),
      );
    expect(railFaceOpacityTransitionsAtCleanup).toHaveLength(0);
  });

  it("keeps the status bar Settings gear anchored on the 38px rail column across collapse, expand, and reversal", async () => {
    await page.viewport(1200, 800);
    using _env = stubCrewServer([]);
    localStorage.setItem("mattr:statusbar:v1", "true");

    let control: { setOpen: (next: boolean) => void } | null = null;
    await using screen = await render(
      <MorphHarness
        defaultOpen
        withStatusBar
        onReady={(api) => {
          control = api;
        }}
      />,
      { router: "/tasks" },
    );

    const wrapper = screen.container.querySelector<HTMLElement>('[data-slot="sidebar-wrapper"]')!;
    const gear = wrapper.querySelector<SVGElement>(":scope > .msb-lead svg")!;
    expect(gear).not.toBeNull();

    const restingOpenRect = gear.getBoundingClientRect();
    // 4px lead padding + 9px button padding -> 12px gear spans x=13..25px (centred at x=19px).
    expect(restingOpenRect.left).toBeCloseTo(13, 0);
    expect(restingOpenRect.left + restingOpenRect.width / 2).toBeCloseTo(19, 0);

    // Collapse: gear never shifts on any frame, and the Settings button stays inside .msb-lead
    // so its right border-radius is never clipped while hovered.
    const lead = wrapper.querySelector<HTMLElement>(":scope > .msb-lead")!;
    const settingsBtn = lead.querySelector<HTMLElement>(".msb-i")!;
    await act(async () => {
      control!.setOpen(false);
    });
    for (const sampleMs of [0, 33, 115, 259]) {
      seekAllAnimations(wrapper, sampleMs);
      expect(
        Math.abs(gear.getBoundingClientRect().left - restingOpenRect.left),
      ).toBeLessThanOrEqual(0.5);
      expect(settingsBtn.getBoundingClientRect().right).toBeLessThanOrEqual(
        lead.getBoundingClientRect().right + 0.5,
      );
    }
    finishAllAnimations(wrapper);
    await flushMicrotasks();
    expect(Math.abs(gear.getBoundingClientRect().left - restingOpenRect.left)).toBeLessThanOrEqual(
      0.5,
    );

    // Expand: gear never jumps (no x=122 fly-back).
    await act(async () => {
      control!.setOpen(true);
    });
    for (const sampleMs of [0, 33, 115, 259]) {
      seekAllAnimations(wrapper, sampleMs);
      expect(
        Math.abs(gear.getBoundingClientRect().left - restingOpenRect.left),
      ).toBeLessThanOrEqual(0.5);
    }

    // Reversal mid-expand: gear remains pinned at the exact same x.
    seekAllAnimations(wrapper, 50);
    await act(async () => {
      control!.setOpen(false);
    });
    seekAllAnimations(wrapper, 0);
    expect(Math.abs(gear.getBoundingClientRect().left - restingOpenRect.left)).toBeLessThanOrEqual(
      0.5,
    );

    finishAllAnimations(wrapper);
    await flushMicrotasks();
  });

  it("preserves a scrolled rail's scrollTop on expand without jumping Settings or matching offscreen icons", async () => {
    await page.viewport(1200, 370);
    using _crew = stubCrewServer(makePopulatedCrewBots());

    let control: { setOpen: (next: boolean) => void } | null = null;
    await using screen = await render(
      <MorphHarness
        defaultOpen={false}
        onReady={(api) => {
          control = api;
        }}
      />,
      { router: "/tasks" },
    );

    const wrapper = screen.container.querySelector<HTMLElement>('[data-slot="sidebar-wrapper"]')!;
    const sidebarContainer = wrapper.querySelector<HTMLElement>('[data-slot="sidebar-container"]')!;
    const rail = wrapper.querySelector<HTMLElement>("[data-matter-sidebar-rail]")!;

    // At 370px viewport height (< 640px), the collapsed rail caps visible Crew faces to 3 (+2 overflow).
    await vi.waitFor(() => {
      expect(rail.querySelectorAll<HTMLElement>(".mcb-face").length).toBe(3);
    });

    // Scroll the collapsed rail all the way to the bottom so Settings is visible and top items are offscreen.
    rail.scrollTop = 10_000;
    void rail.offsetHeight;
    const scrolledTop = rail.scrollTop;
    expect(scrolledTop).toBeGreaterThan(40);

    const railSettings = rail.querySelector<SVGElement>('[data-matter-morph-id="settings"]')!;
    const scrolledSettingsCenter = rectCenter(railSettings.getBoundingClientRect());
    const railNewThread = rail.querySelector<SVGElement>('[data-matter-morph-id="new-thread"]')!;
    expect(railNewThread.getBoundingClientRect().bottom).toBeLessThanOrEqual(
      rail.getBoundingClientRect().top + 4,
    );

    // Expand: scrollTop must be preserved, Settings starts from its exact scrolled position, and
    // offscreen new-thread fades in with content (opacity 0 at 0ms & 33ms) instead of colliding
    // with flying glyphs.
    await act(async () => {
      control!.setOpen(true);
    });

    expect(rail.scrollTop).toBe(scrolledTop);
    const openSettings = sidebarContainer.querySelector<SVGElement>(
      '[data-matter-morph-id="settings"]',
    )!;
    expect(openSettings.getAnimations().length).toBeGreaterThan(0);
    openSettings.getAnimations()[0]!.currentTime = 0;
    const expandStartSettings = rectCenter(openSettings.getBoundingClientRect());
    expect(Math.abs(expandStartSettings.x - scrolledSettingsCenter.x)).toBeLessThanOrEqual(1.5);
    expect(Math.abs(expandStartSettings.y - scrolledSettingsCenter.y)).toBeLessThanOrEqual(1.5);

    const openNewThread = sidebarContainer.querySelector<SVGElement>(
      '[data-matter-morph-id="new-thread"]',
    )!;
    seekAllAnimations(wrapper, 0);
    expect(Number.parseFloat(getComputedStyle(openNewThread).opacity)).toBe(0);
    seekAllAnimations(wrapper, 33);
    expect(Number.parseFloat(getComputedStyle(openNewThread).opacity)).toBe(0);

    finishAllAnimations(wrapper);
    await vi.waitFor(() => {
      expect(wrapper.dataset.matterMorph).toBeUndefined();
    });

    // Collapse back into the scrolled rail: scrollTop stays pinned at scrolledTop throughout flight
    // AND after cleanup (zero 90px jump at handoff!).
    await act(async () => {
      control!.setOpen(false);
    });
    expect(rail.hasAttribute("data-morph-scrolled")).toBe(true);
    expect(rail.scrollTop).toBe(scrolledTop);
    for (const sampleMs of [0, 130, 259]) {
      seekAllAnimations(wrapper, sampleMs);
      expect(rail.scrollTop).toBe(scrolledTop);
    }
    const collapsedEndSettings = rectCenter(railSettings.getBoundingClientRect());
    expect(Math.abs(collapsedEndSettings.x - scrolledSettingsCenter.x)).toBeLessThanOrEqual(1.5);
    expect(Math.abs(collapsedEndSettings.y - scrolledSettingsCenter.y)).toBeLessThanOrEqual(1.5);

    finishAllAnimations(wrapper);
    await vi.waitFor(() => {
      expect(wrapper.dataset.matterMorph).toBeUndefined();
    });
    expect(rail.hasAttribute("data-morph-scrolled")).toBe(false);
    expect(rail.scrollTop).toBe(scrolledTop);

    // Short-window Crew reversals across 30ms, 42ms, and 45ms (the gap before open reveal) plus
    // expand@50ms crossing delay and collapse@50ms must preserve y-position, opacity, and ring state.
    const railFaces = Array.from(
      rail.querySelectorAll<HTMLElement>(".mcb-face[data-matter-morph-id]"),
    );
    const firstRailFace = railFaces[0]!;
    const secondRailButton = railFaces[1]!.closest<HTMLElement>(".msr-i")!;
    const faceButton = firstRailFace.closest<HTMLElement>(".msr-i")!;
    const firstRailRing = firstRailFace.querySelector<SVGElement>(".mcb-ring");
    for (const revMs of [30, 42, 45]) {
      await act(async () => {
        control!.setOpen(true);
      });
      seekAllAnimations(wrapper, revMs);
      const faceYBeforeExpandRev = firstRailFace.getBoundingClientRect().top;
      const faceOpacityBeforeExpandRev = Number.parseFloat(getComputedStyle(faceButton).opacity);
      await act(async () => {
        control!.setOpen(false);
      });
      seekAllAnimations(wrapper, 0);
      expect(
        Math.abs(firstRailFace.getBoundingClientRect().top - faceYBeforeExpandRev),
      ).toBeLessThanOrEqual(1.5);
      expect(Number.parseFloat(getComputedStyle(firstRailFace).opacity)).toBeCloseTo(
        faceOpacityBeforeExpandRev,
        1,
      );
      if (firstRailRing && firstRailFace.hasAttribute("data-ring")) {
        expect(Number.parseFloat(getComputedStyle(firstRailRing).opacity)).toBeCloseTo(1, 1);
      }

      finishAllAnimations(wrapper);
      await vi.waitFor(() => {
        expect(wrapper.dataset.matterMorph).toBeUndefined();
      });
    }

    // Expand to 50ms -> reverse to collapse: second Crew rail slot (Atlas) stays held at low
    // opacity while the first face (Beacon) flies across its slot (no avatar collision).
    await act(async () => {
      control!.setOpen(true);
    });
    seekAllAnimations(wrapper, 50);
    await act(async () => {
      control!.setOpen(false);
    });
    seekAllAnimations(wrapper, 38);
    expect(Number.parseFloat(getComputedStyle(secondRailButton).opacity)).toBeLessThan(0.2);
    finishAllAnimations(wrapper);
    await vi.waitFor(() => {
      expect(wrapper.dataset.matterMorph).toBeUndefined();
    });

    // Open -> collapse to 50ms -> reverse to expand: face stays at its mid-flight y and its
    // unrevealed ring stays at opacity 0 (no ring pop).
    await act(async () => {
      control!.setOpen(true);
    });
    finishAllAnimations(wrapper);
    await vi.waitFor(() => {
      expect(wrapper.dataset.matterMorph).toBeUndefined();
    });
    await act(async () => {
      control!.setOpen(false);
    });
    seekAllAnimations(wrapper, 50);
    const faceYBeforeCollapseRev = firstRailFace.getBoundingClientRect().top;
    await act(async () => {
      control!.setOpen(true);
    });
    seekAllAnimations(wrapper, 0);
    expect(
      Math.abs(firstRailFace.getBoundingClientRect().top - faceYBeforeCollapseRev),
    ).toBeLessThanOrEqual(1.5);
    if (firstRailRing) {
      expect(Number.parseFloat(getComputedStyle(firstRailRing).opacity)).toBe(0);
    }

    finishAllAnimations(wrapper);
    await vi.waitFor(() => {
      expect(wrapper.dataset.matterMorph).toBeUndefined();
    });
  });

  it("keeps badge and content opacity continuous across mid-flight reversals at 30ms and 150ms", async () => {
    await page.viewport(1200, 800);
    using _env = stubCrewServer(makePopulatedCrewBots());

    let control: { setOpen: (next: boolean) => void } | null = null;
    await using screen = await render(
      <MorphHarness
        defaultOpen
        onReady={(api) => {
          control = api;
        }}
      />,
      { router: "/tasks" },
    );

    const wrapper = screen.container.querySelector<HTMLElement>('[data-slot="sidebar-wrapper"]')!;
    const timelineRoot = wrapper.querySelector<HTMLElement>('[data-matter-sidebar="timeline"]')!;
    const rail = wrapper.querySelector<HTMLElement>("[data-matter-sidebar-rail]")!;
    await vi.waitFor(() => {
      expect(rail.querySelectorAll<HTMLElement>(".mcb-face").length).toBe(5);
      expect(rail.querySelector<HTMLElement>(".msr-badge")).not.toBeNull();
    });
    const badge = rail.querySelector<HTMLElement>(".msr-badge")!;

    // 1. Collapse -> reverse to expand at 30ms while badge is still at opacity 0 in its reveal delay.
    await act(async () => {
      control!.setOpen(false);
    });
    seekAllAnimations(wrapper, 30);
    const badgeOpacityAt30 = Number.parseFloat(getComputedStyle(badge).opacity);
    expect(badgeOpacityAt30).toBe(0);

    await act(async () => {
      control!.setOpen(true);
    });
    seekAllAnimations(wrapper, 0);
    // Badge must resume from 0 (no 0 -> 1 flash!).
    expect(Number.parseFloat(getComputedStyle(badge).opacity)).toBeCloseTo(badgeOpacityAt30, 2);

    finishAllAnimations(wrapper);
    await vi.waitFor(() => {
      expect(wrapper.dataset.matterMorph).toBeUndefined();
    });

    // 2. Collapse -> reverse at 150ms when badge is mid-fade: resumes continuously without jumping to 1.
    await act(async () => {
      control!.setOpen(false);
    });
    seekAllAnimations(wrapper, 150);
    const badgeOpacityAt150 = Number.parseFloat(getComputedStyle(badge).opacity);
    expect(badgeOpacityAt150).toBeGreaterThan(0);
    expect(badgeOpacityAt150).toBeLessThan(1);

    await act(async () => {
      control!.setOpen(true);
    });
    seekAllAnimations(wrapper, 0);
    expect(Number.parseFloat(getComputedStyle(badge).opacity)).toBeCloseTo(badgeOpacityAt150, 2);

    finishAllAnimations(wrapper);
    await vi.waitFor(() => {
      expect(wrapper.dataset.matterMorph).toBeUndefined();
    });

    // 3. Collapsed -> expand -> reverse to collapse at 30ms while content labels are still at opacity 0.
    await act(async () => {
      control!.setOpen(false);
    });
    finishAllAnimations(wrapper);
    await vi.waitFor(() => {
      expect(wrapper.dataset.matterMorph).toBeUndefined();
    });

    // Measure resting corner offset between the Needs badge and its rail inbox glyph.
    const railInbox = rail.querySelector<SVGElement>('[data-matter-morph-id="needs"]')!;
    const openInbox = timelineRoot.querySelector<SVGElement>('[data-matter-morph-id="needs"]')!;
    const restingBadgeOffset = {
      x:
        rectCenter(badge.getBoundingClientRect()).x -
        rectCenter(railInbox.getBoundingClientRect()).x,
      y:
        rectCenter(badge.getBoundingClientRect()).y -
        rectCenter(railInbox.getBoundingClientRect()).y,
    };

    await act(async () => {
      control!.setOpen(true);
    });
    // Crew overflow +N and Needs badge clear rapidly while the badge stays glued to the inbox glyph.
    const railMore = rail.querySelector<HTMLElement>(".mcb-rail-more");
    expect(railMore).not.toBeNull();
    for (const sampleMs of [8, 33]) {
      seekAllAnimations(wrapper, sampleMs);
      const badgeCenter = rectCenter(badge.getBoundingClientRect());
      const inboxCenter = rectCenter(openInbox.getBoundingClientRect());
      expect(Math.abs(badgeCenter.x - inboxCenter.x - restingBadgeOffset.x)).toBeLessThanOrEqual(
        1.5,
      );
      expect(Math.abs(badgeCenter.y - inboxCenter.y - restingBadgeOffset.y)).toBeLessThanOrEqual(
        1.5,
      );
    }
    seekAllAnimations(wrapper, 33);
    expect(Number.parseFloat(getComputedStyle(railMore!).opacity)).toBeLessThan(0.15);
    expect(Number.parseFloat(getComputedStyle(badge).opacity)).toBeLessThan(0.15);

    // Reverse at 50ms expanding -> collapsing: badge is fully cleared and stays glued on return too.
    seekAllAnimations(wrapper, 50);
    expect(Number.parseFloat(getComputedStyle(badge).opacity)).toBe(0);
    const openLabel = timelineRoot.querySelector<HTMLElement>(".mts-nav .mts-ni > span")!;
    const labelLeftBeforeReverse = openLabel.getBoundingClientRect().left;
    await act(async () => {
      control!.setOpen(false);
    });
    seekAllAnimations(wrapper, 0);
    expect(
      Math.abs(openLabel.getBoundingClientRect().left - labelLeftBeforeReverse),
    ).toBeLessThanOrEqual(0.5);
    seekAllAnimations(wrapper, 16);
    const revBadgeCenter = rectCenter(badge.getBoundingClientRect());
    const revInboxCenter = rectCenter(railInbox.getBoundingClientRect());
    expect(
      Math.abs(revBadgeCenter.x - revInboxCenter.x - restingBadgeOffset.x),
    ).toBeLessThanOrEqual(1.5);
    expect(
      Math.abs(revBadgeCenter.y - revInboxCenter.y - restingBadgeOffset.y),
    ).toBeLessThanOrEqual(1.5);

    finishAllAnimations(wrapper);
    await vi.waitFor(() => {
      expect(wrapper.dataset.matterMorph).toBeUndefined();
    });

    // Reverse at 30ms expanding -> collapsing while content labels are still at opacity 0.
    await act(async () => {
      control!.setOpen(true);
    });
    seekAllAnimations(wrapper, 30);
    expect(Number.parseFloat(getComputedStyle(openLabel).opacity)).toBe(0);
    const labelLeftAt30 = openLabel.getBoundingClientRect().left;

    await act(async () => {
      control!.setOpen(false);
    });
    seekAllAnimations(wrapper, 0);
    // Content must resume directly from 0 opacity AND the same x-position (no 0 -> 0.2 or x jump!).
    const openRow = timelineRoot.querySelector<HTMLElement>(".mts-nav > .mts-ni")!;
    expect(Number.parseFloat(getComputedStyle(openRow).opacity)).toBe(0);
    expect(Math.abs(openLabel.getBoundingClientRect().left - labelLeftAt30)).toBeLessThanOrEqual(
      0.5,
    );

    finishAllAnimations(wrapper);
    await flushMicrotasks();
  });

  it("suppresses post-drag inset margin transitions on drag release and hides the rail in Native Mac Settings", async () => {
    await page.viewport(1200, 800);
    using _env = stubCrewServer([]);

    let control: { setOpen: (next: boolean) => void } | null = null;
    await using screen = await render(
      <MorphHarness
        defaultOpen
        onReady={(api) => {
          control = api;
        }}
      />,
      { router: "/tasks" },
    );

    const wrapper = screen.container.querySelector<HTMLElement>('[data-slot="sidebar-wrapper"]')!;
    const inset = wrapper.querySelector<HTMLElement>('[data-slot="sidebar-inset"]')!;
    const gap = wrapper.querySelector<HTMLElement>('[data-slot="sidebar-gap"]')!;
    const rail = wrapper.querySelector<HTMLElement>("[data-matter-sidebar-rail]")!;

    // 1. Simulate drag-to-collapse preview & release: preview ALREADY reserves the 38px rail
    //    and shows .msr so pointer release has zero 38px snap and zero trailing transition.
    wrapper.dataset.sidebarDragState = "collapsed";
    gap.style.transitionDuration = "0ms";
    gap.style.width = "0px";
    void inset.offsetWidth;
    expect(inset.getBoundingClientRect().left).toBeCloseTo(38, 0);
    expect(getComputedStyle(rail).visibility).toBe("visible");
    await flushMicrotasks();

    await act(async () => {
      delete wrapper.dataset.sidebarDragState;
      gap.style.removeProperty("transition-duration");
      gap.style.removeProperty("width");
      control!.setOpen(false);
    });
    void inset.offsetWidth;

    expect(wrapper.hasAttribute("data-matter-drag-settling")).toBe(true);
    expect(wrapper.dataset.matterMorph).toBeUndefined();
    const insetMarginTransitions = inset
      .getAnimations()
      .filter((anim) => anim instanceof CSSTransition && anim.transitionProperty === "margin-left");
    expect(insetMarginTransitions).toHaveLength(0);
    expect(inset.getBoundingClientRect().left).toBeCloseTo(38, 0);

    // After drag settling completes, the attribute clears cleanly and zero transitions start.
    await vi.waitFor(() => {
      expect(wrapper.hasAttribute("data-matter-drag-settling")).toBe(false);
    });
    expect(
      inset
        .getAnimations()
        .filter(
          (anim) => anim instanceof CSSTransition && anim.transitionProperty === "margin-left",
        ),
    ).toHaveLength(0);

    // 2. Native Mac Settings host hides the collapsed rail completely.
    document.documentElement.dataset.matterNative = "";
    wrapper.dataset.matterSettingsHost = "";
    void rail.offsetWidth;
    expect(getComputedStyle(rail).display).toBe("none");
  });

  it("smoothly shifts unmatched rail-only items into place on collapse and tucks them out on expand", async () => {
    await page.viewport(1200, 800);
    using _env = stubCrewServer([]);

    let control: { setOpen: (next: boolean) => void } | null = null;
    await using screen = await render(
      <MorphHarness
        defaultOpen
        onReady={(api) => {
          control = api;
        }}
      />,
      { router: "/tasks" },
    );

    const wrapper = screen.container.querySelector<HTMLElement>('[data-slot="sidebar-wrapper"]')!;
    const sidebarContainer = wrapper.querySelector<HTMLElement>('[data-slot="sidebar-container"]')!;
    const rail = wrapper.querySelector<HTMLElement>("[data-matter-sidebar-rail]")!;

    // Simulate `needs` not being visible in the open sidebar (e.g., hidden/absent).
    const openNeedsBtn = sidebarContainer
      .querySelector('[data-matter-morph-id="needs"]')!
      .closest<HTMLElement>("button")!;
    openNeedsBtn.style.display = "none";

    await act(async () => {
      control!.setOpen(false);
    });

    const railNeedsBtn = rail
      .querySelector('[data-matter-morph-id="needs"]')!
      .closest<HTMLElement>("button")!;
    const sep = rail.querySelector<HTMLElement>(".msr-sep")!;

    // Unmatched rail items (`needs` button + `.msr-sep`) receive shift-in WAAPI animations.
    const needsAnims = railNeedsBtn.getAnimations();
    expect(needsAnims.length).toBeGreaterThan(0);
    const needsTiming = needsAnims[0]!.effect!.getTiming();
    expect(Number(needsTiming.delay)).toBeGreaterThan(0);
    needsAnims[0]!.currentTime = 0;
    expect(Number.parseFloat(getComputedStyle(railNeedsBtn).opacity)).toBe(0);

    const sepAnims = sep.getAnimations();
    expect(sepAnims.length).toBeGreaterThan(0);

    // Meanwhile a visible shared icon (`tasks`) still FLIP-glides on its glyph.
    const railTasksGlyph = rail.querySelector<SVGElement>('[data-matter-morph-id="tasks"]')!;
    expect(railTasksGlyph.getAnimations().length).toBeGreaterThan(0);

    finishAllAnimations(wrapper);
    await flushMicrotasks();

    // Expanding smoothly tucks unmatched rail items out instead of vanishing abruptly.
    await act(async () => {
      control!.setOpen(true);
    });
    expect(railNeedsBtn.getAnimations().length).toBeGreaterThan(0);
    expect(sep.getAnimations().length).toBeGreaterThan(0);

    finishAllAnimations(wrapper);
    await flushMicrotasks();
    expect(wrapper.dataset.matterMorph).toBeUndefined();
  });

  it("handles mid-flight reversals at 50ms and 120ms from the live mid-flight coordinates with zero jump and zero lingering inline styles", async () => {
    await page.viewport(1200, 800);
    using _env = stubCrewServer([]);

    let control: { setOpen: (next: boolean) => void } | null = null;
    await using screen = await render(
      <MorphHarness
        defaultOpen
        onReady={(api) => {
          control = api;
        }}
      />,
      { router: "/tasks" },
    );

    const wrapper = screen.container.querySelector<HTMLElement>('[data-slot="sidebar-wrapper"]')!;
    const sidebarContainer = wrapper.querySelector<HTMLElement>('[data-slot="sidebar-container"]')!;
    const rail = wrapper.querySelector<HTMLElement>("[data-matter-sidebar-rail]")!;

    // 1. Start collapse and advance all animations to 50ms.
    await act(async () => {
      control!.setOpen(false);
    });
    for (const animation of wrapper.getAnimations({ subtree: true })) {
      animation.currentTime = 50;
    }

    const railSearch = rail.querySelector<SVGElement>('[data-matter-morph-id="search"]')!;
    const railTasks = rail.querySelector<SVGElement>('[data-matter-morph-id="tasks"]')!;
    const midCollapseSearch = rectCenter(railSearch.getBoundingClientRect());
    const midCollapseTasks = rectCenter(railTasks.getBoundingClientRect());

    // 2. Reverse mid-flight to expand at 50ms.
    await act(async () => {
      control!.setOpen(true);
    });

    expect(wrapper.dataset.matterMorph).toBe("expanding");
    const openSearch = sidebarContainer.querySelector<SVGElement>(
      '[data-matter-morph-id="search"]',
    )!;
    const openTasks = sidebarContainer.querySelector<SVGElement>('[data-matter-morph-id="tasks"]')!;

    for (const animation of [openSearch.getAnimations()[0]!, openTasks.getAnimations()[0]!]) {
      animation.currentTime = 0;
    }
    const reversedStartSearch = rectCenter(openSearch.getBoundingClientRect());
    const reversedStartTasks = rectCenter(openTasks.getBoundingClientRect());

    expect(Math.abs(reversedStartSearch.x - midCollapseSearch.x)).toBeLessThanOrEqual(1.5);
    expect(Math.abs(reversedStartSearch.y - midCollapseSearch.y)).toBeLessThanOrEqual(1.5);
    expect(Math.abs(reversedStartTasks.x - midCollapseTasks.x)).toBeLessThanOrEqual(1.5);
    expect(Math.abs(reversedStartTasks.y - midCollapseTasks.y)).toBeLessThanOrEqual(1.5);

    // 3. Advance expand to 120ms and reverse back to collapse.
    for (const animation of wrapper.getAnimations({ subtree: true })) {
      animation.currentTime = 120;
    }
    const midExpandSearch = rectCenter(openSearch.getBoundingClientRect());
    const midExpandTasks = rectCenter(openTasks.getBoundingClientRect());

    await act(async () => {
      control!.setOpen(false);
    });

    expect(wrapper.dataset.matterMorph).toBe("collapsing");
    for (const animation of [railSearch.getAnimations()[0]!, railTasks.getAnimations()[0]!]) {
      animation.currentTime = 0;
    }
    const reCollapsedSearch = rectCenter(railSearch.getBoundingClientRect());
    const reCollapsedTasks = rectCenter(railTasks.getBoundingClientRect());

    expect(Math.abs(reCollapsedSearch.x - midExpandSearch.x)).toBeLessThanOrEqual(1.5);
    expect(Math.abs(reCollapsedSearch.y - midExpandSearch.y)).toBeLessThanOrEqual(1.5);
    expect(Math.abs(reCollapsedTasks.x - midExpandTasks.x)).toBeLessThanOrEqual(1.5);
    expect(Math.abs(reCollapsedTasks.y - midExpandTasks.y)).toBeLessThanOrEqual(1.5);

    // 4. Finish and verify zero lingering transforms, opacity, or morph state.
    finishAllAnimations(wrapper);
    await flushMicrotasks();

    expect(wrapper.dataset.matterMorph).toBeUndefined();
    expect(wrapper.querySelector(".msr-morph-pill")).toBeNull();
    expect(wrapper.querySelectorAll("[data-morph-hidden]").length).toBe(0);
    expect(wrapper.querySelectorAll("[data-morph-pill-hidden]").length).toBe(0);
    expect(wrapper.getAnimations({ subtree: true }).length).toBe(0);
    expect(railSearch.style.transform).toBe("");
    expect(railSearch.style.opacity).toBe("");
    expect(openSearch.style.transform).toBe("");
    expect(openSearch.style.opacity).toBe("");
  });

  it("keeps pinned threads on the rail in Pinned's order and glides each icon from its row and back", async () => {
    await page.viewport(1200, 800);
    using _env = stubCrewServer([]);
    const model = withPinnedThreads(["Ship the beta", "Ship the docs", "Fix login"]);
    const harness = (current: MatterSidebarModel) => (
      <MorphHarness
        model={current}
        onReady={(api) => {
          control = api;
        }}
      />
    );
    let control: { setOpen: (next: boolean) => void } | null = null;
    await using screen = await render(harness(model), { router: "/tasks" });
    const wrapper = screen.container.querySelector<HTMLElement>('[data-slot="sidebar-wrapper"]')!;
    const rail = wrapper.querySelector<HTMLElement>("[data-matter-sidebar-rail]")!;
    const pins = () =>
      [...rail.querySelectorAll<HTMLElement>('[data-matter-morph-id^="thread:"]')].map((mark) =>
        mark.closest("button")!,
      );
    const ids = pins().map(
      (pin) => pin.querySelector<HTMLElement>("[data-matter-morph-id]")!.dataset.matterMorphId!,
    );
    expect(pins().map((pin) => pin.getAttribute("aria-label")!.split(",")[0])).toEqual([
      "Ship the beta",
      "Ship the docs",
      "Fix login",
    ]);
    expect(pins()[0]!.getAttribute("aria-current")).toBe("page");
    const expectSingleCopies = () => {
      for (const id of ids) expect(countVisibleMorphCopies(wrapper, id)).toBe(1);
    };
    const rowCenters = ids.map((id) =>
      rectCenter(
        wrapper
          .querySelector(
            `[data-matter-sidebar="timeline"] [data-matter-morph-id="${CSS.escape(id)}"]`,
          )!
          .getBoundingClientRect(),
      ),
    );

    await act(async () => control!.setOpen(false));
    seekAllAnimations(wrapper, 0);
    pins().forEach((pin, index) => {
      const mark = rectCenter(pin.querySelector("[data-matter-morph-id]")!.getBoundingClientRect());
      expect(Math.abs(mark.x - rowCenters[index]!.x)).toBeLessThan(1.5);
      expect(Math.abs(mark.y - rowCenters[index]!.y)).toBeLessThan(1.5);
    });
    expect(wrapper.querySelectorAll(".msr-morph-pill")).toHaveLength(1);
    expectSingleCopies();
    seekAllAnimations(wrapper, 120);
    expectSingleCopies();
    await act(async () => control!.setOpen(true));
    seekAllAnimations(wrapper, 60);
    expectSingleCopies();
    await act(async () => control!.setOpen(false));
    finishAllAnimations(wrapper);
    await flushMicrotasks();
    expectSingleCopies();
    expect(wrapper.dataset.matterMorph).toBeUndefined();
    expect(wrapper.querySelector(".msr-morph-pill")).toBeNull();

    pins()[1]!.click();
    expect(model.actions.openThread).toHaveBeenCalledWith(
      expect.objectContaining({ title: "Ship the docs" }),
    );

    await page.viewport(1200, 380);
    await expect.poll(() => rail.querySelector(".mcb-rail-more")?.textContent).toBe("+2");
    finishAllAnimations(wrapper);
    await expect.poll(() => pins().length).toBe(1);
    expect(rail.scrollHeight).toBeLessThanOrEqual(rail.clientHeight);
  });

  it("skips all FLIP animations and swaps cleanly under prefers-reduced-motion: reduce", async () => {
    await page.viewport(1200, 800);
    using _env = stubCrewServer([]);

    const originalMatchMedia = window.matchMedia.bind(window);
    using _reducedMotion = stubGlobal("matchMedia", (query: string) => {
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

    let control: { setOpen: (next: boolean) => void } | null = null;
    await using screen = await render(
      <MorphHarness
        defaultOpen
        onReady={(api) => {
          control = api;
        }}
      />,
      { router: "/tasks" },
    );

    const wrapper = screen.container.querySelector<HTMLElement>('[data-slot="sidebar-wrapper"]')!;
    const rail = wrapper.querySelector<HTMLElement>("[data-matter-sidebar-rail]")!;
    const timelineRoot = wrapper.querySelector<HTMLElement>('[data-matter-sidebar="timeline"]')!;

    await act(async () => {
      control!.setOpen(false);
    });

    expect(wrapper.dataset.sidebarState).toBe("collapsed");
    expect(wrapper.dataset.matterMorph).toBeUndefined();
    expect(rail.getAnimations({ subtree: true }).length).toBe(0);
    expect(timelineRoot.getAnimations({ subtree: true }).length).toBe(0);

    await act(async () => {
      control!.setOpen(true);
    });

    expect(wrapper.dataset.sidebarState).toBe("expanded");
    expect(wrapper.dataset.matterMorph).toBeUndefined();
    expect(rail.getAnimations({ subtree: true }).length).toBe(0);
    expect(timelineRoot.getAnimations({ subtree: true }).length).toBe(0);
  });
});
