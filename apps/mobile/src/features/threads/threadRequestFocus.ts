// Opening a chat from a Voice Mode `needsInput` approval/question card records the exact
// `(runId, requestId)` so the destination chat scrolls to and highlights that pending request.
// Requests lapse after 30 s so a later plain open never jumps unexpectedly.
const PENDING_REQUEST_FOCUS_MS = 30_000;

export interface PendingThreadRequestFocus {
  readonly runId: string;
  readonly requestId: string;
}

let pending: {
  readonly threadKey: string;
  readonly runId: string;
  readonly requestId: string;
  readonly at: number;
} | null = null;
const listeners = new Set<() => void>();

function notify() {
  for (const listener of listeners) listener();
}

export function normalizeThreadRequestFocus(input: {
  readonly runId?: string | null;
  readonly requestId?: string | null;
}): PendingThreadRequestFocus | null {
  const runId = typeof input.runId === "string" ? input.runId.trim() : "";
  const requestId = typeof input.requestId === "string" ? input.requestId.trim() : "";
  if (!runId || !requestId) return null;
  return { runId, requestId };
}

export function requestThreadRequestFocus(
  threadKey: string,
  target: { readonly runId?: string | null; readonly requestId?: string | null },
): boolean {
  const normalized = normalizeThreadRequestFocus(target);
  if (!threadKey.trim() || normalized === null) return false;
  pending = { threadKey, ...normalized, at: Date.now() };
  notify();
  return true;
}

export function pendingThreadRequestFocus(threadKey: string): PendingThreadRequestFocus | null {
  if (pending === null || pending.threadKey !== threadKey) return null;
  if (Date.now() - pending.at >= PENDING_REQUEST_FOCUS_MS) return null;
  return { runId: pending.runId, requestId: pending.requestId };
}

export function finishThreadRequestFocus(threadKey: string, requestId?: string): void {
  if (pending === null || pending.threadKey !== threadKey) return;
  if (requestId !== undefined && pending.requestId !== requestId) return;
  pending = null;
  notify();
}

export function subscribeThreadRequestFocus(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
