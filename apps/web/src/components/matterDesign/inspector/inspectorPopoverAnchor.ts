import { INSPECTOR_ROOT_ATTRIBUTE } from "../editor/canvasTextSession";

/** The space between a popover opened from the inspector and the inspector's edge. */
export const INSPECTOR_POPOVER_GAP = 8;

/**
 * A `side="left"` popover's anchor at the inspector's left edge, level with its trigger, so it
 * keeps {@link INSPECTOR_POPOVER_GAP} from the panel whatever the trigger's indent. Pass it as
 * `anchor={() => inspectorEdgeAnchor(ref.current)}` with `sideOffset={INSPECTOR_POPOVER_GAP}`.
 * `--anchor-width` is then the row's width from that edge, so a popup sets its own width.
 */
export function inspectorEdgeAnchor(trigger: Element | null | undefined) {
  const inspector = trigger?.closest(`[${INSPECTOR_ROOT_ATTRIBUTE}]`);
  if (!trigger || !inspector) return trigger ?? null;
  return {
    contextElement: trigger,
    getBoundingClientRect: () => {
      const row = trigger.getBoundingClientRect();
      const left = inspector.getBoundingClientRect().left;
      // Spans to the trigger: positioners hide while their anchor is clipped, and a zero-width
      // rect on the inspector's scroll edge reads as clipped even with the trigger in view.
      return DOMRect.fromRect({
        x: left,
        y: row.top,
        width: Math.max(0, row.right - left),
        height: row.height,
      });
    },
  };
}

/** Room beside a trigger inside the inspector's height: from its top down, and from its bottom up. */
export function inspectorRoomBeside(trigger: Element | null | undefined) {
  const inspector = trigger?.closest(`[${INSPECTOR_ROOT_ATTRIBUTE}]`);
  if (!trigger || !inspector) return null;
  const row = trigger.getBoundingClientRect();
  const bounds = inspector.getBoundingClientRect();
  return {
    below: bounds.bottom - row.top - INSPECTOR_POPOVER_GAP,
    above: row.bottom - bounds.top - INSPECTOR_POPOVER_GAP,
  };
}

/**
 * How a scrolling grid of whole rows opens beside its trigger without leaving the inspector's
 * height: from the trigger down when the most rows fit there, else up from it, showing as many
 * rows (`min`–`max`) as the room holds. `chrome` is the popup's height besides its rows.
 */
export function rowsBesideTrigger(
  room: { below: number; above: number } | null,
  grid: { row: number; gap: number; chrome: number; min: number; max: number },
): { align: "start" | "end"; rows: number } {
  const fit = (space: number) =>
    Math.max(
      grid.min,
      Math.min(grid.max, Math.floor((space - grid.chrome + grid.gap) / (grid.row + grid.gap))),
    );
  if (!room) return { align: "start", rows: grid.max };
  const below = fit(room.below);
  const above = fit(room.above);
  return above > below ? { align: "end", rows: above } : { align: "start", rows: below };
}
