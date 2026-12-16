import { NavigationContext } from "@react-navigation/native";
import type {
  EnvironmentId,
  MatterBotAvatar as MatterBotAvatarValue,
  ThreadId,
} from "@t3tools/contracts";
import { memo, use, useEffect, useRef, useSyncExternalStore } from "react";
import { AppState, StyleSheet, View, useColorScheme } from "react-native";
import Animated, {
  Easing,
  cancelAnimation,
  useAnimatedProps,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withTiming,
} from "react-native-reanimated";
import Svg, { G, Path, Rect } from "react-native-svg";

import { useQuietThreadShell } from "../../../../state/entities";
import { useBotForChat, type MachineBot } from "../api/matterBots";
import {
  SHIPPED_BOT_AVATAR_VIEWBOX,
  botColorHex,
  botEyeInk,
  shippedBotAvatarShapePath,
  shippedHash,
} from "../bots/avatar/spec";
import { useChatGround } from "../chat/chatColors";
import type { VoiceGround } from "./VoiceControls";
import {
  VOICE_BOT_ACCENT_SECONDS,
  voiceBotAccentForTransition,
  voiceBotFaceFrame,
  voiceBotFaceState,
  type VoiceBotAccent,
  type VoiceBotFaceState,
} from "./voiceBotFace";
import type { VoiceModeSnapshot } from "./voiceModeStore";

const AnimatedRect = Animated.createAnimatedComponent(Rect);

/** A single UI-thread clock run; long enough to outlast any voice session without looping. */
const CLOCK_RUN_SECONDS = 24 * 60 * 60;
/** Quantize SVG face geometry updates to 30 fps while body/aura transforms stay at display rate. */
const FACE_STEP = 1 / 30;
/** Mascot occupies 74% of the outer voice box so nods, leans and the aura have room without clipping. */
const MASCOT_RATIO = 0.74;

export type VoiceBotMascot = Extract<MatterBotAvatarValue, { kind: "mascot" }>;

/** Resolves the bot owning a chat (main thread or topic thread), or null for ordinary chats. */
export function useVoiceBotForChat(
  environmentId: string | null,
  threadId: string | null,
): MachineBot | null {
  const chat =
    environmentId !== null && threadId !== null
      ? { environmentId: environmentId as EnvironmentId, threadId: threadId as ThreadId }
      : null;
  const shell = useQuietThreadShell(chat);
  return useBotForChat(chat, shell);
}

/**
 * Expressive native voice face for Matter bots, built from the bot's own mascot shape, colour
 * and bar eyes. Animates on the Reanimated UI thread for listening, hearing, thinking, speaking,
 * muted and error states, and holds a still expressive pose when paused or under Reduce Motion.
 */
export const VoiceBotAvatar = memo(function VoiceBotAvatar(props: {
  readonly avatar: VoiceBotMascot;
  readonly identity: string;
  readonly snapshot: VoiceModeSnapshot;
  readonly size: number;
  readonly still?: boolean;
  readonly ground?: VoiceGround;
}) {
  const dark = useColorScheme() === "dark";
  const chatGround = useChatGround();
  const reducedMotion = useReducedMotion();
  const onScreen = useVoiceAvatarOnScreen();

  const faceState = voiceBotFaceState(props.snapshot);
  const pausedOrStopped = props.still === true;
  const still = pausedOrStopped || reducedMotion || !onScreen;
  // Muted and error poses are static (no breathing or blinking), so their steady state needs no display-link clock;
  // one-shot transition accents (e.g. startle) still animate via accentProgress.
  const clockActive = !still && faceState !== "muted" && faceState !== "error";
  const seed = shippedHash(props.identity);

  const color = botColorHex(props.avatar.color);
  const shapePath = shippedBotAvatarShapePath(props.avatar.shape);
  const backgroundHex = props.ground === "chat" ? chatGround.hex : dark ? "#000000" : "#FFFFFF";
  const eyeColor = botEyeInk(color, {
    background: backgroundHex,
    foreground: dark ? "#FFFFFF" : "#000000",
  });

  const seconds = useSharedValue(0);
  const stateValue = useSharedValue<VoiceBotFaceState>(faceState);
  const levelValue = useSharedValue(props.snapshot.view.level);
  const pulseValue = useSharedValue(0);
  const stillValue = useSharedValue(still);
  const accentValue = useSharedValue<VoiceBotAccent | null>(null);
  const accentProgress = useSharedValue(1);

  const previousState = useRef<VoiceBotFaceState>(faceState);
  const previousLevel = useRef(props.snapshot.view.level);
  const previousActivityKey = useRef("");

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- syncs discrete voice state and audio level to the UI-thread worklet
  useEffect(() => {
    stateValue.value = faceState;
    stillValue.value = still;
    if (still) {
      cancelAnimation(levelValue);
      cancelAnimation(pulseValue);
      levelValue.set(props.snapshot.view.level);
      pulseValue.set(0);
      previousLevel.current = props.snapshot.view.level;
      return;
    }
    if (previousLevel.current !== props.snapshot.view.level) {
      previousLevel.current = props.snapshot.view.level;
      levelValue.set(
        withTiming(props.snapshot.view.level, {
          duration: 90,
          easing: Easing.out(Easing.quad),
        }),
      );
    }
  }, [faceState, still, props.snapshot.view.level, stateValue, stillValue, levelValue, pulseValue]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- runs the UI-thread animation clock only while live, visible, non-static and not under Reduce Motion
  useEffect(() => {
    if (!clockActive) {
      cancelAnimation(seconds);
      return;
    }
    const start = seconds.value;
    seconds.value = withTiming(start + CLOCK_RUN_SECONDS, {
      duration: CLOCK_RUN_SECONDS * 1000,
      easing: Easing.linear,
    });
    return () => cancelAnimation(seconds);
  }, [clockActive, seconds]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- triggers a one-shot UI-thread accent when the bot changes voice state
  useEffect(() => {
    const prev = previousState.current;
    previousState.current = faceState;
    if (still) {
      cancelAnimation(accentProgress);
      accentValue.value = null;
      accentProgress.value = 1;
      return;
    }
    const accent = voiceBotAccentForTransition(prev, faceState, props.snapshot.runtime.interrupted);
    if (!accent) return;
    accentValue.value = accent;
    accentProgress.value = 0;
    accentProgress.value = withTiming(1, {
      duration: VOICE_BOT_ACCENT_SECONDS[accent] * 1000,
      easing: Easing.linear,
    });
  }, [faceState, props.snapshot.runtime.interrupted, still, accentValue, accentProgress]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- cancels one-shot UI-thread animations on unmount
  useEffect(
    () => () => {
      cancelAnimation(levelValue);
      cancelAnimation(pulseValue);
      cancelAnimation(accentProgress);
    },
    [levelValue, pulseValue, accentProgress],
  );

  // Boosts vocal cadence briefly when live transcript/reply text streams or VAD fires.
  const activityKey = `${props.snapshot.runtime.liveTranscript.length}:${props.snapshot.runtime.lastReply.length}:${props.snapshot.runtime.lastActivityAt}`;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- pulses UI-thread speech energy when new transcript/reply chunks or VAD events arrive
  useEffect(() => {
    if (previousActivityKey.current === "") {
      previousActivityKey.current = activityKey;
      return;
    }
    if (previousActivityKey.current === activityKey) return;
    previousActivityKey.current = activityKey;
    if (still || (faceState !== "speaking" && faceState !== "hearing")) return;
    pulseValue.set(1);
    pulseValue.set(withTiming(0, { duration: 420, easing: Easing.out(Easing.cubic) }));
  }, [activityKey, faceState, still, pulseValue]);

  const mascotSize = Math.round(props.size * MASCOT_RATIO);

  const bodyStyle = useAnimatedStyle(() => {
    const frame = voiceBotFaceFrame({
      state: stateValue.value,
      timeSec: seconds.value,
      level: levelValue.value,
      pulse: pulseValue.value,
      seed,
      still: stillValue.value,
      accent: accentValue.value,
      accentProgress: accentProgress.value,
    });
    return {
      transform: [
        { translateX: frame.translateX * mascotSize },
        { translateY: frame.translateY * mascotSize },
        { rotate: `${frame.rotate}deg` },
        { scaleX: frame.scaleX },
        { scaleY: frame.scaleY },
      ],
    };
  }, [mascotSize, seed]);

  const auraStyle = useAnimatedStyle(() => {
    const frame = voiceBotFaceFrame({
      state: stateValue.value,
      timeSec: seconds.value,
      level: levelValue.value,
      pulse: pulseValue.value,
      seed,
      still: stillValue.value,
      accent: accentValue.value,
      accentProgress: accentProgress.value,
    });
    return {
      opacity: frame.auraOpacity,
      transform: [{ scale: frame.auraScale }],
    };
  }, [seed]);

  const leftEyeProps = useAnimatedProps(() => {
    const quantized = Math.floor(seconds.value / FACE_STEP) * FACE_STEP;
    const { leftEye } = voiceBotFaceFrame({
      state: stateValue.value,
      timeSec: quantized,
      level: levelValue.value,
      pulse: pulseValue.value,
      seed,
      still: stillValue.value,
      accent: accentValue.value,
      accentProgress: accentProgress.value,
    });
    return {
      x: leftEye.x,
      y: leftEye.y,
      width: leftEye.width,
      height: leftEye.height,
      rx: leftEye.rx,
    };
  }, [seed]);

  const rightEyeProps = useAnimatedProps(() => {
    const quantized = Math.floor(seconds.value / FACE_STEP) * FACE_STEP;
    const { rightEye } = voiceBotFaceFrame({
      state: stateValue.value,
      timeSec: quantized,
      level: levelValue.value,
      pulse: pulseValue.value,
      seed,
      still: stillValue.value,
      accent: accentValue.value,
      accentProgress: accentProgress.value,
    });
    return {
      x: rightEye.x,
      y: rightEye.y,
      width: rightEye.width,
      height: rightEye.height,
      rx: rightEye.rx,
    };
  }, [seed]);

  const mouthProps = useAnimatedProps(() => {
    const quantized = Math.floor(seconds.value / FACE_STEP) * FACE_STEP;
    const { mouth } = voiceBotFaceFrame({
      state: stateValue.value,
      timeSec: quantized,
      level: levelValue.value,
      pulse: pulseValue.value,
      seed,
      still: stillValue.value,
      accent: accentValue.value,
      accentProgress: accentProgress.value,
    });
    return {
      x: mouth.x,
      y: mouth.y,
      width: mouth.width,
      height: mouth.height,
      rx: mouth.rx,
      opacity: mouth.opacity,
    };
  }, [seed]);

  const dimmed = pausedOrStopped || faceState === "muted";

  return (
    <View
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      pointerEvents="none"
      style={[
        styles.box,
        { width: props.size, height: props.size },
        dimmed ? { opacity: pausedOrStopped ? 0.6 : 0.78 } : null,
      ]}
    >
      <Animated.View
        style={[
          styles.aura,
          {
            width: mascotSize,
            height: mascotSize,
            borderRadius: mascotSize / 2,
            backgroundColor: color,
          },
          auraStyle,
        ]}
      />
      <Animated.View style={[{ width: mascotSize, height: mascotSize }, bodyStyle]}>
        <Svg width={mascotSize} height={mascotSize} viewBox={SHIPPED_BOT_AVATAR_VIEWBOX}>
          <Path d={shapePath} fill={color} />
          <G fill={eyeColor}>
            <AnimatedRect animatedProps={leftEyeProps} />
            <AnimatedRect animatedProps={rightEyeProps} />
            <AnimatedRect animatedProps={mouthProps} />
          </G>
        </Svg>
      </Animated.View>
    </View>
  );
});

function subscribeAppState(onChange: () => void) {
  const subscription = AppState.addEventListener("change", onChange);
  return () => subscription.remove();
}

const appIsActive = () => AppState.currentState === "active";
const noFocus = () => () => undefined;

/** On the focused screen of a foreground app; covered or backgrounded screens pause the clock. */
function useVoiceAvatarOnScreen(): boolean {
  const foreground = useSyncExternalStore(subscribeAppState, appIsActive);
  const navigation = use(NavigationContext);
  const focused = useSyncExternalStore(
    navigation
      ? (listener) => {
          const offFocus = navigation.addListener("focus", listener);
          const offBlur = navigation.addListener("blur", listener);
          return () => {
            offFocus();
            offBlur();
          };
        }
      : noFocus,
    () => navigation?.isFocused() ?? true,
  );
  return foreground && focused;
}

const styles = StyleSheet.create({
  box: {
    alignItems: "center",
    justifyContent: "center",
  },
  aura: {
    position: "absolute",
  },
});
