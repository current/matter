import type { McpServerStatus } from "@anthropic-ai/claude-agent-sdk";
import { claudeMcpToolNamePart } from "@t3tools/shared/mcpApp";
import { claudeMcpServerPrefixOverlaps } from "../../../orchestration-v2/Adapters/ClaudeMcpControl.ts";

// Use the same trust and routing checks for the desktop control session and a live bot.
export function claudeGmailConnectors(statuses: ReadonlyArray<McpServerStatus>) {
  return statuses.flatMap(({ config, name, status, scope, source, tools }) => {
    if (
      status !== "connected" ||
      scope !== "claudeai" ||
      source !== "claudeai" ||
      config?.type !== "claudeai-proxy" ||
      config.url !== "https://gmailmcp.googleapis.com/mcp/v1" ||
      !config.id?.trim() ||
      !/^claude\.ai Gmail(?: [0-9a-f]{8})?$/.test(name) ||
      !tools ||
      statuses.filter(
        (s) =>
          s.name === name || (s.config?.type === "claudeai-proxy" && s.config.id === config.id),
      ).length !== 1 ||
      claudeMcpServerPrefixOverlaps(statuses, name)
    )
      return [];
    const has = (tool: string, read: boolean) => {
      const matches = tools.filter((t) => claudeMcpToolNamePart(t.name) === tool);
      const [match] = matches;
      return (
        matches.length === 1 &&
        match?.name === tool &&
        (read ? match.annotations?.readOnly === true : match.annotations?.readOnly !== true)
      );
    };
    const legacy = tools.some((t) => t.name === "gmail_get_profile");
    const reads = legacy
      ? ["gmail_get_profile", "gmail_search_messages", "gmail_read_thread"]
      : ["search_threads", "get_thread"];
    if (!reads.every((tool) => has(tool, true))) return [];
    // The legacy CLI provides no send schema.
    const writes = legacy ? ["gmail_create_draft"] : ["create_draft", "send_message"];
    return [
      {
        id: config.id,
        server: name,
        tools: [...reads, ...writes.filter((tool) => has(tool, false))],
      },
    ];
  });
}
