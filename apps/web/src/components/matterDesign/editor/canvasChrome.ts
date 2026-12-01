// The canvas's floating panels (toolbar, comment cards): Matter's menu radius and elevation, but
// opaque: a backdrop blur over a canvas that pans would repaint every frame.
export const CANVAS_FLOATING_SURFACE_CLASS_NAME =
  "rounded-lg border border-border bg-popover text-popover-foreground shadow-[0_16px_40px_-18px_rgb(0_0_0/55%)] dark:shadow-[0_18px_44px_-18px_rgb(0_0_0/80%)]";

/** Fades a panel in and out; reduced motion swaps it instantly. */
export const CANVAS_FADE_MOTION_CLASS_NAME =
  "transition-opacity duration-200 ease-out motion-reduce:transition-none";

/** A popover's entrance: a short scale and fade from its anchor, none under reduced motion. */
export const CANVAS_POPOVER_ENTER_CLASS_NAME =
  "transition-[scale,opacity] duration-150 ease-out motion-reduce:transition-none starting:scale-98 starting:opacity-0";

/** The outline a canvas shows while files are dragged over it. */
export const CANVAS_FILE_DROP_HIGHLIGHT_CLASS_NAME =
  "pointer-events-none absolute inset-0 bg-info/8 ring-1 ring-info/30 ring-inset transition-opacity duration-150";

export const formatZoomPercent = (zoom: number) => `${Math.round(zoom * 100)}%`;
