import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import type { BotIdentity, EnvironmentId, MatterBotWithActivity } from "@t3tools/contracts";

import type { IslandBot, IslandBotCommand } from "../../../../matter/island/types";

type BotTarget = Pick<
  BotIdentity,
  "providerId" | "accountScopeId" | "remoteBotId" | "defaultConversationId"
>;

export function islandBotKey(environmentId: EnvironmentId, bot: BotTarget) {
  return JSON.stringify([
    environmentId,
    bot.providerId,
    bot.accountScopeId,
    bot.remoteBotId,
    bot.defaultConversationId,
  ]);
}

type BotShell = Pick<
  EnvironmentThreadShell,
  | "id"
  | "projectId"
  | "environmentId"
  | "archivedAt"
  | "hasPendingApprovals"
  | "hasPendingUserInput"
  | "pendingSubagentRequest"
  | "hasActionableProposedPlan"
> & {
  runtime: Pick<NonNullable<EnvironmentThreadShell["runtime"]>, "activeRunId" | "status"> | null;
};

export function islandBotState(
  bot: Pick<BotIdentity, "status">,
  shell: BotShell | null,
  needsYou: boolean,
  offline: boolean,
): IslandBot["state"] {
  if (offline || bot.status === "offline") return "offline";
  if (
    needsYou ||
    shell?.hasPendingApprovals ||
    shell?.hasPendingUserInput ||
    shell?.pendingSubagentRequest ||
    shell?.hasActionableProposedPlan
  )
    return "needs-you";
  if (
    shell?.runtime?.status === "waiting" ||
    shell?.runtime?.status === "queued" ||
    bot.status === "suspended"
  )
    return "waiting";
  if (shell?.runtime?.activeRunId || bot.status === "working") return "working";
  if (bot.status === "error") return "error";
  return "idle";
}

// The roster can be a cached remote read. A fresh bot and a live main chat must still
// describe the same action, including the exact run the user chose to interrupt.
export function currentBotCommand(
  action: IslandBotCommand,
  environmentId: EnvironmentId,
  bot: BotTarget,
  fresh: Pick<
    MatterBotWithActivity,
    "id" | "projectId" | "enabled" | "archivedAt" | "mainThreadId" | "activity" | "signInSite"
  >,
  shell: BotShell | null,
) {
  if (
    bot.providerId !== "matter" ||
    bot.accountScopeId !== environmentId ||
    action.key !== islandBotKey(environmentId, bot) ||
    fresh.id !== bot.remoteBotId ||
    !fresh.enabled ||
    fresh.archivedAt !== null ||
    fresh.signInSite ||
    fresh.mainThreadId !== bot.defaultConversationId ||
    !shell ||
    shell.archivedAt !== null ||
    shell.environmentId !== environmentId ||
    shell.id !== fresh.mainThreadId ||
    (fresh.projectId !== null && fresh.projectId !== shell.projectId) ||
    islandBotState({ status: "idle" }, shell, false, false) !== fresh.activity
  )
    return null;
  if (action.type === "stop-bot") {
    const runId = shell.runtime?.activeRunId;
    return fresh.activity === "working" && runId && runId === action.runId
      ? { type: "stop" as const, input: { threadId: shell.id, runId } }
      : null;
  }
  return fresh.activity === "idle" && typeof action.text === "string" && action.text.trim()
    ? { type: "reply" as const, text: action.text.trim() }
    : null;
}
