import type { HostPressureLevel } from "@t3tools/contracts/resourceTelemetry";

/**
 * Idle Claude sessions stay open this long, so a reply to a recent chat skips Claude's cold start
 * (seconds). The warm limit and memory pressure end them sooner. Other drivers keep upstream's
 * idle timeout: their turns pay no process start.
 */
export const WARM_IDLE_TIMEOUT_MS = 45 * 60 * 1000;
export const WARM_DRIVERS: ReadonlySet<string> = new Set(["claudeAgent"]);
/** A session a turn used this recently is never closed early: the old fixed idle timeout. */
export const WARM_GRACE_MS = 2 * 60 * 1000;
/** How many idle warm sessions stay open, by host memory pressure. */
const WARM_IDLE_LIMITS: Readonly<Record<HostPressureLevel, number>> = {
  none: 8,
  elevated: 2,
  severe: 0,
};
export const WARM_SWEEP_INTERVAL_MS = 30 * 1000;

export interface WarmIdleSession<Id> {
  readonly id: Id;
  readonly lastActiveMs: number;
  /** Opened by a prewarm and not used by a turn since: closed first, with no grace. */
  readonly prewarmed: boolean;
}

/**
 * The idle sessions to close now. Sessions turns used rank above prewarmed ones, newest first
 * within each; those past the limit close, except a used session within its grace period.
 */
export function planWarmEvictions<Id>(input: {
  readonly sessions: ReadonlyArray<WarmIdleSession<Id>>;
  readonly memory: HostPressureLevel;
  readonly nowMs: number;
}): ReadonlyArray<Id> {
  const ranked = [...input.sessions].sort(
    (left, right) =>
      Number(left.prewarmed) - Number(right.prewarmed) || right.lastActiveMs - left.lastActiveMs,
  );
  const limit = WARM_IDLE_LIMITS[input.memory];
  return ranked
    .filter(
      (session, index) =>
        index >= limit &&
        (session.prewarmed || input.nowMs - session.lastActiveMs >= WARM_GRACE_MS),
    )
    .reverse()
    .map((session) => session.id);
}
