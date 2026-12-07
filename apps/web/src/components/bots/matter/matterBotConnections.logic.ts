import type {
  MatterBotConnection,
  MatterBotConnectionServer,
  MatterBotConnectionTool,
  MatterBotToolMode,
} from "@t3tools/contracts";

export const TOOL_MODES: ReadonlyArray<MatterBotToolMode> = ["allow", "ask", "off"];
export type ToolFilter = "all" | MatterBotToolMode;

/** Above this many tools a connection gets search and a rule filter. */
export const FILTER_FROM_TOOLS = 8;

/**
 * What a bot's chats get from a connection right now. Availability comes first: a server that
 * is gone or off reaches no chat whatever its rules say, and those rules are only kept.
 */
export type ConnectionAccess =
  | { readonly kind: "missing" | "disabled" }
  /** A whole-server provider can't sign in from a chat, whatever tools were listed before. */
  | { readonly kind: "signIn" }
  /** Granted, but its tools could not be listed. */
  | { readonly kind: "unlisted" }
  /** A whole-server provider leaves it out while any tool is Off. */
  | { readonly kind: "blocked"; readonly by: ReadonlyArray<MatterBotConnectionTool> }
  /** A whole-server provider gets every tool. */
  | { readonly kind: "whole" }
  | { readonly kind: "rules" };

export function connectionAccess(
  connection: MatterBotConnection,
  server: MatterBotConnectionServer | undefined,
  perTool: boolean,
): ConnectionAccess {
  if (server === undefined) return { kind: "missing" };
  if (!server.enabled) return { kind: "disabled" };
  if (!perTool && connection.listErrorKind === "sign_in") return { kind: "signIn" };
  if (connection.listError !== null && connection.tools.length === 0) return { kind: "unlisted" };
  if (perTool) return { kind: "rules" };
  const by = connection.tools.filter((tool) => tool.mode === "off");
  return by.length > 0 ? { kind: "blocked", by } : { kind: "whole" };
}

export const toolLabel = (tool: MatterBotConnectionTool) => tool.title ?? tool.name;

export function modeCounts(tools: ReadonlyArray<MatterBotConnectionTool>) {
  const counts: Record<MatterBotToolMode, number> = { allow: 0, ask: 0, off: 0 };
  for (const tool of tools) counts[tool.mode] += 1;
  return counts;
}

/** Tools whose title or name holds every word of the query, with the chosen rule. */
export function filterTools(
  tools: ReadonlyArray<MatterBotConnectionTool>,
  query: string,
  filter: ToolFilter,
): MatterBotConnectionTool[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  return tools.filter((tool) => {
    if (filter !== "all" && tool.mode !== filter) return false;
    const text = `${tool.title ?? ""}\n${tool.name}`.toLowerCase();
    return words.every((word) => text.includes(word));
  });
}

/** A rule change on one tool: in flight, refused, or stored. */
export type ToolSave =
  /** `mode` is shown while it is sent. */
  | { readonly phase: "saving"; readonly mode: MatterBotToolMode }
  /** The last confirmed rule is shown again; nobody knows whether `mode` was stored. */
  | { readonly phase: "failed"; readonly mode: MatterBotToolMode; readonly message: string }
  | { readonly phase: "saved"; readonly effect: SaveEffect };

/**
 * What a stored rule does for the bot's chats: it applies from the next message (`now`), a
 * working session keeps the older rule until it ends (`later`), or it is only kept, because
 * the bot's model or the server's state leaves the bot's access as it was (`kept`).
 */
export type SaveEffect = "now" | "later" | "kept";

/**
 * The effect of one stored rule. `after` is the connection as the write left it and `from`
 * the tool's rule before it. A whole-server model's access changes only when the write is
 * the one that leaves the server out or lets it back in.
 */
export function saveEffect(
  after: MatterBotConnection,
  tool: string,
  from: MatterBotToolMode,
  server: MatterBotConnectionServer | undefined,
  perTool: boolean,
  sessionOnOlderRules: boolean,
): SaveEffect {
  const access = connectionAccess(after, server, perTool).kind;
  const before: MatterBotConnection = {
    ...after,
    tools: after.tools.map((entry) => (entry.name === tool ? { ...entry, mode: from } : entry)),
  };
  const changed =
    access === "rules" ||
    ((access === "whole" || access === "blocked") &&
      connectionAccess(before, server, perTool).kind !== access);
  if (!changed) return "kept";
  return sessionOnOlderRules ? "later" : "now";
}

export const saveKey = (server: string, tool: string) => `${server}\n${tool}`;

/** The rule a tool's control shows: the one being sent, else the last one the server confirmed. */
export const shownMode = (tool: MatterBotConnectionTool, save: ToolSave | undefined) =>
  save?.phase === "saving" ? save.mode : tool.mode;

/**
 * A write's answer over what the page holds. Answers can arrive out of order, and the server
 * stamps later writes with later times: an older answer still brings its tool list, but never
 * undoes a rule confirmed since.
 */
export function mergeStored(
  current: MatterBotConnection | undefined,
  answer: MatterBotConnection,
): MatterBotConnection {
  if (current === undefined || answer.updatedAt >= current.updatedAt) return answer;
  return {
    ...answer,
    updatedAt: current.updatedAt,
    tools: answer.tools.map((tool) => {
      const newer = current.tools.find((entry) => entry.name === tool.name);
      return newer === undefined ? tool : { ...tool, mode: newer.mode };
    }),
  };
}

/** Only one tool's rule from a save's answer: the rest of it may be older than the page. */
export function mergeToolRule(
  current: MatterBotConnection,
  answer: MatterBotConnection,
  tool: string,
): MatterBotConnection {
  const confirmed = answer.tools.find((entry) => entry.name === tool)?.mode;
  if (confirmed === undefined) return current;
  return {
    ...current,
    updatedAt: answer.updatedAt > current.updatedAt ? answer.updatedAt : current.updatedAt,
    tools: current.tools.map((entry) =>
      entry.name === tool ? { ...entry, mode: confirmed } : entry,
    ),
  };
}
