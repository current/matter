import { defineAnimation, type Animation, type AnimationObject } from "react-native-reanimated";

import { startStall } from "./startStall";

interface SteadyClock extends Animation<SteadyClock> {
  steadyInner: AnimationObject;
  frames: number;
  lastFrame: number;
  /** How far this clock runs behind the wall's: the stalls its starts left out. */
  behind: number;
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
 * `animation` with a follower that moves with each of its steps; with `step`, it holds until it
 * has moved that far and lands on its end. It runs on wall-clock time, as Core Animation does: a
 * slow frame drops frames rather than stretching the motion. With `commits`, the motion starts with
 * a commit, whose mount may hold up its first frames: see `startStall`.
 */
export function withSteadyClock(
  animation: number,
  follower?: SteadyFollower,
  step = 0,
  commits = false,
): number {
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
        frames: 0,
        lastFrame: 0,
        behind: 0,
        current: inner.current,
        callback: (finished) => {
          if (!finished) follower?.cut(self.current as number);
          inner.callback?.(finished);
        },
        onStart: (state, value, now, previous) => {
          const prior = isSteadyClock(previous) ? previous.steadyInner : previous;
          state.current = value;
          state.frames = 0;
          state.lastFrame = now;
          state.behind = isSteadyClock(previous) ? previous.behind : 0;
          inner.onStart(inner, value, now - state.behind, prior);
        },
        onFrame: (state, now) => {
          state.frames += 1;
          if (commits) state.behind += startStall(state.frames, now - state.lastFrame);
          state.lastFrame = now;
          const finished = inner.onFrame(inner, now - state.behind);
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
