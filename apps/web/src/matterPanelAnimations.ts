import * as Schema from "effect/Schema";

import {
  readLocalStorageValue,
  subscribeLocalStorageKey,
  useLocalStorage,
} from "./hooks/useLocalStorage";

const MATTER_PANEL_ANIMATIONS_STORAGE_KEY = "mattr:panel-animations:v1";

export const DEFAULT_MATTER_PANEL_ANIMATIONS = true;

function readMatterPanelAnimations(): boolean {
  return readLocalStorageValue(
    MATTER_PANEL_ANIMATIONS_STORAGE_KEY,
    DEFAULT_MATTER_PANEL_ANIMATIONS,
    Schema.Boolean,
  );
}

function applyMatterPanelAnimations(root: HTMLElement, enabled: boolean): void {
  if (enabled) {
    delete root.dataset.matterPanelAnimations;
  } else {
    root.dataset.matterPanelAnimations = "off";
  }
}

/** @public Called from the line `matter/shell.ts` adds to `main.tsx`. */
export function startMatterPanelAnimations(): () => void {
  const sync = () => {
    applyMatterPanelAnimations(document.documentElement, readMatterPanelAnimations());
  };
  sync();
  return subscribeLocalStorageKey(MATTER_PANEL_ANIMATIONS_STORAGE_KEY, sync);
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
