import type { McpServerTransport } from "@t3tools/contracts/agentTools";
import type { MatterSharedMcpScope } from "@t3tools/contracts/matterSharedMcp";

type StdioTransport = Extract<McpServerTransport, { readonly type: "stdio" }>;

/**
 * Servers that keep nothing per client: each call carries its whole input and reads the
 * machine's own sign-in (gcloud, AWS), or a public index. One copy serves every chat.
 */
const MACHINE_PACKAGES = [
  "gcloud-mcp",
  "@google-cloud/gcloud-mcp",
  "@google-cloud/observability-mcp",
  "@google-cloud/storage-mcp",
  "mcp-proxy-for-aws",
  "awslabs.aws-api-mcp-server",
  "awslabs.aws-documentation-mcp-server",
  "awslabs.core-mcp-server",
  "@upstash/context7-mcp",
  "@modelcontextprotocol/server-everything",
  "mcp-server-fetch",
  "mcp-server-time",
];

/**
 * Servers that hold a browser, a device or a conversation per client: two chats on one copy
 * would drive the same page or read each other's state.
 */
const PER_CHAT_PATTERN =
  /playwright|puppeteer|chrome-devtools|browser|selenium|sequential-?thinking|computer-use|xcodebuild|ios-simulator|android|adb\b|terminal|shell|tmux/i;

/**
 * An argument naming the working folder: a relative path or the shell's $PWD. A chat's folder
 * may be its own worktree, which a project-wide copy (run in the project folder) never sees.
 */
const READS_CWD = /^(\.{1,2})(\/|$)|\$\{?PWD\}?/;

const words = (transport: StdioTransport) => [transport.command, ...transport.args];

/**
 * The scope Matter suggests for a stdio server: per chat for anything that keeps a browser or
 * session or reads its working folder, the whole machine only for known stateless servers, and
 * per project otherwise.
 */
export function suggestedSharedMcpScope(transport: McpServerTransport): MatterSharedMcpScope {
  if (transport.type !== "stdio") return "off";
  const all = words(transport);
  if (all.some((word) => PER_CHAT_PATTERN.test(word))) return "off";
  if (all.some((word) => READS_CWD.test(word))) return "off";
  const known = all.some((word) =>
    MACHINE_PACKAGES.some(
      (name) => word === name || word.startsWith(`${name}@`) || word.endsWith(`/${name}`),
    ),
  );
  return known ? "machine" : "project";
}

/** Where a server runs for a session under current settings; `off` keeps the provider's own copy. */
export function sharedMcpScope(
  settings: {
    readonly matterSharedMcpEnabled: boolean;
    readonly matterSharedMcpScopes: Readonly<Record<string, MatterSharedMcpScope>>;
  },
  name: string,
  transport: McpServerTransport,
): MatterSharedMcpScope {
  if (!settings.matterSharedMcpEnabled || transport.type !== "stdio") return "off";
  return settings.matterSharedMcpScopes[name] ?? suggestedSharedMcpScope(transport);
}
