import type { McpHttpTransport, McpServers } from "@t3tools/contracts/agentTools";
import type { MatterBotMcpPreset } from "@t3tools/contracts/matterBotMcpPresets";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { McpClientOAuth } from "../../../mcp/McpClientOAuth.ts";
import { MatterBotError } from "../MatterBotStore.ts";
import { vault } from "../connectors/connectorVault.ts";
import { McpProbeError } from "./probeMcpTools.ts";

const decodeToken = Schema.decodeEffect(Schema.fromJsonString(Schema.String));

// The OAuth store keys grants by server name and URL. Never share a bot's grant with
// another bot or with ordinary provider sessions on the same project.
export function presetServer(botId: string, preset: MatterBotMcpPreset, servers: McpServers) {
  const configured = Object.values(servers).find(
    ({ enabled, transport }) =>
      enabled && transport.type === "http" && transport.url === preset.url && transport.oauth,
  )?.transport;
  const oauth = configured?.type === "http" ? configured.oauth : undefined;
  const transport: McpHttpTransport = {
    type: "http",
    url: preset.url,
    headers: [],
    ...(oauth && preset.auth === "oauth" ? { oauth } : {}),
  };
  return { name: `bot/${botId}/${preset.id}`, transport };
}

export const presetTransport = Effect.fn("MatterBotConnections.presetTransport")(function* (
  botId: string,
  preset: MatterBotMcpPreset,
  servers: McpServers,
  supplied?: string,
) {
  const target = presetServer(botId, preset, servers);
  if (preset.auth === "none") return target.transport;
  let token = supplied;
  if (preset.auth === "oauth") {
    const oauth = yield* McpClientOAuth;
    token = yield* oauth.accessToken(target).pipe(Effect.uninterruptible);
  } else if (!token) {
    const secrets = yield* vault;
    token = yield* secrets.read(secrets.file(botId, "MCP/" + preset.id)).pipe(
      Effect.flatMap(decodeToken),
      Effect.orElseSucceed(() => undefined),
    );
  }
  if (!token)
    return yield* new McpProbeError({ kind: "sign_in", message: "Connect the app again." });
  return {
    ...target.transport,
    headers: [{ name: "Authorization", value: "Bearer " + token, sensitive: true }],
  };
});

export const disconnectPreset = Effect.fn("MatterBotConnections.disconnectPreset")(function* (
  botId: string,
  preset: MatterBotMcpPreset,
) {
  const failed = (cause: unknown) => new MatterBotError({ reason: "storage", cause });
  if (preset.auth === "oauth") {
    const oauth = yield* McpClientOAuth;
    yield* oauth.signOut(presetServer(botId, preset, {})).pipe(Effect.mapError(failed));
  } else if (preset.auth === "bearer") {
    const secrets = yield* vault;
    yield* secrets.remove(secrets.file(botId, "MCP/" + preset.id)).pipe(Effect.mapError(failed));
  }
});
