import {
  AuthOrchestrationReadScope,
  type EnvironmentId,
  type MatterBot,
  type ScheduledTask,
  type ThreadId,
} from "@t3tools/contracts";
import { useEnvironmentScope } from "../../../state/session";
import { requestMatterMessageReveal } from "../../chat/matterMessageReply.matter";
import { useOpenThreadPage } from "../../workflows/WorkflowThreadPane";
import type { botWatchOutcome } from "./botWatchOutcome";

export function useOpenWatchChat(
  environmentId: EnvironmentId | null,
  bot: MatterBot | null,
  chat: { readonly id: ThreadId; readonly projectId: string } | null | undefined,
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
    return () => {
      const ref = { environmentId, threadId: problem.threadId };
      requestMatterMessageReveal({ ...ref, messageId: problem.messageId });
      openThread(ref);
    };
  };
}
