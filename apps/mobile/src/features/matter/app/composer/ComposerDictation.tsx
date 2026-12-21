import type { VoiceInputState } from "@t3tools/client-runtime/voice-input";
import { useGT } from "gt-react-native";
import { useState } from "react";
import {
  ActivityIndicator,
  Pressable,
  StyleSheet,
  useColorScheme,
  View,
  type ColorValue,
} from "react-native";
import Animated, {
  Easing,
  FadeIn,
  FadeOut,
  ReduceMotion,
  useAnimatedStyle,
  useReducedMotion,
  type SharedValue,
} from "react-native-reanimated";

import { VOICE_WAVEFORM_SAMPLE_COUNT } from "../../../voice-input/voiceInputMetering";
import { MSymbol } from "../ui/MSymbol";
import { MText } from "../ui/MText";
import { MatterColors } from "../ui/tokens";
import { useBotChatAccent } from "../chat/bot/BotChatContext";
import { botPillGlyphSize, botPillMetrics, composerCircleLook } from "./composerLogic";
import { COMPOSER_REDUCED_FADE_MS } from "./composerMotion";
import { useComposerQuietInk } from "./ComposerRow";
import type { ComposerMetrics } from "./useComposerMetrics";

const BAR_WIDTH = 3;
const BAR_GAP = 2;
const DICTATION_EASE = Easing.out(Easing.cubic);

function WaveformBar(props: {
  readonly levels: SharedValue<ReadonlyArray<number>>;
  readonly sample: number;
  readonly maxHeight: number;
  readonly ink: ColorValue;
}) {
  const { levels, sample, maxHeight } = props;
  const minScale = maxHeight > 0 ? Math.min(1, 3 / maxHeight) : 1;
  const style = useAnimatedStyle(() => {
    const raw = levels.get()[sample] ?? 0;
    const clamped = Math.min(1, Math.max(0, raw));
    return {
      transform: [{ scaleY: Math.max(minScale, clamped) }],
    };
  });
  return (
    <Animated.View style={[styles.bar, { height: maxHeight, backgroundColor: props.ink }, style]} />
  );
}

/**
 * The microphone's level as bars across the room between × and the time, newest at the end. It
 * moves only while audio comes in, so it costs nothing when the room is quiet or recording stops.
 */
function Waveform(props: {
  readonly levels: SharedValue<ReadonlyArray<number>>;
  readonly height: number;
}) {
  const [barCount, setBarCount] = useState(0);
  const ink = useComposerQuietInk();
  const first = VOICE_WAVEFORM_SAMPLE_COUNT - barCount;
  return (
    <View
      accessible={false}
      importantForAccessibility="no-hide-descendants"
      onLayout={(event) =>
        setBarCount(
          Math.min(
            VOICE_WAVEFORM_SAMPLE_COUNT,
            Math.floor((event.nativeEvent.layout.width + BAR_GAP) / (BAR_WIDTH + BAR_GAP)),
          ),
        )
      }
      style={[styles.waveform, { height: props.height }]}
    >
      {Array.from({ length: barCount }, (_, index) => (
        <WaveformBar
          key={index}
          levels={props.levels}
          sample={first + index}
          maxHeight={props.height}
          ink={ink}
        />
      ))}
    </View>
  );
}

/**
 * Dictation in the field's place: Cancel, the live waveform and time, and Done, which transcribes
 * into the draft. At accessibility text sizes the waveform gives its room to the status text.
 */
export function ComposerDictation(props: {
  readonly metrics: ComposerMetrics;
  readonly state: VoiceInputState;
  readonly statusLabel: string | null;
  readonly elapsedSeconds: number;
  readonly audioLevels: SharedValue<ReadonlyArray<number>>;
  readonly canConfirm: boolean;
  readonly onCancel: () => void;
  readonly onConfirm: () => void;
  readonly canSend?: boolean;
  readonly sendPending?: boolean;
  readonly sendLabel?: string;
  readonly onSend?: () => void;
  readonly pill?: boolean;
}) {
  const gt = useGT();
  const quietInk = useComposerQuietInk();
  const reduced = useReducedMotion();
  const { metrics } = props;
  const recording = props.state.phase === "recording";
  const working = props.state.phase === "transcribing" || props.state.phase === "post-processing";
  const seconds = Math.max(0, Math.floor(props.elapsedSeconds));
  const time = `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
  const showsWaveform = recording && !metrics.accessibilitySize;
  const pill = props.pill === true;
  const circle = pill ? botPillMetrics(metrics.target).disc : metrics.circle;
  const glyphSize = pill ? botPillGlyphSize(circle) : metrics.circleGlyph;
  const dark = useColorScheme() === "dark";
  const sendPending = props.sendPending === true;
  const showsSend = props.onSend !== undefined && (props.canSend === true || sendPending);
  const accent = useBotChatAccent("button");
  const done = composerCircleLook({
    kind: "send",
    disabled: showsSend ? !props.canSend : !props.canConfirm,
    busy: showsSend && sendPending,
    dark,
    pill,
    pillAccent: accent ? { fill: accent.bubble, ink: accent.ink } : null,
  });
  return (
    <Animated.View
      entering={FadeIn.duration(reduced ? COMPOSER_REDUCED_FADE_MS : 160)
        .easing(DICTATION_EASE)
        .reduceMotion(ReduceMotion.Never)}
      exiting={FadeOut.duration(reduced ? COMPOSER_REDUCED_FADE_MS : 120)
        .easing(DICTATION_EASE)
        .reduceMotion(ReduceMotion.Never)}
      style={[styles.row, { minHeight: metrics.target }]}
    >
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={gt`Cancel dictation`}
        onPress={props.onCancel}
        style={({ pressed }) => [
          styles.square,
          { width: metrics.target, height: metrics.target, opacity: pressed ? 0.5 : 1 },
        ]}
      >
        <MSymbol
          name="xmark"
          size={metrics.smallGlyph + 2}
          weight="semibold"
          color="secondaryLabel"
        />
      </Pressable>
      <View
        accessible
        accessibilityLiveRegion="polite"
        accessibilityLabel={props.statusLabel ?? undefined}
        style={styles.status}
      >
        {showsWaveform ? (
          <>
            {/* The system's recording mark: it is listening until Done or ×. */}
            <View style={[styles.recording, { backgroundColor: MatterColors.red }]} />
            <Waveform levels={props.audioLevels} height={Math.round(metrics.text.lineHeight)} />
            <MText variant="callout" tabular style={[styles.time, { color: quietInk }]}>
              {time}
            </MText>
          </>
        ) : (
          <>
            {working || props.state.phase === "preparing" ? (
              <ActivityIndicator size="small" />
            ) : null}
            <MText
              variant="callout"
              numberOfLines={2}
              style={[styles.statusText, { color: quietInk }]}
            >
              {props.statusLabel}
            </MText>
          </>
        )}
      </View>
      {showsSend ? (
        <>
          {props.canConfirm && !sendPending ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={gt`Stop and insert the transcript`}
              onPress={props.onConfirm}
              style={({ pressed }) => [
                styles.square,
                { width: metrics.target, height: metrics.target, opacity: pressed ? 0.5 : 1 },
              ]}
            >
              <MSymbol
                name="checkmark"
                size={metrics.smallGlyph + 2}
                weight="semibold"
                color="label"
              />
            </Pressable>
          ) : null}
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={props.sendLabel ?? gt`Send`}
            accessibilityState={{ disabled: !props.canSend || sendPending, busy: sendPending }}
            disabled={!props.canSend || sendPending}
            onPress={props.onSend}
            style={({ pressed }) => [
              styles.square,
              { width: metrics.target, height: metrics.target, opacity: pressed ? 0.6 : 1 },
            ]}
          >
            <View
              style={[
                styles.circle,
                {
                  width: circle,
                  height: circle,
                  borderRadius: circle / 2,
                  backgroundColor: done.fill,
                },
              ]}
            >
              {sendPending ? (
                <ActivityIndicator size="small" color={done.ink} />
              ) : (
                <MSymbol name="arrow.up" size={glyphSize} weight="bold" tintColor={done.ink} />
              )}
            </View>
          </Pressable>
        </>
      ) : (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={gt`Stop and insert the transcript`}
          accessibilityState={{ disabled: !props.canConfirm }}
          disabled={!props.canConfirm}
          onPress={props.onConfirm}
          style={({ pressed }) => [
            styles.square,
            { width: metrics.target, height: metrics.target, opacity: pressed ? 0.6 : 1 },
          ]}
        >
          <View
            style={[
              styles.circle,
              {
                width: circle,
                height: circle,
                borderRadius: circle / 2,
                backgroundColor: done.fill,
              },
            ]}
          >
            <MSymbol name="checkmark" size={glyphSize} weight="bold" tintColor={done.ink} />
          </View>
        </Pressable>
      )}
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: "row", alignItems: "center" },
  square: { alignItems: "center", justifyContent: "center" },
  circle: { alignItems: "center", justifyContent: "center" },
  status: { flex: 1, minWidth: 0, flexDirection: "row", alignItems: "center", gap: 8 },
  statusText: { flexShrink: 1 },
  waveform: {
    flex: 1,
    minWidth: 0,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    overflow: "hidden",
  },
  bar: { width: BAR_WIDTH, borderRadius: BAR_WIDTH / 2 },
  time: { minWidth: 36, textAlign: "right" },
  recording: { width: 8, height: 8, borderRadius: 4 },
});
