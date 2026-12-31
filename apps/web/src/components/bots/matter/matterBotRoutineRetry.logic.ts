import { AuthOrchestrationOperateScope } from "@t3tools/contracts/auth";
import { matterBotMainThreadId, type MatterBot } from "@t3tools/contracts/matterNativeBots";
import {
  MatterRoutineRetryResponse,
  type MatterRoutineRetryRequest,
  type MatterRoutineWatchState,
} from "@t3tools/contracts/matterRoutineTriggers";
import type { ScheduledTask } from "@t3tools/contracts/scheduledTask";
import * as Equal from "effect/Equal";
import type * as AtomRegistry from "effect/reactivity/AtomRegistry";
import * as Schema from "effect/Schema";

import { matterApiConfigFor, matterApiFetch } from "../../../addons/matterApi";
import { getDocumentActivity } from "../../../lib/documentActivity";
import { environmentSession, sessionHasScope } from "../../../state/session";
import { currentBotDayHost, type BotDayHost } from "./useBotDayHosts";

export type WatchTurn = NonNullable<MatterRoutineWatchState["lastProblem"]>;
export type RetryReview = Extract<MatterRoutineRetryResponse, { status: "ready" }>;

type WatchBot = Pick<MatterBot, "id" | "mainThreadId" | "projectId" | "archivedAt" | "enabled">;
type WatchTask = Pick<
  ScheduledTask,
  | "id"
  | "botId"
  | "threadId"
  | "projectId"
  | "matterTrigger"
  | "matterWatch"
  | "enabled"
  | "blockedByPolicy"
>;

export function retryForProblem(bot: WatchBot, task: WatchTask, problem: WatchTurn) {
  const { lastProblem, retry } = task.matterWatch ?? {};
  if (
    !retry ||
    retry.sourceMessageId !== problem.messageId ||
    !Equal.equals(lastProblem, problem) ||
    !problem.runId ||
    (problem.status !== "failed" && problem.status !== "interrupted") ||
    (task.matterTrigger?.type !== "watch" && task.matterTrigger?.type !== "gmail") ||
    task.botId !== bot.id ||
    task.threadId !== problem.threadId ||
    bot.mainThreadId !== problem.threadId ||
    bot.mainThreadId !== matterBotMainThreadId(bot.id) ||
    (bot.projectId !== null && bot.projectId !== task.projectId)
  )
    return null;
  if (retry.turn) return validRetryTurn(retry.turn, problem) ? retry : null;
  return bot.enabled && bot.archivedAt === null && task.enabled && !task.blockedByPolicy
    ? retry
    : null;
}

function validRetryTurn(turn: WatchTurn, problem: WatchTurn) {
  return (
    turn.threadId === problem.threadId &&
    turn.messageId !== problem.messageId &&
    turn.runId !== problem.runId
  );
}

const isResponse = Schema.is(MatterRoutineRetryResponse);

export async function requestRoutineRetry(
  registry: AtomRegistry.AtomRegistry,
  host: BotDayHost,
  bot: WatchBot,
  task: WatchTask,
  problem: WatchTurn,
  signal: AbortSignal,
  review?: RetryReview,
): Promise<
  Exclude<MatterRoutineRetryResponse, { status: "unavailable" }> | "unavailable" | "unknown"
> {
  const { environmentId } = host;
  const current = () => {
    const { visible, focused } = getDocumentActivity();
    return (
      !signal.aborted &&
      visible &&
      focused &&
      currentBotDayHost(registry, host) &&
      sessionHasScope(
        registry.get(environmentSession.sessionStateAtom(environmentId)),
        AuthOrchestrationOperateScope,
      )
    );
  };
  const matches = (value: MatterRoutineRetryResponse) =>
    value.environmentId === environmentId &&
    value.botId === bot.id &&
    value.taskId === task.id &&
    value.messageId === problem.messageId;
  const retry = retryForProblem(bot, task, problem);
  if (!current() || !retry || retry.turn || (review && !matches(review))) return "unavailable";

  const source = { environmentId, botId: bot.id, taskId: task.id, messageId: problem.messageId };
  const body: MatterRoutineRetryRequest = review
    ? { ...source, action: "retry", reviewKey: review.reviewKey }
    : { ...source, action: "review" };
  const config = matterApiConfigFor(host.prepared);
  const response = await matterApiFetch(
    config,
    `/api/mattr/native-bots/${encodeURIComponent(bot.id)}/routines/retry`,
    {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
      signal,
    },
  );
  if (
    !current() ||
    response.redirected ||
    !response.url ||
    new URL(response.url).origin !== new URL(config.baseUrl).origin
  )
    return "unavailable";
  if (!response.ok) return response.status === 409 ? "unavailable" : "unknown";
  const data: unknown = await response.json();
  if (!current() || !isResponse(data) || !matches(data)) return "unknown";
  if (data.status === "unavailable") return "unavailable";
  if (data.status === "ready") return review || !data.text.trim() ? "unknown" : data;
  if (!validRetryTurn(data.turn, problem)) return "unknown";
  return data;
}
