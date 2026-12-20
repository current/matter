import {
  visibleTimelineSubagents,
  type MatterThreadItem,
} from "@t3tools/client-runtime/matter/timeline-feed";

import {
  threadJumpIndexFromCommand,
  threadTraversalDirectionFromCommand,
} from "../../../keybindings";
import { resolveAdjacentThreadId } from "../../Sidebar.logic";

interface Keyed {
  readonly key: string;
}

/** A Timeline section's rows: all of them while open, else only the row standing for the open thread. */
export function timelineSectionRows<T extends Keyed>(
  items: ReadonlyArray<T>,
  open: boolean,
  openRowKey: string | null,
): ReadonlyArray<T> {
  return open ? items : items.filter((item) => item.key === openRowKey);
}

/** The active subagents a Timeline row nests: a few, unless the row is expanded. */
export function timelineSubagentRows<T extends Pick<MatterThreadItem, "key" | "attention">>(
  active: ReadonlyArray<T>,
  options: { readonly expanded: boolean; readonly activeThreadKey: string | null },
): { readonly rows: ReadonlyArray<T>; readonly hiddenCount: number } {
  const collapsed = visibleTimelineSubagents(active, {
    expanded: false,
    activeThreadKey: options.activeThreadKey,
  });
  return {
    rows: options.expanded ? active : collapsed.shown,
    hiddenCount: collapsed.hiddenCount,
  };
}

/** Thread rows top to bottom as a layout draws them, each followed by the rows nested under it. */
export function matterNavigationOrder<T extends Keyed>(
  rows: ReadonlyArray<T>,
  nestedRows: (row: T) => ReadonlyArray<T>,
): ReadonlyArray<T> {
  return rows.flatMap((row) => [row, ...nestedRows(row)]);
}

/** Send & Next only looks forward. Settling and snoozing may wrap to earlier rows. */
export function matterAdvanceCandidates<T extends Pick<MatterThreadItem, "settled" | "snoozed">>(
  rows: ReadonlyArray<T>,
  anchor: number,
  wrap: boolean,
): ReadonlyArray<T> {
  if (anchor === -1) return [];
  const after = rows.slice(anchor + 1);
  return (wrap ? after.concat(rows.slice(0, anchor)) : after).filter(
    (row) => !row.settled && !row.snoozed,
  );
}

/**
 * The row a Previous, Next or Jump command opens. The open thread counts from its own row, else
 * from the row standing in for it (the thread a hidden subagent runs under); with neither listed,
 * Next starts at the top and Previous at the bottom, as upstream's sidebar does.
 */
export function matterNavigationTarget(
  keys: ReadonlyArray<string>,
  command: string,
  current: { readonly activeKey: string | null; readonly standInKey: string | null },
): string | null {
  const direction = threadTraversalDirectionFromCommand(command);
  if (direction !== null) {
    const currentKey =
      current.activeKey !== null && keys.includes(current.activeKey)
        ? current.activeKey
        : current.standInKey !== null && keys.includes(current.standInKey)
          ? current.standInKey
          : null;
    return resolveAdjacentThreadId({ threadIds: keys, currentThreadId: currentKey, direction });
  }
  const index = threadJumpIndexFromCommand(command);
  return index === null ? null : (keys[index] ?? null);
}
