import "../../../index.css";
import { EnvironmentId, ThreadId, ProjectId } from "@t3tools/contracts/baseSchemas";
import type { MatterBotCardOf } from "@t3tools/contracts/matterBotCards";
import type { MatterBotConnection } from "@t3tools/contracts/matterBotConnections";
import type { MatterBotWithActivity } from "@t3tools/contracts/matterNativeBots";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import { expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";
import { render } from "../../../../test/render";
import { GoogleAccounts } from "./MatterBotConnectionSetup";
import { HostConnections } from "./MatterBotConnections";
import { matterBotConnectionsApi as api } from "./matterBotConnectionsApi";
import { Confirmation } from "./cards/ConfirmCard";

const host = { environmentId: EnvironmentId.make("host"), label: "Laptop" };
const bot: MatterBotWithActivity = {
  id: "source",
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

const calendar = "Google/calendar/ada@example.com/sub-1";
const gmail = "Google/gmail/ada@example.com/sub-1";
const server = "API/api.example.com/0123456789abcdef";
const connections: MatterBotConnection[] = [calendar, server, gmail].map((server) => ({
  server,
  tools: [],
  listError: "sign_in",
  listErrorKind: "sign_in",
  updatedAt: "2026-12-19T00:00:00Z",
}));
const state = {
  connections,
  servers: connections.map(({ server: name }) => ({ name, enabled: true, summary: name })),
  perTool: true,
  googleConfigured: true,
};
const config = { baseUrl: "", headers: {} };

it("opens fresh service-specific reconnect forms and retires old health results after reinstall", async () => {
  await page.viewport(1120, 860);
  using _state = vi.spyOn(api, "state").mockImplementation(async () => structuredClone(state));
  using _health = vi.spyOn(api, "health").mockResolvedValue({ ready: false });
  using _start = vi
    .spyOn(api, "googleStart")
    .mockResolvedValue({ url: "https://accounts.google.com/o/oauth2/v2/auth?state=abc" });
  using _open = vi.spyOn(window, "open").mockReturnValue(null);
  using install = vi
    .spyOn(api, "installApi")
    .mockResolvedValue({ connection: { ...connections[1]!, listError: null } });
  await using screen = await render(
    <HostConnections host={host} operate settings bot={bot} config={config} />,
  );
  const reconnect = (name: string) =>
    page.getByRole("button", { name: "Reconnect " + name, exact: true });
  const close = page.getByRole("button", { name: "Close" });
  const access = (name: string) => page.getByRole("radio", { name, exact: true });
  await reconnect("Google Calendar (ada@example.com)").click();
  expect(screen.container.querySelectorAll('button[aria-label^="Reconnect "]')).toHaveLength(3);
  await expect.element(page.getByRole("heading", { name: "Google Calendar" })).toBeVisible();
  await access("Read and write").click();
  await close.click();
  const url = page.getByLabelText("Endpoint URL");
  await reconnect("api.example.com").click();
  await url.fill("https://old.example.com");
  await close.click();
  await reconnect("Gmail (ada@example.com)").click();
  await expect.element(page.getByRole("heading", { name: "Gmail" })).toBeVisible();
  await expect.element(access("Read only")).toHaveAttribute("aria-checked", "true");
  await close.click();
  await page.getByRole("button", { name: "Check health for api.example.com" }).click();
  await expect.element(screen.getByText("Needs attention", { exact: true })).toBeVisible();
  await reconnect("api.example.com").click();
  await expect.element(url).toHaveValue("");
  await url.fill("https://api.example.com/graphql");
  await access("GraphQL").click();
  const document = "type Query { hello: String }";
  await page.getByLabelText("GraphQL schema (SDL or introspection JSON)").fill(document);
  await page.getByLabelText("Bearer token").fill("example");
  await page.getByRole("button", { name: "Install API connector" }).click();
  await expect
    .poll(() => install.mock.calls[0]?.[2])
    .toMatchObject({ format: "graphql", document });
  await expect
    .element(screen.getByText("Needs attention", { exact: true }))
    .not.toBeInTheDocument();
});

it("refreshes the selected Google service on browser return without accepting an unchanged grant", async () => {
  using read = vi.spyOn(api, "state").mockResolvedValue(state);
  using start = vi
    .spyOn(api, "googleStart")
    .mockResolvedValue({ url: "https://accounts.google.com/o/oauth2/v2/auth?state=abc" });
  using _open = vi.spyOn(window, "open").mockReturnValue(null);
  await using screen = await render(
    <HostConnections host={host} operate settings bot={bot} config={config}>
      <GoogleAccounts service="calendar" />
    </HostConnections>,
  );
  await screen.getByRole("button", { name: "Connect Google Calendar" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Add another account" }).click();
  expect(start).toHaveBeenCalledWith(config, bot.id, { service: "calendar", access: "read" });
  const waiting = page.getByRole("button", { name: "I finished signing in" });
  await expect.element(waiting).toBeVisible();
  const reads = read.mock.calls.length;
  window.dispatchEvent(new Event("focus"));
  await expect.poll(() => read.mock.calls.length).toBeGreaterThan(reads);
  await expect.element(waiting).toBeEnabled();
  read.mockResolvedValue({
    ...state,
    connections: [{ ...connections[0]!, updatedAt: "2026-12-20T00:00:00Z", listError: null }],
  });
  window.dispatchEvent(new Event("focus"));
  await expect.element(waiting).not.toBeInTheDocument();
  await page.getByRole("button", { name: "Close" }).click();
  await expect.element(screen.getByText("Google · Read only")).toBeVisible();
  await expect
    .element(screen.getByRole("button", { name: "Disconnect ada@example.com" }))
    .toBeVisible();
});

it("keeps operate-only devices out of setup and health checks", async () => {
  using _state = vi.spyOn(api, "state").mockResolvedValue(state);
  await using screen = await render(
    <HostConnections host={host} operate settings={false} bot={bot} config={config} />,
  );
  await expect.element(screen.getByText("api.example.com", { exact: true })).toBeVisible();
  await expect.element(screen.getByText(/can view connections/)).toBeVisible();
  expect(
    screen.container.querySelector(
      '[data-mbc-add],button[aria-label^="Reconnect "],button[aria-label^="Check health"]',
    ),
  ).toBeNull();
});

it("explains restricted credential requests and labels an authorized field even without preview rows", async () => {
  const card: MatterBotCardOf<"confirm"> = {
    id: "mbc_123456789012",
    botId: bot.id,
    threadId: "thread",
    runId: null,
    revision: 1,
    state: "open",
    title: null,
    result: null,
    origin: "chat",
    editedBy: "bot",
    createdAt: "",
    updatedAt: "",
    expiresAt: null,
    kind: "confirm",
    payload: {
      body: "Enter a value",
      secretAction: "save",
      tone: "default",
      confirmLabel: "Save token",
      cancelLabel: "Cancel",
    },
  };
  const view = (canManage: boolean) => (
    <Confirmation
      canManage={canManage}
      card={card}
      actions={["confirm", "cancel"]}
      act={async () => ({ kind: "failed" })}
      busy={null}
      botId={bot.id}
      environmentId={EnvironmentId.make("host")}
    />
  );
  await using screen = await render(view(false));
  await expect.element(screen.getByText(/permission to manage access/)).toBeVisible();
  expect(screen.container.textContent).not.toContain("Enter a value");
  expect(screen.container.querySelector("input")).toBeNull();
  await screen.rerender(view(true));
  const field = screen.getByLabelText("Credential", { exact: true });
  await expect.element(field).toHaveAttribute("type", "password");
  await field.fill("example");
  await expect.element(screen.getByRole("button", { name: "Save token" })).toBeEnabled();
});
