import {
  EnvironmentId,
  type MatterBotConnection,
  type MatterBotConnectionsState,
} from "@t3tools/contracts";
import { describe, expect, it, vi } from "vite-plus/test";

import { botConnections, botGmail, serverAccess } from "./matterBotConnections";
import { matterBotsRequest } from "./matterBots";

vi.mock("./matterBots", () => ({ matterBotsRequest: vi.fn() }));

const owner = { environmentId: EnvironmentId.make("paired"), botId: "worker" };
const connection: MatterBotConnection = {
  server: "issues",
  tools: [
    { name: "search", readOnly: true, mode: "allow" },
    { name: "delete", readOnly: false, mode: "off" },
  ],
  listError: null,
  updatedAt: "2026-12-11T00:00:00Z",
};
const state: MatterBotConnectionsState = {
  connections: [connection],
  servers: [{ name: "issues", enabled: true, summary: "" }],
  perTool: false,
};

describe("bot connections on a paired host", () => {
  it("keeps a server with an Off rule or pending sign-in out of whole-server sessions", () => {
    const failed = { ...connection, listErrorKind: "sign_in", listError: "sign_in" } as const;
    expect(serverAccess(state, connection)).toBe("blocked");
    expect(serverAccess(state, failed)).toBe("sign_in");
    expect(serverAccess({ ...state, perTool: true }, failed)).toBe("rules");
    expect(serverAccess({ ...state, servers: [] }, failed)).toBe("missing");
    expect(
      serverAccess(
        { ...state, servers: [{ name: "issues", enabled: false, summary: "" }] },
        failed,
      ),
    ).toBe("disabled");
  });

  it("reads only stored metadata and keeps the grant visible when an explicit attach cannot list tools", async () => {
    const send = vi.mocked(matterBotsRequest).mockReset();
    const path = "/api/mattr/native-bots/worker/connections";
    send.mockResolvedValueOnce({ ...state, connections: [] });
    const before = await botConnections.read(owner);
    expect(send).toHaveBeenCalledExactlyOnceWith(owner.environmentId, { method: "GET", path });
    const failed = { ...connection, tools: [], listError: "timeout", listErrorKind: "timeout" };
    send.mockResolvedValueOnce({ connection: failed });
    const after = await botConnections.change(owner, before, "issues", { kind: "attach" });
    expect(send).toHaveBeenLastCalledWith(
      owner.environmentId,
      expect.objectContaining({ method: "POST", path: path + "/issues", body: {} }),
    );
    expect(after.connections).toEqual([failed]);
    expect(serverAccess(after, after.connections[0]!)).toBe("whole");
  });

  it("sends only the changed rule and preserves the host’s other changes and pending sessions", async () => {
    const send = vi.mocked(matterBotsRequest).mockReset();
    const updated = {
      ...connection,
      tools: connection.tools.map((tool) => ({ ...tool, mode: "ask" })),
    };
    send.mockResolvedValueOnce({
      connection: updated,
      sessionOnOlderRules: true,
      serversOnOlderRules: ["issues"],
    });
    const next = await botConnections.change(owner, state, "issues", {
      kind: "rule",
      tool: "delete",
      mode: "ask",
    });
    expect(send).toHaveBeenCalledExactlyOnceWith(owner.environmentId, {
      method: "PATCH",
      path: "/api/mattr/native-bots/worker/connections/issues",
      body: { tools: { delete: "ask" } },
    });
    expect(next.connections).toEqual([updated]);
    expect(next.serversOnOlderRules).toEqual(["issues"]);
    expect(serverAccess(next, next.connections[0]!)).toBe("whole");

    send.mockResolvedValueOnce({
      ok: true,
      sessionOnOlderRules: true,
      serversOnOlderRules: ["issues"],
    });
    const detached = await botConnections.change(owner, next, "issues", { kind: "detach" });
    expect(detached.connections).toEqual([]);
    expect(detached.sessionOnOlderRules).toBe(true);
  });

  it("rejects old host data and replies for a different server instead of showing a confirmed grant", async () => {
    const send = vi.mocked(matterBotsRequest).mockReset();
    send
      .mockResolvedValueOnce({ bot: { id: owner.botId } })
      .mockResolvedValueOnce({ accounts: [] })
      .mockResolvedValueOnce({ connection: { ...connection, server: "another" } });
    await expect(botConnections.read(owner)).rejects.toMatchObject({
      _tag: "UnsupportedConnections",
    });
    await expect(botGmail.read(owner)).rejects.toMatchObject({ _tag: "UnsupportedConnections" });
    await expect(
      botConnections.change(owner, state, "issues", { kind: "refresh" }),
    ).rejects.toMatchObject({ _tag: "UnsupportedConnections" });
  });

  it("scopes accounts and grants to this bot without discovering or transferring other permissions", async () => {
    const send = vi.mocked(matterBotsRequest).mockReset();
    const grant = { botId: owner.botId, mode: "send" };
    const shared = {
      email: "shared@example.com",
      connector: "host",
      maxMode: "send",
      grants: [{ botId: "other", mode: "send" }],
    };
    send.mockResolvedValueOnce({
      mcp: true,
      accounts: [
        shared,
        { ...shared, email: "other@example.com", botId: "other" },
        {
          ...shared,
          email: "mine@example.com",
          botId: owner.botId,
          maxMode: "draft",
          grants: [grant],
        },
        { email: "old@example.com", grants: [grant] },
        { email: "limited@example.com", connector: "host", grants: [grant] },
      ],
    });
    const accounts = await botGmail.read(owner);
    expect(send).toHaveBeenCalledExactlyOnceWith(owner.environmentId, {
      method: "GET",
      path: "/api/mattr/bot-gmail",
    });
    expect(accounts).toMatchObject([
      { email: shared.email, mode: "off", modes: ["off", "read", "draft", "send"] },
      {
        email: "mine@example.com",
        mode: "draft",
        modes: ["off", "read", "draft"],
        sessionOnly: true,
      },
      { email: "old@example.com", mode: "off", modes: ["off"] },
      { email: "limited@example.com", mode: "read", modes: ["off", "read"] },
    ]);
    send.mockResolvedValueOnce({ mcp: true, accounts: [shared] });
    await expect(botGmail.setAccess(owner, shared.email, "send")).rejects.toThrow(
      "Gmail access not confirmed",
    );
    expect(send).toHaveBeenLastCalledWith(owner.environmentId, {
      method: "POST",
      path: "/api/mattr/bot-gmail/access",
      body: { email: shared.email, botId: owner.botId, mode: "send" },
    });
  });
});
