import type { MatterRoutineWatchState } from "@t3tools/contracts/matterRoutineTriggers";

export function watchReplyRetry(
  watch: MatterRoutineWatchState | undefined,
  source: MatterRoutineWatchState["lastProblem"],
) {
  const retry = watch?.retry;
  const turn = retry?.turn;
  return source?.runId &&
    (source.status === "failed" || source.status === "interrupted") &&
    watch?.lastProblem?.messageId === source.messageId &&
    retry?.sourceMessageId === source.messageId &&
    turn?.threadId === source.threadId &&
    turn.messageId !== source.messageId &&
    turn.runId !== source.runId
    ? turn
    : undefined;
}
