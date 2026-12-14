/**
 * The bots' share of the dock badge. `setNotificationBadge` adds it to its own count only while
 * the window is unfocused: the desktop shell clears the badge on focus and sends a count above
 * zero arriving then straight back as a clear, which would loop.
 */
let base = 0;
let bots = 0;

export function withMatterBotBadge(count: number): number {
  base = count;
  return count + (bots > 0 && !document.hasFocus() ? bots : 0);
}

/** Records the bots that need you; the caller sends `matterBotBadgeBase()` again to apply it. */
export function setMatterBotBadge(count: number): boolean {
  if (count === bots) return false;
  bots = count;
  return true;
}

export const matterBotBadgeBase = () => base;
