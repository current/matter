import type { MatterBot, MatterBotHealth } from "@t3tools/contracts/matterNativeBots";

// Only an empty field removes a cap. An invalid edit must never become an unlimited bot.
export function parseTurnCap(text: string) {
  const value = text.trim();
  if (!value) return null;
  const cap = Number(value);
  return /^\d+$/.test(value) && Number.isSafeInteger(cap) && cap > 0 ? cap : undefined;
}

export function turnCapDay(serverTime: number) {
  return new Date(serverTime).toISOString().slice(0, 10);
}

export function turnCapState(
  bot: Pick<MatterBot, "id" | "enabled" | "usageCap">,
  health: readonly Pick<MatterBotHealth, "botId" | "turns" | "cap" | "parked">[] | undefined,
) {
  const row = health?.find((entry) => entry.botId === bot.id);
  const cap = bot.usageCap;
  const changed = !!row && row.cap !== cap;
  const used =
    row && !changed && Number.isSafeInteger(row.turns) && row.turns >= 0 ? row.turns : null;
  const left = used === null || cap === null ? null : Math.max(0, cap - used);
  const waiting = !!row?.parked.length;
  return { cap, used, left, changed, paused: !bot.enabled, waiting };
}
