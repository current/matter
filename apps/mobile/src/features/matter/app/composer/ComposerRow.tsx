import { MenuView, type MenuAction } from "@react-native-menu/menu";
import type { SFSymbol } from "expo-symbols";
import { useGT } from "gt-react-native";
import { useMemo, type ReactNode } from "react";
import {
  ActivityIndicator,
  Pressable,
  StyleSheet,
  useColorScheme,
  View,
  type ColorValue,
} from "react-native";
import Animated from "react-native-reanimated";
import Svg, { Path } from "react-native-svg";

import { withMenuActionIconColors } from "../../../../lib/menu-action-colors";
import { MSymbol } from "../ui/MSymbol";
import { MText } from "../ui/MText";
import { MatterColors } from "../ui/tokens";
import type { ComposerCircleKind } from "./composerLogic";
import { useComposerMotion } from "./composerMotion";
import type { ComposerMetrics } from "./useComposerMetrics";

/** Sleeve's muted blue, measured on its reference; it stays the same in dark mode. */
export const COMPOSER_CIRCLE_BLUE = "#5B79A9";

/** Sleeve's placeholder grey, a neutral one rather than the theme's blue-grey. */
export const COMPOSER_QUIET_INK = { light: "#636363", dark: "#98989D" } as const;

/** The field's placeholder ink, which the chips and the prediction share: the card has one grey. */
export function useComposerQuietInk(): ColorValue {
  return useColorScheme() === "dark" ? COMPOSER_QUIET_INK.dark : COMPOSER_QUIET_INK.light;
}

/**
 * A native menu in the current scheme. The menu bridge draws an action's symbol transparent
 * unless it names a colour, so every symbol takes the label ink (system red when destructive).
 */
function ComposerMenu(props: {
  readonly actions: MenuAction[];
  readonly onPick: (id: string) => void;
  readonly openOnLongPress?: boolean;
  readonly shrink?: boolean;
  readonly children: ReactNode;
}) {
  const dark = useColorScheme() === "dark";
  const actions = useMemo(
    () =>
      withMenuActionIconColors(props.actions, {
        icon: dark ? "#FFFFFF" : "#000000",
        destructiveIcon: dark ? "#FF453A" : "#FF3B30",
      }),
    [props.actions, dark],
  );
  return (
    <MenuView
      actions={actions}
      themeVariant={dark ? "dark" : "light"}
      shouldOpenOnLongPress={props.openOnLongPress === true}
      onPressAction={({ nativeEvent }) => props.onPick(nativeEvent.event)}
      {...(props.shrink ? { style: styles.shrink } : {})}
    >
      {props.children}
    </MenuView>
  );
}

// Sleeve's mic is Hugeicons' mic-01 (MIT): a wider capsule and no foot, unlike SF Symbols' mic.
const MIC_PATH =
  "M7 6.5a4.5 4.5 0 0 1 9 0v5a4.5 4.5 0 1 1-9 0zM11.5 19h-.417A7.18 7.18 0 0 1 4 13m7.5 6h.417A7.18 7.18 0 0 0 19 13m-7.5 6v3";

function MicGlyph(props: { readonly size: number }) {
  return (
    <Svg width={props.size} height={props.size} viewBox="-0.5 0 24 24" fill="none">
      <Path
        d={MIC_PATH}
        stroke={MatterColors.label}
        strokeWidth={1.75}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </Svg>
  );
}

// Sleeve's Voice Mode glyph is Hugeicons' audio-wave-01 (MIT): seven bars, the third tallest.
const WAVE_PATH = "M9 3v18M6 7v10m6-11v12m3-9v6m3-8v10m3-6v2M3 11v2";

function WaveGlyph(props: { readonly size: number }) {
  return (
    <Svg width={props.size} height={props.size} viewBox="0 0 24 24" fill="none">
      <Path
        d={WAVE_PATH}
        stroke={MatterColors.white}
        strokeWidth={1.75}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </Svg>
  );
}

/** Row 2's leading +. Tapping opens the native menu: attachments, then model, mode and access. */
export function ComposerPlus(props: {
  readonly metrics: ComposerMetrics;
  readonly actions: MenuAction[];
  readonly disabled: boolean;
  readonly onPick: (id: string) => void;
}) {
  const gt = useGT();
  const glyph = (
    <View
      accessible
      accessibilityRole="button"
      accessibilityLabel={gt`Add`}
      accessibilityHint={gt`Attach files or change the model and mode`}
      accessibilityState={{ disabled: props.disabled }}
      style={[
        styles.center,
        {
          width: props.metrics.target,
          height: props.metrics.target,
          opacity: props.disabled ? 0.35 : 1,
        },
      ]}
    >
      {/* Sleeve draws its + 12pt wide, a step under the mic. */}
      <MSymbol name="plus" size={Math.round(props.metrics.glyph * 0.8)} color="label" />
    </View>
  );
  if (props.disabled) return glyph;
  return (
    <ComposerMenu actions={props.actions} onPick={props.onPick}>
      {glyph}
    </ComposerMenu>
  );
}

/**
 * A quiet text chip in row 2: the mode or the model, in words with no fill, on a 44pt target. Its
 * native menu switches the value.
 */
export function ComposerQuietChip(props: {
  readonly metrics: ComposerMetrics;
  readonly label: string;
  readonly accessibilityLabel: string;
  readonly accessibilityHint?: string;
  readonly symbol?: SFSymbol;
  /** The mode chip is in the tint; the model chip in secondary ink. */
  readonly ink?: ColorValue;
  readonly actions: MenuAction[];
  readonly disabled: boolean;
  readonly onPick: (id: string) => void;
}) {
  const quietInk = useComposerQuietInk();
  const ink = props.ink ?? quietInk;
  const content = (
    <View
      accessible
      accessibilityRole="button"
      accessibilityLabel={props.accessibilityLabel}
      accessibilityHint={props.accessibilityHint}
      accessibilityState={{ disabled: props.disabled }}
      style={[styles.chip, { minHeight: props.metrics.target, opacity: props.disabled ? 0.45 : 1 }]}
    >
      {props.symbol ? (
        <MSymbol
          name={props.symbol}
          size={props.metrics.smallGlyph}
          weight="medium"
          tintColor={ink}
        />
      ) : null}
      <MText
        variant="subheadline"
        weight="500"
        numberOfLines={1}
        maxFontSizeMultiplier={1.6}
        style={[styles.chipText, { color: ink }]}
      >
        {props.label}
      </MText>
    </View>
  );
  if (props.disabled) return content;
  return (
    <ComposerMenu actions={props.actions} onPick={props.onPick} shrink>
      {content}
    </ComposerMenu>
  );
}

/** Compacting before the next send, as a quiet chip: tinted while it will compact. */
export function ComposerCompactChip(props: {
  readonly metrics: ComposerMetrics;
  readonly tokens: string;
  readonly compacts: boolean;
  readonly tint: ColorValue;
  readonly disabled: boolean;
  readonly onToggle: () => void;
}) {
  const gt = useGT();
  const quietInk = useComposerQuietInk();
  const ink = props.compacts ? props.tint : quietInk;
  return (
    <Pressable
      accessibilityRole="switch"
      accessibilityState={{ checked: props.compacts, disabled: props.disabled }}
      accessibilityLabel={gt`Compact ${{ tokens: props.tokens }} tokens of history before sending`}
      disabled={props.disabled}
      onPress={props.onToggle}
      style={({ pressed }) => [
        styles.chip,
        { minHeight: props.metrics.target, opacity: props.disabled ? 0.45 : pressed ? 0.5 : 1 },
      ]}
    >
      <MSymbol
        name="arrow.down.right.and.arrow.up.left"
        size={props.metrics.smallGlyph}
        weight="medium"
        tintColor={ink}
      />
      <MText
        variant="subheadline"
        weight="500"
        numberOfLines={1}
        maxFontSizeMultiplier={1.6}
        style={[styles.chipText, { color: ink }]}
      >
        {props.tokens}
      </MText>
    </Pressable>
  );
}

/** The plain dictation mic beside the circle, on a 44pt target; it folds away once there is text. */
export function ComposerMic(props: {
  readonly metrics: ComposerMetrics;
  readonly disabled: boolean;
  readonly onPress: () => void;
}) {
  const gt = useGT();
  const motion = useComposerMotion();
  const size = props.metrics.target;
  return (
    <Animated.View entering={motion.glyphEntering} exiting={motion.glyphExiting} style={styles.mic}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={gt`Dictate`}
        accessibilityHint={gt`Speak to write your message`}
        accessibilityState={{ disabled: props.disabled }}
        disabled={props.disabled}
        onPress={props.onPress}
        style={({ pressed }) => [
          styles.center,
          { width: size, height: size, opacity: props.disabled ? 0.35 : pressed ? 0.45 : 1 },
        ]}
      >
        <MicGlyph size={props.metrics.glyph} />
      </Pressable>
    </Animated.View>
  );
}

const CIRCLE_GLYPH: Record<Exclude<ComposerCircleKind, "voice">, SFSymbol> = {
  send: "arrow.up",
  stop: "stop.fill",
  resume: "play.fill",
};

/**
 * The blue circle at row 2's end: Voice Mode on an empty draft, Send once there is text, Stop
 * while a run streams. The circle stays put and its glyph morphs (scale and fade on the default
 * spring; a fade under Reduce Motion).
 */
export function ComposerCircle(props: {
  readonly kind: ComposerCircleKind;
  readonly metrics: ComposerMetrics;
  readonly accessibilityLabel: string;
  readonly accessibilityHint?: string;
  readonly disabled: boolean;
  readonly busy?: boolean;
  readonly onPress: () => void;
  /** Long press offers these (Queue, Steer, Restart) while a turn runs. */
  readonly menu?: {
    readonly actions: MenuAction[];
    readonly onPick: (id: string) => void;
  };
}) {
  const motion = useComposerMotion();
  const { metrics, kind } = props;
  const circle = metrics.circle;
  const button = (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={props.accessibilityLabel}
      accessibilityHint={props.accessibilityHint}
      accessibilityState={{ disabled: props.disabled, busy: props.busy === true }}
      disabled={props.disabled}
      onPress={props.onPress}
      style={({ pressed }) => [
        styles.center,
        { width: metrics.target, height: metrics.target },
        pressed ? styles.pressed : null,
      ]}
    >
      <View
        style={[
          styles.center,
          {
            width: circle,
            height: circle,
            borderRadius: circle / 2,
            backgroundColor: COMPOSER_CIRCLE_BLUE,
            opacity: props.disabled ? 0.4 : 1,
          },
        ]}
      >
        <Animated.View
          key={props.busy ? "busy" : kind}
          entering={motion.glyphEntering}
          exiting={motion.glyphExiting}
          style={styles.glyph}
        >
          {props.busy ? (
            <ActivityIndicator size="small" color={MatterColors.white} />
          ) : kind === "voice" ? (
            <WaveGlyph size={Math.round(circle * 0.58)} />
          ) : (
            <MSymbol
              name={CIRCLE_GLYPH[kind]}
              size={kind === "stop" ? Math.round(metrics.circleGlyph * 0.72) : metrics.circleGlyph}
              weight={kind === "send" ? "bold" : "semibold"}
              tintColor={MatterColors.white}
            />
          )}
        </Animated.View>
      </View>
    </Pressable>
  );
  if (!props.menu || props.disabled) return button;
  return (
    <ComposerMenu actions={props.menu.actions} onPick={props.menu.onPick} openOnLongPress>
      {button}
    </ComposerMenu>
  );
}

const styles = StyleSheet.create({
  center: { alignItems: "center", justifyContent: "center" },
  pressed: { opacity: 0.7, transform: [{ scale: 0.94 }] },
  glyph: {
    position: "absolute",
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    alignItems: "center",
    justifyContent: "center",
  },
  // Sleeve's mic sits 42.5pt from the circle's centre, a little inside the targets' 44pt.
  mic: { marginRight: -1.5 },
  shrink: { flexShrink: 1, minWidth: 0 },
  chip: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    paddingHorizontal: 8,
    minWidth: 0,
  },
  chipText: { flexShrink: 1 },
});
