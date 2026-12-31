import { useAtomValue } from "@effect/atom-react";
import * as AsyncResult from "effect/reactivity/AsyncResult";

import { mobilePreferencesAtom, saveMobilePreferences } from "../../../../../state/preferences";
import { useAtomCommand } from "../../../../../state/use-atom-command";

/** This device's saved preferences, the same store the classic Settings pages write. */
export function useDevicePreferences() {
  const result = useAtomValue(mobilePreferencesAtom);
  const save = useAtomCommand(saveMobilePreferences);
  return {
    preferences: AsyncResult.isSuccess(result) ? result.value : null,
    // True while a save runs too, or every tap would dim the page for a moment.
    ready: AsyncResult.isSuccess(result),
    save: (patch: Parameters<typeof save>[0]) => {
      void save(patch);
    },
  };
}
