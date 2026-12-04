/**
 * Chats whose composer takes the keyboard as it mounts. Home's send leaves the keyboard up; the
 * new chat's field becomes first responder while Home's still is, so the keyboard never drops.
 */
const handedOff = new Set<string>();

export function handOffComposerFocus(threadKey: string) {
  handedOff.add(threadKey);
}

export function isComposerFocusHandedOff(threadKey: string): boolean {
  return handedOff.has(threadKey);
}

export function clearComposerFocusHandoff(threadKey: string) {
  handedOff.delete(threadKey);
}
