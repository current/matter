// Claude Code connects MCP servers in the background and can hold just the first request for them.
// A resume must wait: tools its history announced from a server still connecting are reported
// "no longer available, do not search". 7 s (counted from about 1 s after spawn) matches what a
// blocking connect plus the CLI's default hold covered. Fresh sessions rely on ToolSearch waiting.
const CLAUDE_RESUME_MCP_WAIT_MS = "7000";

const CLAUDE_FALSY = new Set(["0", "false", "no", "off"]);

// Claude Code 2.1.332 sends MCP tools upfront for a falsy ENABLE_TOOL_SEARCH, auto:N with N >= 100,
// or CLAUDE_CODE_DISABLE_EXPERIMENTAL_BETAS; then only its default hold gets them into turn 1.
export function claudeToolSearchOff(readEnv: (name: string) => string | undefined): boolean {
  const disableBetas = readEnv("CLAUDE_CODE_DISABLE_EXPERIMENTAL_BETAS")?.trim().toLowerCase();
  if (disableBetas !== undefined && disableBetas !== "" && !CLAUDE_FALSY.has(disableBetas)) {
    return true;
  }
  const value = readEnv("ENABLE_TOOL_SEARCH")?.trim().toLowerCase();
  if (value === undefined) return false;
  if (CLAUDE_FALSY.has(value)) return true;
  if (!value.startsWith("auto:")) return false;
  const percent = Number.parseInt(value.slice("auto:".length), 10);
  return Number.isFinite(percent) && percent >= 100;
}

export function claudeMcpStartupEnvironment(
  environment: NodeJS.ProcessEnv,
  resume: boolean,
  toolSearchOff: boolean,
): { readonly CLAUDE_CODE_MCP_STARTUP_WAIT_MS: string } | undefined {
  if (
    environment.MCP_CONNECTION_NONBLOCKING !== undefined ||
    environment.CLAUDE_CODE_MCP_STARTUP_WAIT_MS !== undefined
  ) {
    return undefined;
  }
  if (resume) return { CLAUDE_CODE_MCP_STARTUP_WAIT_MS: CLAUDE_RESUME_MCP_WAIT_MS };
  return toolSearchOff ? undefined : { CLAUDE_CODE_MCP_STARTUP_WAIT_MS: "0" };
}
