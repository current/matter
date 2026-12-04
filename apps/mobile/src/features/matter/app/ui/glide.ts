import { defineAnimation, type Animation } from "react-native-reanimated";

interface Glide extends Animation<Glide> {
  toValue: number;
  velocity: number;
  lastTimestamp: number;
}

export interface GlideConfig {
  /** Points per second it never passes. */
  readonly maxSpeed: number;
  /** Points per second² it speeds up by at most. */
  readonly acceleration: number;
  /** Points per second² it slows down by on its way in, unless it must stop sooner. */
  readonly deceleration: number;
}

/**
 * Moves to `toValue` with its speed changing a little each frame: it speeds up, coasts and
 * slows down, and never stops short to start again in one frame. One taking over from another
 * keeps that one's velocity, so a reply growing in chunks keeps gliding as each chunk lands
 * instead of surging and stopping.
 */
export function withGlide(
  toValue: number,
  config: GlideConfig,
  callback?: (finished?: boolean) => void,
): number {
  "worklet";
  const glide = defineAnimation<Glide>(toValue, () => {
    "worklet";
    const self: Glide = {
      toValue,
      velocity: 0,
      lastTimestamp: 0,
      current: toValue,
      callback,
      onStart: (state, value, now, previous) => {
        state.current = value;
        state.lastTimestamp = now;
        const inherited = (previous as { velocity?: unknown } | null)?.velocity;
        state.velocity = typeof inherited === "number" ? inherited : 0;
      },
      onFrame: (state, now) => {
        const dt = Math.min(Math.max(now - state.lastTimestamp, 0), 64) / 1000;
        state.lastTimestamp = now;
        const at = state.current as number;
        const left = state.toValue - at;
        const distance = Math.abs(left);
        const speed = Math.abs(state.velocity);
        // The fastest it can go and still stop on the target at its deceleration.
        const desired =
          Math.sign(left) *
          Math.min(config.maxSpeed, Math.sqrt(2 * config.deceleration * distance));
        const reversing = speed > 0 && Math.sign(desired) !== Math.sign(state.velocity);
        // Slowing brakes harder than its deceleration when it must, so it never overshoots.
        const limit = reversing
          ? Math.max(config.acceleration, config.deceleration)
          : Math.abs(desired) < speed
            ? Math.max(config.deceleration, (speed * speed) / (2 * Math.max(distance, 1)))
            : config.acceleration;
        const change = Math.max(-limit * dt, Math.min(limit * dt, desired - state.velocity));
        const velocity = state.velocity + change;
        const next = at + velocity * dt;
        if (distance < 0.5 || (left > 0 ? next >= state.toValue : next <= state.toValue)) {
          state.current = state.toValue;
          state.velocity = 0;
          return true;
        }
        state.current = next;
        state.velocity = velocity;
        return false;
      },
    } as Glide;
    return self;
  });
  return glide as unknown as number;
}
