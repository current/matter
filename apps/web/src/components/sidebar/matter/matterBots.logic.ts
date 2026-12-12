import type { BotIdentity, BotPendingRequest } from "@t3tools/contracts";

export function botKey(
  bot: Pick<BotIdentity, "providerId" | "accountScopeId" | "remoteBotId">,
): string {
  return JSON.stringify([bot.providerId, bot.accountScopeId, bot.remoteBotId]);
}

/**
 * A Bot belongs in Needs You only when it is blocked on the user: a waiting status, an open
 * pending request, or provider-reported asks. Unread briefings alone stay in Crew.
 */
export function botNeedsAttention(
  bot: BotIdentity,
  pending: ReadonlyArray<BotPendingRequest>,
): boolean {
  if (bot.status === "waiting_for_user" || bot.status === "waiting_for_approval") return true;
  if (
    pending.some(
      (request) =>
        request.providerId === bot.providerId &&
        request.accountScopeId === bot.accountScopeId &&
        request.botId === bot.remoteBotId,
    )
  ) {
    return true;
  }
  const asks = bot.metadata["pendingAsks"];
  return typeof asks === "number" && asks > 0;
}

function crewRank(bot: BotIdentity): number {
  if (bot.status === "working") return 0;
  if (bot.status === "error") return 1;
  if (bot.unreadCount > 0) return 2;
  return 3;
}

/** Working, failing and unread Bots first; the rest keep their provider order. */
export function rankCrew<T extends BotIdentity>(bots: ReadonlyArray<T>): ReadonlyArray<T> {
  return bots
    .map((bot, index) => ({ bot, index }))
    .toSorted((a, b) => crewRank(a.bot) - crewRank(b.bot) || a.index - b.index)
    .map(({ bot }) => bot);
}

export { shortHostLabel } from "@t3tools/client-runtime/matter/host-label";

export type HostDotTone = "error" | "connecting" | "update" | null;

/** Healthy and up to date shows no dot; only a lost connection is red. */
export function hostDotTone(
  phase: string | undefined,
  updateStatus: string | undefined,
): HostDotTone {
  if (phase === "offline" || phase === "blocked" || phase === "backoff") return "error";
  if (phase === "connecting") return "connecting";
  if (updateStatus === "available" || updateStatus === "downloaded") return "update";
  return null;
}
