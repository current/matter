import * as Schema from "effect/Schema";
import { parseGoogleCallbackInput } from "@t3tools/shared/matterBotConnections";
import {
  MatterBotPresetResult,
  parseGoogleBotConnection,
  type MatterBotConnection,
  type MatterBotMcpPreset,
  type MatterBotPresetInstall,
  type MatterBotConnectionServer,
  type MatterBotConnectionTool,
} from "@t3tools/contracts";

type SearchTool = Pick<MatterBotConnectionTool, "name" | "title">;
export type BotAppMatch =
  | { readonly kind: "text" | "name" | "workspace" }
  | { readonly kind: "tool"; readonly name: string };

// Only a naming hint. A Google Workspace server may cover just one of these apps.
const workspaceApps = [
  ["google calendar", "googlecalendar", "gcal", "calendar", "calendars"],
  ["google drive", "googledrive", "gdrive", "drive"],
  ["google docs", "googledocs", "gdocs", "docs"],
  ["google sheets", "googlesheets", "gsheets", "sheets", "spreadsheet", "spreadsheets"],
  ["google slides", "googleslides", "gslides", "slides"],
  ["google mail", "gmail"],
] as const;

const words = (value: string) =>
  value
    .normalize("NFKC")
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
const phrase = (value: string, text: string) => (" " + value + " ").includes(" " + text + " ");
export const isGmailSearch = (query: string) => /\b(?:gmail|google mail)\b/.test(words(query));

/** Search existing metadata only. Names, tool listings and grants mean different things. */
export function botAppMatcher(query: string) {
  const normalized = words(query);
  const terms = query.toLowerCase().split(/\s+/).filter(Boolean);
  const app = workspaceApps.find((aliases) => aliases.some((a) => phrase(normalized, a)));
  const alias = app?.find((a) => phrase(normalized, a));
  const rest = alias
    ? (" " + normalized + " ")
        .replace(" " + alias + " ", " ")
        .trim()
        .split(" ")
        .filter(Boolean)
    : [];
  const rawMatch = (value: string) => terms.every((term) => value.includes(term));
  return (
    server: Pick<MatterBotConnectionServer, "name" | "summary">,
    tools: readonly SearchTool[] = [],
  ): BotAppMatch | null => {
    if (!terms.length) return { kind: "text" };
    const identity = server.name + " " + server.summary;
    const lower = identity.toLowerCase();
    const configured = words(identity);
    const workspace = /\b(?:google workspace|googleworkspace|g suite|gsuite|gworkspace)\b/.test(
      configured,
    );
    const original = rawMatch(lower);
    const googleOnly = alias?.startsWith("google") && !workspace;
    const identifiesGoogle = (value: string) =>
      /\b(?:google\w*|gcal|gdrive|gmail|gdocs|gsheets|gslides)\b/.test(value);
    if (original && !app) return { kind: "text" };
    const matchesApp = (value: string) => app?.some((a) => phrase(value, a)) === true;
    for (const tool of tools) {
      const toolText = tool.name + " " + (tool.title ?? "");
      if (rawMatch(toolText.toLowerCase())) return { kind: "tool", name: tool.name };
      if (!app) continue;
      const candidate = words(toolText);
      if (
        matchesApp(candidate) &&
        rest.every((term) => candidate.includes(term) || configured.includes(term))
      ) {
        if (googleOnly && !identifiesGoogle(configured) && !identifiesGoogle(candidate)) continue;
        return { kind: "tool", name: tool.name };
      }
    }
    if (
      original ||
      ((!googleOnly || identifiesGoogle(configured)) &&
        matchesApp(configured) &&
        rest.every((term) => configured.includes(term)))
    )
      return { kind: "name" };
    if (app && workspace && !rest.length && tools.length === 0) return { kind: "workspace" };
    // Preserve free-text matches that span the server, its summary and several listed tools.
    const text = [lower, ...tools.map((tool) => tool.name + " " + (tool.title ?? ""))]
      .join(" ")
      .toLowerCase();
    return rawMatch(text) ? { kind: "text" } : null;
  };
}

export function botPresetConnected(
  preset: MatterBotMcpPreset,
  connections: readonly MatterBotConnection[],
) {
  return connections.some(({ server, listError }) => {
    if (listError !== null) return false;
    if (server === "MCP/" + preset.id) return true;
    const google = parseGoogleBotConnection(server);
    return google && preset.id === (google.service === "gmail" ? "gmail" : "google-calendar");
  });
}

export type BotPresetStep =
  | { kind: "token" }
  | { kind: "authorize"; url: string; google: boolean }
  | { kind: "connected" }
  | { kind: "problem"; message: string };

const isPresetResult = Schema.is(MatterBotPresetResult);

export async function connectBotPreset(
  preset: MatterBotMcpPreset,
  step: BotPresetStep | null,
  value: string,
  api: {
    install: (input: MatterBotPresetInstall) => Promise<unknown>;
    googleFinish: (input: { state: string; code: string }) => Promise<unknown>;
    read: () => Promise<{ connections: readonly MatterBotConnection[] }>;
  },
): Promise<BotPresetStep> {
  const text = value.trim();
  if (preset.auth === "bearer" && !text) return { kind: "token" };
  const google = step?.kind === "authorize" && step.google;
  if (google && !text) {
    return botPresetConnected(preset, (await api.read()).connections)
      ? { kind: "connected" }
      : step;
  }
  const callback = google ? parseGoogleCallbackInput(text, step.url) : null;
  if (google && !callback) throw new Error("Invalid Google sign-in address");
  const result = callback
    ? await api.googleFinish(callback)
    : await api.install({
        presetId: preset.id,
        ...(preset.auth === "bearer" ? { token: text } : text ? { callbackUrl: text } : {}),
      });
  if (!isPresetResult(result)) throw new Error("Invalid preset response");
  if ("problem" in result) return { kind: "problem", message: result.problem };
  if ("authorizationUrl" in result) {
    const url = new URL(result.authorizationUrl);
    if (
      url.protocol !== "https:" ||
      url.username ||
      url.password ||
      (result.google && url.origin !== "https://accounts.google.com")
    )
      throw new Error("Invalid sign-in address");
    return { kind: "authorize", url: url.href, google: result.google };
  }
  if (!botPresetConnected(preset, [result.connection])) throw new Error("Connection not confirmed");
  return { kind: "connected" };
}
