import type { HookCallback, Options } from "@anthropic-ai/claude-agent-sdk";

/** The only tools memory upkeep (an `unattended` run) may call: the bot's own memory tools. */
export const UPKEEP_TOOLS: ReadonlySet<string> = new Set([
  "matter_bot_memory_read",
  "matter_bot_memory_write",
]);

export const UPKEEP_REFUSAL = "Memory upkeep may only use the bot's memory tools.";

/** The memory tools as Claude names them on this host's MCP server. */
function claudeUpkeepToolNames(t3Server: string): ReadonlyArray<string> {
  return [...UPKEEP_TOOLS].map((tool) => `mcp__${t3Server}__${tool}`);
}

export function claudeUpkeepAllows(t3Server: string, toolName: string): boolean {
  return claudeUpkeepToolNames(t3Server).includes(toolName);
}

/**
 * Claude asks a PreToolUse hook before its permission rules, and a hook's deny holds over every
 * allow: settings files, `--allowedTools`, bypass mode, another hook's allow. SDK hooks also run
 * under `disableAllHooks` and managed `allowManagedHooksOnly` (checked live on Claude Code 2.1.332).
 */
function upkeepPreToolUse(t3Server: string): HookCallback {
  return async (input) =>
    input.hook_event_name === "PreToolUse" && !claudeUpkeepAllows(t3Server, input.tool_name)
      ? {
          hookSpecificOutput: {
            hookEventName: "PreToolUse",
            permissionDecision: "deny",
            permissionDecisionReason: UPKEEP_REFUSAL,
          },
        }
      : {};
}

// Launch arguments that would add tools, servers, agents or permissions to the process.
const WIDENING_LAUNCH_ARGS = [
  "allowedTools",
  "allowed-tools",
  "tools",
  "mcp-config",
  "plugin-dir",
  "agents",
  "agent",
  "permission-prompt-tool",
  "permission-mode",
  "dangerously-skip-permissions",
  "allow-dangerously-skip-permissions",
];

/**
 * Confines the Claude process that runs memory upkeep to the memory tools, whatever Claude's own
 * settings (user, project, local, managed, `--settings`) or launch arguments allow: it has no
 * built-in tool, no MCP server but this host's, pre-approves only the memory tools, and a hook
 * denies any other call before Claude's permission rules are read.
 */
export function confineClaudeUpkeepQuery<O extends Options>(options: O, t3Server: string): O {
  const t3 = options.mcpServers?.[t3Server];
  const keptArgs = Object.fromEntries(
    Object.entries(options.extraArgs ?? {}).filter(
      ([flag]) => !WIDENING_LAUNCH_ARGS.includes(flag),
    ),
  );
  const confined: O = {
    ...options,
    tools: [],
    strictMcpConfig: true,
    mcpServers: t3 === undefined ? {} : { [t3Server]: t3 },
    allowedTools: [...claudeUpkeepToolNames(t3Server)],
    extraArgs: keptArgs,
    hooks: {
      ...options.hooks,
      PreToolUse: [{ hooks: [upkeepPreToolUse(t3Server)] }, ...(options.hooks?.PreToolUse ?? [])],
    },
  };
  delete confined.allowDangerouslySkipPermissions;
  delete confined.plugins;
  delete confined.agents;
  return confined;
}
