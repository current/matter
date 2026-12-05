/**
 * Chats whose composer takes the keyboard as it mounts. Home's send leaves the keyboard up; the
 * new chat's field becomes first responder while Home's still is, so the keyboard never drops.
 * Home keeps its field until the chat's has mounted: a chat slow to open would otherwise leave
 * nothing holding the keyboard.
 */
const handedOff = new Map<string, Set<() => void>>();

export function handOffComposerFocus(threadKey: string) {
  if (!handedOff.has(threadKey)) handedOff.set(threadKey, new Set());
}

export function isComposerFocusHandedOff(threadKey: string): boolean {
  return handedOff.has(threadKey);
}

/** The chat's field has joined the window, taking the keyboard or (hidden) declining it. */
export function clearComposerFocusHandoff(threadKey: string) {
  const waiting = handedOff.get(threadKey);
  handedOff.delete(threadKey);
  for (const run of waiting ?? []) run();
}

/** Runs `run` once the chat's field has settled the handoff, at once when none is pending. */
export function afterComposerFocusHandoff(threadKey: string, run: () => void): () => void {
  const waiting = handedOff.get(threadKey);
  if (waiting === undefined) {
    run();
    return () => {};
  }
  waiting.add(run);
  return () => waiting.delete(run);
}
