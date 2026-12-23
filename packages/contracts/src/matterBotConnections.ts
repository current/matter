import * as Schema from "effect/Schema";
import { TrimmedNonEmptyString } from "./baseSchemas.ts";
import { ProviderDriverKind } from "./providerInstance.ts";

/**
 * Drivers whose sessions take a rule per tool (Claude permission rules, Codex per-tool
 * config). Every other driver takes a server whole or not at all.
 */
export const MATTER_BOT_PER_TOOL_DRIVERS: ReadonlyArray<ProviderDriverKind> = [
  ProviderDriverKind.make("claudeAgent"),
  ProviderDriverKind.make("codex"),
];

/**
 * What a Matter Bot may do with one tool of a connected MCP server: run it
 * without asking, ask on the approval card each time, or not see it at all.
 */
export const MatterBotToolMode = Schema.Literals(["allow", "ask", "off"]);
export type MatterBotToolMode = typeof MatterBotToolMode.Type;

const ToolName = TrimmedNonEmptyString.check(Schema.isMaxLength(256));

/** A tool as the server listed it when the connection was added or refreshed. */
export const MatterBotConnectionTool = Schema.Struct({
  name: ToolName,
  inputSchema: Schema.optionalKey(Schema.Record(Schema.String, Schema.Unknown)),
  title: Schema.optionalKey(Schema.String),
  description: Schema.optionalKey(Schema.String),
  /** The server annotated it read-only (`readOnlyHint`). */
  readOnly: Schema.Boolean,
  mode: MatterBotToolMode,
});
export type MatterBotConnectionTool = typeof MatterBotConnectionTool.Type;

/**
 * Why a server's tools could not be listed, so the client can name the fix: it needs sign-in,
 * did not answer in time, its command stopped, its address refused, or something else.
 */
export const MatterBotConnectionListFailure = Schema.Literals([
  "sign_in",
  "timeout",
  "stopped",
  "unreachable",
  "failed",
]);
export type MatterBotConnectionListFailure = typeof MatterBotConnectionListFailure.Type;

/** A one-time list for an operator reviewing a server. It has no saved tool rules. */
export const MatterBotConnectionPreview = Schema.Struct({
  botId: TrimmedNonEmptyString,
  server: TrimmedNonEmptyString,
  tools: Schema.Array(Schema.Struct({ name: ToolName, readOnly: Schema.Boolean })),
  total: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
  listErrorKind: Schema.NullOr(MatterBotConnectionListFailure),
});
export type MatterBotConnectionPreview = typeof MatterBotConnectionPreview.Type;

/** One of the user's MCP servers granted to a bot. Tools it did not list ask first. */
export const MatterBotConnection = Schema.Struct({
  server: TrimmedNonEmptyString,
  tools: Schema.Array(MatterBotConnectionTool),
  /** Why the tool list is empty or stale, when listing failed. */
  listError: Schema.NullOr(Schema.String),
  /** The kind of `listError`; absent from servers older than the field. */
  listErrorKind: Schema.optionalKey(MatterBotConnectionListFailure),
  updatedAt: Schema.String,
});
export type MatterBotConnection = typeof MatterBotConnection.Type;

/** A server from the user's settings, as the bot's project sees it. */
export const MatterBotConnectionServer = Schema.Struct({
  name: TrimmedNonEmptyString,
  /** Its command line or URL, never a secret. */
  summary: Schema.String,
  /** Switched on in Settings (or the bot's project). An off server reaches no session. */
  enabled: Schema.Boolean,
});
export type MatterBotConnectionServer = typeof MatterBotConnectionServer.Type;

const MATTER_BOT_GOOGLE_CONNECTION_PREFIX = "Google/";
const MATTER_BOT_API_CONNECTION_PREFIX = "API/";

export function isGoogleBotConnection(server: string): boolean {
  return server.startsWith(MATTER_BOT_GOOGLE_CONNECTION_PREFIX);
}

export function isApiBotConnection(server: string): boolean {
  return server.startsWith(MATTER_BOT_API_CONNECTION_PREFIX);
}

export function isHostManagedBotConnection(server: string): boolean {
  return isGoogleBotConnection(server) || isApiBotConnection(server) || server.startsWith("MCP/");
}

export function parseGoogleBotConnection(server: string): {
  readonly service: "gmail" | "calendar";
  readonly email: string;
  readonly subject: string;
} | null {
  if (!isGoogleBotConnection(server)) return null;
  const parts = server.slice(MATTER_BOT_GOOGLE_CONNECTION_PREFIX.length).split("/");
  const [service, email, ...rest] = parts;
  const subject = rest.join("/");
  if ((service !== "gmail" && service !== "calendar") || !email) return null;
  return { service, email, subject };
}

export function parseApiBotConnection(
  server: string,
): { readonly host: string; readonly id: string } | null {
  if (!isApiBotConnection(server)) return null;
  const parts = server.slice(MATTER_BOT_API_CONNECTION_PREFIX.length).split("/");
  const [host, id] = parts;
  if (!host || !id || parts.length !== 2) return null;
  return { host, id };
}

export const MatterBotConnectionsState = Schema.Struct({
  presetInstall: Schema.optionalKey(Schema.Boolean),
  googleConfigured: Schema.optionalKey(Schema.Boolean),
  /** Apps that need the user's own client (`matterBotPresetNeedsClient`) and have one here. */
  clientPresets: Schema.optionalKey(Schema.Array(Schema.String)),
  hostManagedConnectors: Schema.optionalKey(Schema.Boolean),
  connections: Schema.Array(MatterBotConnection),
  servers: Schema.Array(MatterBotConnectionServer),
  /**
   * The bot's provider can switch single tools off and ask per tool. When
   * false, a connection with any tool Off is left out of its sessions whole.
   */
  perTool: Schema.Boolean,
  canPreviewTools: Schema.optionalKey(Schema.Boolean),
  /**
   * The bot's provider asks before every tool of a granted server that has no listed tools.
   * When false or absent such tools follow the bot's approval mode.
   */
  unlistedToolsAsk: Schema.optionalKey(Schema.Boolean),
  /**
   * A session of the bot opened before the last change is still working, so it keeps the
   * rules it started with until it ends.
   */
  sessionOnOlderRules: Schema.optionalKey(Schema.Boolean),
  /** The connected servers whose last change that session has not seen. */
  serversOnOlderRules: Schema.optionalKey(Schema.Array(Schema.String)),
});
export type MatterBotConnectionsState = typeof MatterBotConnectionsState.Type;

export const MatterBotConnectionUpdate = Schema.Struct({
  tools: Schema.Record(ToolName, MatterBotToolMode),
});
export type MatterBotConnectionUpdate = typeof MatterBotConnectionUpdate.Type;

/** A write's answer: the connection as stored, and whether a working session still has older rules. */
export const MatterBotConnectionSaved = Schema.Struct({
  connection: MatterBotConnection,
  sessionOnOlderRules: Schema.optionalKey(Schema.Boolean),
  serversOnOlderRules: Schema.optionalKey(Schema.Array(Schema.String)),
});
export type MatterBotConnectionSaved = typeof MatterBotConnectionSaved.Type;

export const MatterBotConnectionHealth = Schema.Struct({
  ready: Schema.Boolean,
});
export type MatterBotConnectionHealth = typeof MatterBotConnectionHealth.Type;

export const MatterBotGoogleGrant = Schema.Struct({
  service: Schema.Literals(["gmail", "calendar"]),
  access: Schema.Literals(["read", "write"]),
});
export type MatterBotGoogleGrant = typeof MatterBotGoogleGrant.Type;

export const MatterBotGoogleStartResult = Schema.Struct({
  url: TrimmedNonEmptyString,
});
export type MatterBotGoogleStartResult = typeof MatterBotGoogleStartResult.Type;

export const MatterBotGoogleCallback = Schema.Struct({
  state: TrimmedNonEmptyString,
  code: TrimmedNonEmptyString,
});
export type MatterBotGoogleCallback = typeof MatterBotGoogleCallback.Type;

export const MatterBotApiInstall = Schema.Struct({
  url: TrimmedNonEmptyString,
  format: Schema.Literals(["rest", "openapi", "graphql"]),
  document: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(1000000))),
  auth: Schema.Literals(["none", "bearer", "header", "query"]),
  name: Schema.optionalKey(TrimmedNonEmptyString),
  credential: Schema.optionalKey(TrimmedNonEmptyString),
});
export type MatterBotApiInstall = typeof MatterBotApiInstall.Type;
