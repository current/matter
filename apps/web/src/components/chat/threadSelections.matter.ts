import type {
  ThreadStructure,
  ThreadStructureVisibleTurnItem,
} from "@t3tools/client-runtime/state/shell";
import { canRetryFailedRun } from "@t3tools/client-runtime/state/thread-execution";
import { isCompleteTurnItemRow } from "@t3tools/client-runtime/state/threads";
import { chatArtifactFromToolItem } from "@t3tools/shared/toolOutput";

// Matter's own ChatView reads, held like the ones in threadSelections.ts.

/** The finished artifact saves, which place the artifact cards and refresh the library. */
export const selectArtifactWriteRows = (rows: ReadonlyArray<ThreadStructureVisibleTurnItem>) =>
  rows.filter(
    (row) =>
      isCompleteTurnItemRow(row) &&
      row.item.type === "dynamic_tool" &&
      row.item.status === "completed" &&
      chatArtifactFromToolItem(row.item, row.item.threadId) !== undefined,
  );

export const selectCanRetryFailedRun = (structure: ThreadStructure | null) =>
  structure !== null && canRetryFailedRun(structure);

export const selectHasTurnWork = (structure: ThreadStructure | null) =>
  structure?.turnItems.some((item) => item.type !== "user_message") === true;
