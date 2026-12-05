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
