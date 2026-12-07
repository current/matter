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

// The only launch arguments upkeep keeps: they shape the model's output, not what it may do.
const UPKEEP_LAUNCH_ARGS = new Set(["thinking-display", "betas", "fallback-model"]);

/**
 * Flag settings outrank every settings file: no settings or plugin hook runs (managed hooks still
 * do), and tool search is off, as its tool is gone and would leave the memory tools deferred. A
 * `--settings` file is not read for upkeep.
 */
function upkeepFlagSettings(settings: Options["settings"]): NonNullable<Options["settings"]> {
  const {
    hooks: _hooks,
    permissions: _permissions,
    enabledPlugins: _enabledPlugins,
    statusLine: _statusLine,
    ...kept
  } = typeof settings === "object" && settings !== null ? settings : {};
  return {
    ...kept,
    disableAllHooks: true,
    env: { ...kept.env, ENABLE_TOOL_SEARCH: "false" },
  };
}

/**
 * Confines upkeep's Claude process to the memory tools whatever Claude's settings or launch
 * arguments allow: no built-in tool, MCP server but this host's, widening argument or hook, and
 * a hook that denies any other call before Claude's permission rules are read.
 */
export function confineClaudeUpkeepQuery<O extends Options>(options: O, t3Server: string): O {
  const t3 = options.mcpServers?.[t3Server];
  const keptArgs = Object.fromEntries(
    Object.entries(options.extraArgs ?? {}).filter(([flag]) => UPKEEP_LAUNCH_ARGS.has(flag)),
  );
  const confined: O = {
    ...options,
    tools: [],
    strictMcpConfig: true,
    mcpServers: t3 === undefined ? {} : { [t3Server]: t3 },
    allowedTools: [...claudeUpkeepToolNames(t3Server)],
    extraArgs: keptArgs,
    settings: upkeepFlagSettings(options.settings),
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
