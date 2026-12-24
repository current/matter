import { GLASS_PLATTER } from "../ui/GlassMaterial";
import { MatterSpace } from "../ui/tokens";

/** The Duo rail's capsules, and how far past the screen's edge one waits. */
export const RAIL_CAPSULE = MatterSpace.hit + 2 * GLASS_PLATTER.inset;
const RAIL_AWAY = 2 * RAIL_CAPSULE;

// How much of the keyboard's travel each capsule takes. The middle stays empty: a busy phone draws the
// two a frame apart, and at mid-travel a frame is a third of the way.
const SHARE = 0.35;

/**
 * Where the rail's two capsules stand as the keyboard moves (0 down, 1 up): the tabs are over the
 * side before the keyboard's actions come in over it, so the two never share a place, whichever way
 * it goes.
 */
export function railHandoffX(progress: number, which: "tabs" | "keys", side: "left" | "right") {
  "worklet";
  const away = Math.min(1, Math.max(0, (which === "tabs" ? progress : 1 - progress) / SHARE));
  return (side === "left" ? -1 : 1) * RAIL_AWAY * away * away * (3 - 2 * away);
}

/** The same for a capsule that isn't there yet: `shown` runs from 0, over the side, to 1. */
export function railEntranceX(shown: number, side: "left" | "right") {
  "worklet";
  return (side === "left" ? -1 : 1) * RAIL_AWAY * (1 - shown);
}
