import type { SFSymbol } from "expo-symbols";
import { useGT } from "gt-react-native";
import type { ReactElement, ReactNode } from "react";
import { Pressable, StyleSheet, View } from "react-native";

import { NativeScrollView } from "../../../../native/NativeScrollViewMarker";
import { HeaderDisc } from "../home/HeaderDisc";
import { SIDEBAR_RAIL_WIDTH } from "../navigation/shellLayout";
import { MSymbol } from "../ui/MSymbol";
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
/** UIKit spaces the buttons sharing a bar's glass capsule about 50pt apart. */
const ITEM_PITCH = 50;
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
        contentContainerStyle={styles.list}
        showsVerticalScrollIndicator={false}
      >
        {props.navs.length > 0 ? (
          <GlassControl
            radius={CAPSULE / 2}
            style={styles.capsule}
            overlay={props.navs.map((nav) => (
              <View key={nav.key} style={styles.slot}>
                {nav.badge ? (
                  <View style={styles.navBadge}>
                    <NeedsYouBadge count={nav.badge} />
                  </View>
                ) : null}
              </View>
            ))}
          >
            {props.navs.map((nav) => {
              const button = <RailNavButton key={nav.key} nav={nav} />;
              return props.wrap && nav.badge ? (
                <View key={nav.key}>{props.wrap(nav, button)}</View>
              ) : (
                button
              );
            })}
          </GlassControl>
        ) : null}
      </NativeScrollView>
      <View style={[styles.foot, { paddingBottom: props.bottom }]}>
        {props.onNewChat ? (
          <HeaderDisc label={gt`New chat`} onPress={props.onNewChat}>
            <MSymbol
              name="square.and.pencil"
              size={SIDEBAR_GLYPH}
              weight="medium"
              tintColor={MatterColors.label}
            />
          </HeaderDisc>
        ) : null}
      </View>
    </View>
  );
}

function RailButton(props: {
  readonly label: string;
  readonly selected: boolean;
  readonly onPress: () => void;
  readonly children: ReactNode;
}) {
  const platter = useGlassPlatter();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={props.label}
      accessibilityState={props.selected ? { selected: true } : undefined}
      accessibilityShowsLargeContentViewer
      accessibilityLargeContentTitle={props.label}
      onPress={props.onPress}
      style={({ pressed }) => [
        styles.button,
        pressed || props.selected ? { backgroundColor: pressed ? PRESSED : platter } : null,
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
      <MSymbol
        name={props.icon}
        size={SIDEBAR_GLYPH}
        weight="medium"
        tintColor={props.selected ? tint : MatterColors.label}
      />
    </RailButton>
  );
}

function RailNavButton(props: { readonly nav: SidebarNav }) {
  const tint = useMatterTint();
  const { nav } = props;
  const badgeText = useNeedsYouText(nav.badge ?? 0);
  return (
    <RailButton
      label={[nav.title, badgeText].filter(Boolean).join(", ")}
      selected={nav.selected}
      onPress={nav.onPress}
    >
      <MSymbol
        name={nav.icon}
        size={SIDEBAR_GLYPH}
        weight="medium"
        tintColor={nav.selected ? tint : MatterColors.label}
      />
    </RailButton>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  rail: { width: SIDEBAR_RAIL_WIDTH, flex: 1 },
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
