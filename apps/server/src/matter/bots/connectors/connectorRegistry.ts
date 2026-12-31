import { managedCapabilityDenial } from "@t3tools/contracts/managedPolicy";
import { MatterBotApiInstall } from "@t3tools/contracts/matterBotConnections";
import { parseBotPresetServer } from "@t3tools/contracts/matterBotMcpPresets";
import type { MatterBot } from "@t3tools/contracts/matterNativeBots";
import * as Schema from "effect/Schema";
import { vault } from "./connectorVault.ts";
import { apiPrefix, callApi } from "./httpApiConnector.ts";
import { resolveProjectSettings } from "@t3tools/shared/projectSettings";
import { hashToolInput } from "@t3tools/provider-core/server/McpProviderSessions";
import * as Effect from "effect/Effect";
import { ServerSecretStore } from "../../../auth/ServerSecretStore.ts";
import { ServerSettingsService } from "../../../serverSettings.ts";
import { McpClientOAuth } from "../../../mcp/McpClientOAuth.ts";
import { parseCredentialDestination } from "../../../mcp/mcpUpstreamDestination.ts";
import { presetTransport } from "../connections/presetServer.ts";
import { MatterBotConnections } from "../connections/MatterBotConnections.ts";
import { ConnectorFailure, isConnectorFailure } from "./connectorFailure.ts";
import {
  McpProbeError,
  isMcpProbeError,
  resolveTransport,
  withConnectorSession,
} from "../connections/probeMcpTools.ts";
import {
  type GoogleOptions,
  googleCall,
  googlePrefix,
  GoogleConnector,
} from "./googleOAuthConnector.ts";
import { catalog, scopeTool, type Entry } from "./lazyToolCatalog.ts";

import { MatterBotError } from "../MatterBotStore.ts";
const decodeInstall = Schema.decodeEffect(Schema.fromJsonString(MatterBotApiInstall));
export const unavailable = () => Effect.fail(new MatterBotError({ reason: "forbidden" }));
export const makeRegistry = Effect.gen(function* () {
  const connections = yield* MatterBotConnections;
  const settings = yield* ServerSettingsService;
  const oauth = yield* McpClientOAuth;
  const secrets = yield* vault;
  const secretStore = yield* ServerSecretStore;
  const google = yield* GoogleConnector;
  const environment = yield* Effect.context<Effect.Services<ReturnType<typeof resolveTransport>>>();
  return Effect.fn("BotConnectorRegistry.discover")(function* (bot: MatterBot) {
    const initial = yield* settings.getSettings;
    const servers = resolveProjectSettings(initial, bot.projectId).settings.mcpServers;
    const grants = yield* connections.list(bot.id);
    const entries = grants.flatMap((g) => {
      if (
        g.listError !== null ||
        (!g.server.startsWith(googlePrefix) &&
          !g.server.startsWith(apiPrefix) &&
          !parseBotPresetServer(g.server) &&
          !servers[g.server]?.enabled)
      )
        return [];
      return g.tools.filter((t) => t.mode !== "off").map((t) => scopeTool(g.server, t));
    });
    const binding = (entry: Entry) =>
      hashToolInput({
        server: entry.server,
        revision: grants.find((g) => g.server === entry.server)?.updatedAt,
        tool: entry.name,
        transport: servers[entry.server]?.transport,
        schema: entry.inputSchema,
      });
    const execute = Effect.fn("BotConnectorRegistry.execute")(function* (
      entry: Entry,
      args: Record<string, unknown>,
      options?: GoogleOptions,
    ) {
      const { server, name } = entry;
      const callFailure = (cause: unknown) => {
        if (isConnectorFailure(cause)) return cause;
        const probe = isMcpProbeError(cause) ? cause : undefined;
        return new ConnectorFailure({
          cause,
          message:
            probe?.message ??
            (cause instanceof Error && cause.name === "TimeoutError"
              ? "The connector timed out."
              : "The connector could not complete the request."),
          uncertain: !entry.readOnly && probe?.kind !== "sign_in",
        });
      };
      if (server.startsWith(googlePrefix)) {
        const token = yield* google.access(bot.id, server);
        return yield* Effect.tryPromise({
          try: () => googleCall(token, name, args, options),
          catch: callFailure,
        });
      }
      if (server.startsWith(apiPrefix)) {
        const raw = yield* secrets.read(secrets.file(bot.id, server));
        const install = yield* decodeInstall(raw);
        return yield* Effect.tryPromise({
          try: (signal) => callApi(install, name, args, signal),
          catch: callFailure,
        });
      }
      const preset = parseBotPresetServer(server);
      const config = servers[server];
      if (!preset && !config?.enabled) return yield* unavailable();
      let transport = preset
        ? yield* presetTransport(bot.id, preset, servers).pipe(
            Effect.provideService(McpClientOAuth, oauth),
            Effect.provideService(ServerSecretStore, secretStore),
            Effect.mapError(callFailure),
          )
        : yield* resolveTransport({ name: server, transport: config!.transport }).pipe(
            Effect.provide(environment),
            Effect.mapError(
              (cause) => new ConnectorFailure({ cause, message: cause.message, uncertain: false }),
            ),
          );
      if (
        !preset &&
        transport.type === "http" &&
        managedCapabilityDenial(settings.managedPolicy, "mcpGateway") === undefined &&
        parseCredentialDestination(transport.url)
      ) {
        const target = { name: server, transport };
        if (yield* oauth.holdsToken(target)) {
          const token = yield* oauth.accessToken(target).pipe(Effect.uninterruptible);
          if (!token)
            return yield* new ConnectorFailure({
              message: "Sign in to the connector again.",
              uncertain: false,
            });
          transport = {
            ...transport,
            headers: [
              ...transport.headers.filter((h) => h.name.toLowerCase() !== "authorization"),
              { name: "Authorization", value: "Bearer " + token, sensitive: true },
            ],
          };
        }
      }
      return yield* Effect.tryPromise({
        catch: callFailure,
        try: (signal) =>
          withConnectorSession(
            transport,
            async (session) => {
              const tool = (await session.listTools()).find((t) => t.name === name);
              if (
                !tool ||
                (entry.inputSchema &&
                  hashToolInput(tool.inputSchema) !== hashToolInput(entry.inputSchema))
              )
                throw new McpProbeError({
                  kind: "failed",
                  message: "The tool changed. Refresh the connection.",
                });
              return session.callTool(name, args);
            },
            signal,
          ),
      });
    });
    return { ...catalog(entries), entries, binding, execute };
  });
});
