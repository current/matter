// Toasts for canvas actions that change nothing visible (styles copied, opacity digit, comments
// hidden) and the progress toast of long jobs. A new one replaces the last, so quick repeats
// show one toast.

import { msg } from "gt-react";
import { mSource as m } from "gt-react";
import { useCanvasEditorStore } from "../canvasStores";
import { toastManager } from "../../ui/toast";

let last: string | null = null;

/** A confirmation, or with `info` a hint about a click that did nothing. */
export function showCanvasToast(title: string, type: "success" | "info" = "success") {
  if (last !== null) toastManager.close(last);
  last = toastManager.add({ type, title, timeout: 2000 });
}

/**
 * Comments hidden with ⇧C come back when the user goes to one (the Comment tool, a thread opened
 * from the Comments panel), with the same toast ⇧C shows.
 */
export function showHiddenCanvasComments() {
  const store = useCanvasEditorStore.getState();
  if (!store.commentsHidden) return;
  store.toggleComments();
  showCanvasToast(m(msg("Comments shown")));
}

/** A job that ends sooner than this shows only its outcome, so quick ones never flash. */
export const CANVAS_JOB_TOAST_DELAY_MS = 300;
const JOB_OUTCOME_TIMEOUT_MS = 5_000;

type JobToast = { type: "success" | "error"; title: string; description?: string | undefined };

/**
 * A long canvas job (an export, an image import): the app's loading toast once it has run a
 * moment, turned into its success or error toast when it settles, or closed when it ends with
 * nothing to say. Resolves with the job's result, or null when it failed (already reported).
 */
export async function runCanvasJob<A>(
  /** Null when the caller shows the job's progress itself: only the outcome toasts. */
  pendingTitle: string | null,
  job: () => Promise<A>,
  outcome: {
    /** The success toast's title; null for none (the result shows on the canvas). */
    success?: ((result: A) => string | null) | undefined;
    failure: (cause: unknown) => { title: string; description?: string | undefined };
  },
): Promise<A | null> {
  let id: string | null = null;
  const timer =
    pendingTitle === null
      ? undefined
      : setTimeout(() => {
          id = toastManager.add({ type: "loading", title: pendingTitle, timeout: 0 });
        }, CANVAS_JOB_TOAST_DELAY_MS);
  const settle = (toast: JobToast | null) => {
    clearTimeout(timer);
    if (id === null) {
      if (toast) toastManager.add(toast);
      return;
    }
    if (toast) toastManager.update(id, { ...toast, timeout: JOB_OUTCOME_TIMEOUT_MS });
    else toastManager.close(id);
  };
  try {
    const result = await job();
    const title = outcome.success?.(result) ?? null;
    settle(title ? { type: "success", title } : null);
    return result;
  } catch (cause) {
    // A job the user cancelled ends quietly.
    settle(
      cause instanceof DOMException && cause.name === "AbortError"
        ? null
        : { type: "error", ...outcome.failure(cause) },
    );
    return null;
  }
}
