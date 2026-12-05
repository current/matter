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

function isSteadyClock(animation: unknown): animation is SteadyClock {
  "worklet";
  return typeof animation === "object" && animation !== null && "steadyInner" in animation;
}

/**
 * `animation` on a clock that moves at most one frame per frame. A view that mounts as it starts
 * can block the UI thread for a few frames; on real time the animation would leap that far ahead,
 * on this clock it waits. One taking over from another keeps that one's clock, so the velocity it
 * inherits stays in step. A follower moves by its steps in the same frame.
 */
export function withSteadyClock(animation: number, follower?: SteadyFollower): number {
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
          follower?.step((inner.current as number) - (state.current as number));
          state.current = inner.current;
          return finished;
        },
      } as SteadyClock;
      return self;
    },
  );
  return steady as unknown as number;
}
