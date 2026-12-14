import * as Schema from "effect/Schema";

import { useLocalStorage } from "../../../hooks/useLocalStorage";

const FOLDS_STORAGE_KEY = "mattr:sidebar:timeline-folds:v1";
const Folds = Schema.Record(Schema.String, Schema.Boolean);
const NO_FOLDS: Readonly<Record<string, boolean>> = {};

/** Which Timeline sections and Crew rows are open, per device: id → open. */
export function useTimelineFolds() {
  return useLocalStorage<Readonly<Record<string, boolean>>, Readonly<Record<string, boolean>>>(
    FOLDS_STORAGE_KEY,
    NO_FOLDS,
    Folds,
  );
}
