import type { SFSymbol } from "expo-symbols";
import { type ReactNode, useLayoutEffect } from "react";
import { DynamicColorIOS, Pressable, StyleSheet, View } from "react-native";
import Animated, {
  Easing,
  FadeIn,
  FadeOut,
  ReduceMotion,
  type EntryAnimationsValues,
  type ExitAnimationsValues,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withTiming,
} from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { usePageSlideShift } from "../navigation/PageSlideLayout";
import { useShellChrome } from "../navigation/shellChrome";
import { useTabletopDeck } from "../navigation/useShellLayout";
import { MATTER_EASE_OUT, MATTER_REDUCED_FADE_MS } from "../ui/motion";
import { MSymbol } from "../ui/MSymbol";
import { withSteadyClock } from "../ui/steadyClock";
import { MatterColors } from "../ui/tokens";

export const INSET = 24;
const COLUMN = 430;
export const paper = DynamicColorIOS({ light: "#FFFFFF", dark: "#000000" });
export const tile = DynamicColorIOS({ light: "#F0F0F0", dark: "#202022" });
export const quiet = DynamicColorIOS({
  light: "#858588",
  dark: "#A6A6AC",
  highContrastLight: "#56565A",
  highContrastDark: "#DCDCE1",
});
export const faint = DynamicColorIOS({
  light: "#ABABAF",
  dark: "#929298",
  highContrastLight: "#636368",
  highContrastDark: "#DCDCE1",
});
const curve = Easing.bezier(0.22, 0.8, 0.18, 1);
const PUSH = 390;
const POP = 330;

// The card travels its own column's width, which can be half the window on a folded Duo.
function arriving({ targetWidth }: EntryAnimationsValues) {
  "worklet";
  return {
    initialValues: { transform: [{ translateX: targetWidth }], borderRadius: 46 },
    animations: {
      transform: [{ translateX: withTiming(0, { duration: PUSH, easing: curve }) }],
      borderRadius: withTiming(0, { duration: PUSH, easing: MATTER_EASE_OUT }),
    },
  };
}

function leaving({ currentWidth }: ExitAnimationsValues) {
  "worklet";
  return {
    initialValues: { transform: [{ translateX: 0 }], borderRadius: 0 },
    animations: {
      transform: [{ translateX: withTiming(currentWidth, { duration: POP, easing: curve }) }],
      borderRadius: withTiming(46, { duration: POP, easing: curve }),
    },
  };
}
const dissolveIn = FadeIn.duration(MATTER_REDUCED_FADE_MS).reduceMotion(ReduceMotion.Never);
const dissolveOut = FadeOut.duration(MATTER_REDUCED_FADE_MS).reduceMotion(ReduceMotion.Never);

/** A full chat keeps its own safe areas, keyboard dock, and native header. */
export function ZenChatPage({ children }: { readonly children: ReactNode }) {
  const reduced = useReducedMotion();
  return (
    <Animated.View
      accessibilityViewIsModal
      style={[styles.page, styles.chat]}
      entering={reduced ? dissolveIn : arriving}
      exiting={reduced ? dissolveOut : leaving}
    >
      {children}
    </Animated.View>
  );
}

/** NativeColumnContent already keeps the sides clear, including the Duo's vertical bar. */
export function ZenPage(props: {
  readonly children: ReactNode;
  readonly covered?: boolean;
  readonly onBack?: () => void;
}) {
  const { barTop } = useShellChrome();
  const { bottom } = useSafeAreaInsets();
  const reduced = useReducedMotion();
  const shift = usePageSlideShift(COLUMN);
  const covered = props.covered === true;
  const depth = useSharedValue(0);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- follow a page being pushed or popped on the UI thread
  useLayoutEffect(() => {
    depth.set(
      reduced
        ? 0
        : withSteadyClock(
            withTiming(covered ? 1 : 0, { duration: covered ? PUSH : POP, easing: curve }),
          ),
    );
  }, [covered, reduced, depth]);
  const content = useAnimatedStyle(() => ({
    transform: [{ translateX: shift.get() - 94 * depth.get() }],
  }));
  const shade = useAnimatedStyle(() => ({ opacity: 0.075 * depth.get() }));
  return (
    <Animated.View
      entering={props.onBack ? (reduced ? dissolveIn : arriving) : undefined}
      exiting={props.onBack ? (reduced ? dissolveOut : leaving) : undefined}
      accessibilityViewIsModal={!!props.onBack}
      onAccessibilityEscape={props.onBack}
      accessibilityElementsHidden={covered}
      importantForAccessibility={covered ? "no-hide-descendants" : "auto"}
      pointerEvents={covered ? "none" : "auto"}
      style={[
        styles.page,
        props.onBack ? styles.front : null,
        { paddingTop: barTop, paddingBottom: Math.max(bottom, 24) },
      ]}
    >
      <Animated.View style={[styles.column, content]}>{props.children}</Animated.View>
      <Animated.View pointerEvents="none" style={[StyleSheet.absoluteFill, styles.shade, shade]} />
    </Animated.View>
  );
}

/** In tabletop the reader ends above the hinge. The controls stay in thumb reach below it. */
export function ZenFoot({ children }: { readonly children: ReactNode }) {
  const deck = useTabletopDeck();
  const { bottom } = useSafeAreaInsets();
  return (
    <View
      style={{ minHeight: Math.max(0, deck - Math.max(bottom, 24)), justifyContent: "flex-end" }}
    >
      {children}
    </View>
  );
}

export function ZenTool(props: {
  readonly symbol: SFSymbol;
  readonly label: string;
  readonly onPress: () => void;
  readonly disabled?: boolean;
  readonly expanded?: boolean;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={props.label}
      accessibilityShowsLargeContentViewer
      accessibilityLargeContentTitle={props.label}
      accessibilityState={{ disabled: !!props.disabled, expanded: props.expanded }}
      disabled={props.disabled}
      onPress={props.onPress}
      style={({ pressed }) => [styles.tool, { opacity: props.disabled ? 0.3 : pressed ? 0.42 : 1 }]}
    >
      <MSymbol name={props.symbol} size={22} weight="medium" tintColor={MatterColors.label} />
    </Pressable>
  );
}

export const pageStyles = StyleSheet.create({
  fill: { flex: 1 },
  toolbar: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: INSET,
    minHeight: 66,
  },
  regular: { fontFamily: "System" },
});

const styles = StyleSheet.create({
  page: { ...StyleSheet.absoluteFill, backgroundColor: paper },
  chat: { zIndex: 1, overflow: "hidden", borderCurve: "continuous" },
  front: {
    borderCurve: "continuous",
    shadowColor: "#000",
    shadowOpacity: 0.065,
    shadowOffset: { width: -1, height: 0 },
    shadowRadius: 20,
  },
  column: { flex: 1, alignSelf: "center", width: "100%", maxWidth: COLUMN },
  shade: { backgroundColor: "#000" },
  tool: { height: 50, width: 50, alignItems: "center", justifyContent: "center" },
});
