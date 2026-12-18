/**
 * A chat taking Home's place reports when its first page is committed (rows, spinner or empty
 * state), and again once it holds its rows rather than a spinner: the drawer slides back once UIKit
 * has mounted the first, the upright Duo sidebar after the second, as rows mounting mid-slide stall it.
 */
const drawn = new Map<string, number>();
const complete = new Set<string>();
const waiting = new Map<string, Set<() => void>>();
const waitingComplete = new Map<string, Set<() => void>>();

/** The longest a slide waits on a chat's first page before it goes regardless. */
export const CHAT_DRAW_LIMIT_MS = 700;

export const chatOpeningKey = (environmentId: string, threadId: string) =>
  `${environmentId}\u0000${threadId}`;

function runWaiting(from: Map<string, Set<() => void>>, key: string) {
  const runs = from.get(key);
  from.delete(key);
  for (const run of runs ?? []) run();
}

export function chatPageDrawn(key: string) {
  drawn.set(key, (drawn.get(key) ?? 0) + 1);
  runWaiting(waiting, key);
}

/** The drawn page shows its rows, or the empty or failed state that stands in for them. */
export function chatPageComplete(key: string) {
  complete.add(key);
  runWaiting(waitingComplete, key);
}

export function chatPageGone(key: string) {
  const count = (drawn.get(key) ?? 0) - 1;
  if (count > 0) {
    drawn.set(key, count);
    return;
  }
  drawn.delete(key);
  complete.delete(key);
}

/**
 * Runs `run` once the chat's first page has drawn (with `rows`, once it shows its rows), or after
 * `limitMs`; returns its cancel.
 */
export function afterChatPageDrawn(
  key: string,
  run: () => void,
  limitMs: number,
  rows = false,
): () => void {
  if (rows ? complete.has(key) : drawn.has(key)) {
    run();
    return () => {};
  }
  const from = rows ? waitingComplete : waiting;
  const runs = from.get(key) ?? new Set<() => void>();
  from.set(key, runs);
  const cancel = () => {
    clearTimeout(timer);
    runs.delete(once);
    if (runs.size === 0 && from.get(key) === runs) from.delete(key);
  };
  const once = () => {
    cancel();
    run();
  };
  const timer = setTimeout(once, limitMs);
  runs.add(once);
  return cancel;
}
