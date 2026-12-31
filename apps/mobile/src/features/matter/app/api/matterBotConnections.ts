import { botAppMatcher, type BotAppMatch } from "@t3tools/client-runtime/matter/bot-app-search";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import {
  isHostManagedBotConnection,
  MatterBotConnectionHealth,
  MatterBotConnectionSaved,
  MatterBotConnectionsState,
  MatterBotConnectionPreview,
  MatterBotGoogleStartResult,
  type MatterBotApiInstall,
  type MatterBotConnection,
  type MatterBotConnectionTool,
  type MatterBotGoogleCallback,
  type MatterBotGoogleGrant,
  type MatterBotToolMode,
} from "@t3tools/contracts/matterBotConnections";
import {
  type MatterBotGmailAccess,
  MatterBotGmailConnect,
  MatterBotGmailDiscovery,
  MatterBotGmailState,
} from "@t3tools/contracts/matterBotGmail";
import type { MatterBotPresetInstall } from "@t3tools/contracts/matterBotMcpPresets";
import { isValidBotConnectionServer } from "@t3tools/shared/matterBotConnections";
import * as Schema from "effect/Schema";

import { matterBotsRequest } from "./matterBots";

export type ConnectionOwner = { readonly environmentId: EnvironmentId; readonly botId: string };
export type ConnectionChange =
  | { readonly kind: "attach" | "refresh" | "detach" }
  | { readonly kind: "rule"; readonly tool: string; readonly mode: MatterBotToolMode };

const isPreview = Schema.is(MatterBotConnectionPreview);
const isState = Schema.is(MatterBotConnectionsState);
const isSaved = Schema.is(MatterBotConnectionSaved);
const isGoogleStart = Schema.is(MatterBotGoogleStartResult);
const isHealth = Schema.is(MatterBotConnectionHealth);
const isRemoved = Schema.is(
  Schema.Struct({
    ok: Schema.Literal(true),
    sessionOnOlderRules: MatterBotConnectionsState.fields.sessionOnOlderRules,
    serversOnOlderRules: MatterBotConnectionsState.fields.serversOnOlderRules,
  }),
);
const isGmail = Schema.is(MatterBotGmailState);
const isDiscovery = Schema.is(MatterBotGmailDiscovery);
const isConnect = Schema.is(MatterBotGmailConnect);
const path = (owner: ConnectionOwner) =>
  `/api/mattr/native-bots/${encodeURIComponent(owner.botId)}/connections`;
const gmailPath = "/api/mattr/bot-gmail";

// An unrecognized GET may return the host's web shell or an older bot record.
class UnsupportedConnections extends Schema.TaggedError<
  UnsupportedConnections,
  { readonly brand: unique symbol }
>()("UnsupportedConnections", {}) {}
export const isUnsupportedConnections = Schema.is(UnsupportedConnections);

export function serverAccess(state: MatterBotConnectionsState, connection: MatterBotConnection) {
  const server = state.servers.find((item) => item.name === connection.server);
  if (!server) return "missing";
  if (!server.enabled) return "disabled";
  if (!state.perTool && connection.listErrorKind === "sign_in") return "sign_in";
  if (connection.listError !== null && connection.tools.length === 0) return "unlisted";
  if (state.perTool) return "rules";
  return connection.tools.some((tool) => tool.mode === "off") ? "blocked" : "whole";
}

function matchesQuery(query: string) {
  const terms = query.toLowerCase().split(/\s+/).filter(Boolean);
  return (value: string) => {
    const text = value.toLowerCase();
    return terms.every((term) => text.includes(term));
  };
}

const toolText = (tool: MatterBotConnectionTool) => `${tool.name} ${tool.title ?? ""}`;

export function filterServers(state: MatterBotConnectionsState, query: string) {
  const servers = new Map(state.servers.map((server) => [server.name, server]));
  const connected = new Set(state.connections.map((item) => item.server));
  const available = state.servers.filter((server) => !connected.has(server.name));
  const searchable = state.connections.length + available.length > 0;
  const evidence = new Map<string, BotAppMatch>();
  if (!query.trim()) return { searchable, attached: state.connections, other: available, evidence };
  const match = botAppMatcher(query);
  const attached = state.connections.filter((item) => {
    const result = match(
      servers.get(item.server) ?? { name: item.server, summary: "" },
      item.tools,
    );
    if (result) evidence.set(item.server, result);
    return !!result;
  });
  const other = available.filter((server) => {
    const result = match(server);
    if (result) evidence.set(server.name, result);
    return !!result;
  });
  return { searchable, attached, other, evidence };
}

export function filterTools(
  tools: readonly MatterBotConnectionTool[],
  query: string,
  filter: MatterBotToolMode | "all",
) {
  const matches = matchesQuery(query);
  return tools.filter(
    (tool) => (filter === "all" || filter === tool.mode) && matches(toolText(tool)),
  );
}

function withConnections(
  state: MatterBotConnectionsState,
  connections: readonly MatterBotConnection[],
  reply: Pick<MatterBotConnectionSaved, "sessionOnOlderRules" | "serversOnOlderRules">,
  addedServer?: string,
): MatterBotConnectionsState {
  const servers =
    addedServer && !state.servers.some((entry) => entry.name === addedServer)
      ? [...state.servers, { name: addedServer, enabled: true, summary: addedServer }].sort(
          (a, b) => a.name.localeCompare(b.name),
        )
      : state.servers.filter(
          (entry) =>
            !isHostManagedBotConnection(entry.name) ||
            connections.some((connection) => connection.server === entry.name),
        );
  return {
    ...(state.presetInstall === undefined ? {} : { presetInstall: state.presetInstall }),
    ...(state.googleConfigured === undefined ? {} : { googleConfigured: state.googleConfigured }),
    ...(state.clientPresets === undefined ? {} : { clientPresets: state.clientPresets }),
    ...(state.hostManagedConnectors === undefined
      ? {}
      : { hostManagedConnectors: state.hostManagedConnectors }),
    servers,
    perTool: state.perTool,
    ...(state.canPreviewTools === undefined ? {} : { canPreviewTools: state.canPreviewTools }),
    unlistedToolsAsk: state.unlistedToolsAsk === true,
    connections,
    sessionOnOlderRules: reply.sessionOnOlderRules === true,
    ...(reply.serversOnOlderRules ? { serversOnOlderRules: reply.serversOnOlderRules } : {}),
  };
}

export const botConnections = {
  async read(owner: ConnectionOwner) {
    const reply = await matterBotsRequest<unknown>(owner.environmentId, {
      method: "GET",
      path: path(owner),
    });
    if (!isState(reply)) throw new UnsupportedConnections();
    return reply;
  },

  async preview(owner: ConnectionOwner, server: string, signal?: AbortSignal) {
    if (!isValidBotConnectionServer(server)) throw new UnsupportedConnections();
    const reply = await matterBotsRequest<unknown>(owner.environmentId, {
      method: "POST",
      path: `${path(owner)}/${encodeURIComponent(server)}/preview`,
      body: {},
      timeoutMs: 30_000,
      ...(signal ? { signal } : {}),
    });
    if (!isPreview(reply) || reply.botId !== owner.botId || reply.server !== server)
      throw new UnsupportedConnections();
    return reply;
  },

  async health(owner: ConnectionOwner, server: string) {
    if (!isValidBotConnectionServer(server)) throw new UnsupportedConnections();
    const reply = await matterBotsRequest<unknown>(owner.environmentId, {
      method: "POST",
      path: `${path(owner)}/${encodeURIComponent(server)}/health`,
      body: {},
      timeoutMs: 20_000,
    });
    if (!isHealth(reply)) throw new UnsupportedConnections();
    return reply;
  },

  async googleStart(owner: ConnectionOwner, grant: MatterBotGoogleGrant) {
    const reply = await matterBotsRequest<unknown>(owner.environmentId, {
      method: "POST",
      path: `${path(owner)}/google/start`,
      body: grant,
    });
    if (!isGoogleStart(reply)) throw new UnsupportedConnections();
    return reply;
  },

  async finishGoogleGrant(owner: ConnectionOwner, callback: MatterBotGoogleCallback) {
    const reply = await matterBotsRequest<unknown>(owner.environmentId, {
      method: "POST",
      path: `${path(owner)}/google/finish`,
      body: callback,
      timeoutMs: 30_000,
    });
    if (!isSaved(reply)) throw new UnsupportedConnections();
    return reply;
  },
  async googleFinish(
    owner: ConnectionOwner,
    state: MatterBotConnectionsState,
    callback: MatterBotGoogleCallback,
  ): Promise<MatterBotConnectionsState> {
    const reply = await botConnections.finishGoogleGrant(owner, callback);
    const rest = state.connections.filter((item) => item.server !== reply.connection.server);
    return withConnections(
      state,
      [...rest, reply.connection].sort((a, b) => a.server.localeCompare(b.server)),
      reply,
      reply.connection.server,
    );
  },

  installPreset(owner: ConnectionOwner, input: MatterBotPresetInstall) {
    return matterBotsRequest<unknown>(owner.environmentId, {
      method: "POST",
      path: path(owner) + "/preset/install",
      body: input,
      timeoutMs: 60_000,
    });
  },
  async installApi(
    owner: ConnectionOwner,
    state: MatterBotConnectionsState,
    input: MatterBotApiInstall,
  ): Promise<MatterBotConnectionsState> {
    const reply = await matterBotsRequest<unknown>(owner.environmentId, {
      method: "POST",
      path: `${path(owner)}/api/install`,
      body: input,
      timeoutMs: 30_000,
    });
    if (!isSaved(reply)) throw new UnsupportedConnections();
    const rest = state.connections.filter((item) => item.server !== reply.connection.server);
    return withConnections(
      state,
      [...rest, reply.connection].sort((a, b) => a.server.localeCompare(b.server)),
      reply,
      reply.connection.server,
    );
  },

  async change(
    owner: ConnectionOwner,
    state: MatterBotConnectionsState,
    server: string,
    change: ConnectionChange,
  ): Promise<MatterBotConnectionsState> {
    if (!isValidBotConnectionServer(server)) throw new UnsupportedConnections();
    const target = `${path(owner)}/${encodeURIComponent(server)}`;
    const rest = state.connections.filter((item) => item.server !== server);
    if (change.kind === "detach") {
      const reply = await matterBotsRequest<unknown>(owner.environmentId, {
        method: "DELETE",
        path: target,
      });
      if (!isRemoved(reply)) throw new UnsupportedConnections();
      return withConnections(state, rest, reply);
    }
    const reply = await matterBotsRequest<unknown>(
      owner.environmentId,
      change.kind === "rule"
        ? {
            method: "PATCH",
            path: target,
            body: { tools: { [change.tool]: change.mode } },
          }
        : {
            method: "POST",
            path: change.kind === "refresh" ? target + "/refresh" : target,
            body: {},
            // The host allows 20 seconds for the server to list its tools.
            timeoutMs: 30_000,
          },
    );
    if (!isSaved(reply) || reply.connection.server !== server) throw new UnsupportedConnections();
    if (
      change.kind === "rule" &&
      !reply.connection.tools.some((tool) => tool.name === change.tool && tool.mode === change.mode)
    ) {
      throw new Error("Tool rule not confirmed");
    }
    return withConnections(
      state,
      [...rest, reply.connection].sort((a, b) => a.server.localeCompare(b.server)),
      reply,
    );
  },
};

export type GmailMode = MatterBotGmailAccess["mode"];
const levels: readonly GmailMode[] = ["off", "read", "draft", "send"];

function gmailState(reply: unknown) {
  if (!isGmail(reply)) throw new UnsupportedConnections();
  const addresses = new Set(reply.accounts.map((account) => account.email.toLowerCase()));
  if (addresses.size !== reply.accounts.length) throw new UnsupportedConnections();
  return reply;
}

function accountsForBot(reply: MatterBotGmailState, botId: string) {
  return reply.accounts
    .filter((account) => account.botId === undefined || account.botId === botId)
    .map((account) => {
      const max: GmailMode = account.connector ? (account.maxMode ?? "read") : "off";
      const modes = levels.slice(0, levels.indexOf(max) + 1);
      const granted = account.grants.find((grant) => grant.botId === botId)?.mode ?? "off";
      return {
        email: account.email,
        connector: account.connector,
        sessionOnly: account.botId !== undefined,
        maxMode: max,
        modes,
        mode: modes.includes(granted) ? granted : max,
      };
    });
}

async function readGmail(owner: ConnectionOwner) {
  return gmailState(
    await matterBotsRequest<unknown>(owner.environmentId, {
      method: "GET",
      path: gmailPath,
    }),
  );
}

type GmailCandidate = MatterBotGmailDiscovery["accounts"][number];

function gmailChoices(
  state: MatterBotGmailState,
  result: MatterBotGmailDiscovery,
  botId: string | null,
) {
  // Even a session hidden from this bot owns its address across the whole host.
  const bound = new Set(
    state.accounts
      .filter((account) => account.connector)
      .map((account) => account.email.toLowerCase()),
  );
  const seen = new Map<string, GmailCandidate | null>();
  let alreadyBound = false;
  let ambiguous = false;
  for (const account of result.accounts) {
    if (account.botId !== undefined && account.botId !== botId) continue;
    const email = account.email.toLowerCase();
    if (bound.has(email)) {
      alreadyBound = true;
      continue;
    }
    const key = JSON.stringify([email, account.source]);
    if (seen.has(key)) {
      ambiguous = true;
      seen.set(key, null);
    } else {
      seen.set(key, account);
    }
  }
  return {
    choices: [...seen.values()].filter((account) => account !== null),
    alreadyBound,
    ambiguous,
    incomplete: result.incomplete,
  };
}

export const botGmail = {
  async read(owner: ConnectionOwner) {
    return accountsForBot(await readGmail(owner), owner.botId);
  },

  async discover(owner: ConnectionOwner, paused: boolean) {
    // Recheck bindings on an explicit search, including accounts owned by other bots.
    const [state, result] = await Promise.all([
      readGmail(owner),
      matterBotsRequest<unknown>(owner.environmentId, {
        method: "POST",
        path: gmailPath + "/discover",
        body: {},
        // The host checks four sources at a time, allowing 25 seconds per batch.
        timeoutMs: 90_000,
      }),
    ]);
    if (!isDiscovery(result)) throw new UnsupportedConnections();
    return gmailChoices(state, result, paused ? null : owner.botId);
  },

  async connect(owner: ConnectionOwner, candidate: GmailCandidate) {
    const { email, source, connector, botId } = candidate;
    const body = { email, source };
    if (!isConnect(body) || !connector || (botId !== undefined && botId !== owner.botId))
      throw new UnsupportedConnections();
    const state = gmailState(
      await matterBotsRequest<unknown>(owner.environmentId, {
        method: "POST",
        path: gmailPath + "/connect",
        body,
        timeoutMs: 35_000,
      }),
    );
    const account = state.accounts.find((item) => item.email.toLowerCase() === email.toLowerCase());
    if (
      !account ||
      account.connector !== connector ||
      account.botId !== botId ||
      account.grants.length > 0
    )
      throw new Error("Gmail connection not confirmed");
    return accountsForBot(state, owner.botId);
  },

  async setAccess(owner: ConnectionOwner, email: string, mode: GmailMode) {
    const reply = await matterBotsRequest<unknown>(owner.environmentId, {
      method: "POST",
      path: gmailPath + "/access",
      body: { email, botId: owner.botId, mode } satisfies MatterBotGmailAccess,
    });
    const state = gmailState(reply);
    const accounts = accountsForBot(state, owner.botId);
    const stored = state.accounts.find((item) => item.email.toLowerCase() === email.toLowerCase());
    const grant = stored?.grants.find((item) => item.botId === owner.botId);
    if (
      (grant?.mode ?? "off") !== mode ||
      !accounts.some(
        (account) => account.email === stored?.email && account.connector && account.mode === mode,
      )
    ) {
      throw new Error("Gmail access not confirmed");
    }
    return accounts;
  },
};
