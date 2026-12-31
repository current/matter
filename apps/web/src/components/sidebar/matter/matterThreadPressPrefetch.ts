import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import type { PointerEvent } from "react";

import { appAtomRegistry } from "~/rpc/atomRegistry";
import { environmentThreadStateAtom } from "~/state/threads";

// The opened thread mounts its own subscription well within this; the hold only bridges the click.
const RELEASE_DELAY_MS = 1_000;

const held = new Map<string, { release: () => void; timer?: ReturnType<typeof setTimeout> }>();

/**
 * Subscribes to a row's thread at pointerdown, so a first visit's snapshot is already on its way
 * when the click navigates. The same atom backs the opened thread, so a press that opens it makes
 * no extra request; one that doesn't (dragged off the row) lets go a second after it ends. Touch
 * presses usually start a scroll and Ctrl-click opens the context menu, so neither warms.
 */
export function warmThreadOnPress(event: PointerEvent, ref: ScopedThreadRef) {
  if (event.button !== 0 || event.ctrlKey || event.pointerType === "touch") return;
  const key = scopedThreadKey(ref);
  let hold = held.get(key);
  if (hold === undefined) {
    hold = {
      release: appAtomRegistry.mount(environmentThreadStateAtom(ref.environmentId, ref.threadId)),
    };
    held.set(key, hold);
  }
  clearTimeout(hold.timer);
  const current = hold;
  const ended = new AbortController();
  const letGo = () => {
    ended.abort();
    clearTimeout(current.timer);
    current.timer = setTimeout(() => {
      held.delete(key);
      current.release();
    }, RELEASE_DELAY_MS);
  };
  window.addEventListener("pointerup", letGo, { capture: true, signal: ended.signal });
  window.addEventListener("pointercancel", letGo, { capture: true, signal: ended.signal });
}
