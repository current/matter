import type { SFSymbol } from "expo-symbols";
import { useGT } from "gt-react-native";
import type { ReactElement, ReactNode } from "react";
import { Pressable, StyleSheet, View } from "react-native";

import Animated, {
  useAnimatedReaction,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withSpring,
} from "react-native-reanimated";

import { useDuoBottomBarInset } from "../../../../native/native-layout-metrics";
import { NativeScrollView } from "../../../../native/NativeScrollViewMarker";
import { tapHaptic } from "../ui/haptics";
import { HeaderDisc } from "../home/HeaderDisc";
import { SIDEBAR_RAIL_WIDTH } from "../navigation/shellLayout";
import { useShellLayout } from "../navigation/useShellLayout";
import { DuoRailGlyph } from "../navigation/DuoRailGlyph";
import { GLASS_PLATTER, GlassControl, useGlassPlatter } from "../ui/GlassMaterial";
import { NeedsYouBadge, useNeedsYouText } from "../ui/NeedsYouBadge";
import { MatterColors, MatterSpace, useMatterTint } from "../ui/tokens";
import { SIDEBAR_GLYPH } from "./DrawerRows";

/** A section the sidebar lists, as a button in its destinations row or its icon rail. */
export interface SidebarNav {
  readonly key: string;
  readonly icon: SFSymbol;
  readonly title: string;
  readonly selected: boolean;
  readonly badge?: number;
  readonly onPress: () => void;
}

const PRESSED = MatterColors.secondaryFill;
const ITEM_PITCH = 50;
const TAB_PITCH = 52;
const CAPSULE = MatterSpace.hit + 2 * GLASS_PLATTER.inset;

/**
 * The pinned sidebar folded to a strip: the toggle and each destination's glyph in glass capsules
 * that mirror the Duo bar's, Needs You carrying its count. Its chats stay in the full sidebar: a
 * project's tile can't tell them apart. Search and New chat come where the bar doesn't hold them.
 */
export function SidebarRail(props: {
  readonly barTop: number;
  readonly bottom: number;
  readonly toggle: { readonly label: string; readonly onPress: () => void } | null;
  readonly navs: ReadonlyArray<SidebarNav>;
  /** Null while the vertical bar beside the page holds Search or New chat. */
  readonly onSearch: (() => void) | null;
  /** Search's page shows. */
  readonly searching: boolean;
  readonly onNewChat: (() => void) | null;
  /** Wraps a destination whose long press opens a menu (Needs You). */
  readonly wrap?: (nav: SidebarNav, button: ReactElement) => ReactElement;
}) {
  const gt = useGT();
  // A tap on the rail's toggle under the Duo's status bar reads as a status bar tap too.
  const statusBand = useShellLayout().statusBand;
  return (
    <View style={[styles.rail, { paddingTop: props.barTop }]}>
      <View style={styles.cap}>
        {props.toggle || props.onSearch ? (
          <GlassControl radius={CAPSULE / 2} style={styles.capsule}>
            {props.toggle ? (
              <RailGlyphButton
                icon="sidebar.left"
                label={props.toggle.label}
                selected={false}
                onPress={props.toggle.onPress}
              />
            ) : null}
            {props.onSearch ? (
              <RailGlyphButton
                icon="magnifyingglass"
                label={gt`Search`}
                selected={props.searching}
                onPress={props.onSearch}
              />
            ) : null}
          </GlassControl>
        ) : null}
      </View>
      <NativeScrollView
        style={styles.fill}
        scrollsToTop={!statusBand}
        contentContainerStyle={styles.list}
        showsVerticalScrollIndicator={false}
      >
        {props.navs.length > 0 ? <RailTabs navs={props.navs} wrap={props.wrap} /> : null}
      </NativeScrollView>
      <View style={[styles.foot, { paddingBottom: props.bottom }]}>
        {props.onNewChat ? (
          <HeaderDisc label={gt`New chat`} onPress={props.onNewChat}>
            <DuoRailGlyph
              name="square.and.pencil"
              size={SIDEBAR_GLYPH}
              tintColor={MatterColors.label}
            />
          </HeaderDisc>
        ) : null}
      </View>
    </View>
  );
}

export function DuoActionRail(props: {
  readonly side: "left" | "right";
  readonly navs: ReadonlyArray<SidebarNav>;
  readonly onNewChat: () => void;
}) {
  const gt = useGT();
  const inset = useDuoBottomBarInset() ?? CAPSULE / 2;
  const title = gt`New chat`;
  return (
    <View
      pointerEvents="box-none"
      style={[styles.actions, { [props.side]: CAPSULE / 2, bottom: inset }]}
    >
      <RailTabs navs={props.navs} tabs />
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={title}
        accessibilityShowsLargeContentViewer
        accessibilityLargeContentTitle={title}
        onPress={props.onNewChat}
      >
        <GlassControl radius={CAPSULE / 2} style={styles.compose}>
          <DuoRailGlyph
            name="square.and.pencil"
            size={SIDEBAR_GLYPH}
            tintColor={MatterColors.label}
          />
        </GlassControl>
      </Pressable>
    </View>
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
        position.set(
          reducedMotion ? next : withSpring(next, { duration: 300, dampingRatio: 0.78 }),
        );
    },
  );
  const slide = useAnimatedStyle(() => ({
    transform: [{ translateY: position.get() * TAB_PITCH }],
  }));
  return (
    <Animated.View
      pointerEvents="none"
      style={[styles.button, styles.tab, styles.indicator, { backgroundColor: platter }, slide]}
    />
  );
}

function RailTabs(props: {
  readonly navs: ReadonlyArray<SidebarNav>;
  readonly tabs?: boolean;
  readonly wrap?: (nav: SidebarNav, button: ReactElement) => ReactElement;
}) {
  const current = props.navs.findIndex((nav) => nav.selected);
  return (
    <GlassControl
      radius={CAPSULE / 2}
      style={styles.capsule}
      overlay={props.navs.map((nav) => (
        <View key={nav.key} style={[styles.slot, props.tabs && styles.tab]}>
          {nav.badge ? (
            <View style={[styles.navBadge, props.tabs && styles.tabBadge]}>
              <NeedsYouBadge count={nav.badge} />
            </View>
          ) : null}
        </View>
      ))}
    >
      {props.tabs && current >= 0 ? <RailIndicator index={current} /> : null}
      {props.navs.map((nav) => {
        const button = <RailNavButton key={nav.key} nav={nav} tab={props.tabs} />;
        return props.wrap && nav.badge ? (
          <View key={nav.key}>{props.wrap(nav, button)}</View>
        ) : (
          button
        );
      })}
    </GlassControl>
  );
}

function RailButton(props: {
  readonly tab?: boolean;
  readonly label: string;
  readonly selected: boolean;
  readonly onPress: () => void;
  readonly children: ReactNode;
}) {
  const platter = useGlassPlatter();
  return (
    <Pressable
      accessibilityRole={props.tab ? "tab" : "button"}
      accessibilityLabel={props.label}
      accessibilityState={props.selected ? { selected: true } : undefined}
      accessibilityShowsLargeContentViewer
      accessibilityLargeContentTitle={props.label}
      onPress={() => {
        if (props.tab && !props.selected) tapHaptic();
        props.onPress();
      }}
      style={({ pressed }) => [
        styles.button,
        props.tab && styles.tab,
        pressed || (!props.tab && props.selected)
          ? { backgroundColor: pressed ? PRESSED : platter }
          : null,
      ]}
    >
      {props.children}
    </Pressable>
  );
}

function RailGlyphButton(props: {
  readonly icon: SFSymbol;
  readonly label: string;
  readonly selected: boolean;
  readonly onPress: () => void;
}) {
  const tint = useMatterTint();
  return (
    <RailButton label={props.label} selected={props.selected} onPress={props.onPress}>
      <DuoRailGlyph
        name={props.icon}
        size={SIDEBAR_GLYPH}
        tintColor={props.selected ? tint : MatterColors.label}
      />
    </RailButton>
  );
}

function RailNavButton(props: { readonly nav: SidebarNav; readonly tab?: boolean }) {
  const tint = useMatterTint();
  const { nav } = props;
  const badgeText = useNeedsYouText(nav.badge ?? 0);
  return (
    <RailButton
      tab={props.tab}
      label={[nav.title, badgeText].filter(Boolean).join(", ")}
      selected={nav.selected}
      onPress={nav.onPress}
    >
      <DuoRailGlyph
        name={nav.icon}
        section={nav.key}
        size={SIDEBAR_GLYPH}
        tintColor={nav.selected ? tint : MatterColors.label}
      />
    </RailButton>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  rail: { width: SIDEBAR_RAIL_WIDTH, flex: 1 },
  actions: { position: "absolute", alignItems: "center", gap: 12 },
  compose: { width: CAPSULE, height: CAPSULE, alignItems: "center", justifyContent: "center" },
  tab: { height: TAB_PITCH },
  tabBadge: { right: -3, top: 2 },
  indicator: { position: "absolute", left: GLASS_PLATTER.inset, top: GLASS_PLATTER.inset },
  cap: { alignItems: "center", paddingTop: 4, paddingBottom: 4 },
  // Room for the capsule's shadow, which the scroll view would cut.
  list: { alignItems: "center", paddingTop: 8, paddingBottom: 24 },
  capsule: { padding: GLASS_PLATTER.inset },
  button: {
    width: MatterSpace.hit,
    height: ITEM_PITCH,
    borderRadius: MatterSpace.hit / 2,
    borderCurve: "continuous",
    alignItems: "center",
    justifyContent: "center",
  },
  slot: { width: MatterSpace.hit, height: ITEM_PITCH },
  navBadge: { position: "absolute", top: 0, right: 0 },
  foot: { alignItems: "center", paddingTop: 8 },
});
