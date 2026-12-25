const NAME_LIMIT = 24;

/** A guest types their own name, so it may take only so much of the owner's title and menus. */
export function shortGuestName(name: string): string {
  const letters = Array.from(name.trim());
  return letters.length <= NAME_LIMIT
    ? letters.join("")
    : `${letters
        .slice(0, NAME_LIMIT - 1)
        .join("")
        .trimEnd()}…`;
}
