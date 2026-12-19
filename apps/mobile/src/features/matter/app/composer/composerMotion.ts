import {
  Easing,
  ReduceMotion,
  useReducedMotion,
  withSpring,
  withTiming,
  type AnimationCallback,
  type EntryExitAnimationFunction,
} from "react-native-reanimated";

/** The spec's default spring: critically damped, settling in 350ms. */
export const COMPOSER_SPRING = { duration: 350, dampingRatio: 1 } as const;
/** A line added or removed while typing: quicker than the default, so it keeps up with the keys. */
export const COMPOSER_GROW_SPRING = { duration: 240, dampingRatio: 1 } as const;
/** A control's glyph swapping in place (arrow, spinner, stop): it has to keep up with the tap. */
const GLYPH_SPRING = { duration: 220, dampingRatio: 1 } as const;
/** Reduce Motion swaps movement for a short fade. */
export const COMPOSER_REDUCED_FADE_MS = 200;
const COMPOSER_EASE_OUT = Easing.out(Easing.cubic);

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
          duration: COMPOSER_REDUCED_FADE_MS,
          easing: COMPOSER_EASE_OUT,
          reduceMotion: ReduceMotion.Never,
        },
        callback,
      )
    : withSpring(target, { ...COMPOSER_SPRING, reduceMotion: ReduceMotion.Never }, callback);
}

function glyphEntering(reduced: boolean): EntryExitAnimationFunction {
  return () => {
    "worklet";
    return reduced
      ? {
          initialValues: { opacity: 0 },
          animations: {
            opacity: withTiming(1, {
              duration: COMPOSER_REDUCED_FADE_MS,
              easing: COMPOSER_EASE_OUT,
              reduceMotion: ReduceMotion.Never,
            }),
          },
        }
      : {
          initialValues: { opacity: 0, transform: [{ scale: 0.85 }] },
          animations: {
            opacity: withTiming(1, {
              duration: 110,
              easing: COMPOSER_EASE_OUT,
              reduceMotion: ReduceMotion.Never,
            }),
            transform: [
              { scale: withSpring(1, { ...GLYPH_SPRING, reduceMotion: ReduceMotion.Never }) },
            ],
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
              duration: COMPOSER_REDUCED_FADE_MS,
              easing: COMPOSER_EASE_OUT,
              reduceMotion: ReduceMotion.Never,
            }),
          },
        }
      : {
          initialValues: { opacity: 1, transform: [{ scale: 1 }] },
          animations: {
            opacity: withTiming(0, {
              duration: 80,
              easing: COMPOSER_EASE_OUT,
              reduceMotion: ReduceMotion.Never,
            }),
            transform: [
              { scale: withSpring(0.85, { ...GLYPH_SPRING, reduceMotion: ReduceMotion.Never }) },
            ],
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
