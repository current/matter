import type { MatterBotCardRef } from "@t3tools/contracts/matterBotCards";
import { isMatterIntegrationTool } from "./t3McpToolPresentation.ts";
import { compactDynamicToolOutput } from "./toolOutput.ts";

/** The bot card a Matter tool call placed in the timeline, if it placed one. */
export function matterCardFromToolItem(item: {
  readonly toolName: string | null | undefined;
  readonly output?: unknown;
}): MatterBotCardRef | undefined {
  if (item.output == null || !isMatterIntegrationTool(item.toolName ?? undefined)) return undefined;
  const output = compactDynamicToolOutput(item.output);
  return output?.isError ? undefined : output?.matterCard;
}
