// The live agent rain's motion, kept pure so it can be tested and drawn anywhere: each column of
// the two-row strip carries one drop that falls through it with a soft trail, at its own speed,
// which drifts slowly so the strip never settles into a visible loop.

export const RAIN_ROWS = 2;
/** How far behind its head a drop's trail fades out, in rows. */
const TRAIL_ROWS = 1.6;
/** The dim level of a dot no drop is passing, so the strip still reads as dots. */
export const RAIN_REST = 0.18;
/** Rows per second, before a column's own spread and drift. */
const BASE_SPEED = 3.2;

export type RainColumn = {
  /** The drop's head, in rows from the top; it starts above the strip and wraps after `cycle`. */
  head: number;
  /** This column's speed factor (0.75–1.25 of the base). */
  speed: number;
  /** Rows of quiet after the trail leaves the strip, so columns fall out of step. */
  rest: number;
  /** Where this column's drift sine starts (radians) and how fast it turns (radians a second). */
  driftPhase: number;
  driftRate: number;
};

/** A small deterministic hash in [0, 1), so every strip starts the same and tests are stable. */
const unit = (seed: number) => {
  let value = (seed + 0x6d2b79f5) | 0;
  value = Math.imul(value ^ (value >>> 15), value | 1);
  value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
  return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
};

const cycleOf = (column: Pick<RainColumn, "rest">) => RAIN_ROWS + TRAIL_ROWS + 1 + column.rest;

export function createRain(columns: number): RainColumn[] {
  return Array.from({ length: columns }, (_, index) => {
    const rest = unit(index * 4 + 1) * 3;
    return {
      head: unit(index * 4 + 2) * cycleOf({ rest }) - 1,
      speed: 0.75 + unit(index * 4 + 3) * 0.5,
      rest,
      driftPhase: unit(index * 4 + 4) * Math.PI * 2,
      driftRate: 0.35 + unit(index * 4 + 5) * 0.4,
    };
  });
}

/**
 * Advances every drop by `dtMs` at `timeMs` (the strip's own clock). Speeds drift ±20% around
 * each column's own. A long gap (a hidden window) moves at most one step's worth.
 */
export function stepRain(columns: readonly RainColumn[], dtMs: number, timeMs: number) {
  const dt = Math.min(Math.max(dtMs, 0), 100) / 1000;
  const seconds = timeMs / 1000;
  return columns.map((column) => {
    const drift = 1 + 0.2 * Math.sin(column.driftPhase + seconds * column.driftRate);
    const cycle = cycleOf(column);
    let head = column.head + BASE_SPEED * column.speed * drift * dt;
    // The head starts a row above the strip, so a drop falls in rather than appearing.
    if (head >= cycle - 1) head -= cycle;
    return head === column.head ? column : { ...column, head };
  });
}

/** How lit the dot at `row` is (RAIN_REST–1): bright at the drop's head, fading up its trail. */
export function rainIntensity(head: number, row: number): number {
  const behind = head - row;
  const lit =
    behind < 0 ? Math.max(0, 1 + behind * 2) : Math.max(0, 1 - behind / TRAIL_ROWS) ** 1.5;
  return RAIN_REST + (1 - RAIN_REST) * lit;
}
