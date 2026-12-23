/** Room a pop-out over Dictate takes, so the tooltip clears that too. */
const POP_OUT_CLEARANCE_PX = 44;

/**
 * Where a composer control's tooltip opens: over the control but above the whole prompt card, so
 * it never covers the draft or the controls beside it. Anything outside the card keeps its own place.
 */
export function matterComposerTipAnchor(trigger: HTMLElement) {
  const card = trigger.closest<HTMLElement>(
    '[data-matter-composer] [data-chat-composer-surface="true"]',
  );
  if (!card) return trigger;
  return {
    contextElement: trigger,
    getBoundingClientRect() {
      const own = trigger.getBoundingClientRect();
      const popOut = trigger.closest("[data-matter-gooey-anchor]") ? POP_OUT_CLEARANCE_PX : 0;
      const top = Math.min(card.getBoundingClientRect().top, own.top - popOut);
      return new DOMRect(own.left, top, own.width, own.bottom - top);
    },
  };
}

/** The same place for a Base UI tooltip, which does not hand its trigger to `anchor`. */
export function matterOpenComposerTipAnchor() {
  const open = [
    ...document.querySelectorAll<HTMLElement>('[data-slot="tooltip-trigger"][data-popup-open]'),
  ];
  const trigger =
    open.findLast((element) => element.matches(":hover, :focus-within")) ?? open.at(-1);
  return trigger ? matterComposerTipAnchor(trigger) : null;
}
