import {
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

/** Animates a value on the default spring, or a 200ms timing under Reduce Motion. */
export function animateComposerValue(
  target: number,
  reduced: boolean,
  callback?: AnimationCallback,
): number {
  "worklet";
  return reduced
    ? withTiming(target, { duration: COMPOSER_REDUCED_FADE_MS }, callback)
    : withSpring(target, COMPOSER_SPRING, callback);
}

function glyphEntering(reduced: boolean): EntryExitAnimationFunction {
  return () => {
    "worklet";
    return reduced
      ? {
          initialValues: { opacity: 0 },
          animations: { opacity: withTiming(1, { duration: COMPOSER_REDUCED_FADE_MS }) },
        }
      : {
          initialValues: { opacity: 0, transform: [{ scale: 0.7 }] },
          animations: {
            opacity: withTiming(1, { duration: 110 }),
            transform: [{ scale: withSpring(1, GLYPH_SPRING) }],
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
          animations: { opacity: withTiming(0, { duration: COMPOSER_REDUCED_FADE_MS }) },
        }
      : {
          initialValues: { opacity: 1, transform: [{ scale: 1 }] },
          animations: {
            opacity: withTiming(0, { duration: 80 }),
            transform: [{ scale: withSpring(0.7, GLYPH_SPRING) }],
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
