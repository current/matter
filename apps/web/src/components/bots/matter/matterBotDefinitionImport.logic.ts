import { msg } from "gt-react";

export interface BotDefinition {
  name: string;
  handle: string;
  instructions: string;
}

const invalidHeader = msg(
  "Use a single name in the header between two --- lines, then put the instructions below it.",
);

function simpleValue(raw: string) {
  const quoted = /^(?:"([^"\\]*)"|'((?:[^']|'')*)')(?:\s+#.*)?$/.exec(raw);
  if (quoted) return quoted[1] ?? quoted[2]!.replaceAll("''", "'");
  const value = raw.replace(/\s#.*$/, "").trimEnd();
  if (/^(?:null|true|false)$/i.test(value)) return null;
  return /^[\p{L}\p{N}_][\p{L}\p{N}\p{M} ._'-]*$/u.test(value) ? value : null;
}

// Only read top-level name and type. Never interpret nested settings, tags or aliases.
function readHeader(lines: string[]): { name: string } | { error: string } {
  let name: string | null = null;
  const keys = new Set<string>();
  for (const line of lines) {
    if (!line.trim() || line.trimStart().startsWith("#")) continue;
    if (keys.size && /^(?:\s|-\s)/.test(line)) continue;
    const field = /^([\w-]+):(?:\s+(.*))?$/.exec(line);
    const key = field?.[1];
    if (!key || keys.has(key)) return { error: invalidHeader };
    keys.add(key);
    const value = field?.[2]?.trim() ?? "";
    if (key === "name") name = simpleValue(value)?.trim() ?? null;
    if ((key === "type" && simpleValue(value) !== "local") || key === "agent_card_url") {
      return { error: msg("Choose a local agent definition. Remote agents aren’t supported.") };
    }
  }
  return name ? { name } : { error: invalidHeader };
}

export async function readBotDefinition(file: File): Promise<BotDefinition | { error: string }> {
  if (!/\.(md|markdown)$/i.test(file.name)) {
    return { error: msg("Choose a Markdown file ending in .md or .markdown.") };
  }
  if (file.size > 64 * 1024) return { error: msg("Choose a Markdown file of 64 KB or less.") };

  let text: string;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(await file.arrayBuffer());
  } catch {
    return { error: msg("Couldn’t read the file. Check that it’s available and saved as UTF-8.") };
  }
  if (/[\p{Cc}\p{Bidi_Control}]/u.test(text.replace(/[\t\r\n]/g, ""))) {
    return { error: msg("Remove hidden control characters from the Markdown file.") };
  }

  let name = file.name.replace(/\.[^.]+$/, "").trim();
  let instructions = text.replace(/\r\n?/g, "\n").trim();
  if (instructions.startsWith("---")) {
    const lines = instructions.split("\n");
    const end = lines.findIndex((line, i) => i > 0 && line.trimEnd() === "---");
    if (lines[0]!.trimEnd() !== "---" || end < 0) return { error: invalidHeader };
    const header = readHeader(lines.slice(1, end));
    if ("error" in header) return header;
    name = header.name;
    instructions = lines
      .slice(end + 1)
      .join("\n")
      .trim();
  } else if (
    /^(?:--\n|(?:name|description|type|model|tools|mcpServers|env|agent_card_url):)/i.test(
      instructions,
    )
  ) {
    return { error: invalidHeader };
  }

  if (!name || name.length > 128 || /[\p{Cc}\p{Bidi_Control}]/u.test(name)) {
    return { error: msg("Use a name between 1 and 128 characters on a single line.") };
  }
  if (!instructions) return { error: msg("Add instructions to the body of the Markdown file.") };
  if (instructions.length > 8000) {
    return { error: msg("Shorten the instructions to 8,000 characters or less.") };
  }

  // Mirror MatterBotStore.create. The host resolves collisions when the user creates the bot.
  const handle =
    name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .slice(0, 58)
      .replace(/^-|-$/g, "") || "bot";
  return { name, handle, instructions };
}
