import type { MenuAction } from "@react-native-menu/menu";
import type { SFSymbol } from "expo-symbols";
import { useGT, useMessages } from "gt-react-native";
import { useLayoutEffect, useMemo, useState, type ReactNode } from "react";
import {
  ActivityIndicator,
  Pressable,
  StyleSheet,
  useColorScheme,
  View,
  type AccessibilityProps,
  type ColorValue,
} from "react-native";
import Animated, {
  Easing,
  ReduceMotion,
  runOnJS,
  runOnUI,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from "react-native-reanimated";
import { KeyboardController } from "react-native-keyboard-controller";
import Svg, { Path } from "react-native-svg";

import { withMenuActionIconColors } from "../../../../lib/menu-action-colors";
import { useDuoStage, useStageAccent } from "../chat/bot/duoStage";
import { afterCommitMount } from "../chat/ChatMotionHeight";
import { AccessibleMenuView } from "../ui/AccessibleMenuView";
import { MSymbol } from "../ui/MSymbol";
import { MText } from "../ui/MText";
import { MatterColors, useMatterFillInk, useMatterTintFill } from "../ui/tokens";
import {
  COMPOSER_CHIP_TEXT_MAX_SCALE,
  botPillGlyphSize,
  botPillMetrics,
  composerCircleLook,
  PLUS_ACTION,
  PLUS_MENU_COPY,
  type ComposerCircleKind,
} from "./composerLogic";
import { useComposerMotion } from "./composerMotion";
import type { ComposerMetrics } from "./useComposerMetrics";

/** Sleeve's placeholder grey, a neutral one rather than the theme's blue-grey. */
export const COMPOSER_QUIET_INK = { light: "#636363", dark: "#98989D" } as const;

// Slightly lighter translucent discs for + and mic inside the bot pill's glass capsule.
const PILL_DISC_FILL = {
  light: "rgba(0, 0, 0, 0.075)",
  dark: "rgba(255, 255, 255, 0.11)",
} as const;
const PILL_DISC_INK = { light: "#3A3A3C", dark: "#D1D1D6" } as const;

/** The field's placeholder ink, also used for prediction and the context count. */
export function useComposerQuietInk(): ColorValue {
  return useColorScheme() === "dark" ? COMPOSER_QUIET_INK.dark : COMPOSER_QUIET_INK.light;
}

/** The same for a capsule that floats over the chat, whose dark glass takes light from a white picture. */
export function useFloatingQuietInk(): ColorValue {
  return useColorScheme() === "dark" ? "#BEBEC3" : COMPOSER_QUIET_INK.light;
}

/**
 * A native menu in the current scheme. The menu bridge draws an action's symbol transparent
 * unless it names a colour, so every symbol takes the label ink (system red when destructive).
 */
export function ComposerMenu(props: {
  readonly title?: string;
  readonly actions: MenuAction[];
  readonly onPick: (id: string) => void;
  readonly openOnLongPress?: boolean;
  readonly shrink?: boolean;
  /** The button a tap opens the menu from, which the menu's host carries for VoiceOver. */
  readonly accessibility?: AccessibilityProps;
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
    <AccessibleMenuView
      {...props.accessibility}
      {...(props.title ? { title: props.title } : {})}
      actions={actions}
      themeVariant={dark ? "dark" : "light"}
      shouldOpenOnLongPress={props.openOnLongPress === true}
      onPressAction={({ nativeEvent }) => props.onPick(nativeEvent.event)}
      {...(props.shrink ? { style: styles.shrink } : {})}
    >
      {props.children}
    </AccessibleMenuView>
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

function WaveGlyph(props: { readonly size: number; readonly color: ColorValue }) {
  return (
    <Svg width={props.size} height={props.size} viewBox="0 0 24 24" fill="none">
      <Path
        d={WAVE_PATH}
        stroke={props.color}
        strokeWidth={1.75}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </Svg>
  );
}

/** The ink of the pill's + and mic. */
function usePillDiscInk() {
  const dark = useColorScheme() === "dark";
  return useDuoStage()?.colors?.glyph ?? (dark ? PILL_DISC_INK.dark : PILL_DISC_INK.light);
}

/** Row 2's leading +. Tapping opens the native menu: attachments, then model, mode and access. */
export function ComposerPlus(props: {
  readonly metrics: ComposerMetrics;
  readonly actions: MenuAction[];
  readonly disabled: boolean;
  readonly pill?: boolean;
  readonly onPick: (id: string) => void;
}) {
  const gt = useGT();
  const scheme = useColorScheme() === "dark" ? "dark" : "light";
  const discInk = usePillDiscInk();
  const disc = botPillMetrics(props.metrics.target).disc;
  const accessibility: AccessibilityProps = {
    accessible: true,
    accessibilityRole: "button",
    accessibilityLabel: gt`Add`,
    accessibilityHint: props.pill
      ? gt`Attach photos or files`
      : gt`Attach files or change the model and mode`,
    accessibilityState: { disabled: props.disabled },
  };
  const glyph = (
    <View
      {...(props.disabled ? accessibility : null)}
      style={[
        styles.center,
        {
          width: props.metrics.target,
          height: props.metrics.target,
          opacity: props.disabled ? 0.35 : 1,
        },
      ]}
    >
      {props.pill ? (
        <View
          style={[
            styles.center,
            {
              width: disc,
              height: disc,
              borderRadius: disc / 2,
              backgroundColor: PILL_DISC_FILL[scheme],
            },
          ]}
        >
          <MSymbol name="plus" size={botPillGlyphSize(disc)} weight="medium" tintColor={discInk} />
        </View>
      ) : (
        /* Sleeve draws its + 12pt wide, a step under the mic. */
        <MSymbol name="plus" size={Math.round(props.metrics.glyph * 0.8)} color="label" />
      )}
    </View>
  );
  if (props.disabled) return glyph;
  return (
    <ComposerMenu actions={props.actions} onPick={props.onPick} accessibility={accessibility}>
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
  readonly detail?: string | null;
  readonly accessibilityLabel: string;
  readonly accessibilityHint?: string;
  readonly symbol?: SFSymbol;
  /** The mode chip is in the tint; the model chip in secondary ink. */
  readonly ink?: ColorValue;
  /** The pop-up indicator after the words; the model chip goes without it. */
  readonly indicator?: boolean;
  /** Words with no glyph either side read loose 22pt from the +; next to it they close in. */
  readonly besidePlus?: boolean;
  readonly actions: MenuAction[];
  readonly disabled: boolean;
  readonly onPick: (id: string) => void;
}) {
  const dark = useColorScheme() === "dark";
  const ink = props.ink ?? (dark ? "#BCBCC2" : "#505054");
  const accessibility: AccessibilityProps = {
    accessible: true,
    accessibilityRole: "button",
    accessibilityLabel: props.accessibilityLabel,
    accessibilityHint: props.accessibilityHint,
    accessibilityState: { disabled: props.disabled },
  };
  const content = (
    <View
      {...(props.disabled ? accessibility : null)}
      style={[
        styles.chip,
        props.besidePlus ? styles.chipBesidePlus : null,
        { minHeight: props.metrics.target, opacity: props.disabled ? 0.45 : 1 },
      ]}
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
        maxFontSizeMultiplier={COMPOSER_CHIP_TEXT_MAX_SCALE}
        style={[styles.chipText, { color: ink }]}
      >
        {props.label}
        {props.detail ? (
          <MText variant="subheadline" weight="400" style={{ color: dark ? "#94949B" : "#76767B" }}>
            {` ${props.detail}`}
          </MText>
        ) : null}
      </MText>
      {props.disabled || props.indicator === false ? null : (
        // A pop-up button's indicator: the chip picks one value from its menu.
        <MSymbol
          name="chevron.up.chevron.down"
          size={Math.round(props.metrics.smallGlyph * 0.7)}
          weight="semibold"
          tintColor={ink}
        />
      )}
    </View>
  );
  if (props.disabled) return content;
  return (
    <ComposerMenu
      actions={props.actions}
      onPick={props.onPick}
      shrink
      accessibility={accessibility}
    >
      {content}
    </ComposerMenu>
  );
}

/**
 * The context window, as a quiet count of what it holds ("286K used"). It opens a menu that says
 * what the next send does with that history and holds the toggle for it; while the next send
 * compacts, the count sits on the soft fill of a toggled toolbar item. Words stay in the card's
 * grey either way, so the count never reads as a link.
 */
export function ComposerCompactChip(props: {
  readonly metrics: ComposerMetrics;
  readonly tokens: string;
  readonly compacts: boolean;
  readonly disabled: boolean;
  readonly onToggle: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const quietInk = useComposerQuietInk();
  const { tokens } = props;
  const effect = props.compacts
    ? gt`Next send compacts ${{ tokens }} tokens first.`
    : gt`Next send keeps all ${{ tokens }} tokens.`;
  const accessibility: AccessibilityProps = {
    accessible: true,
    accessibilityRole: "button",
    accessibilityLabel: gt`Context: ${{ tokens }} used`,
    accessibilityValue: { text: effect },
    accessibilityState: { disabled: props.disabled },
  };
  const content = (
    <View
      {...(props.disabled ? accessibility : null)}
      style={[
        styles.countTarget,
        { minHeight: props.metrics.target, opacity: props.disabled ? 0.45 : 1 },
      ]}
    >
      <Animated.View
        style={[
          styles.count,
          {
            backgroundColor: props.compacts ? MatterColors.fill : "transparent",
            transitionProperty: "backgroundColor",
            transitionDuration: 160,
          },
        ]}
      >
        <MSymbol
          name="arrow.down.right.and.arrow.up.left"
          size={props.metrics.smallGlyph}
          weight="medium"
          tintColor={quietInk}
        />
        <MText
          variant="footnote"
          weight="500"
          tabular
          numberOfLines={1}
          maxFontSizeMultiplier={COMPOSER_CHIP_TEXT_MAX_SCALE}
          style={[styles.chipText, { color: quietInk }]}
        >
          {gt({
            context: "the conversation's context window, e.g. 286K used",
          })`${{ tokens }} used`}
        </MText>
      </Animated.View>
    </View>
  );
  if (props.disabled) return content;
  return (
    <ComposerMenu
      title={effect}
      actions={[
        {
          id: PLUS_ACTION.compact,
          title: m(PLUS_MENU_COPY.compact),
          subtitle: gt`Summarizes the history, then sends`,
          state: props.compacts ? "on" : "off",
        },
      ]}
      onPick={props.onToggle}
      accessibility={accessibility}
    >
      {content}
    </ComposerMenu>
  );
}

/** The plain dictation mic beside the circle, on a 44pt target. */
export function ComposerMic(props: {
  readonly metrics: ComposerMetrics;
  readonly disabled: boolean;
  readonly rawAudio?: boolean;
  readonly openSettings?: boolean;
  readonly pill?: boolean;
  readonly onPress: () => void;
}) {
  const gt = useGT();
  const motion = useComposerMotion();
  const scheme = useColorScheme() === "dark" ? "dark" : "light";
  const size = props.metrics.target;
  const discInk = usePillDiscInk();
  const disc = botPillMetrics(size).disc;
  return (
    <Animated.View
      entering={motion.glyphEntering}
      exiting={motion.glyphExiting}
      style={props.pill ? undefined : styles.mic}
    >
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={
          props.openSettings
            ? gt`Open microphone settings`
            : props.rawAudio
              ? gt`Raw audio`
              : gt`Dictate`
        }
        accessibilityHint={props.openSettings ? undefined : gt`Speak to write your message`}
        accessibilityState={{ disabled: props.disabled }}
        disabled={props.disabled}
        onPress={props.onPress}
        style={({ pressed }) => [
          styles.center,
          {
            width: props.pill ? size - 8 : size,
            height: size,
            opacity: props.disabled ? 0.35 : pressed ? (props.pill ? 0.6 : 0.45) : 1,
          },
        ]}
      >
        {props.pill ? (
          <View
            style={[
              styles.center,
              {
                width: disc,
                height: disc,
                borderRadius: disc / 2,
                backgroundColor: PILL_DISC_FILL[scheme],
              },
            ]}
          >
            <MSymbol
              name="mic.fill"
              size={botPillGlyphSize(disc)}
              weight="medium"
              tintColor={discInk}
            />
          </View>
        ) : (
          <MicGlyph size={props.metrics.glyph} />
        )}
      </Pressable>
    </Animated.View>
  );
}

/**
 * Hides the keyboard, shown only while it is up: with little page left above the keys there is no
 * room to drag it down. Drawn like the mic it stands beside.
 */
export function ComposerHideKeyboard(props: {
  readonly metrics: ComposerMetrics;
  readonly pill?: boolean;
}) {
  const gt = useGT();
  const motion = useComposerMotion();
  const scheme = useColorScheme() === "dark" ? "dark" : "light";
  const size = props.metrics.target;
  const discInk = usePillDiscInk();
  const disc = botPillMetrics(size).disc;
  return (
    <Animated.View
      entering={motion.glyphEntering}
      exiting={motion.glyphExiting}
      style={props.pill ? undefined : styles.mic}
    >
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={gt`Hide Keyboard`}
        onPress={() => void KeyboardController.dismiss()}
        style={({ pressed }) => [
          styles.center,
          { width: props.pill ? size - 8 : size, height: size, opacity: pressed ? 0.5 : 1 },
        ]}
      >
        {props.pill ? (
          <View
            style={[
              styles.center,
              {
                width: disc,
                height: disc,
                borderRadius: disc / 2,
                backgroundColor: PILL_DISC_FILL[scheme],
              },
            ]}
          >
            <MSymbol
              name="keyboard.chevron.compact.down"
              size={Math.round(botPillGlyphSize(disc) * 0.95)}
              weight="medium"
              tintColor={discInk}
            />
          </View>
        ) : (
          <MSymbol
            name="keyboard.chevron.compact.down"
            size={Math.round(props.metrics.glyph * 1.1)}
            color="label"
          />
        )}
      </Pressable>
    </Animated.View>
  );
}

/**
 * Voice Mode beside Stop while a reply streams: the circle stays Stop, so talking to the chat
 * never takes Stop, the queue or steering away. Drawn like the mic, as a quiet row glyph.
 */
export function ComposerVoiceBesideStop(props: {
  readonly metrics: ComposerMetrics;
  readonly accessibilityLabel: string;
  readonly accessibilityHint: string;
  readonly disabled: boolean;
  readonly onPress: () => void;
}) {
  const motion = useComposerMotion();
  const size = props.metrics.target;
  return (
    <Animated.View entering={motion.glyphEntering} exiting={motion.glyphExiting} style={styles.mic}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={props.accessibilityLabel}
        accessibilityHint={props.accessibilityHint}
        accessibilityState={{ disabled: props.disabled }}
        disabled={props.disabled}
        onPress={props.onPress}
        style={({ pressed }) => [
          styles.center,
          { width: size, height: size, opacity: props.disabled ? 0.35 : pressed ? 0.45 : 1 },
        ]}
      >
        <WaveGlyph size={props.metrics.glyph} color={MatterColors.label} />
      </Pressable>
    </Animated.View>
  );
}

const CIRCLE_SYMBOL: Record<"arrow" | "stop" | "play", SFSymbol> = {
  arrow: "arrow.up",
  stop: "stop.fill",
  play: "play.fill",
};

/**
 * The circle at row 2's end: Voice Mode on an empty draft, Send once there is text, a spinner
 * while the message is on its way, then Stop while the run streams. Each state has its own fill
 * and glyph (`composerCircleLook`); the fill cross-fades and the glyph morphs (scale and fade on
 * the default spring; a fade under Reduce Motion). It sinks a little under the finger.
 */
export function ComposerCircle(props: {
  readonly kind: ComposerCircleKind;
  readonly metrics: ComposerMetrics;
  readonly accessibilityLabel: string;
  readonly accessibilityHint?: string;
  readonly disabled: boolean;
  readonly busy?: boolean;
  readonly pill?: boolean;
  readonly onPress: () => void;
  /** Long press offers these (Queue, Steer, Restart) while a turn runs. */
  readonly menu?: {
    readonly actions: MenuAction[];
    readonly onPick: (id: string) => void;
  };
}) {
  const motion = useComposerMotion();
  const dark = useColorScheme() === "dark";
  const { metrics } = props;
  // Stop gives way in the frame the transcript starts the turn's end (its reply, its status row
  // folding), which waits for the commit's views; on its own it would change a few frames early.
  const [kind, setKind] = useState(props.kind);
  const leavingStop = kind === "stop" && props.kind !== "stop";
  if (kind !== props.kind && !leavingStop) setKind(props.kind);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- lands Stop's change on the UI frame the transcript's turn-end springs start
  useLayoutEffect(() => {
    if (!leavingStop) return;
    let live = true;
    const land = (next: ComposerCircleKind) => {
      if (live) setKind(next);
    };
    afterCommitMount(() =>
      runOnUI((next: ComposerCircleKind) => {
        "worklet";
        requestAnimationFrame(() => runOnJS(land)(next));
      })(props.kind),
    );
    return () => {
      live = false;
    };
  }, [leavingStop, props.kind]);
  const pill = props.pill === true;
  const stage = useDuoStage();
  const botAccent = useStageAccent("button");
  // A call in a red bot's colour would read as End Call.
  const accent = pill && stage && kind === "voice" ? stage.neutral.button : botAccent;
  const pillAccent = accent ? { fill: accent.bubble, ink: accent.ink } : null;
  const circle = pill ? botPillMetrics(metrics.target).disc : metrics.circle;
  const busy = props.busy === true;
  const voiceFill = useMatterTintFill();
  const voiceInk = useMatterFillInk();
  const look = composerCircleLook({
    kind,
    disabled: props.disabled,
    busy,
    dark,
    voice: { fill: voiceFill, ink: voiceInk },
    pill,
    pillAccent,
  });
  const reduced = motion.reduced;
  const pressed = useSharedValue(0);
  const press = useAnimatedStyle(() =>
    reduced
      ? { opacity: 1 - 0.28 * pressed.get(), transform: [{ scale: 1 }] }
      : { opacity: 1, transform: [{ scale: 1 - 0.05 * pressed.get() }] },
  );
  const pressTo = (to: number) => {
    pressed.set(
      withTiming(to, {
        duration: to === 1 ? 90 : 160,
        easing: Easing.out(Easing.cubic),
        reduceMotion: ReduceMotion.Never,
      }),
    );
  };
  const symbolSize = (glyph: "arrow" | "stop" | "play") => {
    if (!pill) {
      return glyph === "stop" ? Math.round(metrics.circleGlyph * 0.72) : metrics.circleGlyph;
    }
    if (glyph === "stop") return Math.round(circle * 0.36);
    if (glyph === "play") return Math.round(circle * 0.42);
    return botPillGlyphSize(circle);
  };
  const button = (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={props.accessibilityLabel}
      accessibilityHint={props.accessibilityHint}
      accessibilityState={{ disabled: props.disabled, busy }}
      disabled={props.disabled}
      onPress={props.onPress}
      onPressIn={() => pressTo(1)}
      onPressOut={() => pressTo(0)}
      style={[
        styles.center,
        { width: pill ? metrics.target - 8 : metrics.target, height: metrics.target },
      ]}
    >
      <Animated.View
        style={[
          styles.center,
          {
            width: circle,
            height: circle,
            borderRadius: circle / 2,
            backgroundColor: look.fill,
            transitionProperty: "backgroundColor",
            transitionDuration: 180,
            transitionTimingFunction: "ease-out",
          },
          press,
        ]}
      >
        <Animated.View
          key={look.glyph}
          entering={motion.glyphEntering}
          exiting={motion.glyphExiting}
          style={styles.glyph}
        >
          {look.glyph === "spinner" ? (
            <ActivityIndicator size="small" color={look.ink} />
          ) : look.glyph === "wave" && pill && stage ? (
            <MSymbol
              name="phone.fill"
              size={Math.round(circle * 0.5)}
              weight="medium"
              tintColor={look.ink}
            />
          ) : look.glyph === "wave" ? (
            <WaveGlyph
              size={pill ? botPillGlyphSize(circle) : Math.round(circle * 0.58)}
              color={look.ink}
            />
          ) : (
            <MSymbol
              name={CIRCLE_SYMBOL[look.glyph]}
              size={symbolSize(look.glyph)}
              weight={look.glyph === "arrow" ? "bold" : "semibold"}
              tintColor={look.ink}
            />
          )}
        </Animated.View>
      </Animated.View>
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
  chipBesidePlus: { paddingLeft: 2 },
  chipText: { flexShrink: 1 },
  countTarget: { justifyContent: "center", paddingHorizontal: 4, minWidth: 0 },
  count: {
    flexDirection: "row",
    alignItems: "center",
    gap: 3,
    minHeight: 24,
    paddingHorizontal: 7,
    borderRadius: 12,
    borderCurve: "continuous",
  },
});
