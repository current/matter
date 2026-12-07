/**
 * A chat taking Home's place reports when its first page is committed: its rows, or the spinner or
 * empty state standing in for them. The drawer slides back once UIKit has mounted that commit, so
 * the slide runs while UIKit has nothing else to do and shows a finished page.
 */
const drawn = new Map<string, number>();
const waiting = new Map<string, Set<() => void>>();

export const chatOpeningKey = (environmentId: string, threadId: string) =>
  `${environmentId}\u0000${threadId}`;

export function chatPageDrawn(key: string) {
  drawn.set(key, (drawn.get(key) ?? 0) + 1);
  const runs = waiting.get(key);
  waiting.delete(key);
  for (const run of runs ?? []) run();
}

export function chatPageGone(key: string) {
  const count = (drawn.get(key) ?? 0) - 1;
  if (count > 0) drawn.set(key, count);
  else drawn.delete(key);
}

/** Runs `run` once the chat's first page has drawn, or after `limitMs`; returns its cancel. */
export function afterChatPageDrawn(key: string, run: () => void, limitMs: number): () => void {
  if (drawn.has(key)) {
    run();
    return () => {};
  }
  const runs = waiting.get(key) ?? new Set<() => void>();
  waiting.set(key, runs);
  const cancel = () => {
    clearTimeout(timer);
    runs.delete(once);
    if (runs.size === 0 && waiting.get(key) === runs) waiting.delete(key);
  };
  const once = () => {
    cancel();
    run();
  };
  const timer = setTimeout(once, limitMs);
  runs.add(once);
  return cancel;
}
