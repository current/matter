/**
 * Whether the drawer is currently open (or revealing) and needs to wait for a chat page to draw
 * before sliding closed. When the drawer is already shut, waiting adds a pointless timer and
 * synchronous UI-thread close animation.
 */
export function shouldWaitForDrawerClose(input: {
  readonly offset: number;
  readonly revealed: boolean;
}): boolean {
  return input.revealed || input.offset > 0.5;
}
