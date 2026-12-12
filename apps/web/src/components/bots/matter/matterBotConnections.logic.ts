import type {
  MatterBotConnection,
  MatterBotConnectionServer,
  MatterBotConnectionTool,
  MatterBotGmailDiscovery,
  MatterBotGmailState,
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
  /**
   * Granted, but its tools could not be listed. `listSignIn`: listing them needs a sign-in,
   * which is not the bot's access: its chat can still sign in.
   */
  | { readonly kind: "unlisted"; readonly listSignIn: boolean }
  /** A whole-server provider leaves it out while any tool is Off. */
  | { readonly kind: "blocked"; readonly by: ReadonlyArray<MatterBotConnectionTool> }
  /** A whole-server provider gets every tool. */
  | { readonly kind: "whole" }
  /** `listSignIn`: the rules are from an earlier list, and listing again needs a sign-in. */
  | { readonly kind: "rules"; readonly listSignIn: boolean };

export function connectionAccess(
  connection: MatterBotConnection,
  server: MatterBotConnectionServer | undefined,
  perTool: boolean,
): ConnectionAccess {
  if (server === undefined) return { kind: "missing" };
  if (!server.enabled) return { kind: "disabled" };
  const listSignIn = connection.listErrorKind === "sign_in";
  if (!perTool && listSignIn) return { kind: "signIn" };
  if (connection.listError !== null && connection.tools.length === 0)
    return { kind: "unlisted", listSignIn };
  if (perTool) return { kind: "rules", listSignIn };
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
  | {
      readonly phase: "saved";
      readonly effect: SaveEffect;
      /** What it did to a whole-server model's access to the server, when it changed that. */
      readonly whole: WholeServerChange | null;
    };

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

/** A whole-server model loses the server (`out`) or gets all of it again (`in`). */
export type WholeServerChange = "out" | "in";

/**
 * Which way a stored rule moved a whole-server model's access, given its `effect`: only the
 * write that changed that access says so, at the control and to a screen reader.
 */
export function wholeServerChange(
  after: MatterBotConnection,
  server: MatterBotConnectionServer | undefined,
  perTool: boolean,
  effect: SaveEffect,
): WholeServerChange | null {
  if (effect === "kept") return null;
  const access = connectionAccess(after, server, perTool).kind;
  return access === "blocked" ? "out" : access === "whole" ? "in" : null;
}

/** The saves a working session no longer holds back: their server's access has caught up. */
export function settledLaterSaves(
  saves: ReadonlyMap<string, ToolSave>,
  serversOnOlderRules: ReadonlyArray<string>,
): string[] {
  return [...saves]
    .filter(
      ([key, save]) =>
        save.phase === "saved" &&
        save.effect === "later" &&
        !serversOnOlderRules.some((server) => key.startsWith(saveKey(server, ""))),
    )
    .map(([key]) => key);
}

export const saveKey = (server: string, tool: string) => `${server}\n${tool}`;

/**
 * The saves with one more stored. A write that moved a whole-server model's access replaces the
 * server's earlier ones, which would now say the opposite.
 */
export function withSaved(
  saves: ReadonlyMap<string, ToolSave>,
  server: string,
  tool: string,
  save: ToolSave,
): Map<string, ToolSave> {
  const next = new Map(saves);
  if (save.phase === "saved" && save.whole !== null) {
    for (const [key, earlier] of saves) {
      if (
        key.startsWith(saveKey(server, "")) &&
        earlier.phase === "saved" &&
        earlier.whole !== null
      )
        next.delete(key);
    }
  }
  return next.set(saveKey(server, tool), save);
}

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

/** A model switch only changes access to servers the project can already reach. */
export function excludedOnWholeServer(
  connections: readonly MatterBotConnection[],
  servers: readonly MatterBotConnectionServer[],
) {
  return connections.flatMap((connection) => {
    const server = servers.find((entry) => entry.name === connection.server);
    const { kind } = connectionAccess(connection, server, false);
    return kind === "blocked" || kind === "signIn" ? [connection.server] : [];
  });
}

export function connectionChoices(
  servers: readonly MatterBotConnectionServer[],
  connections: readonly MatterBotConnection[],
  query: string,
) {
  const grants = new Map(connections.map((entry) => [entry.server, entry]));
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  return servers
    .flatMap((server) => {
      const grant = grants.get(server.name);
      const choice = { server, granted: grant !== undefined };
      if (words.length === 0) return [choice];
      const text = [
        server.name,
        server.summary,
        ...(grant?.tools.map((tool) => `${tool.name} ${tool.title ?? ""}`) ?? []),
      ]
        .join(" ")
        .toLowerCase();
      return words.every((word) => text.includes(word)) ? [choice] : [];
    })
    .toSorted(
      (a, b) =>
        Number(b.granted) - Number(a.granted) ||
        Number(b.server.enabled) - Number(a.server.enabled),
    );
}

/** A mailbox can have several candidate sources, but only one binding across the host. */
export function gmailChoices(
  discovered: MatterBotGmailDiscovery["accounts"],
  accounts: MatterBotGmailState["accounts"],
  botId: string | null,
) {
  const bound = new Set(
    accounts.filter((account) => account.connector).map((account) => account.email.toLowerCase()),
  );
  const candidates = discovered.filter(
    (account) => account.botId === undefined || account.botId === botId,
  );
  const unbound = candidates.filter((account) => !bound.has(account.email.toLowerCase()));
  // The host refuses a source that cannot identify one unique profile for this email.
  const choices = unbound.filter(
    (account, index) =>
      !unbound.some(
        (other, otherIndex) =>
          otherIndex !== index &&
          other.source === account.source &&
          other.email.toLowerCase() === account.email.toLowerCase(),
      ),
  );
  return {
    choices,
    alreadyBound: unbound.length < candidates.length,
    ambiguous: choices.length < unbound.length,
  };
}
