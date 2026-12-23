import * as Schema from "effect/Schema";

import { useClientSettings } from "./hooks/useSettings";
import { useLocalStorage } from "./hooks/useLocalStorage";

const MATTER_TURN_SUMMARY_STORAGE_KEY = "mattr:turn-summary:v1";
/** Null follows the default: on for new installs, off where Matter was already set up. */
const StoredChoice = Schema.NullOr(Schema.Boolean);

/** Matter: per device, the line under a finished turn that says what it changed and used. */
export function useMatterTurnSummarySetting() {
  const newInstall = useClientSettings((settings) => settings.matterNewInstallDefaults);
  const [stored, setStored] = useLocalStorage(MATTER_TURN_SUMMARY_STORAGE_KEY, null, StoredChoice);
  return {
    enabled: stored ?? newInstall,
    changed: stored !== null && stored !== newInstall,
    setEnabled: (enabled: boolean) => setStored(enabled),
    reset: () => setStored(null),
  };
}
