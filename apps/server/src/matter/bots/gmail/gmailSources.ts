import * as FileSystem from "effect/FileSystem";
import * as HostProcess from "@t3tools/shared/HostProcess";
import { withClaudeMail } from "./claudeMail.ts";
import {
  ProviderInstanceId,
  resolveProjectProviderInstanceEnabled,
  type MatterBot,
  type McpServerConfig,
} from "@t3tools/contracts";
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
import { withConnectorSession } from "../connections/probeMcpTools.ts";
import type { GmailClient, GmailMcpClient } from "./gmailConnector.ts";
import { MatterBotGmailError } from "./gmailTypes.ts";

type UseClient = <A>(
  signal: AbortSignal,
  operation: (client: GmailClient) => Promise<A>,
) => Promise<A>;
export interface GmailSource {
  readonly source: string;
  readonly connector: string;
  readonly botId?: string;
  readonly open: (bot?: MatterBot) => Effect.Effect<UseClient, MatterBotGmailError>;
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
        const use: UseClient = async (signal, operation) => {
          const result = await withConnectorSession(
            transport,
            async (session) => {
              const tools = await session.listTools();
              // Keep application errors (especially uncertain sends) distinct from transport errors.
              return operation({
                tools,
                call: async (tool, args) => {
                  if (rule && toolModeFor(rule, tool) !== "allow") throw denied();
                  return session.callTool(tool, args);
                },
              }).then(
                (value) => ({ ok: true as const, value }),
                (error: unknown) => ({ ok: false as const, error }),
              );
            },
            signal,
          );
          if (!result.ok) throw result.error;
          return result.value;
        };
        return use;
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
        const run = Effect.runPromiseWith(yield* Effect.context<never>());
        const caller =
          (signal: AbortSignal, name: string, id?: string): GmailMcpClient["call"] =>
          (tool, args) => {
            signal.throwIfAborted();
            return run(
              apps.callTool({
                providerThread: active,
                server: name,
                tool,
                arguments: args,
                ...(id === undefined ? {} : { expectedClaudeGmailConnectorId: id }),
              }),
              { signal },
            );
          };
        if (!codex && apps.listClaudeGmailConnectors) {
          const connectors = yield* apps
            .listClaudeGmailConnectors({ providerThread: active })
            .pipe(Effect.mapError(unavailable));
          const use: UseClient = (signal, operation) =>
            operation({
              claude: connectors.map(({ id, server, tools }) => {
                const call = caller(signal, server, id);
                if (tools.includes("gmail_get_profile")) {
                  return {
                    id,
                    legacy: {
                      tools: tools.map((name) =>
                        claudeGmailTool({ name, inputSchema: { type: "object" } }),
                      ),
                      call,
                    },
                  };
                }
                return {
                  id,
                  draft: tools.includes("create_draft"),
                  send: tools.includes("send_message"),
                  call,
                };
              }),
            });
          return use;
        }
        const tools = yield* apps
          .listTools({ providerThread: active, server })
          .pipe(Effect.mapError(unavailable));
        const use: UseClient = (signal, operation) =>
          operation({
            tools: codex ? tools : tools.map(claudeGmailTool),
            call: caller(signal, server),
          });
        return use;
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
// Settings can also choose the signed-in desktop Claude Code profile for
// scheduled checks. Its grant never follows a bot's selected model or chat.
export const layer = Layer.effect(
  GmailSources,
  Effect.gen(function* () {
    const sources = yield* make;
    const fs = yield* FileSystem.FileSystem;
    const home = yield* HostProcess.HomeDirectory;
    const platform = yield* HostProcess.Platform;
    if (platform !== "darwin" && platform !== "linux") return sources;
    const candidates = [
      "/opt/homebrew/bin/claude",
      "/usr/local/bin/claude",
      home + "/.local/bin/claude",
    ];
    const binary = yield* Effect.findFirst(candidates, (path) =>
      fs.exists(path).pipe(Effect.orElseSucceed(() => false)),
    );
    if (Option.isNone(binary)) return sources;
    const settings = yield* ServerSettingsService;
    const enabled = Effect.fn("Gmail.claudeEnabled")(function* (bot?: MatterBot) {
      const current = yield* settings.getSettings.pipe(Effect.mapError(unavailable));
      return resolveProjectProviderInstanceEnabled(
        current,
        bot?.projectId ?? null,
        ProviderInstanceId.make("claudeAgent"),
      );
    });
    const desktop: GmailSource = {
      connector: "Claude Code",
      source: hashToolInput({ profile: "claude-code-user", home, binary: binary.value }),
      open: Effect.fn("Gmail.claudeCode")(function* (bot?: MatterBot) {
        if (!(yield* enabled(bot))) return yield* denied();
        const use: UseClient = (signal, operation) =>
          withClaudeMail(binary.value, home, signal, operation);
        return use;
      }),
    };
    return {
      list: Effect.fn("Gmail.allSources")(function* (target?: MatterBot) {
        const entries = yield* sources.list(target);
        return (yield* enabled(target)) ? [...entries, desktop] : entries;
      }),
    };
  }),
);
