import { defineAnimation, type Animation, type AnimationObject } from "react-native-reanimated";

/** The most a steady clock moves in one frame: a 60 Hz frame and its jitter. */
const STEADY_FRAME_MS = 21;

interface SteadyClock extends Animation<SteadyClock> {
  clock: number;
  last: number;
  steadyInner: AnimationObject;
}

/** What moves along with a steady animation, on the UI thread. */
export interface SteadyFollower {
  /** The animation moved by `delta` this frame. */
  readonly step: (delta: number) => void;
  /** It was cut short at `current`. */
  readonly cut: (current: number) => void;
}

/**
 * Where a value moving in steps goes this frame, from `shown` toward the animation's `next`: it
 * holds (null) until it has moved a whole step, and lands on its end `to` once within a step of it.
 */
export function steadyStep(
  shown: number,
  next: number,
  to: number | undefined,
  step: number,
): { readonly value: number; readonly ends: boolean } | null {
  "worklet";
  if (to !== undefined && Math.abs(to - next) < step) return { value: to, ends: true };
  if (Math.abs(next - shown) < step) return null;
  return { value: next, ends: false };
}

function isSteadyClock(animation: unknown): animation is SteadyClock {
  "worklet";
  return typeof animation === "object" && animation !== null && "steadyInner" in animation;
}

/**
 * `animation` on a clock that moves at most one frame per frame, so a mount stall makes it wait
 * rather than leap. A takeover keeps the clock, so its inherited velocity stays in step. A follower
 * moves with each step; with `step`, it holds until it has moved that far and lands on its end.
 */
export function withSteadyClock(animation: number, follower?: SteadyFollower, step = 0): number {
  "worklet";
  const steady = defineAnimation<SteadyClock, AnimationObject>(
    animation as unknown as AnimationObject,
    () => {
      "worklet";
      // Started from the JS thread, the animation arrives as its definition.
      const inner = (typeof animation === "function"
        ? (animation as () => AnimationObject)()
        : animation) as unknown as AnimationObject;
      const self: SteadyClock = {
        isHigherOrder: true,
        steadyInner: inner,
        clock: 0,
        last: 0,
        current: inner.current,
        callback: (finished) => {
          if (!finished) follower?.cut(self.current as number);
          inner.callback?.(finished);
        },
        onStart: (state, value, now, previous) => {
          const prior = isSteadyClock(previous) ? previous : null;
          state.clock =
            prior === null
              ? now
              : prior.clock + Math.min(Math.max(now - prior.last, 0), STEADY_FRAME_MS);
          state.last = now;
          state.current = value;
          inner.onStart(inner, value, state.clock, prior === null ? previous : prior.steadyInner);
        },
        onFrame: (state, now) => {
          state.clock += Math.min(Math.max(now - state.last, 0), STEADY_FRAME_MS);
          state.last = now;
          const finished = inner.onFrame(inner, state.clock);
          let next = inner.current as number;
          let ends = finished;
          if (!finished && step > 0) {
            const to = (inner as { toValue?: unknown }).toValue;
            const moved = steadyStep(
              state.current as number,
              next,
              typeof to === "number" ? to : undefined,
              step,
            );
            if (moved === null) return false;
            next = moved.value;
            ends = moved.ends;
          }
          follower?.step(next - (state.current as number));
          state.current = next;
          return ends;
        },
      } as SteadyClock;
      return self;
    },
  );
  return steady as unknown as number;
}
