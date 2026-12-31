import { createReviewPrompt } from "@t3tools/client-runtime/app-store";

import { t3Platform } from "../../platform/native.ts";
import {
  preferencesLoadedAtom,
  readPreferences,
  savePreferences,
} from "../../state/preferences.ts";
import { appAtomRegistry } from "../../state/registry.ts";
import { HAS_STORE_LISTING } from "./storeUpdate.ts";

export const reviewPrompt = createReviewPrompt({
  load: () =>
    HAS_STORE_LISTING && appAtomRegistry.get(preferencesLoadedAtom)
      ? readPreferences().reviewPrompt
      : undefined,
  save: (history) => void savePreferences({ reviewPrompt: history }),
  requestReview: () => t3Platform().requestReview(),
});
