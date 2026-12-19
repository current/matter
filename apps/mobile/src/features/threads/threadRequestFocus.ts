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
  readonly target: PendingThreadRequestFocus;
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
  const cachedTarget =
    pending !== null &&
    pending.threadKey === threadKey &&
    pending.target.runId === normalized.runId &&
    pending.target.requestId === normalized.requestId
      ? pending.target
      : normalized;
  pending = { threadKey, target: cachedTarget, at: Date.now() };
  notify();
  return true;
}

/**
 * Returns a referentially stable snapshot per thread for `useSyncExternalStore` so React never
 * enters a render loop while store state has not mutated.
 */
export function pendingThreadRequestFocus(threadKey: string): PendingThreadRequestFocus | null {
  if (pending === null || pending.threadKey !== threadKey) return null;
  if (Date.now() - pending.at >= PENDING_REQUEST_FOCUS_MS) return null;
  return pending.target;
}

export function matchesThreadRequestFocus(
  focus: PendingThreadRequestFocus | null | undefined,
  candidate: {
    readonly requestId: string;
    readonly runId?: string | null;
  },
): boolean {
  if (focus === null || focus === undefined) return false;
  if (candidate.requestId !== focus.requestId) return false;
  if (typeof candidate.runId === "string" && candidate.runId.length > 0) {
    return candidate.runId === focus.runId;
  }
  return true;
}

export function resolveRuntimeRequestRunId(
  projection:
    | {
        readonly runtimeRequests: ReadonlyArray<{
          readonly id: string;
          readonly nodeId: string;
        }>;
        readonly nodes?: ReadonlyArray<{
          readonly id: string;
          readonly runId: string | null;
        }>;
        readonly turnItems?: ReadonlyArray<{
          readonly type: string;
          readonly requestId?: string;
          readonly runId?: string | null;
        }>;
      }
    | null
    | undefined,
  requestId: string,
): string | null {
  if (!projection) return null;
  if (projection.turnItems) {
    for (let i = projection.turnItems.length - 1; i >= 0; i -= 1) {
      const item = projection.turnItems[i];
      if (
        item &&
        (item.type === "approval_request" || item.type === "user_input_request") &&
        item.requestId === requestId &&
        typeof item.runId === "string" &&
        item.runId.length > 0
      ) {
        return item.runId;
      }
    }
  }
  const request = projection.runtimeRequests.find((entry) => entry.id === requestId);
  if (!request || !projection.nodes) return null;
  return projection.nodes.find((node) => node.id === request.nodeId)?.runId ?? null;
}

export function finishThreadRequestFocus(
  threadKey: string,
  requestId?: string,
  runId?: string,
): void {
  if (pending === null || pending.threadKey !== threadKey) return;
  if (requestId !== undefined && pending.target.requestId !== requestId) return;
  if (runId !== undefined && pending.target.runId !== runId) return;
  pending = null;
  notify();
}

export function subscribeThreadRequestFocus(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
