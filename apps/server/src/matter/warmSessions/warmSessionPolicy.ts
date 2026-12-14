import type { HostPressureLevel } from "@t3tools/contracts";

/**
 * Idle provider sessions that can resume stay open this long, so a reply to a recent chat skips
 * the provider's cold start (seconds for Claude). The warm limit and memory pressure end them sooner.
 */
export const WARM_IDLE_TIMEOUT_MS = 45 * 60 * 1000;
/** A session used this recently is never closed early: the old fixed idle timeout. */
export const WARM_GRACE_MS = 2 * 60 * 1000;
/** How many idle resumable sessions stay open, by host memory pressure. */
const WARM_IDLE_LIMITS: Readonly<Record<HostPressureLevel, number>> = {
  none: 8,
  elevated: 2,
  severe: 0,
};
export const WARM_SWEEP_INTERVAL_MS = 30 * 1000;

export interface WarmIdleSession<Id> {
  readonly id: Id;
  readonly lastActiveMs: number;
}

/** The idle sessions to close now, least recently used first; the newest within the limit stay. */
export function planWarmEvictions<Id>(input: {
  readonly sessions: ReadonlyArray<WarmIdleSession<Id>>;
  readonly memory: HostPressureLevel;
  readonly nowMs: number;
}): ReadonlyArray<Id> {
  const newestFirst = [...input.sessions].sort(
    (left, right) => right.lastActiveMs - left.lastActiveMs,
  );
  const limit = WARM_IDLE_LIMITS[input.memory];
  return newestFirst
    .filter(
      (session, index) => index >= limit && input.nowMs - session.lastActiveMs >= WARM_GRACE_MS,
    )
    .reverse()
    .map((session) => session.id);
}
