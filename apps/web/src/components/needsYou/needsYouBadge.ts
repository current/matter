/**
 * What the Dock or tab badge says: the Needs you count, once the app layout has one for this
 * device, in place of upstream's count of chats notified since the window was left. It shows only
 * while the window is unfocused: the desktop shell clears the badge on focus and sends a count
 * above zero arriving then straight back as a clear, which would loop.
 */
let threads = 0;
let needsYou: number | null = null;

export function withNeedsYouBadge(threadCount: number): number {
  threads = threadCount;
  if (needsYou === null) return threadCount;
  return document.hasFocus() ? 0 : needsYou;
}

/** Records the count, or null where this device shows none; true when it changed. */
export function setNeedsYouBadge(count: number | null): boolean {
  if (count === needsYou) return false;
  needsYou = count;
  return true;
}

export const lastThreadBadge = () => threads;
