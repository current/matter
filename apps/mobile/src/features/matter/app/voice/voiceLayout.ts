import type { NativeLayoutMetrics } from "../../../../lib/reserved-regions";
import { duoSpread, windowFold } from "../navigation/shellLayout";

/**
 * `phone`: an iPhone, the Duo closed or upright. `tabletop`: half-open on a table, words up top
 * and controls on the lower half. `book`: sideways, the orb on one page and the conversation on
 * the other, nothing in the crease.
 */
export type VoicePosture = "phone" | "tabletop" | "book";

interface Box {
  readonly width: number;
  readonly height: number;
}

export interface VoiceFold {
  readonly axis: "vertical" | "horizontal";
  readonly start: number;
  readonly end: number;
}

/**
 * How the screen is laid out, from the shell's own reading of the Duo (`windowFold`, `duoSpread`):
 * a reported crease across the display is tabletop; a sideways inner display is a book, folded or
 * flat; upright and closed take the phone layout.
 */
export function voiceLayout(
  metrics: NativeLayoutMetrics | null,
  window: Box,
  isPad: boolean,
): { readonly posture: VoicePosture; readonly fold: VoiceFold | null } {
  const crease = windowFold(metrics, window);
  if (crease?.axis === "horizontal") return { posture: "tabletop", fold: crease };
  const spread = duoSpread(metrics, window, isPad);
  if (spread?.axis === "vertical") return { posture: "book", fold: spread };
  return { posture: "phone", fold: null };
}

/**
 * The orb's box for a region of the screen: generous, but never past 320pt (it stops reading as
 * a voice and starts as a picture) nor under 120pt.
 */
export function voiceOrbSize(region: Box, share: number): number {
  return Math.round(Math.max(120, Math.min(320, region.width * 0.72, region.height * share)));
}

/**
 * Where a group of fixed height starts in a column: a little above true centre, where the eye
 * reads the middle. The group's height never changes with the state, so the orb holds still.
 */
export function opticalTop(column: number, group: number): number {
  return Math.max(0, Math.round((column - group) * 0.42));
}
