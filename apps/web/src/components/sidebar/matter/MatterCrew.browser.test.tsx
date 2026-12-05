import { render } from "../../../../test/render";
import {
  EnvironmentId,
  MATTER_ADDON_MANIFESTS,
  NO_BOT_PROVIDER_CAPABILITIES,
  ProjectId,
  ThreadId,
  type AddonEntry,
  type BotIdentity,
  type BotProviderDescriptor,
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

const addons = (grokEnabled: boolean): ReadonlyArray<AddonEntry> =>
  MATTER_ADDON_MANIFESTS.map((manifest) => {
    const enabled = manifest.id === "grok-bot" && grokEnabled;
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

function useServer(
  grokEnabled: boolean,
  options: { bots?: ReadonlyArray<BotIdentity>; pending?: ReadonlyArray<unknown> } = {},
) {
  const realFetch = globalThis.fetch;
  window.localStorage.clear();
  resetAddonStoreForTests();
  resetBotsStoreForTests();
  const fetchMock = vi.fn<typeof fetch>(async (input, init) => {
    const url = new URL(String(input));
    if (!url.pathname.startsWith("/api/mattr/")) return realFetch(input, init);
    switch (url.pathname) {
      case "/api/mattr/addons":
        return json({ addons: addons(grokEnabled) });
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
    },
  };
}

describe("Crew", () => {
  it("shows the Crew section with Bots once the Grok Bot add-on is on", async () => {
    using _server = useServer(true);
    await using _screen = await render(
      <SidebarProvider>
        <MatterTimelineSidebar model={model()} />
      </SidebarProvider>,
    );
    const crew = page.getByRole("region", { name: "Crew" });
    await expect.element(crew).toBeVisible();
    await expect
      .element(crew.getByRole("link", { name: /Scout/ }))
      .toHaveAttribute("href", "/bots/grok-bot/scout");
  });

  it("counts a Bot blocked on the user in Needs you", async () => {
    const waiting = { ...bot, remoteBotId: "ward", name: "Ward", status: "idle" as const };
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
        <MatterTimelineSidebar model={model()} />
      </SidebarProvider>,
    );
    await expect.element(page.getByRole("button", { name: "Needs you, 2 waiting" })).toBeVisible();
    await expect
      .element(page.getByRole("region", { name: "Crew" }).getByRole("link", { name: /Ward/ }))
      .toBeVisible();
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
