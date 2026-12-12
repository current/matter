import type {
  Query as ClaudeQuery,
  McpServerStatus as ClaudeMcpServerStatus,
} from "@anthropic-ai/claude-agent-sdk";
import { claudeMcpToolPrefix } from "@t3tools/shared/mcpApp";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";

// SDK 0.3.316 types `mcp_call` and `list_permission_rules` but has no Query method for them; its own readMcpResource sends control requests this way.
export async function sendClaudeControlRequest(
  queryRuntime: ClaudeQuery,
  request: {
    readonly subtype:
      | "mcp_call"
      | "list_permission_rules"
      | "rename_session"
      | "mcp_authenticate"
      | "mcp_oauth_callback_url";
    readonly [key: string]: unknown;
  },
): Promise<unknown> {
  const send: unknown = Reflect.get(queryRuntime, "request");
  if (typeof send !== "function") {
    throw new Error(`This Claude Agent SDK cannot send ${request.subtype}.`);
  }
  const reply: unknown = await Reflect.apply(send, queryRuntime, [request]);
  return Predicate.isObject(reply) ? reply.response : undefined;
}

const ClaudePermissionRules = Schema.Struct({
  state: Schema.Struct({
    rules: Schema.Array(
      Schema.Struct({
        behavior: Schema.Literals(["allow", "deny", "ask"]),
        rule: Schema.String,
        notInEffect: Schema.optional(Schema.Boolean),
      }),
    ),
    errors: Schema.optional(Schema.Array(Schema.Unknown)),
  }),
});
export type ClaudePermissionRule = (typeof ClaudePermissionRules.Type)["state"]["rules"][number];
export const decodeClaudePermissionRules = Schema.decodeUnknownEffect(ClaudePermissionRules);

/**
 * Deliberately broader than Claude's matcher: Claude also matches rules against server aliases T3
 * can't list, and an alias may contain `__`, so any `mcp__` rule or wildcard may cover any MCP tool.
 * A false match only refuses a card's call, or asks first.
 */
export function claudeRulesMayCoverMcpTools(
  rules: ReadonlyArray<ClaudePermissionRule>,
  behaviors: ReadonlyArray<ClaudePermissionRule["behavior"]>,
): boolean {
  return rules.some((entry) => {
    const name = entry.rule.split("(", 1)[0] ?? entry.rule;
    return (
      behaviors.includes(entry.behavior) &&
      entry.notInEffect !== true &&
      (name.startsWith("mcp__") || name.includes("*"))
    );
  });
}

export function claudeMcpServerPrefixOverlaps(
  statuses: ReadonlyArray<ClaudeMcpServerStatus>,
  server: string,
): boolean {
  const prefix = claudeMcpToolPrefix(server);
  return statuses.some((status) => {
    if (status.name === server) return false;
    const other = claudeMcpToolPrefix(status.name);
    return other.startsWith(prefix) || prefix.startsWith(other);
  });
}
