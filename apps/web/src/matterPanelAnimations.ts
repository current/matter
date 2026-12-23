import * as Schema from "effect/Schema";

import {
  readLocalStorageValue,
  subscribeLocalStorageKey,
  useLocalStorage,
  writeLocalStorageValue,
} from "./hooks/useLocalStorage";

export const MATTER_PANEL_ANIMATIONS_STORAGE_KEY = "mattr:panel-animations:v1";

/** Existing installs animate panels by default; turning this off really disables panel motion. */
export const DEFAULT_MATTER_PANEL_ANIMATIONS = true;

export function readMatterPanelAnimations(): boolean {
  return readLocalStorageValue(
    MATTER_PANEL_ANIMATIONS_STORAGE_KEY,
    DEFAULT_MATTER_PANEL_ANIMATIONS,
    Schema.Boolean,
  );
}

export function applyMatterPanelAnimations(root: HTMLElement, enabled: boolean): void {
  if (enabled) {
    delete root.dataset.matterPanelAnimations;
  } else {
    root.dataset.matterPanelAnimations = "off";
  }
}

export function startMatterPanelAnimations(): () => void {
  const sync = () => {
    applyMatterPanelAnimations(document.documentElement, readMatterPanelAnimations());
  };
  sync();
  return subscribeLocalStorageKey(MATTER_PANEL_ANIMATIONS_STORAGE_KEY, sync);
}

export function writeMatterPanelAnimations(enabled: boolean): void {
  writeLocalStorageValue(
    MATTER_PANEL_ANIMATIONS_STORAGE_KEY,
    enabled,
    DEFAULT_MATTER_PANEL_ANIMATIONS,
    Schema.Boolean,
  );
  if (typeof document !== "undefined") {
    applyMatterPanelAnimations(document.documentElement, enabled);
  }
}

export function useMatterPanelAnimationsSetting() {
  const [enabled, setStored] = useLocalStorage(
    MATTER_PANEL_ANIMATIONS_STORAGE_KEY,
    DEFAULT_MATTER_PANEL_ANIMATIONS,
    Schema.Boolean,
  );
  const setEnabled = (next: boolean) => {
    if (typeof document !== "undefined") {
      applyMatterPanelAnimations(document.documentElement, next);
    }
    setStored(next);
  };
  return [enabled, setEnabled] as const;
}
