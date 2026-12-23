import {
  evaluateVoiceModeReadiness,
  VOICE_MODE_UNREADY,
  type VoiceModeReadiness,
} from "@t3tools/client-runtime/matter/voice-runtime";
import type { EnvironmentId } from "@t3tools/contracts";
import * as Option from "effect/Option";
import { useEffect, useSyncExternalStore } from "react";

import { useEnvironment } from "../state/environments";
import { usePreparedConnection } from "../state/session";
import { buildVoiceApiConfig, fetchVoiceTtsInfo } from "./voiceApiConfig";

const readinessByEnv = new Map<string, VoiceModeReadiness>();
const inflightByKey = new Map<string, Promise<void>>();
const probedKeyByEnv = new Map<string, string>();
const listeners = new Set<() => void>();

function notify() {
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function getEnvironmentVoiceReadiness(environmentId: string | null): VoiceModeReadiness {
  if (!environmentId) return VOICE_MODE_UNREADY;
  return readinessByEnv.get(environmentId) ?? VOICE_MODE_UNREADY;
}

export function setEnvironmentVoiceReadiness(
  environmentId: string,
  readiness: VoiceModeReadiness,
): void {
  const prev = readinessByEnv.get(environmentId);
  if (
    prev &&
    prev.ready === readiness.ready &&
    prev.deepgram === readiness.deepgram &&
    prev.elevenlabs === readiness.elevenlabs &&
    prev.llm === readiness.llm
  ) {
    return;
  }
  readinessByEnv.set(environmentId, readiness);
  notify();
}

export function invalidateVoiceModeReadiness(): void {
  probedKeyByEnv.clear();
  notify();
}

export function useIsVoiceModeReady(environmentId: EnvironmentId | null): boolean {
  const prepared = Option.getOrNull(usePreparedConnection(environmentId));
  const environment = useEnvironment(environmentId);
  const openRouterConfigured = Boolean(
    environment?.serverConfig?.settings?.cloudSpeechCredentials?.openrouter,
  );
  const probeKey = prepared ? `${prepared.environmentId}:${openRouterConfigured ? "1" : "0"}` : "";

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- probes whether the target host has Voice Mode's three required keys configured
  useEffect(() => {
    if (!environmentId || !prepared) return;
    let disposed = false;
    const probe = (force = false) => {
      if (!force && probedKeyByEnv.get(environmentId) === probeKey) return;
      const inflightKey = `${environmentId}:${probeKey}`;
      if (!force && inflightByKey.has(inflightKey)) return;
      const api = buildVoiceApiConfig(prepared, window.location.origin);
      const task = fetchVoiceTtsInfo(api)
        .then((info) => {
          if (disposed || !info) return;
          probedKeyByEnv.set(environmentId, probeKey);
          setEnvironmentVoiceReadiness(environmentId, evaluateVoiceModeReadiness(info));
        })
        .catch(() => undefined)
        .finally(() => {
          inflightByKey.delete(inflightKey);
        });
      inflightByKey.set(inflightKey, task);
    };
    probe(false);
    const onCredentialsChanged = () => {
      probedKeyByEnv.delete(environmentId);
      probe(true);
    };
    window.addEventListener("mattr:voice-credentials-changed", onCredentialsChanged);
    return () => {
      disposed = true;
      window.removeEventListener("mattr:voice-credentials-changed", onCredentialsChanged);
    };
  }, [environmentId, prepared, probeKey]);

  return useSyncExternalStore(
    subscribe,
    () => getEnvironmentVoiceReadiness(environmentId).ready,
    () => false,
  );
}
