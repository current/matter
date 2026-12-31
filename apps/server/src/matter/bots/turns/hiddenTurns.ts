import {
  CommandId,
  MessageId,
  type ProjectId,
  type ThreadId,
} from "@t3tools/contracts/baseSchemas";
import type { ThreadManagementServiceShape } from "../../../orchestration-v2/ThreadManagementService.ts";

export function mcpConnectedPrompt(name: string): string {
  return `The user just connected the MCP server ${JSON.stringify(name)} from its approval card, so its tools are available now. Carry on with what they asked for. If nothing is left to do, confirm in one short sentence.`;
}

export function appConnectedPrompt(name: string, toolPrefix?: string): string {
  const source = toolPrefix ? ` Use tools prefixed with ${JSON.stringify(toolPrefix)}.` : "";
  return `The user just connected ${JSON.stringify(name)} from the chat card.${source} Continue any unfinished work that was waiting for this app. If none remains, briefly confirm the connection.`;
}

export function dispatchHiddenBotTurn(
  threads: Pick<ThreadManagementServiceShape, "sendToThread">,
  input: {
    threadId: ThreadId;
    projectId: ProjectId;
    id: string;
    text: string;
    trigger: "created" | "follow_up" | "routine" | "reaction";
  },
) {
  return threads.sendToThread({
    threadId: input.threadId,
    projectId: input.projectId,
    commandId: CommandId.make(input.id),
    messageId: MessageId.make(input.id),
    text: input.text,
    trigger: input.trigger,
    hiddenPrompt: true,
    attachments: [],
    mode: "queue",
    createdBy: "system",
    creationSource: "server",
    ...(input.trigger === "routine"
      ? { freshContext: true, refuseWhileRequestPending: { clearedRemoteTaskIds: [] } }
      : {}),
  });
}

export const isDailyCheckIn = (id: string) => id.startsWith("matter-daily-check-in:");
