/**
 * Pure transition tracker for subagent task completions (both delegated child threads
 * and provider-native background subagent tasks), shared across Web/Desktop and Mobile.
 */

export interface SubagentDelegatedThreadObservation {
  readonly id: string;
  /** Whether the subagent thread is settled in a clean completed state. */
  readonly completed: boolean;
  /** Completion timestamp (ms) when settled; null otherwise. */
  readonly completedAt: number | null;
  /** True when the subagent was archived, stopped, quiet, snoozed, or out of scope. */
  readonly silenced: boolean;
}

export interface SubagentNativeParentObservation {
  readonly parentId: string;
  /** Active provider-native subagent task keys currently pending on this parent. */
  readonly activeNativeTaskKeys: ReadonlyArray<string>;
  /** True when the parent was archived, stopped, failed, or out of scope. */
  readonly silenced: boolean;
}

export interface SubagentCompletionSnapshot {
  readonly delegated: ReadonlyArray<SubagentDelegatedThreadObservation>;
  readonly nativeParents: ReadonlyArray<SubagentNativeParentObservation>;
}

/**
 * Tracks live snapshots for one environment and invokes `onSubagentCompleted` once per newly
 * finished subagent task, ignoring initial hydration, reconnect replays, and silenced/stopped runs.
 */
export function createSubagentCompletionTracker(onSubagentCompleted: (key: string) => void) {
  let hydrated = false;
  let paused = false;

  // Delegated subagent threads: newest completedAt already handled or suppressed.
  const seenDelegated = new Set<string>();
  const handledDelegated = new Map<string, number>();

  // Provider-native subagents: active task keys per parent from the previous live snapshot.
  const activeNativeByParent = new Map<string, Set<string>>();

  return {
    observe(snapshot: SubagentCompletionSnapshot): void {
      const delegatedIds = new Set<string>();
      const newlyCompleted: string[] = [];

      for (const item of snapshot.delegated) {
        delegatedIds.add(item.id);
        const priorSeen = seenDelegated.has(item.id);
        seenDelegated.add(item.id);

        const lastHandled = handledDelegated.get(item.id) ?? Number.NEGATIVE_INFINITY;
        const at = item.completedAt;

        if (!hydrated || !priorSeen || item.silenced) {
          if (at !== null && at > lastHandled) handledDelegated.set(item.id, at);
          continue;
        }
        if (item.completed && at !== null && at > lastHandled) {
          handledDelegated.set(item.id, at);
          newlyCompleted.push(`delegated:${item.id}`);
        }
      }

      // Prune delegated threads that left the snapshot.
      for (const id of seenDelegated) {
        if (!delegatedIds.has(id)) {
          seenDelegated.delete(id);
          handledDelegated.delete(id);
        }
      }

      const nextNativeByParent = new Map<string, Set<string>>();
      for (const parent of snapshot.nativeParents) {
        const nextTasks = new Set(parent.activeNativeTaskKeys);
        nextNativeByParent.set(parent.parentId, nextTasks);

        if (!hydrated || paused || parent.silenced) continue;
        const previousTasks = activeNativeByParent.get(parent.parentId);
        if (!previousTasks) continue;
        for (const taskKey of previousTasks) {
          if (!nextTasks.has(taskKey)) {
            newlyCompleted.push(`native:${parent.parentId}:${taskKey}`);
          }
        }
      }

      activeNativeByParent.clear();
      for (const [parentId, tasks] of nextNativeByParent) {
        activeNativeByParent.set(parentId, tasks);
      }

      hydrated = true;
      paused = false;

      for (const key of newlyCompleted) {
        onSubagentCompleted(key);
      }
    },

    /** Called when an environment disconnects so reconnects don't emit phantom native completions. */
    pause(): void {
      paused = true;
    },

    clear(): void {
      hydrated = false;
      paused = false;
      seenDelegated.clear();
      handledDelegated.clear();
      activeNativeByParent.clear();
    },
  };
}
