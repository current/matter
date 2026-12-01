import * as Schema from "effect/Schema";

import { useLocalStorage } from "../../../hooks/useLocalStorage";

const MATTER_STATUS_BAR_STORAGE_KEY = "mattr:statusbar:v1";

// Tests keep the shell they assert on.
export const DEFAULT_MATTER_STATUS_BAR = import.meta.env.MODE !== "test";

/** The status bar under the page card, per device. */
export function useMatterStatusBarSetting() {
  return useLocalStorage(MATTER_STATUS_BAR_STORAGE_KEY, DEFAULT_MATTER_STATUS_BAR, Schema.Boolean);
}

export function useMatterStatusBarEnabled(): boolean {
  return useMatterStatusBarSetting()[0];
}
