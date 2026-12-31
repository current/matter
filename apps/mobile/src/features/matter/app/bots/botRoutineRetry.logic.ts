import { matterBotMainThreadId } from "@t3tools/contracts/matterNativeBots";
import type {
  MatterRoutineRetryRequest,
  MatterRoutineWatchState,
} from "@t3tools/contracts/matterRoutineTriggers";
import type { ScheduledTask } from "@t3tools/contracts/scheduledTask";

import { requestRoutineRetry } from "../api/matterBotRoutineRetry";

type Turn = NonNullable<MatterRoutineWatchState["lastProblem"]>;

export function routineRetry(
  task: Pick<
    ScheduledTask,
    "botId" | "threadId" | "matterTrigger" | "matterWatch" | "schedule" | "matterInputs"
  >,
  botId: string,
  turn: Turn,
) {
  const retry = task.matterWatch?.retry;
  const problem = task.matterWatch?.lastProblem;
  if (
    !retry ||
    !problem ||
    retry.sourceMessageId !== problem.messageId ||
    retry.sourceMessageId !== turn.messageId ||
    !turn.runId ||
    problem.runId !== turn.runId ||
    problem.status !== turn.status ||
    problem.startedAt !== turn.startedAt ||
    problem.threadId !== turn.threadId ||
    (turn.status !== "failed" && turn.status !== "interrupted") ||
    (task.matterTrigger?.type !== "watch" && task.matterTrigger?.type !== "gmail") ||
    task.schedule.type !== "interval" ||
    task.matterInputs?.invalid ||
    task.matterInputs?.files.length ||
    task.botId !== botId ||
    task.threadId !== matterBotMainThreadId(botId) ||
    turn.threadId !== task.threadId ||
    (retry.turn &&
      (retry.turn.threadId !== task.threadId ||
        retry.turn.messageId === turn.messageId ||
        retry.turn.runId === turn.runId))
  )
    return null;
  return retry;
}

type Source = Omit<MatterRoutineRetryRequest, "action" | "reviewKey">;
export type RetryView =
  | { status: "idle" | "loading" | "sending" | "error" | "uncertain" | "unavailable" }
  | { status: "ready"; text: string }
  | { status: "recorded"; turn: Turn };

// A retained native callback must still own this exact screen state, even before React
// commits the next render or when a later review returns the same key.
export function createRoutineRetry(
  { runId, ...source }: Source & Pick<Turn, "runId">,
  initial: RetryView,
  publish: (view: RetryView) => void,
  current: () => boolean,
  refresh: () => void,
) {
  let view = initial;
  let reviewKey: string | null = null;
  let controller: AbortController | null = null;
  function show(next: RetryView, key: string | null = null) {
    reviewKey = key;
    view = next;
    publish(next);
  }
  return {
    mount() {
      controller = new AbortController();
      return () => {
        reviewKey = null;
        controller?.abort();
        controller = null;
      };
    },
    cancel(expected: RetryView) {
      if (controller && view === expected && expected.status === "ready") show({ status: "idle" });
    },
    async request(expected: RetryView) {
      const signal = controller?.signal;
      if (!signal || view !== expected) return;
      if (
        expected.status === "loading" ||
        expected.status === "sending" ||
        expected.status === "recorded"
      )
        return;
      if (!current()) {
        show({ status: "unavailable" });
        return;
      }
      let body: MatterRoutineRetryRequest;
      if (expected.status === "ready") {
        if (!reviewKey) return;
        body = { ...source, action: "retry", reviewKey };
      } else {
        body = { ...source, action: "review" };
      }
      const pending: RetryView = { status: body.action === "review" ? "loading" : "sending" };
      show(pending);
      const allowed = () => !signal.aborted && view === pending && current();
      const result = await requestRoutineRetry(body, runId, signal, allowed).catch(() => null);
      if (signal.aborted || view !== pending) return;
      if (!current()) {
        show({ status: "unavailable" });
        return;
      }
      if (result?.status === "ready") {
        show({ status: "ready", text: result.text }, result.reviewKey);
        return;
      }
      show(result ?? { status: body.action === "retry" ? "uncertain" : "error" });
      if (
        body.action === "retry" ||
        result?.status === "recorded" ||
        result?.status === "unavailable"
      )
        refresh();
    },
  };
}
