import { query, type McpServerStatus, type Query } from "@anthropic-ai/claude-agent-sdk";
import { claudeMcpToolName, claudeMcpToolNamePart } from "@t3tools/shared/mcpApp";
import * as Effect from "effect/Effect";
import {
  claudeMcpServerPrefixOverlaps,
  claudeRulesMayCoverMcpTools,
  decodeClaudePermissionRules,
  sendClaudeControlRequest,
} from "../../../orchestration-v2/Adapters/ClaudeMcpControl.ts";
import { MatterBotGmailError } from "./gmailTypes.ts";

export interface ClaudeInbox {
  readonly id: string;
  readonly draft: boolean;
  readonly send: boolean;
  readonly call: (
    name: "search_threads" | "get_thread" | "create_draft" | "send_message",
    args: Record<string, unknown>,
  ) => Promise<unknown>;
}
const unavailable = () => new MatterBotGmailError({ reason: "sign_in" });
function connected(status: McpServerStatus) {
  const { config } = status;
  return status.status === "connected" &&
    status.scope === "claudeai" &&
    status.source === "claudeai" &&
    config?.type === "claudeai-proxy" &&
    config.url === "https://gmailmcp.googleapis.com/mcp/v1" &&
    /^claude\.ai Gmail(?: [0-9a-f]{8})?$/.test(status.name) &&
    config.id
    ? config.id
    : undefined;
}

function resolveTool(statuses: McpServerStatus[], id: string, name: string) {
  const matches = statuses.filter((s) => connected(s) === id);
  const [server] = matches;
  if (!server || matches.length !== 1 || claudeMcpServerPrefixOverlaps(statuses, server.name))
    return;
  const tools = server.tools?.filter((t) => claudeMcpToolNamePart(t.name) === name);
  const tool = tools?.[0];
  if (!tool || tools.length !== 1 || tool.name !== name) return;
  const read = name === "get_thread" || name === "search_threads";
  if (read && tool.annotations?.readOnly !== true) return;
  return claudeMcpToolName(server.name, name);
}

async function inboxes(runtime: Query, signal: AbortSignal) {
  await runtime.initializationResult();
  let servers = await runtime.mcpServerStatus();
  // Claude publishes cloud accounts asynchronously, after initialize.
  for (let i = 0; i < 24; i++) {
    const gmail = servers.filter((s) => s.name.startsWith("claude.ai Gmail"));
    if (gmail.length && gmail.every((s) => s.status !== "pending")) break;
    signal.throwIfAborted();
    await Effect.runPromise(Effect.sleep("250 millis"), { signal });
    servers = await runtime.mcpServerStatus();
  }
  const inboxes: ClaudeInbox[] = [];
  for (const server of servers) {
    const id = connected(server);
    if (
      !id ||
      !resolveTool(servers, id, "search_threads") ||
      !resolveTool(servers, id, "get_thread")
    )
      continue;
    inboxes.push({
      id,
      draft: !!resolveTool(servers, id, "create_draft"),
      send: !!resolveTool(servers, id, "send_message"),
      async call(name, args) {
        signal.throwIfAborted();
        const rules = await sendClaudeControlRequest(runtime, { subtype: "list_permission_rules" });
        const { state } = await Effect.runPromise(decodeClaudePermissionRules(rules), { signal });
        if (state.errors?.length || claudeRulesMayCoverMcpTools(state.rules, ["ask", "deny"]))
          throw new MatterBotGmailError({ reason: "forbidden" });
        const tool = resolveTool(await runtime.mcpServerStatus(), id, name);
        if (!tool) throw unavailable();
        signal.throwIfAborted();
        return sendClaudeControlRequest(runtime, {
          subtype: "mcp_call",
          tool,
          arguments: args,
          result_not_for_model: true,
        });
      },
    });
  }
  return inboxes;
}

// Only a control session to Claude Code's existing signed-in tools. No user turn,
// model request, saved transcript, project server or new sign-in.
export async function withClaudeMail<A>(
  binary: string,
  home: string,
  signal: AbortSignal,
  use: (client: { claude: ReadonlyArray<ClaudeInbox> }) => Promise<A>,
) {
  signal.throwIfAborted();
  const done = Promise.withResolvers<IteratorReturnResult<undefined>>();
  const runtime = query({
    prompt: { [Symbol.asyncIterator]: () => ({ next: () => done.promise }) },
    options: {
      pathToClaudeCodeExecutable: binary,
      cwd: home,
      settingSources: ["user"],
      tools: [],
      persistSession: false,
      canUseTool: async () => ({ behavior: "deny", message: "No model tools in a mail session." }),
    },
  });
  const close = () => {
    done.resolve({ done: true, value: undefined });
    runtime.close();
  };
  signal.addEventListener("abort", close, { once: true });
  try {
    return await use({ claude: await inboxes(runtime, signal) });
  } finally {
    signal.removeEventListener("abort", close);
    if (!signal.aborted) close();
  }
}
