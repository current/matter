import type { ConfirmDialogOptions, ConfirmDialogVariant } from "@t3tools/contracts/ipc";
import type { ReactNode } from "react";

import { useThreadPopoutStore, workingPopout } from "./threadPopoutStore";

type ConfirmDialogRequestOptions = ConfirmDialogOptions & {
  /** Scrolls between the question and the buttons. */
  readonly details?: ReactNode;
};

type Confirmation = {
  readonly message: string;
  readonly variant: ConfirmDialogVariant;
  readonly initialFocus: ConfirmDialogOptions["initialFocus"];
<<<<<<< refs/up/ours
  readonly confirmLabel?: string | undefined;
||||||| refs/up/base
=======
  readonly details: ReactNode;
>>>>>>> refs/up/theirs
};

type ConfirmRequestOptions = ConfirmDialogOptions & { readonly confirmLabel?: string };

type ConfirmDialogState =
  | { readonly status: "idle" }
  | (Confirmation & { readonly status: "confirming" | "closing" });

const idleState: ConfirmDialogState = { status: "idle" };

function createConfirmDialogQueue() {
  let state: ConfirmDialogState = idleState;
  const pending: Array<Confirmation & { resolve: (confirmed: boolean) => void }> = [];
  const listeners = new Set<() => void>();

  function publish(next: ConfirmDialogState) {
    state = next;
    for (const listener of listeners) listener();
  }

  function showNext() {
    const next = pending[0];
    if (!next) return publish(idleState);
<<<<<<< refs/up/ours
    const { message, variant, initialFocus, confirmLabel } = next;
    publish({ status: "confirming", message, variant, initialFocus, confirmLabel });
||||||| refs/up/base
    const { message, variant, initialFocus } = next;
    publish({ status: "confirming", message, variant, initialFocus });
=======
    const { message, variant, initialFocus, details } = next;
    publish({ status: "confirming", message, variant, initialFocus, details });
>>>>>>> refs/up/theirs
  }

  function reset() {
    listeners.clear();
    for (const confirmation of pending.splice(0)) confirmation.resolve(false);
    state = idleState;
  }

  return {
    read: () => state,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        if (listeners.delete(listener) && listeners.size === 0) reset();
      };
    },
<<<<<<< refs/up/ours
    request(message: string, options?: ConfirmRequestOptions) {
||||||| refs/up/base
    request(message: string, options?: ConfirmDialogOptions) {
=======
    request(message: string, options?: ConfirmDialogRequestOptions) {
>>>>>>> refs/up/theirs
      if (listeners.size === 0) return undefined;
      return new Promise<boolean>((resolve) => {
        pending.push({
          message,
          variant: options?.variant ?? "default",
          initialFocus: options?.initialFocus,
<<<<<<< refs/up/ours
          confirmLabel: options?.confirmLabel,
||||||| refs/up/base
=======
          details: options?.details,
>>>>>>> refs/up/theirs
          resolve,
        });
        if (state.status === "idle") showNext();
      });
    },
    // A late click or animation callback must never answer the next question.
    respond(shown: ConfirmDialogState, confirmed: boolean) {
      if (state !== shown || state.status !== "confirming") return;
      pending.shift()?.resolve(confirmed);
      publish({ ...state, status: "closing" });
    },
    completeClose(shown: ConfirmDialogState) {
      if (state === shown && state.status === "closing") showNext();
    },
    reset,
  };
}

const mainQueue = createConfirmDialogQueue();
const popoutQueues = new WeakMap<Window, typeof mainQueue>();

/** Each window mounts its own host. Unmounting cancels its active and queued questions. */
export function confirmDialogsFor(view: Window) {
  if (view === globalThis.window) return mainQueue;
  let queue = popoutQueues.get(view);
  if (!queue) {
    queue = createConfirmDialogQueue();
    popoutQueues.set(view, queue);
  }
  return queue;
}

function workingWindow() {
  return workingPopout(useThreadPopoutStore.getState())?.window ?? globalThis.window;
}

/** Undefined means no themed host is available. */
export function requestConfirmDialog(
  message: string,
<<<<<<< refs/up/ours
  options?: ConfirmRequestOptions,
||||||| refs/up/base
  options?: ConfirmDialogOptions,
=======
  options?: ConfirmDialogRequestOptions,
>>>>>>> refs/up/theirs
  view = workingWindow(),
): Promise<boolean> | undefined {
  if (view?.closed) return undefined;
  return confirmDialogsFor(view).request(message, options);
}

export function isConfirmDialogActive(): boolean {
  return confirmDialogsFor(workingWindow()).read().status !== "idle";
}

export const resetConfirmDialogForTests = mainQueue.reset;
