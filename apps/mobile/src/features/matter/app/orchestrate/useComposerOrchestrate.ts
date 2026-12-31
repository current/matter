import { matterOrchestrateOffered } from "@t3tools/client-runtime/matter/orchestrator-asks";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { useGT } from "gt-react-native";
import { useSyncExternalStore } from "react";
import { Alert } from "react-native";

import { useEnvironmentServerConfig } from "../../../../state/entities";
import { errorHaptic } from "../ui/haptics";
import {
  draftOrchestrates,
  setDraftOrchestrate,
  subscribeDraftOrchestrate,
} from "./draftOrchestrate";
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

export function useDraftOrchestrate(
  draftKey: string | null,
  options: { readonly environmentId: EnvironmentId | null; readonly available: boolean },
): ComposerOrchestrate | null {
  const enabled = useSyncExternalStore(
    subscribeDraftOrchestrate,
    () => draftKey !== null && draftOrchestrates(draftKey),
  );
  const offered = useOrchestrateOffered(options.environmentId, enabled);
  if (draftKey === null || !options.available || !offered) return null;
  return {
    enabled,
    set: async (next) => {
      setDraftOrchestrate(draftKey, next);
      return true;
    },
  };
}

/**
 * Tells the machine what a draft chose, for the thread its send is about to create. `alreadyOn`
 * when that machine has it on for that thread. False when the machine refused, and the message must
 * not go out.
 */
export function useApplyDraftOrchestrate() {
  const notify = useFailureNotice();
  return async (thread: ScopedThreadRef, enabled: boolean, alreadyOn: boolean) => {
    if (enabled === alreadyOn) return true;
    try {
      await setMatterOrchestratorEnabled(thread, enabled);
      return true;
    } catch {
      notify(enabled);
      return false;
    }
  };
}
