import {
  evaluateVoiceModeReadiness,
  type VoiceModeReadinessInput,
} from "@t3tools/client-runtime/matter/voice-runtime";
import { useEffect, useSyncExternalStore } from "react";

import { useMachinesJson } from "../api/matterHttp";

const TTS_INFO_PATH = "/api/mattr/voice-assistant/tts-info";

let readyByEnvironment = new Map<string, boolean>();
const listeners = new Set<() => void>();

function notify() {
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function publish(next: ReadonlyMap<string, boolean>) {
  if (next.size === readyByEnvironment.size) {
    let same = true;
    for (const [id, ready] of next) {
      if (readyByEnvironment.get(id) !== ready) {
        same = false;
        break;
      }
    }
    if (same) return;
  }
  readyByEnvironment = new Map(next);
  notify();
}

/** Keeps per-machine Voice Mode readiness synced from connected hosts' `/tts-info`. */
export function useLoadVoiceModeReadiness(reloadKey = 0) {
  const { machines } = useMachinesJson<VoiceModeReadinessInput>(TTS_INFO_PATH, reloadKey);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- publishes per-machine Voice Mode readiness read from connected hosts
  useEffect(() => {
    const next = new Map<string, boolean>();
    for (const machine of machines) {
      next.set(String(machine.environmentId), evaluateVoiceModeReadiness(machine.value).ready);
    }
    publish(next);
  }, [machines]);
}

export function useVoiceModeReadyForMachine(environmentId: string | null): boolean {
  return useSyncExternalStore(
    subscribe,
    () => (environmentId ? readyByEnvironment.get(environmentId) === true : false),
    () => false,
  );
}

export function useAnyVoiceModeReady(): boolean {
  return useSyncExternalStore(
    subscribe,
    () => {
      for (const ready of readyByEnvironment.values()) {
        if (ready) return true;
      }
      return false;
    },
    () => false,
  );
}
