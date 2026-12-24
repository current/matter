import { useThreadPopoutStore, workingPopout } from "../../threadPopoutStore";

/**
 * Clerk mounts its dialogs in this page, behind Settings when the person pressed the button in the
 * Settings window. The window is fixed when the dialog opens, so it stays with what was typed.
 */
export function clerkModalWindow(close: () => void): { getContainer?: () => HTMLElement } {
  const popout = workingPopout(useThreadPopoutStore.getState());
  if (!popout) return {};
  popout.window.addEventListener("pagehide", close, { once: true });
  return { getContainer: () => popout.popups };
}
