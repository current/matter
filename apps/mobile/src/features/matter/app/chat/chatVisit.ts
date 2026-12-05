// @effect-diagnostics globalTimers:off globalDate:off - The wake timer runs in an atom, outside an Effect runtime.
import { parseThreadKey, threadKey } from "@t3tools/client-runtime/state/entities";
import { threadWokeAt } from "@t3tools/client-runtime/state/thread-settled";
import { createThreadVisitTracker } from "@t3tools/client-runtime/state/thread-visits";
import { Atom } from "effect/reactivity";

import { environmentCatalog } from "../../../../connection/catalog";
import { environmentThreadShells, threadEnvironment } from "../../../../state/threads";

// As the classic thread screen does: a scheduled wake can take effect with no newer server update,
// so the shell carries the moment it woke and the tracker advances the watermark to it.
const wakeAwareVisitShell = Atom.family((key: string) => {
  const ref = parseThreadKey(key);
  return Atom.make((get) => {
    const shell = get(environmentThreadShells.threadShellAtom(ref));
    if (shell === null) return null;
    const nowMs = Date.now();
    const wokeAt = threadWokeAt(shell, { now: new Date(nowMs).toISOString() });
    const wakeAtMs = shell.snoozedUntil == null ? NaN : Date.parse(shell.snoozedUntil);
    if (wokeAt === null && wakeAtMs > nowMs) {
      const timer = setTimeout(
        () => get.refreshSelf(),
        Math.min(wakeAtMs - nowMs + 50, 2_147_483_647),
      );
      get.addFinalizer(() => clearTimeout(timer));
    }
    return { ...shell, wokeAt };
  }).pipe(Atom.withLabel(`matter-chat-visit-shell:${key}`));
});

/**
 * Mounted while a chat shows: it records the open and advances the visit watermark, so the server
 * drops a failed run from Needs you and the chat's unread mark once the chat is seen.
 */
export const chatVisitTracker = createThreadVisitTracker({
  threadShellAtom: (ref) => wakeAwareVisitShell(threadKey(ref)),
  sessionGenerationAtom: environmentCatalog.sessionGenerationAtom,
  visit: threadEnvironment.visit,
});
