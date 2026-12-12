import {
  MATTER_BOT_PER_TOOL_DRIVERS,
  type MatterBotConnection,
  type MatterBotConnectionTool,
  type MatterBotToolMode,
  type ResolvedMcpServer,
  type ThreadId,
} from "@t3tools/contracts";

const PER_TOOL_DRIVERS: ReadonlySet<string> = new Set(MATTER_BOT_PER_TOOL_DRIVERS);

export const supportsPerToolModes = (driver: string | undefined) =>
  driver !== undefined && PER_TOOL_DRIVERS.has(driver);

/**
 * A tool the connection never listed has no rule. Codex prompts for every tool without one
 * (`default_tools_approval_mode`); Claude and whole-server drivers give it the session's
 * permission mode.
 */
export const unlistedToolsAsk = (driver: string | undefined) => driver === "codex";

/** A whole-server driver can neither sign in from chat nor enforce an Off rule. */
export const leftOutWhole = (connection: MatterBotConnection) =>
  connection.listErrorKind === "sign_in" || connection.tools.some((tool) => tool.mode === "off");

const BOT_MAIN_THREAD = /^matter-bot-([0-9a-f-]{36})$/;

/** The bot that owns a thread family: its main thread is `matter-bot-<id>`. */
export function botIdForThread(threadId: ThreadId, rootThreadId: ThreadId | undefined) {
  return (
    BOT_MAIN_THREAD.exec(threadId)?.[1] ??
    (rootThreadId === undefined ? undefined : BOT_MAIN_THREAD.exec(rootThreadId)?.[1]) ??
    null
  );
}

/** A newly added tool: read-only ones (annotated so) run freely; anything that may write asks. */
export const defaultToolMode = (tool: { readonly readOnly: boolean }): MatterBotToolMode =>
  tool.readOnly ? "allow" : "ask";

/** What a bot may do with a tool; tools the connection never listed ask. */
export function toolModeFor(connection: MatterBotConnection, tool: string): MatterBotToolMode {
  return connection.tools.find((entry) => entry.name === tool)?.mode ?? "ask";
}

/** A fresh tool list keeps the user's choices for tools it still has; new tools get the default. */
export function mergeListedTools(
  previous: ReadonlyArray<MatterBotConnectionTool>,
  listed: ReadonlyArray<Omit<MatterBotConnectionTool, "mode">>,
): MatterBotConnectionTool[] {
  const modes = new Map(previous.map((tool) => [tool.name, tool.mode]));
  return listed.map((tool) => ({ ...tool, mode: modes.get(tool.name) ?? defaultToolMode(tool) }));
}

/**
 * A bot's sessions get only the servers it was granted, with its tool rules.
 * Without per-tool support a granted server with any tool Off is left out whole.
 */
export function restrictBotServers(
  servers: ReadonlyArray<ResolvedMcpServer>,
  connections: ReadonlyArray<MatterBotConnection>,
  perTool: boolean,
): ResolvedMcpServer[] {
  const granted = new Map(connections.map((connection) => [connection.server, connection]));
  return servers.flatMap((server) => {
    const connection = granted.get(server.name);
    if (connection === undefined) return [];
    if (!perTool && leftOutWhole(connection)) return [];
    return [
      {
        ...server,
        toolModes: Object.fromEntries(connection.tools.map((tool) => [tool.name, tool.mode])),
      },
    ];
  });
}
