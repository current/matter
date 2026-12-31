import { INITIAL_RUN_FOLDS, type RunFolds } from "@t3tools/client-runtime/work-log/run-folds";
import type { RunAttemptId } from "@t3tools/contracts/baseSchemas";

import type { WorkGroupViewState } from "./timelineRowContext";

export interface TimelineDisclosures {
  readonly runs: RunFolds;
  readonly workGroups: ReadonlySet<string>;
  readonly attempts: ReadonlySet<RunAttemptId>;
  readonly workGroupState: WorkGroupViewState;
}

const MAX_REMEMBERED_THREADS = 100;
const remembered = new Map<string, TimelineDisclosures>();

/** What a thread had open when it was last on screen, or a new thread's nothing. */
export function readTimelineDisclosures(threadKey: string): TimelineDisclosures {
  return (
    remembered.get(threadKey) ?? {
      runs: INITIAL_RUN_FOLDS,
      workGroups: new Set(),
      attempts: new Set(),
      workGroupState: { scrollPositions: new Map(), expandedEntries: new Set() },
    }
  );
}

export function rememberTimelineDisclosures(threadKey: string, disclosures: TimelineDisclosures) {
  remembered.delete(threadKey);
  remembered.set(threadKey, disclosures);
  if (remembered.size > MAX_REMEMBERED_THREADS) {
    const oldest = remembered.keys().next().value;
    if (oldest !== undefined) remembered.delete(oldest);
  }
}
