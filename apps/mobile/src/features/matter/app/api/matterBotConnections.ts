import {
  type EnvironmentId,
  type MatterBotConnection,
  MatterBotConnectionSaved,
  MatterBotConnectionsState,
  type MatterBotGmailAccess,
  MatterBotGmailState,
  McpServerName,
  type MatterBotToolMode,
} from "@t3tools/contracts";
import * as Schema from "effect/Schema";

import { matterBotsRequest } from "./matterBots";

export type ConnectionOwner = { readonly environmentId: EnvironmentId; readonly botId: string };
export type ConnectionChange =
  | { readonly kind: "attach" | "refresh" | "detach" }
  | { readonly kind: "rule"; readonly tool: string; readonly mode: MatterBotToolMode };

const isServerName = Schema.is(McpServerName);
const isState = Schema.is(MatterBotConnectionsState);
const isSaved = Schema.is(MatterBotConnectionSaved);
const isRemoved = Schema.is(
  Schema.Struct({
    ok: Schema.Literal(true),
    sessionOnOlderRules: MatterBotConnectionsState.fields.sessionOnOlderRules,
    serversOnOlderRules: MatterBotConnectionsState.fields.serversOnOlderRules,
  }),
);
const isGmail = Schema.is(MatterBotGmailState);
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
  if (state.perTool) return "rules";
  if (connection.listErrorKind === "sign_in") return "sign_in";
  return connection.tools.some((tool) => tool.mode === "off") ? "blocked" : "whole";
}

function withConnections(
  state: MatterBotConnectionsState,
  connections: readonly MatterBotConnection[],
  reply: Pick<MatterBotConnectionSaved, "sessionOnOlderRules" | "serversOnOlderRules">,
): MatterBotConnectionsState {
  return {
    servers: state.servers,
    perTool: state.perTool,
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

  async change(
    owner: ConnectionOwner,
    state: MatterBotConnectionsState,
    server: string,
    change: ConnectionChange,
  ): Promise<MatterBotConnectionsState> {
    if (!isServerName(server)) throw new UnsupportedConnections();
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

function accountsForBot(reply: unknown, botId: string) {
  if (!isGmail(reply)) throw new UnsupportedConnections();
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
        modes,
        mode: modes.includes(granted) ? granted : max,
      };
    });
}

export const botGmail = {
  async read(owner: ConnectionOwner) {
    const reply = await matterBotsRequest<unknown>(owner.environmentId, {
      method: "GET",
      path: gmailPath,
    });
    return accountsForBot(reply, owner.botId);
  },

  async setAccess(owner: ConnectionOwner, email: string, mode: GmailMode) {
    const reply = await matterBotsRequest<unknown>(owner.environmentId, {
      method: "POST",
      path: gmailPath + "/access",
      body: { email, botId: owner.botId, mode } satisfies MatterBotGmailAccess,
    });
    const accounts = accountsForBot(reply, owner.botId);
    if (!accounts.some((account) => account.email === email && account.mode === mode)) {
      throw new Error("Gmail access not confirmed");
    }
    return accounts;
  },
};
