import { threadKey } from "@t3tools/client-runtime/state/entities";
import { presentThreadShell } from "@t3tools/client-runtime/state/models";
import { effectiveSnoozed } from "@t3tools/client-runtime/state/thread-settled";
import { resolveThreadListStatus } from "@t3tools/client-runtime/state/thread-status";
import { isShownUnderParent } from "@t3tools/client-runtime/state/threads";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import {
  isMatterBotFamilyThread,
  isProviderNativeSubagentThread,
  type OrchestrationV2ThreadShell,
} from "@t3tools/contracts/orchestrationV2";
import { monitorHoldsWakeCompletion } from "@t3tools/shared/orchestrationV2PendingBackgroundWork";
import * as Option from "effect/Option";
import { AppState } from "react-native";

import {
  createSubagentCompletionTracker,
  type SubagentDelegatedThreadObservation,
  type SubagentNativeParentObservation,
} from "../../../../../../matter/notification-sounds/subagentCompletionTracker";
import { environmentCatalog } from "../../../connection/catalog";
import { appAtomRegistry } from "../../../state/atom-registry";
import { environmentShell } from "../../../state/shell";
import { environmentThreadShells } from "../../../state/threads";
import { playMobileCompletionSound } from "./matterMobileCompletionSounds";

interface WatchedMobileEnvironment {
  unsubscribe: () => void;
  hydrated: boolean;
  readonly seenThreads: Set<ThreadId>;
  readonly handledCompletions: Map<ThreadId, number>;
  readonly subagentTracker: ReturnType<typeof createSubagentCompletionTracker>;
}

/**
 * Watches live environment snapshots while the mobile app is in the foreground and plays
 * the chosen completion sounds, one for main agent tasks and one for subagent tasks.
 */
export function installMobileCompletionSounds(): () => void {
  const watched = new Map<EnvironmentId, WatchedMobileEnvironment>();
  let appActive = AppState.currentState === "active";

  const watchEnvironment = (environmentId: EnvironmentId): WatchedMobileEnvironment => {
    const entry: WatchedMobileEnvironment = {
      unsubscribe: () => {},
      hydrated: false,
      seenThreads: new Set(),
      handledCompletions: new Map(),
      subagentTracker: createSubagentCompletionTracker(() => {
        if (appActive) {
          void playMobileCompletionSound("subagent-completion");
        }
      }),
    };

    let lastThreads: ReadonlyArray<OrchestrationV2ThreadShell> | null = null;
    const observe = (threads: ReadonlyArray<OrchestrationV2ThreadShell>) => {
      const delegatedUnderParent = appAtomRegistry.get(
        environmentThreadShells.delegatedUnderParentAtom,
      );
      const hiddenKeys = appAtomRegistry.get(environmentThreadShells.hiddenThreadKeysAtom);
      const now = Date.now();
      const nowIso = new Date(now).toISOString();
      const currentMainIds = new Set<ThreadId>();
      const delegatedShellIds = new Set<string>();
      const delegatedObservations: SubagentDelegatedThreadObservation[] = [];
      let mainCompleted = false;

      for (const rawThread of threads) {
        if (isMatterBotFamilyThread(rawThread)) continue;
        const underParent = isShownUnderParent(
          { environmentId, threadId: rawThread.id },
          rawThread.lineage,
          delegatedUnderParent,
        );
        const key = threadKey({ environmentId, threadId: rawThread.id });
        const thread = presentThreadShell(environmentId, rawThread, null);
        const status = resolveThreadListStatus(thread);
        const completed =
          status === "ready" &&
          thread.latestRun?.status === "completed" &&
          !monitorHoldsWakeCompletion(rawThread);
        const parsedCompletedAt = Date.parse(thread.latestRun?.completedAt ?? "");
        const completedAt =
          completed && Number.isFinite(parsedCompletedAt) ? parsedCompletedAt : null;
        const silenced =
          thread.archivedAt !== null ||
          rawThread.latestRunStopRequested === true ||
          rawThread.latestRunQuiet === true ||
          hiddenKeys.has(key) ||
          effectiveSnoozed(thread, { now: nowIso });

        if (underParent) {
          if (
            rawThread.lineage.sideChat !== true &&
            rawThread.lineage.workflowStep !== true &&
            !isProviderNativeSubagentThread(rawThread)
          ) {
            delegatedShellIds.add(rawThread.id);
            delegatedObservations.push({
              id: rawThread.id,
              completed,
              completedAt,
              silenced,
            });
          }
          continue;
        }

        currentMainIds.add(rawThread.id);
        const priorSeen = entry.seenThreads.has(rawThread.id);
        entry.seenThreads.add(rawThread.id);
        const lastHandled = entry.handledCompletions.get(rawThread.id) ?? Number.NEGATIVE_INFINITY;
        if (!entry.hydrated || !priorSeen || silenced) {
          if (completedAt !== null && completedAt > lastHandled) {
            entry.handledCompletions.set(rawThread.id, completedAt);
          }
          continue;
        }
        if (completed && completedAt !== null && completedAt > lastHandled) {
          entry.handledCompletions.set(rawThread.id, completedAt);
          mainCompleted = true;
        }
      }

      for (const id of entry.seenThreads) {
        if (!currentMainIds.has(id)) {
          entry.seenThreads.delete(id);
          entry.handledCompletions.delete(id);
        }
      }
      entry.hydrated = true;

      if (mainCompleted && appActive) {
        void playMobileCompletionSound("completion");
      }

      const nativeParents: SubagentNativeParentObservation[] = [];
      for (const rawThread of threads) {
        if (isMatterBotFamilyThread(rawThread)) continue;
        const tasks = rawThread.pendingBackgroundTasks ?? [];
        const activeNativeTaskKeys: string[] = [];
        for (const task of tasks) {
          if (task.kind !== "subagent") continue;
          if (task.childThreadId != null && delegatedShellIds.has(task.childThreadId)) continue;
          activeNativeTaskKeys.push(task.taskId);
        }
        const key = threadKey({ environmentId, threadId: rawThread.id });
        nativeParents.push({
          parentId: rawThread.id,
          activeNativeTaskKeys,
          silenced:
            rawThread.archivedAt !== null ||
            rawThread.latestRunStopRequested === true ||
            rawThread.status === "failed" ||
            hiddenKeys.has(key),
        });
      }
      entry.subagentTracker.observe({
        delegated: delegatedObservations,
        nativeParents,
      });
    };

    const unsubscribeShell = appAtomRegistry.subscribe(
      environmentShell.stateValueAtom(environmentId),
      (shell) => {
        const nextThreads =
          shell.status === "live" && Option.isSome(shell.snapshot)
            ? shell.snapshot.value.threads
            : null;
        if (nextThreads !== null) {
          if (lastThreads === nextThreads) return;
          lastThreads = nextThreads;
          observe(nextThreads);
          return;
        }
        lastThreads = null;
        entry.subagentTracker.pause();
      },
      { immediate: true },
    );

    entry.unsubscribe = () => {
      unsubscribeShell();
      entry.subagentTracker.clear();
    };
    return entry;
  };

  const syncEnvironments = () => {
    const catalog = appAtomRegistry.get(environmentCatalog.catalogValueAtom);
    const activeIds = new Set(catalog.entries.keys());
    for (const [environmentId, entry] of watched) {
      if (activeIds.has(environmentId)) continue;
      entry.unsubscribe();
      watched.delete(environmentId);
    }
    for (const environmentId of activeIds) {
      if (!watched.has(environmentId)) {
        watched.set(environmentId, watchEnvironment(environmentId));
      }
    }
  };

  const unsubscribeCatalog = appAtomRegistry.subscribe(
    environmentCatalog.catalogValueAtom,
    syncEnvironments,
    { immediate: true },
  );
  const appStateSubscription = AppState.addEventListener("change", (state) => {
    appActive = state === "active";
    if (!appActive) {
      for (const entry of watched.values()) {
        entry.subagentTracker.pause();
      }
    }
  });

  return () => {
    appStateSubscription.remove();
    unsubscribeCatalog();
    for (const entry of watched.values()) {
      entry.unsubscribe();
    }
    watched.clear();
  };
}
