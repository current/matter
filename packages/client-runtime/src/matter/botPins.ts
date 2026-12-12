export const BOT_PINS_STORAGE_KEY = "mattr:crew:bot-pins:v1";

export function botPinKey(environmentId: string, botId: string) {
  return JSON.stringify([environmentId, botId]);
}

export function withBotPin(pins: readonly string[], key: string, pinned: boolean) {
  const next = new Set(pins);
  if (pinned) next.add(key);
  else next.delete(key);
  return [...next];
}

/** Pins only reorder the current roster. A saved key must never resurrect a removed bot. */
export function pinnedBotsFirst<T extends { readonly key: string }>(
  ranked: readonly T[],
  pins: readonly string[],
) {
  const saved = new Set(pins);
  const seen = new Set<string>();
  const first: (T & { pinned: boolean })[] = [];
  const rest: typeof first = [];
  for (const row of ranked) {
    if (seen.has(row.key)) continue;
    seen.add(row.key);
    const pinned = saved.has(row.key);
    (pinned ? first : rest).push({ ...row, pinned });
  }
  return first.concat(rest);
}
