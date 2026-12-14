export const BOT_PINS_STORAGE_KEY = "mattr:crew:bot-pins:v1";

export function botPinKey(environmentId: string, botId: string) {
  return JSON.stringify([environmentId, botId]);
}

/** Only bots that would otherwise have the same name on the same host need a handle. */
export function botNamesakes(
  roster: readonly { environmentId: string; botId: string; name: string }[],
) {
  const first = new Map<string, string>();
  const duplicates = new Set<string>();
  for (const { environmentId, name, botId } of roster) {
    const nameKey = JSON.stringify([environmentId, name.trim().normalize().toLowerCase()]);
    const key = botPinKey(environmentId, botId);
    const previous = first.get(nameKey);
    if (previous === undefined) first.set(nameKey, key);
    else if (previous !== key) {
      duplicates.add(previous);
      duplicates.add(key);
    }
  }
  return duplicates;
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

/** A computer's primary bot leads, ahead of pins; each computer may have one. */
export function primaryBotsFirst<T>(rows: readonly T[], isPrimary: (row: T) => boolean) {
  return [...rows.filter(isPrimary), ...rows.filter((row) => !isPrimary(row))];
}
