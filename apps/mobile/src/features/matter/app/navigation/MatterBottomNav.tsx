import type { SFSymbol } from "expo-symbols";
import { useState } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import { useReanimatedKeyboardAnimation } from "react-native-keyboard-controller";
import Animated, {
  Easing,
  runOnJS,
  useAnimatedReaction,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withSpring,
  withTiming,
} from "react-native-reanimated";

import { MSymbol } from "../ui/MSymbol";
import { tapHaptic } from "../ui/haptics";
import { bottomNavPillOffset, bottomNavSlotStart, type BottomNavMetrics } from "./bottomNavLayout";
import { useShellPalette } from "./shellPalette";

export interface BottomNavItem {
  readonly key: string;
  readonly title: string;
  readonly icon: SFSymbol;
  readonly selectedIcon?: SFSymbol;
}

/** Slides between slots with a touch of overshoot, as Dockside's pill does. */
const PILL_SPRING = { duration: 300, dampingRatio: 0.78 } as const;
/** Rising into a section it settles with a small give. */
const SHOW_SPRING = { duration: 420, dampingRatio: 0.84 } as const;
/** Leaving for Home it sinks away while Home's composer rises into its place, over the same time. */
export const NAV_SWAP_DURATION = 240;
const HIDE_TIMING = { duration: NAV_SWAP_DURATION, easing: Easing.out(Easing.cubic) } as const;
const REDUCED_FADE = { duration: 200 } as const;

/**
 * Dockside's floating nav: icons on a near-white capsule, the selected one on a grey pill that
 * slides to it. It shows on every section but the chat home, rising in as one opens and sinking
 * away on Home, and it sinks under the keyboard. Icons only; each item still reads its title to
 * VoiceOver and shows it in the large content viewer (long press at accessibility text sizes).
 */
export function MatterBottomNav(props: {
  readonly items: ReadonlyArray<BottomNavItem>;
  readonly selectedIndex: number;
  readonly onSelect: (index: number) => void;
  readonly metrics: BottomNavMetrics;
  readonly visible: boolean;
}) {
  const palette = useShellPalette();
  const { metrics, visible } = props;
  const reducedMotion = useReducedMotion();
  const keyboard = useReanimatedKeyboardAnimation();
  const pillLeft = bottomNavPillOffset(metrics, props.selectedIndex);
  const sink = metrics.height + metrics.bottom + 12;
  const shown = useSharedValue(visible ? 1 : 0);
  const rising = useSharedValue(visible);
  const pillX = useSharedValue(pillLeft);
  useAnimatedReaction(
    () => (visible ? 1 : 0),
    (target) => {
      if (shown.get() === target) return;
      rising.set(target === 1);
      shown.set(
        reducedMotion
          ? withTiming(target, REDUCED_FADE)
          : target
            ? withSpring(target, SHOW_SPRING)
            : withTiming(target, HIDE_TIMING),
      );
    },
  );
  // The pill springs while the nav shows. Arriving from or leaving for Home, or under Reduce
  // Motion, it is already on its section.
  useAnimatedReaction(
    () => pillLeft,
    (target) => {
      if (pillX.get() === target) return;
      pillX.set(
        visible && shown.get() > 0.5 && !reducedMotion ? withSpring(target, PILL_SPRING) : target,
      );
    },
  );
  // Hidden or under the keyboard, the nav leaves VoiceOver and touches.
  const [keyboardUp, setKeyboardUp] = useState(false);
  useAnimatedReaction(
    () => keyboard.progress.get() > 0.5,
    (now, before) => {
      if (now !== before) runOnJS(setKeyboardUp)(now);
    },
  );
  const away = !visible || keyboardUp;

  const shownStyle = useAnimatedStyle(() => ({
    // Rising, it shows once it is mostly up; sinking, it is mostly gone before Home's composer,
    // rising into the same place, is.
    opacity: rising.get() ? Math.min(1, Math.max(0, (shown.get() - 0.4) / 0.5)) : shown.get() ** 2,
    transform: [{ translateY: reducedMotion ? 0 : (1 - shown.get()) * sink }],
  }));
  const capsuleStyle = useAnimatedStyle(() => {
    const hidden = keyboard.progress.get();
    return {
      opacity: 1 - hidden,
      transform: [{ translateY: reducedMotion ? 0 : hidden * sink }],
    };
  });
  const pillStyle = useAnimatedStyle(() => ({ transform: [{ translateX: pillX.get() }] }));

  return (
    <Animated.View
      pointerEvents={away ? "none" : "box-none"}
      accessibilityElementsHidden={away}
      importantForAccessibility={away ? "no-hide-descendants" : "auto"}
      style={[styles.dock, { bottom: metrics.bottom }, shownStyle]}
    >
      <Animated.View
        accessibilityRole="tablist"
        style={[
          styles.capsule,
          {
            width: metrics.width,
            height: metrics.height,
            borderRadius: metrics.height / 2,
            backgroundColor: palette.navFill,
            experimental_backgroundImage: palette.navGradient,
            boxShadow: palette.navShadow,
          },
          capsuleStyle,
        ]}
      >
        <Animated.View
          pointerEvents="none"
          style={[
            styles.pill,
            {
              top: metrics.inset,
              width: metrics.pillWidth,
              height: metrics.pillHeight,
              borderRadius: metrics.pillHeight / 2,
              backgroundColor: palette.pill,
            },
            pillStyle,
          ]}
        />
        <View style={[styles.row, { paddingHorizontal: bottomNavSlotStart(metrics) }]}>
          {props.items.map((item, index) => {
            const selected = index === props.selectedIndex;
            return (
              <Pressable
                key={item.key}
                // Buttons inside the tab bar container, as UIKit's tab bar items are: VoiceOver
                // reads them "Tab, 1 of 3" from the container's trait.
                accessibilityRole="button"
                accessibilityLabel={item.title}
                accessibilityState={{ selected }}
                accessibilityShowsLargeContentViewer
                accessibilityLargeContentTitle={item.title}
                onPress={() => {
                  if (!selected) tapHaptic();
                  props.onSelect(index);
                }}
                style={[styles.slot, { width: metrics.spacing }]}
              >
                <MSymbol
                  name={selected ? (item.selectedIcon ?? item.icon) : item.icon}
                  size={metrics.iconSize}
                  weight="medium"
                  tintColor={selected ? palette.iconSelected : palette.iconIdle}
                />
              </Pressable>
            );
          })}
        </View>
      </Animated.View>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  dock: { position: "absolute", left: 0, right: 0, alignItems: "center" },
  capsule: { borderCurve: "continuous" },
  pill: { position: "absolute", left: 0, borderCurve: "continuous" },
  row: { flex: 1, flexDirection: "row" },
  slot: { alignItems: "center", justifyContent: "center" },
});
