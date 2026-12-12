import { query, type Query } from "@anthropic-ai/claude-agent-sdk";
import { claudeMcpToolName } from "@t3tools/shared/mcpApp";
import * as Effect from "effect/Effect";
import {
  claudeRulesMayCoverMcpTools,
  decodeClaudePermissionRules,
  sendClaudeControlRequest,
} from "../../../orchestration-v2/Adapters/ClaudeMcpControl.ts";
import { claudeGmailConnectors } from "./claudeGmailConnectors.ts";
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
  for (const { id, tools } of claudeGmailConnectors(servers)) {
    if (!tools.includes("search_threads")) continue;
    inboxes.push({
      id,
      draft: tools.includes("create_draft"),
      send: tools.includes("send_message"),
      async call(name, args) {
        signal.throwIfAborted();
        const rules = await sendClaudeControlRequest(runtime, { subtype: "list_permission_rules" });
        const { state } = await Effect.runPromise(decodeClaudePermissionRules(rules), { signal });
        if (state.errors?.length || claudeRulesMayCoverMcpTools(state.rules, ["ask", "deny"]))
          throw new MatterBotGmailError({ reason: "forbidden" });
        const current = claudeGmailConnectors(await runtime.mcpServerStatus()).find(
          (c) => c.id === id,
        );
        if (!current?.tools.includes(name)) throw unavailable();
        signal.throwIfAborted();
        return sendClaudeControlRequest(runtime, {
          subtype: "mcp_call",
          tool: claudeMcpToolName(current.server, name),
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
