import "../../../index.css";
import { EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type {
  MatterBotConnection,
  MatterBotConnectionsState,
} from "@t3tools/contracts/matterBotConnections";
import type { MatterBotWithActivity } from "@t3tools/contracts/matterNativeBots";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import { MATTER_GOOGLE_GUIDE_URL } from "@t3tools/shared/matterLinks";
import { useState } from "react";
import { expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";
import { render } from "../../../../test/render";
import { BOT_MENU_SECTIONS, BotMoreMenu, type BotOptionsMenuProps } from "./chat/BotMoreMenu";
import { HostConnections } from "./MatterBotConnections";
import { MatterBotIntegrationsDialog } from "./MatterBotIntegrationsDialog";
import { matterBotConnectionsApi as api } from "./matterBotConnectionsApi";

const host = { environmentId: EnvironmentId.make("host"), label: "Laptop" };
const config = { baseUrl: "", headers: {} };
const bot: MatterBotWithActivity = {
  id: "scout",
  name: "Scout",
  handle: "scout",
  rolePrompt: "Watch this project",
  enabled: true,
  activity: "idle",
  mainThreadId: ThreadId.make("original"),
  providerInstanceId: ProviderInstanceId.make("local"),
  model: "local",
  options: [],
  projectId: ProjectId.make("local"),
  avatar: { kind: "mascot", shape: 2, color: "blue" },
  createdAt: "2026-01-01",
  createdBy: "user",
  archivedAt: null,
  usageCap: 5,
  grants: {
    email: true,
    delegate: true,
    browser: true,
    desktopApps: true,
    messageBots: true,
    createBots: true,
  },
};

const connectedGmail: MatterBotConnection = {
  server: "Google/gmail/ada@example.com/sub-1",
  tools: [{ name: "gmail_search", title: "Search mail", readOnly: true, mode: "allow" }],
  listError: null,
  updatedAt: "2026-12-20T00:00:00Z",
};

const connectedSlack: MatterBotConnection = {
  server: "MCP/slack",
  tools: [{ name: "slack_list_channels", title: "List channels", readOnly: true, mode: "allow" }],
  listError: null,
  updatedAt: "2026-12-20T00:00:00Z",
};

const baseState: MatterBotConnectionsState = {
  connections: [connectedGmail, connectedSlack],
  servers: [
    { name: connectedGmail.server, enabled: true, summary: "Gmail" },
    { name: connectedSlack.server, enabled: true, summary: "Slack" },
    { name: "custom-mcp", enabled: true, summary: "https://mcp.internal.example/sse" },
  ],
  perTool: true,
  googleConfigured: true,
  presetInstall: true,
};

it("opens the unified Integrations modal from Bot Options and from Connections", async () => {
  await page.viewport(1120, 860);
  using _state = vi.spyOn(api, "state").mockResolvedValue(baseState);

  function BotOptionsHarness() {
    const [open, setOpen] = useState(false);
    const options: BotOptionsMenuProps = {
      name: bot.name,
      meta: "@scout · Laptop",
      segments: ["computer", "activity", "library"],
      sections: BOT_MENU_SECTIONS,
      onSegment: () => {},
      onSection: () => {},
      onOpenIntegrations: () => setOpen(true),
      onOpenThread: null,
    };
    return (
      <>
        <BotMoreMenu {...options} />
        <MatterBotIntegrationsDialog
          open={open}
          onOpenChange={setOpen}
          config={config}
          bot={bot}
          host={host}
        />
      </>
    );
  }

  await using menuScreen = await render(<BotOptionsHarness />);
  await menuScreen.getByRole("button", { name: "More about this bot" }).click();
  const menuItems = [...document.querySelectorAll('[role="menuitem"]')].map((el) =>
    el.textContent?.trim(),
  );
  expect(menuItems.indexOf("Connections")).toBe(menuItems.indexOf("Settings") + 1);
  await page.getByRole("menuitem", { name: "Connections" }).click();
  await expect.element(page.getByRole("heading", { name: "Connections" })).toBeVisible();
  await page.getByRole("button", { name: "Close" }).click();
  await expect.element(page.getByRole("heading", { name: "Connections" })).not.toBeInTheDocument();

  await using connScreen = await render(
    <HostConnections host={host} operate settings bot={bot} config={config} />,
  );
  await connScreen.getByRole("button", { name: "Add connection" }).click();
  await expect.element(page.getByRole("heading", { name: "Connections" })).toBeVisible();
  await expect.element(page.getByRole("heading", { name: "Core apps" })).toBeVisible();
  await expect.element(page.getByRole("heading", { name: "Recommended" })).toBeVisible();
  await expect.element(page.getByRole("button", { name: "Manage Gmail" })).toBeVisible();
  await expect.element(page.getByRole("button", { name: "Manage Slack" })).toBeVisible();
});

it("filters by category pills and search, toggles custom server view, and 1-click connects a preset", async () => {
  await page.viewport(1120, 860);
  let currentState: MatterBotConnectionsState = {
    ...baseState,
    connections: [connectedGmail],
  };
  using _state = vi.spyOn(api, "state").mockImplementation(async () => currentState);
  using install = vi.spyOn(api, "installPreset").mockImplementation(async (_cfg, _id, input) => {
    const added: MatterBotConnection = {
      server: `MCP/${input.presetId}`,
      tools: [{ name: "query_docs", title: "Query docs", readOnly: true, mode: "allow" }],
      listError: null,
      updatedAt: "2026-12-21T00:00:00Z",
    };
    currentState = {
      ...currentState,
      connections: [...currentState.connections, added],
    };
    return { connection: added };
  });

  await using _screen = await render(
    <MatterBotIntegrationsDialog
      open
      onOpenChange={() => {}}
      config={config}
      bot={bot}
      host={host}
      canEdit
      canManageProviders
    />,
  );

  // Core apps & Recommended visible on All
  await expect.element(page.getByRole("heading", { name: "Core apps" })).toBeVisible();
  await expect.element(page.getByRole("heading", { name: "Recommended" })).toBeVisible();
  await expect.element(page.getByRole("button", { name: "Add Google Calendar" })).toBeVisible();
  await expect.element(page.getByRole("button", { name: "Add Notion" })).toBeVisible();
  await expect.element(page.getByRole("button", { name: "Add Stripe" })).toBeVisible();

  // Category pill filtering: All -> Productivity -> Developer
  const pill = (name: string) => page.getByRole("button", { name, exact: true });
  await expect.element(pill("All")).toHaveAttribute("aria-pressed", "true");
  await pill("Productivity").click();
  await expect.element(pill("Productivity")).toHaveAttribute("aria-pressed", "true");
  await expect.element(page.getByRole("button", { name: "Add Notion" })).toBeVisible();
  await expect.element(page.getByRole("button", { name: "Add Sentry" })).not.toBeInTheDocument();

  await pill("Developer").click();
  await expect.element(pill("Developer")).toHaveAttribute("aria-pressed", "true");
  await expect.element(page.getByRole("button", { name: "Add Sentry" })).toBeVisible();
  await expect.element(page.getByRole("button", { name: "Add Supabase" })).toBeVisible();

  // Live search filtering + 1-click Add on a zero-auth preset (Context7)
  await pill("All").click();
  const search = page.getByRole("searchbox", { name: "Search apps" });
  await search.fill("Context7");
  await expect.element(page.getByRole("button", { name: "Add Context7" })).toBeVisible();
  await page.getByRole("button", { name: "Add Context7" }).click();
  await expect.poll(() => install.mock.calls[0]?.[2]).toEqual({ presetId: "context7" });
  await expect.element(page.getByRole("button", { name: "Manage Context7" })).toBeVisible();

  // Clear search and test '+' custom server subview + Back button
  await search.fill("");
  await page.getByRole("button", { name: "Add custom server" }).click();
  await expect.element(page.getByRole("heading", { name: "Add custom server" })).toBeVisible();
  await expect.element(page.getByText("custom-mcp")).toBeVisible();
  await page.getByRole("button", { name: "Back to connections" }).click();
  await expect.element(page.getByRole("heading", { name: "Connections" })).toBeVisible();
});

it("leads to the guide instead of a sign-in when the computer has no Google key", async () => {
  await page.viewport(1120, 860);
  using _state = vi.spyOn(api, "state").mockResolvedValue({
    ...baseState,
    connections: [],
    googleConfigured: false,
  });
  using start = vi.spyOn(api, "googleStart");
  using install = vi.spyOn(api, "installPreset");

  await using _screen = await render(
    <MatterBotIntegrationsDialog
      open
      onOpenChange={() => {}}
      config={config}
      bot={bot}
      host={host}
      canEdit
      canManageProviders
    />,
  );

  await expect.element(page.getByRole("button", { name: "Add Linear" })).toBeVisible();
  // Nobody registered a client for Slack here, so its sign-in could only fail.
  await expect.element(page.getByRole("button", { name: "Add Slack" })).not.toBeInTheDocument();
  await page.getByRole("button", { name: "Set up Gmail" }).click();
  await expect
    .element(page.getByRole("link", { name: "Step-by-step guide" }))
    .toHaveAttribute("href", MATTER_GOOGLE_GUIDE_URL);
  expect(start).not.toHaveBeenCalled();
  expect(install).not.toHaveBeenCalled();
});

it("handles worst-case long emails and multi-account badges without overflow", async () => {
  await page.viewport(1120, 860);
  const longGmail1: MatterBotConnection = {
    server: "Google/gmail/bartholomew.fitzgerald@northwind-industries-holdings.example.com/sub-1",
    tools: [{ name: "gmail_search", title: "Search mail", readOnly: true, mode: "allow" }],
    listError: null,
    updatedAt: "2026-12-20T00:00:00Z",
  };
  const longGmail2: MatterBotConnection = {
    server: "Google/gmail/aleksandra.wisniewska-kowalczyk@northwind.example.com/sub-2",
    tools: [{ name: "gmail_search", title: "Search mail", readOnly: true, mode: "allow" }],
    listError: null,
    updatedAt: "2026-12-20T00:00:00Z",
  };
  using _state = vi.spyOn(api, "state").mockResolvedValue({
    ...baseState,
    connections: [longGmail1, longGmail2, connectedSlack],
  });

  await using _screen = await render(
    <MatterBotIntegrationsDialog
      open
      onOpenChange={() => {}}
      config={config}
      bot={bot}
      host={host}
      canEdit
      canManageProviders
    />,
  );

  await expect.element(page.getByText("Connected · 2")).toBeVisible();
  const popup = document.querySelector<HTMLElement>("[data-matter-integrations]");
  expect(popup).not.toBeNull();
  expect(popup!.scrollWidth).toBeLessThanOrEqual(popup!.clientWidth + 1);
  for (const row of document.querySelectorAll<HTMLElement>("[data-integration-id]")) {
    expect(row.scrollWidth).toBeLessThanOrEqual(row.clientWidth + 1);
  }
});
