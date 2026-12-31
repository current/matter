import type { McpServerConfig } from "@t3tools/contracts/agentTools";
import type { MatterBot } from "@t3tools/contracts/matterNativeBots";
import { hashToolInput } from "@t3tools/provider-core/server/McpProviderSessions";
import { resolveProjectSettings } from "@t3tools/shared/projectSettings";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import { McpClientOAuth } from "../../../mcp/McpClientOAuth.ts";
import { parseCredentialDestination } from "../../../mcp/mcpUpstreamDestination.ts";
import { ServerSettingsService } from "../../../serverSettings.ts";
import { MatterBotConnections } from "../connections/MatterBotConnections.ts";
import { toolModeFor } from "../connections/botConnectionPolicy.ts";
import { withConnectorSession } from "../connections/probeMcpTools.ts";
import type { GmailClient } from "./gmailConnector.ts";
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

export const make = Effect.gen(function* () {
  const settings = yield* ServerSettingsService;
  const connections = yield* MatterBotConnections;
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

  const list = Effect.fn("Gmail.sources")(function* (_target?: MatterBot) {
    const current = yield* settings.getSettings.pipe(Effect.mapError(unavailable));
    const sources: GmailSource[] = [];
    for (const [name, config] of Object.entries(current.mcpServers)) {
      if (config.enabled && gmailServer(name, config)) sources.push(configured(name, config));
    }
    return sources;
  });
  return { list };
});
export class GmailSources extends Context.Service<GmailSources, Effect.Success<typeof make>>()(
  "t3/matter/bots/gmail/gmailSources",
) {}
export const layer = Layer.effect(GmailSources, make);
