import { McpServerName } from "@t3tools/contracts/agentTools";
import { MATTER_BOT_CALENDAR_CONNECT_SERVER } from "@t3tools/contracts/matterBotCalendar";
import {
  isApiBotConnection,
  isGoogleBotConnection,
  parseApiBotConnection,
  parseGoogleBotConnection,
  type MatterBotApiInstall,
  type MatterBotGoogleCallback,
} from "@t3tools/contracts/matterBotConnections";
import { parseBotPresetServer } from "@t3tools/contracts/matterBotMcpPresets";
import * as Schema from "effect/Schema";

const isMcpServerName = Schema.is(McpServerName);

const PRIVATE_IPV4 =
  /^(?:0|10|127|169\.254|172\.(?:1[6-9]|2\d|3[01])|192\.(?:0|88|168)|100\.(?:6[4-9]|[7-9]\d|1[01]\d|12[0-7])|198\.(?:18|19|51)|203\.0|22[4-9]|23\d|24\d|25\d)\./;
const IPV4 = /^(?:\d{1,3}\.){3}\d{1,3}$/;
const HEADER_NAME = /^[-a-zA-Z0-9_]+$/;
const BLOCKED_HEADER_NAME =
  /^(host|connection|content-.*|transfer-encoding|upgrade|proxy-.*|forwarded|expect|te|trailer)$/i;

export type BotConnectionKind = "google" | "api" | "mcp";

export function botConnectionKind(server: string): BotConnectionKind {
  if (isGoogleBotConnection(server)) return "google";
  if (isApiBotConnection(server)) return "api";
  return "mcp";
}

export function isValidBotConnectionServer(server: string): boolean {
  if (isMcpServerName(server) || parseBotPresetServer(server)) return true;
  if (isGoogleBotConnection(server)) return parseGoogleBotConnection(server) !== null;
  if (isApiBotConnection(server)) return parseApiBotConnection(server) !== null;
  return false;
}

export function describeBotConnection(server: string): {
  readonly kind: BotConnectionKind;
  readonly label: string;
  readonly detail: string | null;
  readonly googleService: "gmail" | "calendar" | null;
} {
  const google = parseGoogleBotConnection(server);
  if (google) {
    return {
      kind: "google",
      label:
        google.service === "gmail"
          ? `Gmail (${google.email})`
          : `Google Calendar (${google.email})`,
      detail: google.service === "gmail" ? "Google · Gmail" : "Google · Calendar",
      googleService: google.service,
    };
  }
  const api = parseApiBotConnection(server);
  if (api) {
    return {
      kind: "api",
      label: api.host,
      detail: `HTTP / API · ${api.id}`,
      googleService: null,
    };
  }
  return {
    kind: "mcp",
    label: parseBotPresetServer(server)?.name ?? server,
    detail: null,
    googleService: null,
  };
}

/**
 * Parses either a full OAuth redirect URL (`https://host/callback?state=...&code=...`)
 * or a raw query string (`state=...&code=...`) into a validated callback payload.
 */
export function parseGoogleCallbackInput(
  input: string,
  signInUrl?: string | null,
): MatterBotGoogleCallback | null {
  const trimmed = input.trim();
  if (!trimmed) return null;
  let params: URLSearchParams | null = null;
  try {
    if (/^https?:\/\//i.test(trimmed)) {
      params = new URL(trimmed).searchParams;
    } else if (trimmed.includes("?")) {
      params = new URL(trimmed, "https://callback.invalid").searchParams;
    } else if (trimmed.includes("=")) {
      params = new URLSearchParams(trimmed);
    }
    if (
      signInUrl !== undefined &&
      (!signInUrl || new URL(signInUrl).searchParams.get("state") !== params?.get("state"))
    )
      return null;
  } catch {
    return null;
  }
  if (!params) return null;
  const state = params.get("state")?.trim() ?? "";
  const code = params.get("code")?.trim() ?? "";
  if (!state || !code) return null;
  return { state, code };
}

export interface ApiConnectorDraft {
  readonly url: string;
  readonly format: MatterBotApiInstall["format"];
  readonly document: string;
  readonly auth: MatterBotApiInstall["auth"];
  readonly name: string;
  readonly credential: string;
}

export type ApiConnectorValidationError =
  | "url_required"
  | "url_https"
  | "url_invalid"
  | "graphql_required"
  | "document_required"
  | "document_too_large"
  | "auth_name_required"
  | "auth_name_invalid"
  | "credential_required"
  | "credential_invalid";

export function validateApiConnectorDraft(
  draft: ApiConnectorDraft,
):
  | { readonly ok: true; readonly value: MatterBotApiInstall }
  | { readonly ok: false; readonly error: ApiConnectorValidationError } {
  const rawUrl = draft.url.trim();
  if (!rawUrl) return { ok: false, error: "url_required" };
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return { ok: false, error: "url_invalid" };
  }
  if (parsed.protocol !== "https:") return { ok: false, error: "url_https" };
  if (
    parsed.username ||
    parsed.password ||
    parsed.search ||
    parsed.hash ||
    parsed.port ||
    parsed.hostname.startsWith("[") ||
    parsed.hostname === "localhost" ||
    parsed.hostname.endsWith(".localhost") ||
    (IPV4.test(parsed.hostname) && PRIVATE_IPV4.test(parsed.hostname))
  ) {
    return { ok: false, error: "url_invalid" };
  }
  const document = draft.document.trim();
  if (draft.format !== "rest") {
    if (!document && draft.format === "graphql") return { ok: false, error: "graphql_required" };
    if (!document) return { ok: false, error: "document_required" };
    if (document.length > 1_000_000) return { ok: false, error: "document_too_large" };
  }
  const name = draft.name.trim();
  const credential = draft.credential.trim();
  if (draft.auth !== "none") {
    if (!credential) return { ok: false, error: "credential_required" };
    if (/[\r\n]/.test(credential)) return { ok: false, error: "credential_invalid" };
  }
  if (draft.auth === "header" || draft.auth === "query") {
    if (!name) return { ok: false, error: "auth_name_required" };
    if (!HEADER_NAME.test(name) || BLOCKED_HEADER_NAME.test(name)) {
      return { ok: false, error: "auth_name_invalid" };
    }
  }
  return {
    ok: true,
    value: {
      url: rawUrl,
      format: draft.format,
      ...(draft.format !== "rest" ? { document } : {}),
      auth: draft.auth,
      ...(draft.auth === "header" || draft.auth === "query" ? { name } : {}),
      ...(draft.auth !== "none" ? { credential } : {}),
    },
  };
}

export type ConnectCardTarget =
  | { readonly kind: "calendar" }
  | { readonly kind: "google"; readonly service: "gmail" | "calendar" }
  | { readonly kind: "api" }
  | { readonly kind: "mcp" };

export function connectCardTarget(server: string): ConnectCardTarget {
  const trimmed = server.trim();
  const lower = trimmed.toLowerCase();
  if (isGoogleBotConnection(trimmed)) {
    const parsed = parseGoogleBotConnection(trimmed);
    return {
      kind: "google",
      service: parsed?.service ?? (lower.includes("calendar") ? "calendar" : "gmail"),
    };
  }
  if (lower === MATTER_BOT_CALENDAR_CONNECT_SERVER) {
    return { kind: "calendar" };
  }
  if (
    lower === "gmail" ||
    lower === "google" ||
    lower === "google-gmail" ||
    lower === "google/gmail"
  ) {
    return { kind: "google", service: "gmail" };
  }
  if (lower === "google-calendar" || lower === "google/calendar") {
    return { kind: "google", service: "calendar" };
  }
  if (
    isApiBotConnection(trimmed) ||
    lower === "api" ||
    lower === "http" ||
    lower === "openapi" ||
    lower === "graphql"
  ) {
    return { kind: "api" };
  }
  return { kind: "mcp" };
}
