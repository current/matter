import { INSPECTOR_ROOT_ATTRIBUTE } from "../editor/canvasTextSession";

/** The space between a popover opened from the inspector and the inspector's edge. */
export const INSPECTOR_POPOVER_GAP = 8;

/**
 * A `side="left"` popover's anchor at the inspector's left edge, level with its trigger, so it
 * keeps {@link INSPECTOR_POPOVER_GAP} from the panel whatever the trigger's indent. Pass it as
 * `anchor={() => inspectorEdgeAnchor(ref.current)}` with `sideOffset={INSPECTOR_POPOVER_GAP}`.
 */
export function inspectorEdgeAnchor(trigger: Element | null | undefined) {
  const inspector = trigger?.closest(`[${INSPECTOR_ROOT_ATTRIBUTE}]`);
  if (!trigger || !inspector) return trigger ?? null;
  return {
    contextElement: trigger,
    getBoundingClientRect: () => {
      const row = trigger.getBoundingClientRect();
      return DOMRect.fromRect({
        x: inspector.getBoundingClientRect().left,
        y: row.top,
        width: 0,
        height: row.height,
      });
    },
  };
}
