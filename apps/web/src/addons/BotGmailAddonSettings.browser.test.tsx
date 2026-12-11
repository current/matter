import { render } from "../../test/render";
import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "../index.css";

const config = vi.hoisted(() => ({ baseUrl: "http://server.test", headers: {} }));

vi.mock(import("./matterApi"), async (original) => ({
  ...(await original()),
  useMatterApiConfig: () => config,
}));
vi.mock(import("../state/session"), async (original) => ({
  ...(await original()),
  useEnvironmentScope: () => true,
}));
vi.mock(import("../confirmDialog"), async (original) => ({
  ...(await original()),
  requestConfirmDialog: async () => true,
}));

import { BotGmailAddonSettings } from "./BotGmailAddonSettings";

type Grant = { botId: string; mode: "read" | "draft" | "send" };
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const realFetch = globalThis.fetch;

/** A fake host for the Gmail routes, in place of `fetch` until disposed. */
function stubHost({ discoverError = null }: { discoverError?: string | null } = {}) {
  let accounts: Array<{ email: string; grants: Grant[] }> = [];
  const fetchMock = vi.fn<typeof fetch>(async (input, init) => {
    const url = new URL(String(input));
    if (url.pathname === "/api/mattr/native-bots")
      return json({
        bots: [
          {
            id: "bot-rex",
            name: "Rex",
            handle: "rex",
            archivedAt: null,
            createdAt: "2026-12-01T00:00:00.000Z",
          },
        ],
      });
    if (!url.pathname.startsWith("/api/mattr/bot-gmail")) return realFetch(input, init);
    const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, string>) : {};
    switch (url.pathname) {
      case "/api/mattr/bot-gmail/discover":
        return discoverError
          ? json({ error: discoverError }, 503)
          : json({ emails: ["work@example.com", "home@example.com"] });
      case "/api/mattr/bot-gmail/connect":
        accounts = [...accounts, { email: body.email!, grants: [] }];
        break;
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
                    : [{ botId: body.botId!, mode: body.mode as Grant["mode"] }]),
                ],
              },
        );
        break;
    }
    return json({ accounts });
  });
  vi.stubGlobal("fetch", fetchMock);
  return {
    calls: (path: string) =>
      fetchMock.mock.calls.filter(([input]) => new URL(String(input)).pathname === path),
    [Symbol.dispose]: () => vi.unstubAllGlobals(),
  };
}

describe("BotGmailAddonSettings", () => {
  it("asks Aside only on Connect Gmail, then connects, grants and disconnects", async () => {
    using host = stubHost();
    const { calls } = host;
    await using _screen = await render(<BotGmailAddonSettings canWrite />);
    await expect.element(page.getByText("No Gmail accounts connected.")).toBeVisible();
    expect(calls("/api/mattr/bot-gmail/discover")).toHaveLength(0);

    await userEvent.click(page.getByRole("button", { name: "Connect Gmail…" }));
    await userEvent.click(page.getByRole("button", { name: "Connect work@example.com" }));
    await expect.element(page.getByText("No bot has access yet.")).toBeVisible();
    expect(JSON.parse(String(calls("/api/mattr/bot-gmail/connect")[0]![1]!.body))).toEqual({
      email: "work@example.com",
    });

    await userEvent.click(page.getByRole("combobox", { name: "Rex's access to work@example.com" }));
    await userEvent.click(page.getByRole("option", { name: /Draft/ }));
    await expect.element(page.getByText("1 bot has access.")).toBeVisible();
    expect(JSON.parse(String(calls("/api/mattr/bot-gmail/access")[0]![1]!.body))).toEqual({
      email: "work@example.com",
      botId: "bot-rex",
      mode: "draft",
    });

    await userEvent.click(page.getByRole("button", { name: "Disconnect work@example.com" }));
    await expect.element(page.getByText("No bot has access yet.")).not.toBeInTheDocument();
    expect(calls("/api/mattr/bot-gmail/disconnect")).toHaveLength(1);
  });

  it("says when Aside can't be reached", async () => {
    using _host = stubHost({ discoverError: "unavailable" });
    await using _screen = await render(<BotGmailAddonSettings canWrite />);
    await userEvent.click(page.getByRole("button", { name: "Connect Gmail…" }));
    await expect.element(page.getByText(/Couldn't reach Aside on this computer/)).toBeVisible();
    await expect.element(page.getByRole("button", { name: "Look again" })).toBeVisible();
  });
});
