/** The menu id both clients give Matter's Mark as read. */
export const MATTER_MARK_READ_MENU_ID = "matter:mark-read";

/**
 * Upstream's thread menu offers Mark unread only; an unread thread gets its reverse in the same
 * place, or after Rename when upstream left Mark unread out.
 */
export function withMatterMarkRead<T extends { readonly id?: string | undefined }>(
  entries: ReadonlyArray<T>,
  unread: boolean,
  markRead: T,
): ReadonlyArray<T> {
  if (!unread) return entries;
  if (entries.some((entry) => entry.id === "mark-unread")) {
    return entries.map((entry) => (entry.id === "mark-unread" ? markRead : entry));
  }
  return entries.flatMap((entry) => (entry.id === "rename" ? [entry, markRead] : [entry]));
}

/** The menu id both clients give the submenu that holds the rarer way to put a chat away. */
export const MATTER_MORE_MENU_ID = "matter:more";

/**
 * Archive and Hide sat side by side with nothing to tell them apart. Archive (`settle` upstream)
 * says what it does, and Hide (`archive` upstream) moves into a More submenu in its old place.
 */
export function withMatterHideUnderMore<T extends { readonly id?: string | undefined }>(
  entries: ReadonlyArray<T>,
  explainArchive: (entry: T) => T,
  more: (hide: T) => T,
): ReadonlyArray<T> {
  return entries.map((entry) =>
    entry.id === "settle" ? explainArchive(entry) : entry.id === "archive" ? more(entry) : entry,
  );
}
