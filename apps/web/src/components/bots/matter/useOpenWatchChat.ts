import {
  AuthOrchestrationReadScope,
  isMatterBotDirectChat,
  type EnvironmentId,
  type MatterBot,
  type OrchestrationV2ThreadShell,
  type ScheduledTask,
} from "@t3tools/contracts";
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
