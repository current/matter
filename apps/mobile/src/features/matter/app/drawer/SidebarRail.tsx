import type { SFSymbol } from "expo-symbols";
import { useGT } from "gt-react-native";
import { Pressable, StyleSheet, View } from "react-native";
import { useReanimatedKeyboardAnimation } from "react-native-keyboard-controller";
import Animated, {
  useAnimatedReaction,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withSpring,
} from "react-native-reanimated";

import { useDuoBottomBarInset } from "../../../../native/native-layout-metrics";
import { NATIVE_LIQUID_GLASS_SUPPORTED } from "../../../../native/native-glass";
import { MATTER_PILL_SPRING, usePressScale } from "../ui/motion";
import { tapHaptic } from "../ui/haptics";
import { DuoRailGlyph } from "../navigation/DuoRailGlyph";
import { GLASS_PLATTER, GlassControl, useGlassPlatter } from "../ui/GlassMaterial";
import { MachineTroubleBadge } from "../machines/MachineTroubleBadge";
import {
  useMachineTrouble,
  useOpenMachines,
  type MachineTrouble,
} from "../machines/useMachineTrouble";
import { NeedsYouBadge, useNeedsYouText } from "../ui/NeedsYouBadge";
import { MatterColors, MatterSpace, useMatterTint } from "../ui/tokens";
import { SIDEBAR_GLYPH } from "./DrawerRows";

/** A section the sidebar lists, in its destinations row or the Duo's tab bar. */
export interface SidebarNav {
  readonly key: string;
  readonly icon: SFSymbol;
  readonly title: string;
  readonly selected: boolean;
  readonly badge?: number;
  /** What is wrong behind it (Settings: a machine), worn as a badge and read by VoiceOver. */
  readonly alert?: string | undefined;
  readonly onPress: () => void;
}

/** Settings while a machine is in trouble: badged, and a tap from elsewhere leads to Machines. */
export function withMachineTrouble(
  nav: SidebarNav,
  trouble: MachineTrouble | null,
  openMachines: () => void,
): SidebarNav {
  if (trouble === null) return nav;
  return { ...nav, alert: trouble.text, onPress: nav.selected ? nav.onPress : openMachines };
}

const PRESSED = MatterColors.secondaryFill;
const TAB_PITCH = 52;
const KEYBOARD_SINK = 2 * TAB_PITCH;
const CAPSULE = MatterSpace.hit + 2 * GLASS_PLATTER.inset;

export function DuoActionRail(props: {
  readonly side: "left" | "right";
  readonly navs: ReadonlyArray<SidebarNav>;
  readonly onNewChat: () => void;
}) {
  const gt = useGT();
  const inset = useDuoBottomBarInset() ?? CAPSULE / 2;
  const title = gt`New chat`;
  const press = usePressScale({ disabled: NATIVE_LIQUID_GLASS_SUPPORTED });
  const keyboard = useReanimatedKeyboardAnimation();
  // The tabs' top stands above the keys, where the keyboard's own rail goes.
  const sink = useAnimatedStyle(() => ({
    transform: [{ translateY: keyboard.progress.get() * KEYBOARD_SINK }],
  }));
  return (
    <Animated.View
      pointerEvents="box-none"
      style={[styles.actions, { [props.side]: CAPSULE / 2, bottom: inset }, sink]}
    >
      <RailTabs navs={props.navs} />
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={title}
        accessibilityShowsLargeContentViewer
        accessibilityLargeContentTitle={title}
        onPressIn={press.onPressIn}
        onPressOut={press.onPressOut}
        onPress={() => {
          tapHaptic();
          props.onNewChat();
        }}
      >
        <Animated.View style={press.style}>
          <GlassControl radius={CAPSULE / 2} style={styles.compose}>
            <DuoRailGlyph
              name="square.and.pencil"
              size={SIDEBAR_GLYPH}
              tintColor={MatterColors.label}
            />
          </GlassControl>
        </Animated.View>
      </Pressable>
    </Animated.View>
  );
}
function RailIndicator({ index }: { readonly index: number }) {
  const reducedMotion = useReducedMotion();
  const platter = useGlassPlatter();
  const position = useSharedValue(index);
  useAnimatedReaction(
    () => index,
    (next) => {
      if (position.get() !== next)
        position.set(reducedMotion ? next : withSpring(next, MATTER_PILL_SPRING));
    },
  );
  const slide = useAnimatedStyle(() => ({
    transform: [{ translateY: position.get() * TAB_PITCH }],
  }));
  return (
    <Animated.View
      pointerEvents="none"
      style={[styles.button, styles.indicator, { backgroundColor: platter }, slide]}
    />
  );
}

function RailTabs(props: { readonly navs: ReadonlyArray<SidebarNav> }) {
  const trouble = useMachineTrouble();
  const openMachines = useOpenMachines();
  const navs = props.navs.map((nav) =>
    nav.key === "SettingsTab" ? withMachineTrouble(nav, trouble, openMachines) : nav,
  );
  const current = navs.findIndex((nav) => nav.selected);
  return (
    <GlassControl
      radius={CAPSULE / 2}
      style={styles.capsule}
      overlay={navs.map((nav) => (
        <View key={nav.key} style={styles.slot}>
          {nav.badge ? (
            <View style={styles.navBadge}>
              <NeedsYouBadge count={nav.badge} />
            </View>
          ) : nav.alert ? (
            <MachineTroubleBadge style={styles.navAlert} />
          ) : null}
        </View>
      ))}
    >
      {current >= 0 ? <RailIndicator index={current} /> : null}
      {navs.map((nav) => (
        <RailNavButton key={nav.key} nav={nav} />
      ))}
    </GlassControl>
  );
}

function RailNavButton({ nav }: { readonly nav: SidebarNav }) {
  const tint = useMatterTint();
  const press = usePressScale({ scale: 0.94 });
  const badgeText = useNeedsYouText(nav.badge ?? 0);
  const label = [nav.title, badgeText, nav.alert].filter(Boolean).join(", ");
  return (
    <Pressable
      onPressIn={press.onPressIn}
      onPressOut={press.onPressOut}
      accessibilityRole="tab"
      accessibilityLabel={label}
      accessibilityState={nav.selected ? { selected: true } : undefined}
      accessibilityShowsLargeContentViewer
      accessibilityLargeContentTitle={label}
      onPress={() => {
        if (!nav.selected) tapHaptic();
        nav.onPress();
      }}
      style={({ pressed }) => [styles.button, pressed ? { backgroundColor: PRESSED } : null]}
    >
      <Animated.View style={press.style}>
        <DuoRailGlyph
          name={nav.icon}
          section={nav.key}
          size={SIDEBAR_GLYPH}
          tintColor={nav.selected ? tint : MatterColors.label}
        />
      </Animated.View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  actions: { position: "absolute", alignItems: "center", gap: 12 },
  compose: { width: CAPSULE, height: CAPSULE, alignItems: "center", justifyContent: "center" },

  indicator: { position: "absolute", left: GLASS_PLATTER.inset, top: GLASS_PLATTER.inset },
  capsule: { padding: GLASS_PLATTER.inset },
  button: {
    width: MatterSpace.hit,
    height: TAB_PITCH,
    borderRadius: MatterSpace.hit / 2,
    borderCurve: "continuous",
    alignItems: "center",
    justifyContent: "center",
  },
  slot: { width: MatterSpace.hit, height: TAB_PITCH },
  navAlert: { position: "absolute", right: 3, top: 6 },
  navBadge: { position: "absolute", right: -3, top: 2 },
});
