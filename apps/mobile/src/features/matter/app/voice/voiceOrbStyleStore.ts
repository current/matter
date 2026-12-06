import { useSyncExternalStore } from "react";

import {
  isVoiceOrbStyle,
  type VoiceOrbStyle,
} from "../../../../../../../matter/voice-assistant/voiceOrbState";
import { writeFileAtomically } from "../../../../lib/atomic-file";

/** The Voice Mode visual on this device; Cloud, as on desktop, until one is picked. */
export const VOICE_ORB_STYLE_STORAGE_KEY = "mattr:voice-orb-style:v1";
const FILE_NAME = "matter-voice-orb.json";
const DEFAULT_STYLE: VoiceOrbStyle = "cloud";

export function parseStoredVoiceOrbStyle(raw: string | null): VoiceOrbStyle {
  if (raw === null) return DEFAULT_STYLE;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (parsed === null || typeof parsed !== "object") return DEFAULT_STYLE;
    const value = (parsed as Record<string, unknown>)[VOICE_ORB_STYLE_STORAGE_KEY];
    return isVoiceOrbStyle(value) ? value : DEFAULT_STYLE;
  } catch {
    return DEFAULT_STYLE;
  }
}

let value: VoiceOrbStyle = DEFAULT_STYLE;
let loaded = false;
let loading: Promise<void> | null = null;
let writing: Promise<void> = Promise.resolve();
const listeners = new Set<() => void>();

function emit(next: VoiceOrbStyle) {
  value = next;
  for (const listener of listeners) listener();
}

async function storeFile() {
  const { File, Paths } = await import("expo-file-system");
  return new File(Paths.document, FILE_NAME);
}

function load() {
  loading ??= storeFile()
    .then(async (file) => (file.exists ? parseStoredVoiceOrbStyle(await file.text()) : null))
    .catch(() => null)
    .then((stored) => {
      // A pick made before the file was read wins over the file.
      if (!loaded) {
        loaded = true;
        if (stored !== null) emit(stored);
      }
    });
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  load();
  return () => listeners.delete(listener);
}

const getSnapshot = () => value;

/** The style picked on this device, as far as it has been read. */
export const currentVoiceOrbStyle = (): VoiceOrbStyle => value;

export function setVoiceOrbStyle(next: VoiceOrbStyle) {
  loaded = true;
  if (next === value) return;
  emit(next);
  const text = JSON.stringify({ [VOICE_ORB_STYLE_STORAGE_KEY]: next });
  writing = writing
    .then(() => storeFile())
    .then((file) => writeFileAtomically(file, text))
    .catch(() => undefined);
}

export function useVoiceOrbStyle(): VoiceOrbStyle {
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}
