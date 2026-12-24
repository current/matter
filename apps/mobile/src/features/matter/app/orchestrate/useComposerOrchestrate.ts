import { matterOrchestrateOffered } from "@t3tools/client-runtime/matter/orchestrator-asks";
import type { EnvironmentId, ScopedThreadRef } from "@t3tools/contracts";
import { useGT } from "gt-react-native";
import { useSyncExternalStore } from "react";
import { Alert } from "react-native";

import { useEnvironmentServerConfig } from "../../../../state/entities";
import { errorHaptic } from "../ui/haptics";
import {
  setMatterOrchestratorEnabled,
  useMachineOrchestrates,
  useMatterOrchestratorThread,
} from "./orchestratorStore";

/** Orchestrate as the composer offers it: the + menu's row, `/orchestrate` and the chip. */
export interface ComposerOrchestrate {
  readonly enabled: boolean;
  /** Resolves false when the change didn't take; the user has been told. */
  readonly set: (enabled: boolean) => Promise<boolean>;
}

function useFailureNotice() {
  const gt = useGT();
  return (enabled: boolean) => {
    errorHaptic();
    Alert.alert(
      enabled ? gt`Couldn’t Turn On Orchestrate` : gt`Couldn’t Turn Off Orchestrate`,
      gt`This machine’s Matter may be too old for it, or offline.`,
    );
  };
}

/** Settings → Labs on the chat's machine decides whether Orchestrate shows at all. */
function useOrchestrateOffered(environmentId: EnvironmentId | null, enabled: boolean): boolean {
  const config = useEnvironmentServerConfig(environmentId);
  const machineOrchestrates = useMachineOrchestrates(environmentId);
  return matterOrchestrateOffered({
    setting: config?.settings.matterOrchestrateEnabled,
    threadOrchestrates: enabled,
    machineOrchestrates,
  });
}

/** An existing chat's Orchestrate, saved on its machine at once. Null while it can't change. */
export function useThreadOrchestrate(
  ref: ScopedThreadRef,
  options: { readonly available: boolean; readonly refreshKey: string | null },
): ComposerOrchestrate | null {
  const notify = useFailureNotice();
  const enabled =
    useMatterOrchestratorThread(ref, { refreshKey: options.refreshKey })?.enabled === true;
  const offered = useOrchestrateOffered(ref.environmentId, enabled);
  if (!options.available || !offered) return null;
  return {
    enabled,
    set: async (next) => {
      try {
        await setMatterOrchestratorEnabled(ref, next);
        return true;
      } catch {
        notify(next);
        return false;
      }
    },
  };
}

/**
 * A new chat's Orchestrate is a choice the draft holds until its send names the thread; the send
 * then saves it on the machine before the message goes out ({@link applyDraftOrchestrate}).
 */
const pendingDrafts = new Set<string>();
const listeners = new Set<() => void>();
/** Threads a send turned it on for, by id: one refused as a chat is sent again under the same id. */
const applied = new Set<string>();

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function setDraftPending(draftKey: string, enabled: boolean) {
  if (pendingDrafts.has(draftKey) === enabled) return;
  if (enabled) pendingDrafts.add(draftKey);
  else pendingDrafts.delete(draftKey);
  for (const listener of listeners) listener();
}

export function useDraftOrchestrate(
  draftKey: string | null,
  options: { readonly environmentId: EnvironmentId | null; readonly available: boolean },
): ComposerOrchestrate | null {
  const enabled = useSyncExternalStore(
    subscribe,
    () => draftKey !== null && pendingDrafts.has(draftKey),
  );
  const offered = useOrchestrateOffered(options.environmentId, enabled);
  if (draftKey === null || !options.available || !offered) return null;
  return {
    enabled,
    set: async (next) => {
      setDraftPending(draftKey, next);
      return true;
    },
  };
}

/**
 * Turns Orchestrate on for the thread a draft's send is about to create, when the draft asked for
 * it. False when the machine refused, and the message must not go out.
 */
export function useApplyDraftOrchestrate() {
  const notify = useFailureNotice();
  return async (draftKey: string, thread: ScopedThreadRef): Promise<boolean> => {
    const enabled = pendingDrafts.has(draftKey);
    if (enabled === applied.has(thread.threadId)) return true;
    try {
      await setMatterOrchestratorEnabled(thread, enabled);
    } catch {
      notify(enabled);
      return false;
    }
    if (enabled) applied.add(thread.threadId);
    else applied.delete(thread.threadId);
    return true;
  };
}

/** The machine refused the chat, so its draft asks for Orchestrate again if it did. */
export function restoreDraftOrchestrate(draftKey: string, threadId: string) {
  if (applied.has(threadId)) setDraftPending(draftKey, true);
}

/** The draft started its thread; the next one starts without Orchestrate, as the mode resets. */
export function clearDraftOrchestrate(draftKey: string) {
  setDraftPending(draftKey, false);
}
