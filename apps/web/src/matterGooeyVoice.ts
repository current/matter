import * as Schema from "effect/Schema";

import {
  readLocalStorageValue,
  useLocalStorage,
  writeLocalStorageValue,
} from "./hooks/useLocalStorage";

// The key predates the pop-out moving from Send to Dictate; renaming it would reset the choice.
export const MATTER_GOOEY_VOICE_STORAGE_KEY = "mattr:composer:gooey-send:v1";
export const DEFAULT_MATTER_GOOEY_VOICE = true;

export function readMatterGooeyVoice(): boolean {
  return readLocalStorageValue(
    MATTER_GOOEY_VOICE_STORAGE_KEY,
    DEFAULT_MATTER_GOOEY_VOICE,
    Schema.Boolean,
  );
}

export function writeMatterGooeyVoice(enabled: boolean): void {
  writeLocalStorageValue(
    MATTER_GOOEY_VOICE_STORAGE_KEY,
    enabled,
    DEFAULT_MATTER_GOOEY_VOICE,
    Schema.Boolean,
  );
}

export function useMatterGooeyVoiceSetting() {
  return useLocalStorage(
    MATTER_GOOEY_VOICE_STORAGE_KEY,
    DEFAULT_MATTER_GOOEY_VOICE,
    Schema.Boolean,
  );
}
