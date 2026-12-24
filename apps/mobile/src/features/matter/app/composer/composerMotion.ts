import {
  ReduceMotion,
  useReducedMotion,
  withSpring,
  withTiming,
  type AnimationCallback,
  type EntryExitAnimationFunction,
} from "react-native-reanimated";

import {
  MATTER_EASE_OUT,
  MATTER_QUICK_SPRING,
  MATTER_REDUCED_FADE_MS,
  MATTER_SPRING,
} from "../ui/motion";

/** Animates a value on the default spring, or a 200ms timing under Reduce Motion. */
export function animateComposerValue(
  target: number,
  reduced: boolean,
  callback?: AnimationCallback,
): number {
  "worklet";
  return reduced
    ? withTiming(
        target,
        {
          duration: MATTER_REDUCED_FADE_MS,
          easing: MATTER_EASE_OUT,
          reduceMotion: ReduceMotion.Never,
        },
        callback,
      )
    : withSpring(target, MATTER_SPRING, callback);
}

function glyphEntering(reduced: boolean): EntryExitAnimationFunction {
  return () => {
    "worklet";
    return reduced
      ? {
          initialValues: { opacity: 0 },
          animations: {
            opacity: withTiming(1, {
              duration: MATTER_REDUCED_FADE_MS,
              easing: MATTER_EASE_OUT,
              reduceMotion: ReduceMotion.Never,
            }),
          },
        }
      : {
          initialValues: { opacity: 0, transform: [{ scale: 0.85 }] },
          animations: {
            opacity: withTiming(1, {
              duration: 110,
              easing: MATTER_EASE_OUT,
              reduceMotion: ReduceMotion.Never,
            }),
            transform: [{ scale: withSpring(1, MATTER_QUICK_SPRING) }],
          },
        };
  };
}

function glyphExiting(reduced: boolean): EntryExitAnimationFunction {
  return () => {
    "worklet";
    return reduced
      ? {
          initialValues: { opacity: 1 },
          animations: {
            opacity: withTiming(0, {
              duration: MATTER_REDUCED_FADE_MS,
              easing: MATTER_EASE_OUT,
              reduceMotion: ReduceMotion.Never,
            }),
          },
        }
      : {
          initialValues: { opacity: 1, transform: [{ scale: 1 }] },
          animations: {
            opacity: withTiming(0, {
              duration: 80,
              easing: MATTER_EASE_OUT,
              reduceMotion: ReduceMotion.Never,
            }),
            transform: [{ scale: withSpring(0.85, MATTER_QUICK_SPRING) }],
          },
        };
  };
}

/** Motion for the composer: whether to reduce it, and the morph used by swapping controls. */
export function useComposerMotion() {
  const reduced = useReducedMotion();
  return {
    reduced,
    glyphEntering: glyphEntering(reduced),
    glyphExiting: glyphExiting(reduced),
  };
}
