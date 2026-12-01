import type { CSSProperties } from "react";

/**
 * The app's settings slider at toolbar size (styles in matter/design-editor.css). The canvas's
 * motion timeline and the compare bar's opacity share it.
 */
export const COMPACT_SLIDER_CLASS_NAME = "settings-slider matter-compact-slider";

/** The fill at `fraction` (0–1), ending under the knob's centre (the knob is 0.75rem). */
export const compactSliderFill = (fraction: number) =>
  ({
    "--settings-slider-progress": `${fraction * 100}%`,
    "--settings-slider-fill-offset": `${0.375 - 0.75 * fraction}rem`,
  }) as CSSProperties;
