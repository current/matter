import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type {
  MatterBotGmailDiscovery,
  MatterBotGmailState,
} from "@t3tools/contracts/matterBotGmail";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import { render } from "../../test/render";
import "../index.css";

const config = vi.hoisted(() => ({ baseUrl: "http://server.test", headers: {} }));

vi.mock(import("./matterApi"), async (original) => ({
  ...(await original()),
  useMatterApiConfig: () => config,
}));
vi.mock(import("../state/environments"), async (original) => ({
  ...(await original()),
  useEnvironment: ((id: EnvironmentId) => ({
    environmentId: id,
    label: "Studio",
    connection: { phase: "connected" },
  })) as never,
}));
vi.mock(import("../state/session"), async (original) => ({
  ...(await original()),
  useEnvironmentScope: () => true,
}));
vi.mock(import("../confirmDialog"), async (original) => ({
  ...(await original()),
  requestConfirmDialog: async () => true,
}));

import { MatterBotGmailSection } from "../components/bots/matter/MatterBotGmail";
import { BotGmailAddonSettings } from "./BotGmailAddonSettings";

const rex = {
  id: "bot-rex",
  name: "Rex",
  enabled: true,
  providerInstanceId: ProviderInstanceId.make("codex"),
  handle: "rex",
  archivedAt: null,
  createdAt: "2026-12-01T00:00:00.000Z",
};
const ivy = { ...rex, id: "bot-ivy", name: "Ivy", handle: "ivy" };
const email = "work@example.com";
const shared = { email, source: "server-1", connector: "Work Gmail", maxMode: "draft" } as const;
const session = {
  email,
  source: "session-2",
  connector: "Codex · Rex",
  maxMode: "read",
  botId: rex.id,
} as const;
const oldAccount = { email, grants: [{ botId: rex.id, mode: "send" }] } as const;
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const realFetch = globalThis.fetch;

function stubHost({
  accounts = [],
  discovery = { accounts: [shared, session], incomplete: false },
  legacy = false,
}: {
  accounts?: MatterBotGmailState["accounts"];
  discovery?: MatterBotGmailDiscovery | "unavailable";
  legacy?: boolean;
} = {}) {
  const fetchMock = vi.fn<typeof fetch>(async (input, init) => {
    const url = new URL(String(input));
    if (url.pathname === "/api/mattr/native-bots") return json({ bots: [rex, ivy] });
    if (!url.pathname.startsWith("/api/mattr/bot-gmail")) return realFetch(input, init);
    const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, string>) : {};
    switch (url.pathname) {
      case "/api/mattr/bot-gmail/discover":
        return discovery === "unavailable" ? json({ error: discovery }, 503) : json(discovery);
      case "/api/mattr/bot-gmail/connect": {
        const choice =
          discovery !== "unavailable" &&
          discovery.accounts.find(
            (item) => item.email === body.email && item.source === body.source,
          );
        if (!choice) return json({ error: "not_found" }, 404);
        const { source: _source, ...account } = choice;
        accounts = [
          ...accounts.filter((entry) => entry.email !== body.email),
          { ...account, grants: [] },
        ];
        break;
      }
      case "/api/mattr/bot-gmail/disconnect":
        accounts = accounts.filter((account) => account.email !== body.email);
        break;
      case "/api/mattr/bot-gmail/access":
        accounts = accounts.map((account) =>
          account.email !== body.email
            ? account
            : {
                ...account,
                grants: [
                  ...account.grants.filter((grant) => grant.botId !== body.botId),
                  ...(body.mode === "off"
                    ? []
                    : [{ botId: body.botId!, mode: body.mode as "read" | "draft" | "send" }]),
                ],
              },
        );
        break;
    }
    return json(legacy ? { accounts } : { mcp: true, accounts });
  });
  vi.stubGlobal("fetch", fetchMock);
  return {
    posts: (action: string) =>
      fetchMock.mock.calls
        .filter(([input]) => new URL(String(input)).pathname === `/api/mattr/bot-gmail/${action}`)
        .map(([, init]) => ({
          method: init?.method,
          body: JSON.parse(String(init?.body)) as unknown,
        })),
    [Symbol.dispose]: () => vi.unstubAllGlobals(),
  };
}

const openPicker = () => userEvent.click(page.getByRole("button", { name: "Find MCP accounts" }));
const connectShared = () =>
  page.getByRole("button", { name: "Connect work@example.com via Work Gmail" });
const connectSession = () =>
  page.getByRole("button", { name: "Connect work@example.com via Codex · Rex" });
const accessFor = (bot: typeof rex) =>
  page.getByRole("combobox", { name: `${bot.name}'s access to ${email}` });

describe("BotGmailAddonSettings", () => {
  it("discovers on demand and requires disconnect before switching sources for the same email", async () => {
    using host = stubHost();
    await using _screen = await render(<BotGmailAddonSettings canWrite />);
    await expect.element(page.getByText("No Gmail accounts connected.")).toBeVisible();
    expect(host.posts("discover")).toHaveLength(0);

    await openPicker();
    await expect.element(connectSession()).toBeVisible();
    expect(host.posts("discover")).toEqual([{ method: "POST", body: {} }]);
    await userEvent.click(connectShared());
    await expect.element(page.getByText("No bot has access yet.")).toBeVisible();
    await expect.element(connectSession()).not.toBeInTheDocument();
    expect(host.posts("connect")).toEqual([
      { method: "POST", body: { email, source: shared.source } },
    ]);

    await expect.element(accessFor(ivy)).toBeVisible();
    await userEvent.click(accessFor(rex));
    await expect.element(page.getByRole("option", { name: /^Draft/ })).toBeVisible();
    await expect.element(page.getByRole("option", { name: /^Send/ })).not.toBeInTheDocument();
    await userEvent.click(page.getByRole("option", { name: /^Draft/ }));
    await expect.element(page.getByText("1 bot has access.")).toBeVisible();
    expect(host.posts("access")).toEqual([
      { method: "POST", body: { email, botId: rex.id, mode: "draft" } },
    ]);

    await userEvent.click(page.getByRole("button", { name: "Disconnect work@example.com" }));
    await userEvent.click(connectSession());
    await expect.element(accessFor(rex)).toHaveTextContent("Off");
    await expect.element(accessFor(ivy)).not.toBeInTheDocument();
    expect(host.posts("disconnect")).toEqual([{ method: "POST", body: { email } }]);
    expect(host.posts("connect")[1]?.body).toEqual({ email, source: session.source });
    await userEvent.click(accessFor(rex));
    await expect.element(page.getByRole("option", { name: /^Read/ })).toBeVisible();
    await expect
      .element(page.getByRole("option", { name: /^(Draft|Send)/ }))
      .not.toBeInTheDocument();
    await userEvent.click(page.getByRole("option", { name: /^Read/ }));
    await expect.element(accessFor(rex)).toHaveTextContent("Read");
  });

  it("keeps old grants inactive and allows reconnect from partial discovery results", async () => {
    using host = stubHost({
      accounts: [oldAccount],
      discovery: { accounts: [{ ...shared, maxMode: "send" }], incomplete: true },
    });
    await using _screen = await render(<BotGmailAddonSettings canWrite />);
    await expect.element(page.getByText(/Inactive\. Reconnect/)).toBeVisible();
    await expect.element(page.getByRole("combobox")).not.toBeInTheDocument();
    await openPicker();
    await expect.element(page.getByText(/Some Gmail connectors couldn't be checked/)).toBeVisible();
    await expect.element(page.getByRole("button", { name: "Look again" })).toBeVisible();
    await userEvent.click(connectShared());
    await expect.element(accessFor(rex)).toHaveTextContent("Off");
    expect(host.posts("access")).toHaveLength(0);
    await userEvent.click(accessFor(rex));
    await userEvent.click(page.getByRole("option", { name: /^Send/ }));
    await expect.element(accessFor(rex)).toHaveTextContent("Send");
    await expect.element(accessFor(ivy)).toHaveTextContent("Off");
    expect(host.posts("access")[0]?.body).toEqual({ email, botId: rex.id, mode: "send" });
  });

  it("never offers discovery or grants on a host without MCP support", async () => {
    using host = stubHost({ legacy: true, accounts: [oldAccount] });
    await using _screen = await render(<BotGmailAddonSettings canWrite />);
    await expect.element(page.getByText(/Update Matter on this machine/)).toBeVisible();
    await userEvent.click(page.getByRole("button", { name: "Retry" }));
    await expect.element(page.getByRole("button", { name: "Retry" })).toBeEnabled();
    await expect
      .element(page.getByRole("button", { name: "Find MCP accounts" }))
      .not.toBeInTheDocument();
    await expect.element(page.getByRole("combobox")).not.toBeInTheDocument();
    expect(host.posts("discover")).toHaveLength(0);
  });

  it("offers a retry when the connector is unavailable", async () => {
    using _host = stubHost({ discovery: "unavailable" });
    await using _screen = await render(<BotGmailAddonSettings canWrite />);
    await openPicker();
    await expect.element(page.getByText(/Couldn't reach the Gmail connector/)).toBeVisible();
    await expect.element(page.getByRole("button", { name: "Look again" })).toBeVisible();
  });

  it("limits bot settings to this bot's connectors and their supported permissions", async () => {
    using host = stubHost({
      accounts: [
        { ...oldAccount, email: "inactive@example.com" },
        {
          ...session,
          email: "personal@example.com",
          botId: ivy.id,
          connector: "Claude Code · Ivy",
          grants: [],
        },
        { ...session, grants: [{ botId: rex.id, mode: "read" }] },
      ],
    });
    await using _screen = await render(
      <MatterBotGmailSection
        config={config}
        environmentId={EnvironmentId.make("host")}
        bot={rex}
      />,
    );
    await expect.element(accessFor(rex)).toHaveTextContent("Read");
    await expect.element(page.getByText("personal@example.com")).not.toBeInTheDocument();
    await expect.element(page.getByText(/Inactive\. Reconnect/)).toBeVisible();
    await expect
      .element(page.getByRole("combobox", { name: /inactive@example.com/ }))
      .not.toBeInTheDocument();
    await userEvent.click(accessFor(rex));
    await expect.element(page.getByRole("option", { name: /^Off/ })).toBeVisible();
    await expect
      .element(page.getByRole("option", { name: /^(Draft|Send)/ }))
      .not.toBeInTheDocument();
    await userEvent.click(page.getByRole("option", { name: /^Off/ }));
    await expect.element(accessFor(rex)).toHaveTextContent("Off");
    expect(host.posts("access")[0]?.body).toEqual({ email, botId: rex.id, mode: "off" });
  });
});
