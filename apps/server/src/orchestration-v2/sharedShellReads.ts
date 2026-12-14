import type { OrchestrationV2ThreadShell, ThreadId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";

const MAX_ENTRIES = 512;

interface Entry {
  /** The newest event this read follows: it is current for any subscriber at or before it. */
  readonly sequence: number;
  readonly shell: OrchestrationV2ThreadShell | null;
}

// Keyed by the service that reads, so servers sharing a process (tests) never share shells.
const caches = new WeakMap<object, Map<ThreadId, Entry>>();

/**
 * Every shell subscriber re-reads a thread's shell after the same event; the first read serves
 * the rest. Events reach subscribers after they are projected, so a read that followed event N
 * holds at least N's changes.
 */
export const makeSharedShellReads = (owner: object) => {
  let cache = caches.get(owner);
  if (cache === undefined) {
    cache = new Map();
    caches.set(owner, cache);
  }
  const entries = cache;
  return {
    read: <E, R>(
      threadId: ThreadId,
      sequence: number,
      load: Effect.Effect<OrchestrationV2ThreadShell | null, E, R>,
    ) =>
      Effect.suspend(() => {
        const cached = entries.get(threadId);
        if (cached !== undefined && cached.sequence >= sequence)
          return Effect.succeed(cached.shell);
        return load.pipe(
          Effect.tap((shell) => Effect.sync(() => remember(threadId, sequence, shell))),
        );
      }),
    remember: (threadId: ThreadId, sequence: number, shell: OrchestrationV2ThreadShell | null) =>
      remember(threadId, sequence, shell),
  };

  function remember(
    threadId: ThreadId,
    sequence: number,
    shell: OrchestrationV2ThreadShell | null,
  ) {
    const cached = entries.get(threadId);
    if (cached !== undefined && cached.sequence >= sequence) return;
    if (entries.size >= MAX_ENTRIES) entries.clear();
    entries.set(threadId, { sequence, shell });
  }
};
