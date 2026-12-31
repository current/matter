import type { ThreadId } from "@t3tools/contracts/baseSchemas";
import type {
  MatterBotConnection,
  MatterBotConnectionTool,
  MatterBotToolMode,
} from "@t3tools/contracts/matterBotConnections";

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
