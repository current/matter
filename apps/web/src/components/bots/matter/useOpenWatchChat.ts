import { AuthOrchestrationReadScope } from "@t3tools/contracts/auth";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { MatterBot } from "@t3tools/contracts/matterNativeBots";
import {
  isMatterBotDirectChat,
  type OrchestrationV2ThreadShell,
} from "@t3tools/contracts/orchestrationV2";
import type { ScheduledTask } from "@t3tools/contracts/scheduledTask";
import { useEnvironmentScope } from "../../../state/session";
import { requestMatterMessageReveal } from "../../chat/matterMessageReply.matter";
import { useOpenThreadPage } from "../../workflows/WorkflowThreadPane";
import type { botWatchOutcome } from "./botWatchOutcome";

export type WatchChat = ReturnType<ReturnType<typeof useOpenWatchChat>>;

export function useOpenWatchChat(
  environmentId: EnvironmentId | null,
  bot: MatterBot | null,
  chat: OrchestrationV2ThreadShell | null | undefined,
) {
  const canRead = useEnvironmentScope(environmentId, AuthOrchestrationReadScope);
  const openThread = useOpenThreadPage();
  return (task: ScheduledTask, watch: ReturnType<typeof botWatchOutcome>) => {
    const problem = watch?.problem;
    if (
      !environmentId ||
      !canRead ||
      !bot ||
      !chat ||
      !problem?.messageId ||
      task.botId !== bot.id ||
      problem.threadId !== task.threadId ||
      chat.id !== problem.threadId ||
      chat.projectId !== task.projectId ||
      (bot.projectId !== null && bot.projectId !== chat.projectId)
    )
      return undefined;
    return {
      canRetry:
        chat.handoff?.state !== "departing" && isMatterBotDirectChat(chat, problem.threadId),
      open: () => {
        const ref = { environmentId, threadId: problem.threadId };
        requestMatterMessageReveal({ ...ref, messageId: problem.messageId });
        openThread(ref);
      },
    };
  };
}
