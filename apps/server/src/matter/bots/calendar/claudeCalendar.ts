import { query, type McpServerStatus, type Query } from "@anthropic-ai/claude-agent-sdk";
import { claudeMcpToolName, claudeMcpToolNamePart } from "@t3tools/shared/mcpApp";
import * as Effect from "effect/Effect";
import {
  claudeMcpServerPrefixOverlaps,
  claudeRulesMayCoverMcpTools,
  decodeClaudePermissionRules,
  sendClaudeControlRequest,
} from "../../../orchestration-v2/Adapters/ClaudeMcpControl.ts";
import { calendarError, type CalendarMcpClient } from "./calendarTypes.ts";

/**
 * Claude Code's claude.ai Google Calendar connectors, through a control session like the Gmail
 * one: no model turn, transcript or new sign-in. Claude reports no input schemas, so only the
 * tools whose arguments this host knows are offered.
 */
const text = { type: "string" };
const KNOWN: Record<string, { readOnly: boolean; inputSchema: unknown }> = {
  list_gcal_calendars: { readOnly: true, inputSchema: { type: "object", properties: {} } },
  list_gcal_events: {
    readOnly: true,
    inputSchema: {
      type: "object",
      properties: {
        calendar_id: text,
        time_min: text,
        time_max: text,
        max_results: { type: "number" },
        page_token: text,
      },
    },
  },
  create_gcal_event: {
    readOnly: false,
    inputSchema: {
      type: "object",
      properties: {
        calendar_id: text,
        send_updates: text,
        event: {
          type: "object",
          properties: {
            summary: text,
            description: text,
            location: text,
            start: { type: "object", properties: { dateTime: text, timeZone: text } },
            end: { type: "object", properties: { dateTime: text, timeZone: text } },
            attendees: { type: "array", items: { type: "object" } },
          },
        },
      },
      required: ["event"],
    },
  },
};

export function claudeCalendarConnectors(statuses: ReadonlyArray<McpServerStatus>) {
  return statuses.flatMap(({ config, name, status, scope, source, tools }) => {
    if (
      status !== "connected" ||
      scope !== "claudeai" ||
      source !== "claudeai" ||
      config?.type !== "claudeai-proxy" ||
      !config.id?.trim() ||
      !/^claude\.ai Google Calendar(?: [0-9a-f]{8})?$/.test(name) ||
      !tools ||
      statuses.filter(
        (s) =>
          s.name === name || (s.config?.type === "claudeai-proxy" && s.config.id === config.id),
      ).length !== 1 ||
      claudeMcpServerPrefixOverlaps(statuses, name)
    )
      return [];
    const offered = Object.entries(KNOWN).flatMap(([tool, known]) => {
      const matches = tools.filter((t) => claudeMcpToolNamePart(t.name) === tool);
      const [match] = matches;
      return matches.length === 1 &&
        match?.name === tool &&
        (match.annotations?.readOnly === true) === known.readOnly
        ? [tool]
        : [];
    });
    if (!offered.includes("list_gcal_calendars") || !offered.includes("list_gcal_events"))
      return [];
    return [{ id: config.id, server: name, tools: offered }];
  });
}

async function connectors(runtime: Query, signal: AbortSignal) {
  await runtime.initializationResult();
  let servers = await runtime.mcpServerStatus();
  // Claude publishes cloud accounts after initialize.
  for (let i = 0; i < 24; i++) {
    const found = servers.filter((s) => s.name.startsWith("claude.ai Google Calendar"));
    if (found.length && found.every((s) => s.status !== "pending")) break;
    signal.throwIfAborted();
    await Effect.runPromise(Effect.sleep("250 millis"), { signal });
    servers = await runtime.mcpServerStatus();
  }
  return claudeCalendarConnectors(servers).map(({ id, tools }) => {
    const client: CalendarMcpClient & { readonly id: string } = {
      id,
      tools: tools.map((name) => ({
        name,
        inputSchema: KNOWN[name]?.inputSchema,
        annotations: { readOnly: KNOWN[name]?.readOnly },
      })),
      async call(name, args) {
        signal.throwIfAborted();
        const rules = await sendClaudeControlRequest(runtime, { subtype: "list_permission_rules" });
        const { state } = await Effect.runPromise(decodeClaudePermissionRules(rules), { signal });
        if (state.errors?.length || claudeRulesMayCoverMcpTools(state.rules, ["ask", "deny"]))
          throw calendarError("forbidden");
        const current = claudeCalendarConnectors(await runtime.mcpServerStatus()).find(
          (c) => c.id === id,
        );
        if (!current?.tools.includes(name)) throw calendarError("sign_in");
        signal.throwIfAborted();
        return sendClaudeControlRequest(runtime, {
          subtype: "mcp_call",
          tool: claudeMcpToolName(current.server, name),
          arguments: args,
          result_not_for_model: true,
        });
      },
    };
    return client;
  });
}

export async function withClaudeCalendars<A>(
  binary: string,
  home: string,
  signal: AbortSignal,
  use: (clients: ReadonlyArray<CalendarMcpClient & { readonly id: string }>) => Promise<A>,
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
      canUseTool: async () => ({
        behavior: "deny",
        message: "No model tools in a calendar session.",
      }),
    },
  });
  const close = () => {
    done.resolve({ done: true, value: undefined });
    runtime.close();
  };
  signal.addEventListener("abort", close, { once: true });
  try {
    return await use(await connectors(runtime, signal));
  } finally {
    signal.removeEventListener("abort", close);
    if (!signal.aborted) close();
  }
}
