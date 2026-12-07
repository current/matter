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

// The only flag settings upkeep keeps: the model, its environment and how Claude signs in (the
// user's credential helpers run for every Claude process; the model cannot reach them).
const UPKEEP_SETTINGS = new Set([
  "env",
  "model",
  "apiKeyHelper",
  "awsAuthRefresh",
  "awsCredentialExport",
  "gcpAuthRefresh",
  "forceLoginMethod",
  "forceLoginOrgUUID",
  "alwaysThinkingEnabled",
  "showThinkingSummaries",
  "fastMode",
  "effortLevel",
]);

/**
 * Flag settings outrank every settings file: no settings or plugin hook runs (managed hooks still
 * do), and tool search is off, as its tool is gone and would leave the memory tools deferred.
 */
function upkeepFlagSettings(settings: Options["settings"]): NonNullable<Options["settings"]> {
  const kept: Record<string, unknown> & { env?: Record<string, string> } = Object.fromEntries(
    Object.entries(typeof settings === "object" && settings !== null ? settings : {}).filter(
      ([key]) => UPKEEP_SETTINGS.has(key),
    ),
  );
  return {
    ...kept,
    disableAllHooks: true,
    env: { ...kept.env, ENABLE_TOOL_SEARCH: "false" },
  };
}

// Claude exits at startup on `--strict-mcp-config` where an admin's managed-mcp.json takes
// exclusive control of MCP; there the hook alone keeps their servers' tools out.
export const CLAUDE_MANAGED_MCP_PATH: Partial<Record<NodeJS.Platform, string>> = {
  darwin: "/Library/Application Support/ClaudeCode/managed-mcp.json",
  linux: "/etc/claude-code/managed-mcp.json",
  win32: "C:\\Program Files\\ClaudeCode\\managed-mcp.json",
};

/**
 * Confines upkeep's Claude process to the memory tools whatever Claude's settings or launch
 * arguments allow: no built-in tool, MCP server but this host's, widening argument or hook, and
 * a hook that denies any other call before Claude's permission rules are read.
 */
export function confineClaudeUpkeepQuery<O extends Options>(
  options: O,
  t3Server: string,
  managedMcp: boolean,
): O {
  const t3 = options.mcpServers?.[t3Server];
  const keptArgs = Object.fromEntries(
    Object.entries(options.extraArgs ?? {}).filter(([flag]) => UPKEEP_LAUNCH_ARGS.has(flag)),
  );
  const confined: O = {
    ...options,
    tools: [],
    strictMcpConfig: !managedMcp,
    mcpServers: t3 === undefined ? {} : { [t3Server]: t3 },
    allowedTools: [...claudeUpkeepToolNames(t3Server)],
    extraArgs: keptArgs,
    settings: upkeepFlagSettings(options.settings),
    // An admin's `disableAllHooks: false` outranks the flag settings, and their policy drops this
    // lock unless they merge it: the project's and local settings, which a repository carries,
    // are not read at all, so their hooks never load.
    settingSources: ["user"],
    managedSettings: { ...options.managedSettings, allowManagedHooksOnly: true },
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
