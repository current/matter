import {
  botNamesakes,
  botPinKey,
  pinnedBotsFirst,
  primaryBotsFirst,
} from "@t3tools/client-runtime/matter/bot-pins";
import type { BotIdentity, BotPendingRequest } from "@t3tools/contracts/matterBots";

export function botKey(
  bot: Pick<BotIdentity, "providerId" | "accountScopeId" | "remoteBotId">,
  primaryId: string | null,
): string {
  return bot.providerId === "matter"
    ? botPinKey(bot.accountScopeId, bot.remoteBotId)
    : JSON.stringify([primaryId, bot.providerId, bot.accountScopeId, bot.remoteBotId]);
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

/** Its computer's primary native bot, as the host reports it. */
export function isPrimaryBot(bot: Pick<BotIdentity, "providerId" | "metadata">) {
  return bot.providerId === "matter" && bot.metadata["primary"] === true;
}

function crewRank(bot: BotIdentity): number {
  if (bot.status === "working") return 0;
  if (bot.status === "error") return 1;
  if (bot.unreadCount > 0) return 2;
  return 3;
}

export function crewRows<T extends BotIdentity & { readonly disconnected?: boolean }>(
  bots: readonly T[],
  pending: readonly BotPendingRequest[],
  primaryId: string | null,
  pins: readonly string[],
  /** What the bots' inbox says: true waits on you (a card, a sign-in), false only snoozed items,
   * undefined nothing there, so the bot's reported state decides. */
  inboxNeeds: (bot: T) => boolean | undefined = () => undefined,
) {
  const namesakes = botNamesakes(
    bots
      .filter((bot) => bot.providerId === "matter")
      .map((bot) => ({
        environmentId: bot.accountScopeId,
        botId: bot.remoteBotId,
        name: bot.name,
      })),
  );
  // Crew names a bot's computer or provider only to tell it from a same-named bot elsewhere.
  const nameOf = (bot: T) => bot.name.trim().normalize().toLowerCase();
  const places = new Map<string, Set<string>>();
  for (const bot of bots) {
    const where = places.get(nameOf(bot)) ?? new Set<string>();
    where.add(JSON.stringify([bot.providerId, bot.accountScopeId]));
    places.set(nameOf(bot), where);
  }
  const ranked = bots.map((bot) => {
    const key = botKey(bot, primaryId);
    const handle = bot.metadata["handle"];
    return {
      bot,
      key,
      displayName:
        namesakes.has(key) && typeof handle === "string" && handle
          ? `${bot.name} @${handle}`
          : bot.name,
      sharesName: (places.get(nameOf(bot))?.size ?? 0) > 1,
      paused:
        bot.providerId === "matter" && !bot.disconnected && bot.metadata["activity"] === "offline",
      needsYou: !bot.disconnected && (inboxNeeds(bot) ?? botNeedsAttention(bot, pending)),
      primary: isPrimaryBot(bot),
    };
  });
  const rank = (row: (typeof ranked)[number]) => (row.needsYou ? -1 : crewRank(row.bot));
  ranked.sort((a, b) => rank(a) - rank(b));
  const rows = primaryBotsFirst(pinnedBotsFirst(ranked, pins), (row) => row.primary);
  return { rows, needsCount: rows.filter((row) => row.needsYou).length };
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
