/** Native Mac floats the slash, @ and stash menus above the whole composer shelf, so the notices
 * on it stay visible; upstream tucks them under the prompt card. */
export function matterComposerShelf(anchor: HTMLElement): HTMLElement | null {
  if (document.documentElement.dataset.matterNative === undefined) return null;
  return anchor.closest<HTMLElement>("[data-matter-composer]");
}

const MENU_GAP_PX = 6;

/** The rect ComposerCommandMenuLayer positions against, so the menu lands at the shelf's full width
 * and 6px above it: the layer insets its rect by --chat-composer-drawer-inset on each side and sinks
 * 1rem + 1px into it, so this rect is the shelf grown by the same amounts. */
export function matterComposerMenuRect(anchor: HTMLElement): DOMRect | null {
  const shelf = matterComposerShelf(anchor);
  if (!shelf) return null;
  const rem = Number.parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
  const inset =
    (Number.parseFloat(getComputedStyle(anchor).getPropertyValue("--chat-composer-drawer-inset")) ||
      0) * rem;
  const lift = rem + 1 + MENU_GAP_PX;
  const rect = shelf.getBoundingClientRect();
  return new DOMRect(
    rect.left - inset,
    rect.top - lift,
    rect.width + 2 * inset,
    rect.height + lift,
  );
}
