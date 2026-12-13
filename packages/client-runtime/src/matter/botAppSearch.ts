import type { MatterBotConnectionServer, MatterBotConnectionTool } from "@t3tools/contracts";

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
