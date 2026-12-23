import { useEffect, useState } from "react";
import { AppState } from "react-native";

import { useMachinesJson } from "../api/matterHttp";
import { publishVoiceModeKeys } from "./voiceReadiness";

interface VoiceKeysInfo {
  readonly deepgramAvailable?: boolean;
  readonly elevenlabsAvailable?: boolean;
  readonly llmAvailable?: boolean;
}

/**
 * Reads which voice keys each machine has, for both interfaces: as it connects, and again when the
 * app comes back, since keys are added on the computer.
 */
export function VoiceReadinessLoader() {
  const [reloadKey, setReloadKey] = useState(0);
  const { machines } = useMachinesJson<VoiceKeysInfo>(
    "/api/mattr/voice-assistant/tts-info",
    reloadKey,
  );

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the app coming to the foreground is a native event
  useEffect(() => {
    const subscription = AppState.addEventListener("change", (state) => {
      if (state === "active") setReloadKey((key) => key + 1);
    });
    return () => subscription.remove();
  }, []);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- hands the machines' answers to the shared store that buttons and the voice session read
  useEffect(() => publishVoiceModeKeys(machines), [machines]);

  return null;
}
