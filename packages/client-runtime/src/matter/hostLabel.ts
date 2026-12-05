/** Drops a possessive owner prefix ("Christopher’s MacBook Pro" → "MacBook Pro"). */
export function shortHostLabel(label: string): string {
  const match = /^\S+?['’]s\s+(.+)$/u.exec(label.trim());
  return match?.[1]?.trim() || label.trim();
}
