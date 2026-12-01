// A focused surface claims the presses it handles itself (the design canvas), so the app's
// shortcut resolver ignores them instead of running a command bound to the same keys.
type ShortcutClaim = (event: KeyboardEvent) => boolean;

const claims = new Set<ShortcutClaim>();

export function claimShortcuts(claim: ShortcutClaim): () => void {
  claims.add(claim);
  return () => {
    claims.delete(claim);
  };
}

export function isShortcutClaimed(event: unknown): boolean {
  if (claims.size === 0 || typeof KeyboardEvent === "undefined") return false;
  if (!(event instanceof KeyboardEvent)) return false;
  for (const claim of claims) if (claim(event)) return true;
  return false;
}
