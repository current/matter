import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type {
  MatterBotConnection,
  MatterBotConnectionsState,
} from "@t3tools/contracts/matterBotConnections";
import { describe, expect, it, vi } from "vite-plus/test";

import {
  botConnections,
  botGmail,
  filterServers,
  filterTools,
  serverAccess,
} from "./matterBotConnections";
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
    expect(serverAccess(after, after.connections[0]!)).toBe("unlisted");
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

  it("filters host bindings and keeps distinct sources for one address without borrowing other sessions", async () => {
    const send = vi.mocked(matterBotsRequest).mockReset();
    const host = {
      email: "work@example.com",
      source: "desktop",
      connector: "Claude Code",
      maxMode: "draft",
    };
    const session = { ...host, botId: owner.botId, source: "session", connector: "Codex · Worker" };
    const duplicate = { ...host, source: "mcp", connector: "gmail-work" };
    const state = {
      mcp: true,
      accounts: [
        { email: host.email, grants: [{ botId: owner.botId, mode: "send" }] },
        { email: "BOUND@example.com", botId: "other", connector: "Codex · Other", grants: [] },
      ],
    };
    const discovery = {
      incomplete: true,
      accounts: [
        { ...host, email: "bound@example.com" },
        { ...session, botId: "other", email: "hidden@example.com" },
        host,
        duplicate,
        session,
        { ...duplicate, email: "WORK@example.com" },
      ],
    };
    send.mockResolvedValueOnce(state).mockResolvedValueOnce(discovery);
    expect(await botGmail.discover(owner, false)).toEqual({
      choices: [host, session],
      incomplete: true,
      ambiguous: true,
      alreadyBound: true,
    });
    expect(send).toHaveBeenCalledTimes(2);
    expect(send).toHaveBeenLastCalledWith(
      owner.environmentId,
      expect.objectContaining({
        method: "POST",
        path: "/api/mattr/bot-gmail/discover",
        body: {},
      }),
    );
    send.mockResolvedValueOnce(state).mockResolvedValueOnce(discovery);
    expect((await botGmail.discover(owner, true)).choices).toEqual([host]);
  });

  it("binds only the confirmed source, starts Off and rejects another session or migrated grants", async () => {
    const send = vi.mocked(matterBotsRequest).mockReset();
    const candidate = {
      email: "work@example.com",
      source: "source-id",
      connector: "Codex · Worker",
      botId: owner.botId,
      maxMode: "send",
    } as const;
    const { source, ...account } = candidate;
    await expect(botGmail.connect(owner, { ...candidate, botId: "other" })).rejects.toMatchObject({
      _tag: "UnsupportedConnections",
    });
    expect(send).not.toHaveBeenCalled();
    send.mockResolvedValueOnce({ mcp: true, accounts: [{ ...account, grants: [] }] });
    expect(await botGmail.connect(owner, candidate)).toMatchObject([
      { email: account.email, mode: "off", sessionOnly: true },
    ]);
    expect(send).toHaveBeenCalledExactlyOnceWith(
      owner.environmentId,
      expect.objectContaining({
        method: "POST",
        path: "/api/mattr/bot-gmail/connect",
        body: { email: account.email, source },
      }),
    );
    send.mockResolvedValueOnce({
      mcp: true,
      accounts: [{ ...account, grants: [{ botId: "other", mode: "read" }] }],
    });
    await expect(botGmail.connect(owner, candidate)).rejects.toThrow(
      "Gmail connection not confirmed",
    );
    send.mockResolvedValueOnce({
      mcp: true,
      accounts: [{ ...account, connector: "gmail-work", grants: [] }],
    });
    await expect(botGmail.connect(owner, candidate)).rejects.toThrow(
      "Gmail connection not confirmed",
    );
  });

  it("does not report a clamped or inactive grant as an exact permission change", async () => {
    const send = vi.mocked(matterBotsRequest).mockReset();
    const email = "shared@example.com";
    const grants = [{ botId: owner.botId, mode: "send" }];
    send.mockResolvedValueOnce({
      mcp: true,
      accounts: [{ email, connector: "gmail", maxMode: "read", grants }],
    });
    await expect(botGmail.setAccess(owner, email, "read")).rejects.toThrow(
      "Gmail access not confirmed",
    );
    send.mockResolvedValueOnce({ mcp: true, accounts: [{ email, grants }] });
    await expect(botGmail.setAccess(owner, email, "off")).rejects.toThrow(
      "Gmail access not confirmed",
    );
    send.mockResolvedValueOnce({
      mcp: true,
      accounts: [{ email, connector: "gmail", grants: [{ botId: "other", mode: "send" }] }],
    });
    expect(await botGmail.setAccess(owner, email, "off")).toMatchObject([{ email, mode: "off" }]);
    expect(send).toHaveBeenLastCalledWith(owner.environmentId, {
      method: "POST",
      path: "/api/mattr/bot-gmail/access",
      body: { email, botId: owner.botId, mode: "off" },
    });
  });

  it("finds apps on short host lists and checks tools without adding an account", async () => {
    const send = vi.mocked(matterBotsRequest).mockReset();
    const workspace = { name: "team", summary: "Google Workspace", enabled: true };
    const list = { ...state, connections: [], servers: [workspace] };
    expect(filterServers(list, "Google Drive").other).toEqual([workspace]);
    expect(filterServers(list, "Google Drive").evidence.get("team")).toEqual({ kind: "workspace" });
    expect(filterServers(list, "Dropbox").other).toEqual([]);
    expect(send).not.toHaveBeenCalled();
    const preview = {
      botId: owner.botId,
      server: "team",
      tools: [{ name: "gdrive_search", readOnly: true }],
      listErrorKind: null,
      total: 1,
    };
    send.mockResolvedValueOnce(preview);
    expect(await botConnections.preview(owner, "team")).toEqual(preview);
    expect(send).toHaveBeenCalledExactlyOnceWith(owner.environmentId, {
      method: "POST",
      path: "/api/mattr/native-bots/worker/connections/team/preview",
      body: {},
      timeoutMs: 30_000,
    });
    send.mockResolvedValueOnce({ ...preview, botId: "other" });
    await expect(botConnections.preview(owner, "team")).rejects.toThrow();
    send.mockResolvedValueOnce({ ...preview, server: "other" });
    await expect(botConnections.preview(owner, "team")).rejects.toThrow();
    expect(list.connections).toEqual([]);
  });

  it("finds blocked tools by rule and title and keeps removed servers findable", () => {
    const blocked = {
      name: "drop_file",
      mode: "off",
      readOnly: false,
      title: "Remove Document",
    } as const;
    const missing = { ...connection, server: "files", tools: [...connection.tools, blocked] };
    const servers = Array.from({ length: 7 }, (_, index) => ({
      name: "server-" + index,
      enabled: true,
      summary: "hosted",
    }));
    const list = { ...state, servers, connections: [missing] };
    expect(filterServers(list, "FILES remove").attached).toEqual([missing]);
    expect(filterServers(list, "hosted server-3").other).toEqual([servers[3]]);
    expect(filterTools(missing.tools, "document drop", "off")).toEqual([blocked]);
    expect(filterTools(missing.tools, "document", "allow")).toEqual([]);
  });

  it("supports Google OAuth start/finish, HTTP API install, health checks, and host-managed connector rules", async () => {
    const send = vi.mocked(matterBotsRequest).mockReset();
    const base = "/api/mattr/native-bots/worker/connections";
    const googleServer = "Google/gmail/ada@example.com/sub-1";
    const apiServer = "API/api.example.com/0123456789abcdef";
    const baseState: MatterBotConnectionsState = {
      googleConfigured: true,
      hostManagedConnectors: true,
      perTool: true,
      servers: [],
      connections: [],
    };

    send.mockResolvedValueOnce({ url: "https://accounts.google.com/o/oauth2/v2/auth?state=s1" });
    expect(await botConnections.googleStart(owner, { service: "gmail", access: "write" })).toEqual({
      url: "https://accounts.google.com/o/oauth2/v2/auth?state=s1",
    });
    expect(send).toHaveBeenLastCalledWith(owner.environmentId, {
      method: "POST",
      path: `${base}/google/start`,
      body: { service: "gmail", access: "write" },
    });

    const googleConnection: MatterBotConnection = {
      server: googleServer,
      tools: [{ name: "gmail_search_messages", readOnly: true, mode: "allow" }],
      listError: null,
      updatedAt: "2026-12-20T00:00:00Z",
    };
    send.mockResolvedValueOnce({ connection: googleConnection });
    const withGoogle = await botConnections.googleFinish(owner, baseState, {
      state: "s1",
      code: "c1",
    });
    expect(withGoogle.connections).toEqual([googleConnection]);
    expect(withGoogle.servers).toContainEqual({
      name: googleServer,
      enabled: true,
      summary: googleServer,
    });
    expect(withGoogle.googleConfigured).toBe(true);
    expect(withGoogle.hostManagedConnectors).toBe(true);

    const apiConnection: MatterBotConnection = {
      server: apiServer,
      tools: [{ name: "graphql", readOnly: false, mode: "ask" }],
      listError: null,
      updatedAt: "2026-12-20T00:01:00Z",
    };
    send.mockResolvedValueOnce({ connection: apiConnection });
    const withApi = await botConnections.installApi(owner, withGoogle, {
      url: "https://api.example.com/graphql",
      format: "graphql",
      document: "type Query { hello: String }",
      auth: "bearer",
      credential: "tok_123",
    });
    expect(send).toHaveBeenLastCalledWith(
      owner.environmentId,
      expect.objectContaining({
        path: base + "/api/install",
        body: expect.objectContaining({
          format: "graphql",
          document: "type Query { hello: String }",
        }),
      }),
    );
    expect(withApi.connections).toHaveLength(2);

    send.mockResolvedValueOnce({ ready: true });
    expect(await botConnections.health(owner, googleServer)).toEqual({ ready: true });
    expect(send).toHaveBeenLastCalledWith(owner.environmentId, {
      method: "POST",
      path: `${base}/${encodeURIComponent(googleServer)}/health`,
      body: {},
      timeoutMs: 20_000,
    });

    const updatedApi: MatterBotConnection = {
      ...apiConnection,
      tools: [{ name: "graphql", readOnly: false, mode: "allow" }],
    };
    send.mockResolvedValueOnce({ connection: updatedApi });
    const ruled = await botConnections.change(owner, withApi, apiServer, {
      kind: "rule",
      tool: "graphql",
      mode: "allow",
    });
    expect(ruled.connections.find((item) => item.server === apiServer)?.tools[0]?.mode).toBe(
      "allow",
    );

    send.mockResolvedValueOnce({ ok: true });
    const removed = await botConnections.change(owner, ruled, googleServer, { kind: "detach" });
    expect(removed.connections.map((item) => item.server)).toEqual([apiServer]);
    expect(removed.servers.map((item) => item.name)).toEqual([apiServer]);
  });
});
