import type { SFSymbol } from "expo-symbols";
import { useGT } from "gt-react-native";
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

import { GlassControl, useGlassPlatter } from "../ui/GlassMaterial";
import { MSymbol } from "../ui/MSymbol";
import { MachineTroubleBadge } from "../machines/MachineTroubleBadge";
import { useMachineTrouble, useOpenMachines } from "../machines/useMachineTrouble";
import { NeedsYouBadge, useNeedsYouText } from "../ui/NeedsYouBadge";
import { tapHaptic } from "../ui/haptics";
import { MATTER_PILL_SPRING, usePressScale } from "../ui/motion";
import { bottomNavPillOffset, bottomNavSlotStart, type BottomNavMetrics } from "./bottomNavLayout";
import { useShellPalette } from "./shellPalette";

export interface BottomNavItem {
  readonly key: string;
  readonly title: string;
  readonly icon: SFSymbol;
  readonly selectedIcon?: SFSymbol;
  /** Chats waiting on the user, drawn as UIKit's red badge on the icon. */
  readonly badge?: number;
  /** Settings, which leads to Machines while one is in trouble. */
  readonly machines?: boolean;
  /** What is wrong behind it (Settings: a machine), worn as a badge and read by VoiceOver. */
  readonly alert?: string | undefined;
}

/**
 * Dockside's floating nav in the composer's glass: the selected icon sits on the glass's selection
 * platter, which slides to it. It sinks under the keyboard, and a pushed chat covers it. Icons
 * only; each item still reads its title to VoiceOver and shows it in the large content viewer
 * (long press at accessibility text sizes).
 */
export function MatterBottomNav(props: {
  readonly items: ReadonlyArray<BottomNavItem>;
  readonly selectedIndex: number;
  readonly onSelect: (index: number) => void;
  readonly metrics: BottomNavMetrics;
}) {
  const gt = useGT();
  const platter = useGlassPlatter();
  const { metrics } = props;
  const trouble = useMachineTrouble();
  const openMachines = useOpenMachines();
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
      pillX.set(reducedMotion ? target : withSpring(target, MATTER_PILL_SPRING));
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
        accessibilityLabel={gt`Tab Bar`}
        style={capsuleStyle}
      >
        <GlassControl
          radius={metrics.height / 2}
          style={{ width: metrics.width, height: metrics.height }}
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
                backgroundColor: platter,
              },
              pillStyle,
            ]}
          />
          <View style={[styles.row, { paddingHorizontal: bottomNavSlotStart(metrics) }]}>
            {props.items.map((item, index) => (
              <NavItem
                key={item.key}
                item={item.machines && trouble ? { ...item, alert: trouble.text } : item}
                selected={index === props.selectedIndex}
                width={metrics.spacing}
                iconSize={metrics.iconSize}
                onPress={() => {
                  if (index !== props.selectedIndex) tapHaptic();
                  if (item.machines && trouble && index !== props.selectedIndex) openMachines();
                  else props.onSelect(index);
                }}
              />
            ))}
          </View>
        </GlassControl>
      </Animated.View>
    </View>
  );
}

function NavItem(props: {
  readonly item: BottomNavItem;
  readonly selected: boolean;
  readonly width: number;
  readonly iconSize: number;
  readonly onPress: () => void;
}) {
  const palette = useShellPalette();
  const press = usePressScale({ scale: 0.94 });
  const { item, selected } = props;
  const badgeText = useNeedsYouText(item.badge ?? 0);
  return (
    <Pressable
      // Buttons inside the tab bar container, as UIKit's tab bar items are: VoiceOver reads them
      // "Tab, 1 of 3" from the container's trait, and a badge as the item's value.
      accessibilityRole="button"
      accessibilityLabel={item.title}
      accessibilityValue={(badgeText ?? item.alert) ? { text: badgeText ?? item.alert } : undefined}
      accessibilityState={{ selected }}
      accessibilityShowsLargeContentViewer
      accessibilityLargeContentTitle={item.title}
      onPressIn={press.onPressIn}
      onPressOut={press.onPressOut}
      onPress={props.onPress}
      style={[styles.slot, { width: props.width }]}
    >
      <Animated.View style={press.style}>
        <MSymbol
          name={selected ? (item.selectedIcon ?? item.icon) : item.icon}
          size={props.iconSize}
          weight="medium"
          tintColor={selected ? palette.iconSelected : palette.iconIdle}
        />
        <NeedsYouBadge
          count={item.badge ?? 0}
          style={[styles.badge, { left: Math.round(props.iconSize * 0.62) + 3 }]}
        />
        {item.alert ? (
          <MachineTroubleBadge
            style={[styles.badge, { left: Math.round(props.iconSize * 0.62) + 3 }]}
          />
        ) : null}
      </Animated.View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  badge: { position: "absolute", top: -8 },
  dock: { position: "absolute", left: 0, right: 0, alignItems: "center" },
  pill: { position: "absolute", left: 0, borderCurve: "continuous" },
  row: { flex: 1, flexDirection: "row" },
  slot: { alignItems: "center", justifyContent: "center" },
});
