import type { SFSymbol } from "expo-symbols";
import { useState } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import { useReanimatedKeyboardAnimation } from "react-native-keyboard-controller";
import Animated, {
  runOnJS,
  useAnimatedReaction,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withSpring,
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

/**
 * Dockside's floating nav: icons on a near-white capsule, the selected one on a grey pill that
 * slides to it. It sinks under the keyboard, and a pushed chat covers it. Icons only; each item
 * still reads its title to VoiceOver and shows it in the large content viewer (long press at
 * accessibility text sizes).
 */
export function MatterBottomNav(props: {
  readonly items: ReadonlyArray<BottomNavItem>;
  readonly selectedIndex: number;
  readonly onSelect: (index: number) => void;
  readonly metrics: BottomNavMetrics;
}) {
  const palette = useShellPalette();
  const { metrics } = props;
  const reducedMotion = useReducedMotion();
  const keyboard = useReanimatedKeyboardAnimation();
  const pillLeft = bottomNavPillOffset(metrics, props.selectedIndex);
  const sink = metrics.height + metrics.bottom + 12;
  const pillX = useSharedValue(pillLeft);
  // Under Reduce Motion the pill is simply on its new item.
  useAnimatedReaction(
    () => pillLeft,
    (target) => {
      if (pillX.get() === target) return;
      pillX.set(reducedMotion ? target : withSpring(target, PILL_SPRING));
    },
  );
  // Under the keyboard, the nav leaves VoiceOver and touches.
  const [keyboardUp, setKeyboardUp] = useState(false);
  useAnimatedReaction(
    () => keyboard.progress.get() > 0.5,
    (now, before) => {
      if (now !== before) runOnJS(setKeyboardUp)(now);
    },
  );

  const capsuleStyle = useAnimatedStyle(() => {
    const hidden = keyboard.progress.get();
    return {
      opacity: 1 - hidden,
      transform: [{ translateY: reducedMotion ? 0 : hidden * sink }],
    };
  });
  const pillStyle = useAnimatedStyle(() => ({ transform: [{ translateX: pillX.get() }] }));

  return (
    <View
      pointerEvents={keyboardUp ? "none" : "box-none"}
      accessibilityElementsHidden={keyboardUp}
      importantForAccessibility={keyboardUp ? "no-hide-descendants" : "auto"}
      style={[styles.dock, { bottom: metrics.bottom }]}
    >
      <Animated.View
        accessibilityRole="tabbar"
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
              experimental_backgroundImage: palette.pillGradient,
              boxShadow: palette.pillShadow,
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
    </View>
  );
}

const styles = StyleSheet.create({
  dock: { position: "absolute", left: 0, right: 0, alignItems: "center" },
  capsule: { borderCurve: "continuous" },
  pill: { position: "absolute", left: 0, borderCurve: "continuous" },
  row: { flex: 1, flexDirection: "row" },
  slot: { alignItems: "center", justifyContent: "center" },
});
