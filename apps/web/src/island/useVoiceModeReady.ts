import { useAtomValue } from "@effect/atom-react";
import type { PreparedConnection } from "@t3tools/client-runtime/connection";
import {
  voiceModeKeys,
  voiceModeWorks,
  type VoiceModeKeys,
} from "@t3tools/client-runtime/matter/voice-runtime";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import * as Option from "effect/Option";
import * as Atom from "effect/reactivity/Atom";
import { useEffect, useSyncExternalStore } from "react";

import { useThreadRouteTarget } from "../hooks/useThreadRouteTarget";
import { useVoiceTranscriptionDestination } from "../speech/useEnvironmentSpeechInput";
import { usePrimaryEnvironmentId } from "../state/environments";
import { environmentPresentations, environmentSummaries } from "../state/presentation";
import { localEnvironmentIdAtom } from "../state/primaryEnvironment";
import { usePreparedConnection } from "../state/session";
import { buildVoiceApiConfig, fetchVoiceTtsInfo } from "./voiceApiConfig";
import { useNativeVoiceRuntimeExpected } from "./voiceNativeRuntime";

export const VOICE_CREDENTIALS_CHANGED_EVENT = "mattr:voice-credentials-changed";

const keysByEnvironment = new Map<EnvironmentId, VoiceModeKeys>();
/** What each machine was last asked under, so switching chats never asks it again. */
const askedUnder = new Map<
  EnvironmentId,
  { readonly prepared: PreparedConnection; readonly sharedKeys: string }
>();
const NO_PRESENTATION = Atom.make(null);
const listeners = new Set<() => void>();

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function publishKeys(environmentId: EnvironmentId, keys: VoiceModeKeys): void {
  const previous = keysByEnvironment.get(environmentId);
  if (
    previous?.deepgram === keys.deepgram &&
    previous.elevenlabs === keys.elevenlabs &&
    previous.llm === keys.llm
  ) {
    return;
  }
  keysByEnvironment.set(environmentId, keys);
  for (const listener of listeners) listener();
}

function useVoiceModeKeys(environmentId: EnvironmentId | null): VoiceModeKeys | null {
  const prepared = Option.getOrNull(usePreparedConnection(environmentId));
  // Adding or removing a shared key on any device reaches here through the server's settings.
  const sharedKeys = useAtomValue(
    environmentId === null
      ? NO_PRESENTATION
      : environmentPresentations.presentationAtom(environmentId),
    (presentation) => {
      const keys = presentation?.serverConfig?.settings?.cloudSpeechCredentials;
      return `${Boolean(keys?.openrouter)} ${Boolean(keys?.elevenlabs)}`;
    },
  );

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- asks the machine which voice keys it has, once per connection and again when a key changes
  useEffect(() => {
    if (!environmentId || !prepared) return;
    const ask = () => {
      void fetchVoiceTtsInfo(buildVoiceApiConfig(prepared, window.location.origin))
        .then((info) => {
          if (info) publishKeys(environmentId, voiceModeKeys(info));
          else askedUnder.delete(environmentId);
        })
        .catch(() => askedUnder.delete(environmentId));
    };
    const asked = askedUnder.get(environmentId);
    if (asked?.prepared !== prepared || asked.sharedKeys !== sharedKeys) {
      askedUnder.set(environmentId, { prepared, sharedKeys });
      ask();
    }
    window.addEventListener(VOICE_CREDENTIALS_CHANGED_EVENT, ask);
    return () => window.removeEventListener(VOICE_CREDENTIALS_CHANGED_EVENT, ask);
  }, [environmentId, prepared, sharedKeys]);

  return useSyncExternalStore(
    subscribe,
    () => (environmentId ? (keysByEnvironment.get(environmentId) ?? null) : null),
    () => null,
  );
}

/**
 * Whether Voice Mode would work if it were opened now. It runs on this Mac in the desktop app, and
 * otherwise on the open chat's machine, as `MatterIslandHost` picks it.
 */
export function useVoiceModeReady(): boolean {
  const nativeRuntime = useNativeVoiceRuntimeExpected();
  const localEnvironmentId = useAtomValue(localEnvironmentIdAtom);
  const primaryEnvironmentId = usePrimaryEnvironmentId();
  const firstEnvironmentId = useAtomValue(
    environmentSummaries.environmentIdsAtom,
    (environmentIds) => environmentIds[0] ?? null,
  );
  const route = useThreadRouteTarget();
  const dictation = useVoiceTranscriptionDestination();
  const keys = useVoiceModeKeys(
    nativeRuntime
      ? localEnvironmentId
      : ((route?.kind === "server" ? route.threadRef.environmentId : null) ??
          primaryEnvironmentId ??
          firstEnvironmentId),
  );
  return voiceModeWorks({
    keys,
    nativeRuntime,
    otherSpeechToText:
      dictation.grantId !== null && (dictation.onDevice === true || dictation.prepared !== null),
  });
}
