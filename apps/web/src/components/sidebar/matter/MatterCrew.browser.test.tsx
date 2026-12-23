import { render } from "../../../../test/render";
import { defaultBotInstructions } from "@t3tools/client-runtime/matter/bot-presets";
import {
  EnvironmentId,
  MATTER_ADDON_MANIFESTS,
  matterBotRoleKey,
  NO_BOT_PROVIDER_CAPABILITIES,
  ProjectId,
  ProviderInstanceId,
  ThreadId,
  type AddonEntry,
  type AsideSession,
  type BotIdentity,
  type BotProviderDescriptor,
  type ClaudeCloudRemoteSession,
} from "@t3tools/contracts";
import { DEFAULT_RESOLVED_KEYBINDINGS } from "@t3tools/shared/keybindings";
import { describe, expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import "../../../index.css";
import "../../../../../../matter/sidebar.css";
import "../../../../../../matter/timeline-sidebar.css";
import "../../../../../../matter/timeline-feed.css";
import { resetAddonStoreForTests } from "../../../addons/addonStore";
import type { SidebarProjectSnapshot } from "../../../sidebarProjectGrouping";
import { makeThreadFixture, type ThreadFixtureOverrides } from "../../../test-fixtures";
import { resetBotsStoreForTests } from "../../bots/botsStore";
import { resetClaudeCloudStoreForTests } from "../../cloud/claudeCloudStore";
import { SidebarProvider } from "../../ui/sidebar";

// One config object, so the Bots stream isn't restarted on every render.
const config = vi.hoisted(() => ({ baseUrl: "http://server.test", headers: {} }));
vi.mock(import("../../../addons/matterApi"), async (original) => ({
  ...(await original()),
  useMatterApiConfig: () => config,
}));

vi.mock(import("../../../state/environments"), async (original) => ({
  ...(await original()),
  usePrimaryEnvironmentId: () => EnvironmentId.make("local"),
  useEnvironmentProviders: (() => new Map()) as never,
}));

import { toMatterThreadItem } from "./matterSidebar.logic";
import { NeedsYouPublisher } from "../../needsYou/NeedsYouPublisher";
import { useCrewBots } from "./MatterRailParts";
import { MatterTimelineSidebar } from "./MatterTimelineSidebar";
import type { MatterSidebarModel, MatterSidebarProject } from "./useMatterSidebarModel";

const NOW_ISO = "2026-03-10T15:00:00.000Z";
const environmentId = EnvironmentId.make("local");

function project(id: string, name: string): MatterSidebarProject {
  const group = {
    environmentId,
    id: ProjectId.make(id),
    title: name,
    workspaceRoot: `/repo/${id}`,
    faviconPath: null,
    projectIcon: { kind: "monogram", text: name.slice(0, 1), color: "blue" },
    memberProjectRefs: [{ environmentId, projectId: ProjectId.make(id) }],
  } as unknown as SidebarProjectSnapshot;
  return { key: `${environmentId}:${id}`, name, group };
}

const MATTER = project("Matter", "Matter");
const LILT = project("lilt", "Lilt");

function thread(
  title: string,
  owner: MatterSidebarProject,
  overrides: ThreadFixtureOverrides = {},
) {
  return toMatterThreadItem(
    makeThreadFixture({
      environmentId,
      id: ThreadId.make(title),
      projectId: ProjectId.make(owner.key),
      title,
      latestUserMessageAt: "2026-03-10T14:00:00.000Z",
      ...overrides,
    }),
    owner,
    NOW_ISO,
  );
}

const items = [
  thread("Run xcodebuild on device", MATTER, { hasPendingApprovals: true }),
  thread("Muse provider matrix", MATTER),
  thread("Onboarding copy pass", LILT),
];

function model(overrides: Partial<MatterSidebarModel> = {}): MatterSidebarModel {
  return {
    items,
    children: [],
    cloudRuns: new Map(),
    projects: [MATTER, LILT],
    activeThreadKey: items[1]!.key,
    nowMs: Date.parse(NOW_ISO),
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

const addons = (
  grokEnabled: boolean,
  extraEnabled: ReadonlyArray<string> = [],
): ReadonlyArray<AddonEntry> => {
  const enabledIds = new Set(extraEnabled);
  if (grokEnabled) enabledIds.add("grok-bot");
  return MATTER_ADDON_MANIFESTS.map((manifest) => {
    const enabled = enabledIds.has(manifest.id);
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
};

const provider: BotProviderDescriptor = {
  providerId: "grok-bot",
  addonId: "grok-bot",
  displayName: "Grok Bot",
  transport: "local-app-bridge",
  experimental: true,
  status: { kind: "connected" },
  capabilities: NO_BOT_PROVIDER_CAPABILITIES,
  officialAppUrl: null,
};

const bot: BotIdentity = {
  providerId: "grok-bot",
  remoteBotId: "scout",
  accountScopeId: "acct",
  name: "Scout",
  avatar: null,
  status: "working",
  unreadCount: 3,
  defaultConversationId: null,
  officialAppUrl: null,
  metadata: {},
};

const json = (body: unknown) =>
  new Response(JSON.stringify(body), { headers: { "content-type": "application/json" } });

const cloudSession = (
  overrides: Partial<ClaudeCloudRemoteSession> = {},
): ClaudeCloudRemoteSession => ({
  id: "cloud-1",
  url: "https://claude.ai/code/cloud-1",
  title: "Nightly build",
  instanceId: ProviderInstanceId.make("claudeAgent"),
  state: "idle",
  unread: false,
  origin: "cli",
  repository: "current/matter",
  branch: "main",
  model: "claude-opus-5-5",
  createdAt: "2026-03-10T14:00:00.000Z",
  updatedAt: "2026-03-10T14:30:00.000Z",
  summary: null,
  needsAction: null,
  contextUsage: null,
  tracked: null,
  ...overrides,
});

const asideSession = (overrides: Partial<AsideSession> = {}): AsideSession => ({
  id: "aside-1",
  parentId: null,
  title: "Check prices",
  status: "idle",
  activity: "idle",
  model: null,
  source: "sidepanel",
  startedInMatter: false,
  onAsideChatList: true,
  createdAt: "2026-03-10T14:00:00.000Z",
  updatedAt: "2026-03-10T14:30:00.000Z",
  readAt: "2026-03-10T14:35:00.000Z",
  ...overrides,
});

function useServer(
  grokEnabled: boolean,
  options: {
    bots?: ReadonlyArray<BotIdentity>;
    pending?: ReadonlyArray<unknown>;
    extraAddons?: ReadonlyArray<string>;
    cloudSessions?: ReadonlyArray<ClaudeCloudRemoteSession>;
    asideSessions?: ReadonlyArray<AsideSession>;
  } = {},
) {
  const realFetch = globalThis.fetch;
  window.localStorage.clear();
  resetAddonStoreForTests();
  resetBotsStoreForTests();
  resetClaudeCloudStoreForTests();
  const fetchMock = vi.fn<typeof fetch>(async (input, init) => {
    const url = new URL(String(input));
    if (!url.pathname.startsWith("/api/mattr/")) return realFetch(input, init);
    switch (url.pathname) {
      case "/api/mattr/addons":
        return json({ addons: addons(grokEnabled, options.extraAddons) });
      case "/api/mattr/bots/providers":
        return json({ providers: [provider] });
      case "/api/mattr/bots/bots":
        return json({ bots: options.bots ?? [bot] });
      case "/api/mattr/bots/pending":
        return json({ requests: options.pending ?? [] });
      case "/api/mattr/bots/events":
        return new Response(new ReadableStream(), {
          headers: { "content-type": "text/event-stream" },
        });
      case "/api/mattr/claude-cloud/remote-sessions":
        return json({ sessions: options.cloudSessions ?? [], problems: [] });
      case "/api/mattr/aside/sessions":
        return json({ sessions: options.asideSessions ?? [] });
      default:
        return new Response("not found", { status: 404 });
    }
  });
  vi.stubGlobal("fetch", fetchMock);
  return {
    [Symbol.dispose]: () => {
      vi.unstubAllGlobals();
      window.localStorage.clear();
      resetAddonStoreForTests();
      resetBotsStoreForTests();
      resetClaudeCloudStoreForTests();
    },
  };
}

describe("Crew", () => {
  it("shows the Bots section once the Grok Bot add-on is on", async () => {
    using _server = useServer(true);
    await using _screen = await render(
      <SidebarProvider>
        <MatterTimelineSidebar model={model()} />
      </SidebarProvider>,
    );
    const crew = page.getByRole("region", { name: "Bots" });
    await expect.element(crew).toBeVisible();
    await expect
      .element(crew.getByRole("link", { name: /Scout/ }))
      .toHaveAttribute("href", "/bots/grok-bot/scout");
  });

  it("counts a Bot blocked on the user in Needs you", async () => {
    const waiting = { ...bot, remoteBotId: "ward", name: "Ward", status: "idle" as const };
    const Publisher = () => <NeedsYouPublisher model={model()} crew={useCrewBots()} />;
    using _server = useServer(true, {
      bots: [bot, waiting],
      pending: [
        {
          requestId: "r1",
          providerId: "grok-bot",
          accountScopeId: "acct",
          botId: "ward",
          conversationId: null,
          kind: "approval",
          title: "Deploy to production?",
          detail: null,
          options: [],
          allowFreeText: false,
          createdAt: "2026-11-25T12:00:00.000Z",
          expiresAt: null,
        },
      ],
    });
    await using _screen = await render(
      <SidebarProvider>
        <Publisher />
        <MatterTimelineSidebar model={model()} />
      </SidebarProvider>,
    );
    await expect.element(page.getByRole("button", { name: "Needs you, 2 waiting" })).toBeVisible();
    await expect
      .element(
        page
          .getByRole("region", { name: "Bots" })
          .getByRole("link", { name: "Ward, Main, Needs you" }),
      )
      .toBeVisible();
  });

  it("gives each bot a two-line row: a bare 26px face, its name, and what it is doing", async () => {
    using _server = useServer(true);
    await using screen = await render(
      <SidebarProvider>
        <MatterTimelineSidebar model={model()} />
      </SidebarProvider>,
    );
    const row = page.getByRole("region", { name: "Bots" }).getByRole("link", { name: /Scout/ });
    await expect.element(row).toHaveAccessibleName("Scout, Main, Working, Unread");
    const element = screen.container.querySelector<HTMLElement>("[data-matter-bot-row]")!;
    const face = element.querySelector<HTMLElement>(".mcb-face")!;
    expect(getComputedStyle(face).width).toBe("26px");
    // Rows say the state in words and the status column; only the rail rings a face.
    expect(face.dataset.ring).toBeUndefined();
    expect(element.getBoundingClientRect().height).toBeGreaterThanOrEqual(46);
    expect(element.querySelector(".mcb-l2")?.textContent).toBe("MainWorking");
    expect(element.querySelector(".mcb-st .mts-spin")).not.toBeNull();
  });

  it("never shows a bot's instructions: its latest line, its preset, then No messages yet", async () => {
    const idle = { ...bot, status: "idle" as const, unreadCount: 0 };
    using _server = useServer(true, {
      bots: [
        { ...idle, remoteBotId: "a", name: "Ada", metadata: { lastMessagePreview: "Shipped." } },
        {
          ...idle,
          remoteBotId: "b",
          name: "Bea",
          metadata: { roleKey: matterBotRoleKey(defaultBotInstructions.assistant) },
        },
        { ...idle, remoteBotId: "c", name: "Cal", metadata: { roleKey: "edited" } },
      ],
    });
    await using _screen = await render(
      <SidebarProvider>
        <MatterTimelineSidebar model={model()} />
      </SidebarProvider>,
    );
    const crew = page.getByRole("region", { name: "Bots" });
    await expect.element(crew.getByRole("link", { name: "Ada, Shipped." })).toBeVisible();
    await expect.element(crew.getByRole("link", { name: "Bea, Assistant" })).toBeVisible();
    await expect.element(crew.getByRole("link", { name: "Cal, No messages yet" })).toBeVisible();
  });

  it("lists five bots, folds the rest behind N more, and folds under its header", async () => {
    const bots = Array.from({ length: 7 }, (_, index) => ({
      ...bot,
      remoteBotId: `bot-${index}`,
      name: `Bot ${index}`,
      status: "idle" as const,
      unreadCount: 0,
    }));
    using _server = useServer(true, { bots });
    await using _screen = await render(
      <SidebarProvider>
        <MatterTimelineSidebar model={model()} />
      </SidebarProvider>,
    );
    const crew = page.getByRole("region", { name: "Bots" });
    await expect.element(crew.getByRole("button", { name: "2 more" })).toBeVisible();
    expect(crew.getByRole("link", { name: /^Bot \d/ }).elements()).toHaveLength(5);
    await crew.getByRole("button", { name: "2 more" }).click();
    await expect.element(crew.getByRole("link", { name: /^Bot 6/ })).toBeVisible();
    await crew.getByRole("button", { name: "Bots, 7" }).click();
    await expect.element(crew.getByRole("link", { name: /^Bot 0/ })).not.toBeInTheDocument();
    expect(JSON.parse(window.localStorage.getItem("mattr:sidebar:timeline-folds:v1")!)).toEqual(
      expect.objectContaining({ "crew:bots": false }),
    );
  });

  it("puts Aside below every thread section and leaves cloud sessions to the Timeline", async () => {
    using _server = useServer(true, {
      extraAddons: ["claude-cloud", "aside"],
      cloudSessions: [cloudSession({ state: "idle", unread: false })],
      asideSessions: [asideSession({ activity: "idle" })],
    });
    await using screen = await render(
      <SidebarProvider>
        <MatterTimelineSidebar model={model()} />
      </SidebarProvider>,
    );
    const crew = page.getByRole("region", { name: "Bots" });
    const aside = page.getByRole("region", { name: "Aside" });
    await expect.element(aside.getByRole("link", { name: "Aside, Nothing running" })).toBeVisible();
    await expect.element(crew.getByRole("link", { name: /Scout/ })).toBeVisible();
    expect(screen.container.querySelector(".mts-list")?.lastElementChild).toBe(aside.element());
    expect(crew.element().contains(aside.element())).toBe(false);
    // Cloud sessions are Timeline chat rows, never a Crew row or restore chip.
    expect(screen.container.querySelector("[data-matter-crew-restore]")).toBeNull();
    expect(screen.container.querySelector('[data-matter-crew-parent="cloud"]')).toBeNull();

    // The header's … still reaches the Claude Cloud list; Aside lives in its own row.
    await crew.getByRole("button", { name: "More bot pages" }).click();
    await expect.element(page.getByRole("menuitem", { name: "Claude Cloud" })).toBeVisible();
    await expect.element(page.getByRole("menuitem", { name: "Aside" })).not.toBeInTheDocument();
  });

  it("nests Aside chats at work under its row, and never a cloud session", async () => {
    using _server = useServer(true, {
      extraAddons: ["claude-cloud", "aside"],
      cloudSessions: [cloudSession({ state: "needs_input", title: "Approve deploy" })],
      asideSessions: [asideSession({ activity: "running", title: "Live browser search" })],
    });
    await using screen = await render(
      <SidebarProvider>
        <MatterTimelineSidebar model={model()} />
      </SidebarProvider>,
    );
    const aside = page.getByRole("region", { name: "Aside" });
    await expect.element(aside.getByRole("link", { name: /Aside/ })).toBeVisible();
    await expect.element(aside.getByRole("link", { name: /Live browser search/ })).toBeVisible();
    expect(screen.container.querySelector('[data-matter-crew-parent="cloud"]')).toBeNull();
    expect(screen.container.querySelector("[data-matter-crew-minimized]")).toBeNull();
  });
});

describe("Sidebar titlebar", () => {
  // Web uses browser history ("/"); Electron uses hash history, whose home href ends in "#/".
  it.each(["/", "/#/", "/index.html#/"])(
    "hides the duplicate wordmark linked as %s",
    async (href) => {
      await using screen = await render(
        <div data-matter-sidebar-layout="timeline">
          <header>
            <a href={href} style={{ display: "flex" }}>
              Matter
            </a>
            <button type="button">Toggle</button>
          </header>
          <a href={href}>Elsewhere</a>
        </div>,
      );
      const [brand, elsewhere] = screen.container.querySelectorAll("a");
      expect(getComputedStyle(brand!).display).toBe("none");
      expect(brand!.getBoundingClientRect().width).toBe(0);
      expect(getComputedStyle(elsewhere!).display).not.toBe("none");
    },
  );
});
