import type { MatterBot, McpServerConfig } from "@t3tools/contracts";
import { hashToolInput } from "@t3tools/provider-core/server/McpProviderSessions";
import { resolveProjectSettings } from "@t3tools/shared/projectSettings";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import { McpClientOAuth } from "../../../mcp/McpClientOAuth.ts";
import { parseCredentialDestination } from "../../../mcp/mcpUpstreamDestination.ts";
import { ProjectionStoreV2 } from "../../../orchestration-v2/ProjectionStore.ts";
import { ProviderSessionManagerV2 } from "../../../orchestration-v2/ProviderSessionManager.ts";
import { ServerSettingsService } from "../../../serverSettings.ts";
import { MatterBotStore } from "../MatterBotStore.ts";
import { MatterBotConnections } from "../connections/MatterBotConnections.ts";
import { botIdForThread, toolModeFor } from "../connections/botConnectionPolicy.ts";
import { callConnectorTool, listConnectorTools } from "../connections/probeMcpTools.ts";
import type { GmailMcpClient } from "./gmailConnector.ts";
import { MatterBotGmailError } from "./gmailTypes.ts";

interface ConnectorClient extends GmailMcpClient {
  readonly call: (
    tool: string,
    args: Record<string, unknown>,
    signal?: AbortSignal,
  ) => Promise<unknown>;
}
export function withSignal(client: ConnectorClient, signal: AbortSignal): GmailMcpClient {
  return {
    tools: client.tools,
    call: (name, args) => {
      signal.throwIfAborted();
      return client.call(name, args, signal);
    },
  };
}
export interface GmailSource {
  readonly source: string;
  readonly connector: string;
  readonly botId?: string;
  readonly open: (bot?: MatterBot) => Effect.Effect<ConnectorClient, MatterBotGmailError>;
}
const unavailable = () => new MatterBotGmailError({ reason: "unavailable" });
const denied = () => new MatterBotGmailError({ reason: "forbidden" });

// Discovery is explicit. Don't start unrelated stdio servers looking for a mail tool.
const gmailServer = (name: string, config: McpServerConfig) =>
  /(?:^|[-_. ])(?:gmail|google[-_. ]?workspace|workspace[-_. ]mcp)(?:$|[-_. ])/i.test(name) ||
  (config.transport.type === "http" &&
    config.transport.url.startsWith("https://gmailmcp.googleapis.com/"));

// ClaudeAdapterV2 reports {type:"object"} for every tool. Supply only known fields
// on Claude's Gmail server. Never infer a send schema or replace a real schema.
function claudeGmailTool(tool: GmailMcpClient["tools"][number]) {
  const schema = tool.inputSchema;
  if (
    !schema ||
    typeof schema !== "object" ||
    !("type" in schema) ||
    schema.type !== "object" ||
    Object.keys(schema).length !== 1
  )
    return tool;
  const text = { type: "string" };
  const properties =
    tool.name === "gmail_search_messages"
      ? { q: text, maxResults: { type: "number" }, pageToken: text }
      : tool.name === "gmail_read_thread"
        ? { threadId: text }
        : tool.name === "gmail_create_draft"
          ? { to: text, subject: text, body: text, threadId: text }
          : undefined;
  return properties ? { ...tool, inputSchema: { type: "object", properties } } : tool;
}

export const make = Effect.gen(function* () {
  const settings = yield* ServerSettingsService;
  const bots = yield* MatterBotStore;
  const connections = yield* MatterBotConnections;
  const projections = yield* ProjectionStoreV2;
  const sessions = yield* ProviderSessionManagerV2;
  const signIn = yield* Effect.serviceOption(McpClientOAuth);

  const configured = (name: string, config: McpServerConfig): GmailSource => {
    const source = hashToolInput({ name, transport: config.transport });
    return {
      source,
      connector: name,
      open: Effect.fn("Gmail.hostConnector")(function* (bot?: MatterBot) {
        const current = yield* settings.getSettings.pipe(Effect.mapError(unavailable));
        const scoped = bot ? resolveProjectSettings(current, bot.projectId).settings : current;
        const active = scoped.mcpServers[name];
        if (!active?.enabled || source !== hashToolInput({ name, transport: active.transport }))
          return yield* denied();
        const rule = bot
          ? (yield* connections.list(bot.id).pipe(Effect.mapError(unavailable))).find(
              (entry) => entry.server === name,
            )
          : undefined;
        let transport = active.transport;
        if (
          transport.type === "http" &&
          Option.isSome(signIn) &&
          parseCredentialDestination(transport.url) !== undefined &&
          !transport.headers.some((header) => header.name.toLowerCase() === "authorization")
        ) {
          const token = yield* signIn.value.accessToken({ name, transport });
          if (token)
            transport = {
              ...transport,
              headers: [
                ...transport.headers,
                { name: "Authorization", value: "Bearer " + token, sensitive: true },
              ],
            };
          else if (transport.oauth) return yield* new MatterBotGmailError({ reason: "sign_in" });
        }
        const tools = yield* Effect.tryPromise({
          try: (signal) => listConnectorTools(transport, signal),
          catch: unavailable,
        });
        const client: ConnectorClient = {
          tools,
          call: async (tool, args, signal) => {
            // Gmail grants don't override restrictions on an existing raw MCP connection.
            if (rule && toolModeFor(rule, tool) !== "allow") throw denied();
            return callConnectorTool(transport, tool, args, signal);
          },
        };
        return client;
      }),
    };
  };

  // A provider app belongs to this bot's own current thread. Never borrow a person's
  // other chats, revive a stopped agent, or switch the source when a login disappears.
  const provider = Effect.fn("Gmail.providerConnector")(function* (bot: MatterBot) {
    if (!bot.enabled || !bot.mainThreadId || botIdForThread(bot.mainThreadId, undefined) !== bot.id)
      return;
    const { thread, providerThreads } = yield* projections.getThreadRecords(bot.mainThreadId, [
      "providerThreads",
    ]);
    const active = providerThreads.find((t) => t.id === thread.activeProviderThreadId);
    if (
      !active?.providerSessionId ||
      active.appThreadId !== bot.mainThreadId ||
      active.providerInstanceId !== bot.providerInstanceId ||
      thread.providerInstanceId !== bot.providerInstanceId ||
      (bot.projectId !== null && thread.projectId !== bot.projectId)
    )
      return;
    const codex = active.driver === "codex";
    if (!codex && active.driver !== "claudeAgent") return;
    const session = Option.getOrUndefined(yield* sessions.get(active.providerSessionId));
    const apps = session?.mcpApps;
    if (!apps) return;
    const server = codex ? "codex_apps" : "claude.ai Gmail";
    const source = hashToolInput({ botId: bot.id, server, instance: active.providerInstanceId });
    return {
      source,
      connector: (codex ? "Codex" : "Claude Code") + " · " + bot.name,
      botId: bot.id,
      open: Effect.fn("Gmail.agentConnector")(function* (target?: MatterBot) {
        if (target && target.id !== bot.id) return yield* denied();
        const tools = yield* apps
          .listTools({ providerThread: active, server })
          .pipe(Effect.mapError(unavailable));
        const run = Effect.runPromiseWith(yield* Effect.context<never>());
        const client: ConnectorClient = {
          tools: codex ? tools : tools.map(claudeGmailTool),
          call: (tool, args, signal) =>
            run(
              apps.callTool({ providerThread: active, server, tool, arguments: args }),
              signal ? { signal } : undefined,
            ),
        };
        return client;
      }),
    } satisfies GmailSource;
  });

  const list = Effect.fn("Gmail.sources")(function* (target?: MatterBot) {
    const current = yield* settings.getSettings.pipe(Effect.mapError(unavailable));
    const sources: GmailSource[] = [];
    for (const [name, config] of Object.entries(current.mcpServers)) {
      if (config.enabled && gmailServer(name, config)) sources.push(configured(name, config));
    }
    const candidates = target ? [target] : yield* bots.list().pipe(Effect.mapError(unavailable));
    for (const bot of candidates) {
      const source = yield* provider(bot).pipe(Effect.orElseSucceed(() => undefined));
      if (source) sources.push(source);
    }
    return sources;
  });
  return { list };
});
export class GmailSources extends Context.Service<GmailSources, Effect.Success<typeof make>>()(
  "t3/matter/bots/gmail/gmailSources",
) {}
export const layer = Layer.effect(GmailSources, make);
