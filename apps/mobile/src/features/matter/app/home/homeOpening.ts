/**
 * Home only hands keyboard focus to the opening chat when that chat's server shell already exists.
 * For a newly queued thread, `ChatComposerDock` and `ThreadComposerHost` do not mount until the
 * shell arrives; arming focus handoff before then blocks `HomeLayer` until `HOME_LEAVE_LIMIT_MS`
 * and leaks a stale handoff that pops the keyboard unexpectedly once the shell lands later.
 */
export function shouldHandOffHomeComposerFocus(input: {
  readonly keyboardVisible: boolean;
  readonly hasThreadShell: boolean;
}): boolean {
  return input.keyboardVisible && input.hasThreadShell;
}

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
