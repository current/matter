import { useGT } from "gt-react-native";
import { useEffect, useRef } from "react";
import { Pressable, StyleSheet } from "react-native";
import { useReanimatedKeyboardAnimation } from "react-native-keyboard-controller";
import Animated, {
  Easing,
  ReduceMotion,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withSpring,
  withTiming,
} from "react-native-reanimated";

import { tapHaptic } from "../ui/haptics";
import { MSymbol } from "../ui/MSymbol";
import { MText } from "../ui/MText";
import { MatterColors } from "../ui/tokens";
import { COMPOSER_REDUCED_FADE_MS } from "./composerMotion";
import { useComposerQuietInk } from "./ComposerRow";
import type { ComposerController } from "./useComposerController";

const DISC = 72;

/**
 * The composer's pad on the Duo's tabletop deck, under the field. The pose is hands-off, so an
 * empty draft offers one large mic: a tap anywhere types (the field takes the keyboard), and
 * holding dictates into the draft until the finger lifts. It fades as the keyboard rises and the
 * pad folds to the card's own height.
 */
export function ComposerPad(props: {
  readonly controller: ComposerController;
  readonly onType: () => void;
}) {
  const gt = useGT();
  const ink = useComposerQuietInk();
  const reduced = useReducedMotion();
  const keyboard = useReanimatedKeyboardAnimation();
  const fade = useAnimatedStyle(() => ({ opacity: 1 - keyboard.progress.get() }));
  const holding = useRef(false);
  const { controller } = props;
  const { voice } = controller;
  const recording = voice.controller.state.phase === "recording";
  const active = useSharedValue(recording ? 1 : 0);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- drives the hold-to-talk disc's recording transition
  useEffect(() => {
    active.set(
      reduced
        ? withTiming(recording ? 1 : 0, {
            duration: COMPOSER_REDUCED_FADE_MS,
            easing: Easing.out(Easing.cubic),
            reduceMotion: ReduceMotion.Never,
          })
        : withSpring(recording ? 1 : 0, {
            duration: 240,
            dampingRatio: 1,
            reduceMotion: ReduceMotion.Never,
          }),
    );
  }, [active, recording, reduced]);
  const discStyle = useAnimatedStyle(() => ({
    transform: [{ scale: reduced ? 1 : 1 + 0.06 * active.get() }],
  }));
  const hintStyle = useAnimatedStyle(() => ({ opacity: 1 - active.get() }));
  const canTalk =
    controller.source.canOperate &&
    !controller.locked &&
    !voice.micBusy &&
    voice.controller.isAvailable;
  return (
    <Pressable
      accessible={false}
      style={styles.pad}
      delayLongPress={300}
      onPress={props.onType}
      onLongPress={() => {
        if (!canTalk || !voice.padPrompt) return;
        if (!voice.start()) return;
        holding.current = true;
        tapHaptic();
      }}
      onPressOut={() => {
        if (!holding.current) return;
        holding.current = false;
        const phase = voice.controller.state.phase;
        if (phase === "recording") void voice.controller.stop();
        // A hold let go before the microphone opened said nothing; an error stays to explain.
        else if (phase === "preparing") voice.controller.cancel();
      }}
    >
      {voice.padPrompt || recording ? (
        <Animated.View pointerEvents="none" style={[styles.prompt, fade]}>
          <Animated.View
            style={[
              styles.disc,
              {
                backgroundColor: recording ? MatterColors.red : MatterColors.fill,
                transitionProperty: "backgroundColor",
                transitionDuration: 180,
                transitionTimingFunction: "ease-out",
              },
              discStyle,
            ]}
          >
            {recording ? (
              <MSymbol name="mic.fill" size={28} weight="medium" tintColor="#FFFFFF" />
            ) : (
              <MSymbol name="mic.fill" size={28} weight="medium" color="label" />
            )}
          </Animated.View>
          <Animated.View style={hintStyle}>
            <MText variant="subheadline" style={{ color: ink }}>
              {gt`Tap to type · hold to talk`}
            </MText>
          </Animated.View>
        </Animated.View>
      ) : null}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  pad: { flexGrow: 1, overflow: "hidden" },
  // Over the pad rather than in it, so it never holds the pad open as the keyboard folds it.
  prompt: { ...StyleSheet.absoluteFill, alignItems: "center", justifyContent: "center", gap: 12 },
  disc: {
    width: DISC,
    height: DISC,
    borderRadius: DISC / 2,
    alignItems: "center",
    justifyContent: "center",
  },
});
