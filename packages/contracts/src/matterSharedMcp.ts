import * as Schema from "effect/Schema";

/**
 * Where one stdio MCP server runs when Matter shares it: one copy for every chat on the machine,
 * one per project (started in the project's folder), or Claude's and Codex's own copy per chat.
 */
export const MatterSharedMcpScope = Schema.Literals(["machine", "project", "off"]);
export type MatterSharedMcpScope = typeof MatterSharedMcpScope.Type;

/** Sessions reach a shared server at `<T3 MCP endpoint>/shared/<name>`. */
export const MATTER_SHARED_MCP_PATH_PREFIX = "/mcp/shared/";
