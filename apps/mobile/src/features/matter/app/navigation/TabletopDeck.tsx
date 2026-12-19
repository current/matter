import type { MenuAction } from "@react-native-menu/menu";
import type { SFSymbol } from "expo-symbols";
import { Children, createContext, use, useState, type ReactNode } from "react";
import {
  Pressable,
  StyleSheet,
  useColorScheme,
  useWindowDimensions,
  View,
  type ColorValue,
} from "react-native";
import { useReanimatedKeyboardAnimation } from "react-native-keyboard-controller";
import Animated, { runOnJS, useAnimatedReaction, useAnimatedStyle } from "react-native-reanimated";

import type { AppBarMenuItem } from "../../../../components/ui/AppBar.types";
import { menuTint } from "../chats/chatRowActions";
import { AccessibleMenuView } from "../ui/AccessibleMenuView";
import { GlassOpaqueContext } from "../ui/GlassSurface";
import { GlassControl } from "../ui/GlassMaterial";
import { tapHaptic } from "../ui/haptics";
import { usePressScale } from "../ui/motion";
import { MSymbol } from "../ui/MSymbol";
import { MatterSpace, useLayoutMargin } from "../ui/tokens";
import { tabletopBarOpacity } from "./shellLayout";
import { useTabletopCrease, useTabletopDeck } from "./useShellLayout";

/** The bar's gap to the crease above it and to the composer below it. */
const BAR_GAP = 8;
/** How much of the deck under the crease the bar takes before the composer's pad starts. */
export const TABLETOP_BAR_ROOM = BAR_GAP + MatterSpace.hit + BAR_GAP;
/** A capsule item's width: UIKit groups bar buttons about 51pt apart. */
const ITEM_WIDTH = 50;
const ItemWidthContext = createContext(ITEM_WIDTH);
/** The soft edge above the crease, where rows scrolling down to it fade out instead of being cut. */
export const TABLETOP_EDGE_FADE = 16;

/**
 * The composer's height in the tabletop deck while the keyboard is down: a pad filling the deck
 * under its bar. 0 in any other pose.
 */
export function useTabletopPad(): number {
  const deck = useTabletopDeck();
  const crease = useTabletopCrease();
  return deck > 0 ? Math.max(0, deck - crease - TABLETOP_BAR_ROOM) : 0;
}

/**
 * The deck bar's bottom edge, up from the window's bottom, for a control beside the page (the
 * drawer's New chat) that joins the bar's row; null in any other pose.
 */
export function useTabletopBarBottom(): number | null {
  const deck = useTabletopDeck();
  const pad = useTabletopPad();
  return deck > 0 ? pad + BAR_GAP : null;
}

/**
 * The Duo's tabletop half, flat like a laptop's keys: a ground from the crease down hides text
 * scrolled under it, with one bar of the page's controls under the crease and the composer's pad
 * below. The software keyboard covers the whole half, so the bar steps back as it rises.
 */
export function TabletopDeck(props: {
  readonly ground: ColorValue;
  /** A gradient from clear to the ground, for the soft edge above the crease. */
  readonly fade?: string;
  /** The composer's column, margins included, so the bar's ends line up with the card's. */
  readonly column: number;
  readonly leading?: ReactNode;
  readonly center?: ReactNode;
  readonly trailing?: ReactNode;
}) {
  const deck = useTabletopDeck();
  const crease = useTabletopCrease();
  const window = useWindowDimensions();
  const margin = useLayoutMargin();
  const pad = useTabletopPad();
  const keyboard = useReanimatedKeyboardAnimation();
  const parentOpaque = use(GlassOpaqueContext);
  const [barState, setBarState] = useState<"opaque" | "fading" | "hidden">("opaque");
  const barHidden = barState === "hidden";
  useAnimatedReaction(
    () => {
      const opacity = tabletopBarOpacity(pad, -keyboard.height.get());
      return opacity === 1 ? "opaque" : opacity < 0.5 ? "hidden" : "fading";
    },
    (now, before) => {
      if (now !== before) runOnJS(setBarState)(now);
    },
    [pad],
  );
  const fade = useAnimatedStyle(() => ({
    // Wait for the glass to dematerialize before fading its parent.
    opacity: barState === "opaque" ? 1 : tabletopBarOpacity(pad, -keyboard.height.get()),
  }));
  if (deck === 0) return null;
  const top = window.height - deck;
  return (
    <>
      {props.fade ? (
        <View
          pointerEvents="none"
          style={[
            styles.fade,
            { top: top - TABLETOP_EDGE_FADE, experimental_backgroundImage: props.fade },
          ]}
        />
      ) : null}
      <View pointerEvents="none" style={[styles.ground, { top, backgroundColor: props.ground }]} />
      <Animated.View
        pointerEvents={barHidden ? "none" : "box-none"}
        accessibilityElementsHidden={barHidden}
        importantForAccessibility={barHidden ? "no-hide-descendants" : "auto"}
        style={[styles.lane, { top: top + crease + BAR_GAP }, fade]}
      >
        <GlassOpaqueContext value={parentOpaque && barState === "opaque"}>
          <View
            accessibilityRole="toolbar"
            pointerEvents="box-none"
            style={[styles.bar, { maxWidth: props.column, paddingHorizontal: margin }]}
          >
            <View style={styles.side}>{props.leading}</View>
            <View pointerEvents="box-none" style={styles.center}>
              {props.center}
            </View>
            <View style={[styles.side, styles.trailing]}>{props.trailing}</View>
          </View>
        </GlassOpaqueContext>
      </Animated.View>
    </>
  );
}

/** Bar buttons sharing one glass capsule, as UIKit groups them; a lone one is a disc. */
export function TabletopCapsule(props: { readonly children: ReactNode }) {
  const lone = Children.toArray(props.children).length === 1;
  return (
    <GlassControl radius={MatterSpace.hit / 2} style={[styles.capsule, lone ? styles.lone : null]}>
      <ItemWidthContext value={lone ? MatterSpace.hit : ITEM_WIDTH}>
        {props.children}
      </ItemWidthContext>
    </GlassControl>
  );
}

/** A capsule button. */
export function TabletopButton(props: {
  readonly icon: string;
  readonly label: string;
  readonly onPress: () => void;
}) {
  const width = use(ItemWidthContext);
  const press = usePressScale({ scale: 0.94 });
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={props.label}
      accessibilityShowsLargeContentViewer
      accessibilityLargeContentTitle={props.label}
      onPressIn={press.onPressIn}
      onPressOut={press.onPressOut}
      onPress={() => {
        tapHaptic();
        props.onPress();
      }}
      style={[styles.item, { width }]}
    >
      <Animated.View style={press.style}>
        <MSymbol name={props.icon as SFSymbol} size={19} weight="medium" color="label" />
      </Animated.View>
    </Pressable>
  );
}

/** A capsule button that opens its menu on a tap, as a bar's pull-down button does. */
export function TabletopMenu(props: {
  readonly icon: string;
  readonly label: string;
  readonly title?: string;
  readonly items: ReadonlyArray<AppBarMenuItem>;
}) {
  const dark = useColorScheme() === "dark";
  const width = use(ItemWidthContext);
  const run = new Map<string, () => void>();
  const actions = menuActions(props.items, dark, run);
  return (
    <AccessibleMenuView
      accessible
      accessibilityRole="button"
      accessibilityLabel={props.label}
      accessibilityShowsLargeContentViewer
      accessibilityLargeContentTitle={props.label}
      title={props.title}
      actions={actions}
      themeVariant={dark ? "dark" : "light"}
      onPressAction={({ nativeEvent }) => run.get(nativeEvent.event)?.()}
    >
      <View style={[styles.item, { width }]}>
        <MSymbol name={props.icon as SFSymbol} size={19} weight="medium" color="label" />
      </View>
    </AccessibleMenuView>
  );
}

function menuActions(
  items: ReadonlyArray<AppBarMenuItem>,
  dark: boolean,
  run: Map<string, () => void>,
): MenuAction[] {
  return items.map((item) => {
    const image = item.icon
      ? {
          image: item.icon,
          imageColor: menuTint(dark, "destructive" in item && item.destructive === true),
        }
      : {};
    if ("items" in item) {
      return {
        id: item.id,
        title: item.title ?? "",
        ...image,
        displayInline: item.inline === true,
        subactions: menuActions(item.items, dark, run),
      };
    }
    run.set(item.id, item.onPress);
    return {
      id: item.id,
      title: item.title,
      ...(item.subtitle ? { subtitle: item.subtitle } : {}),
      ...image,
      attributes: { disabled: item.disabled === true, destructive: item.destructive === true },
      ...(item.selected ? { state: "on" as const } : {}),
    };
  });
}

const styles = StyleSheet.create({
  ground: { position: "absolute", left: 0, right: 0, bottom: 0 },
  fade: { position: "absolute", left: 0, right: 0, height: TABLETOP_EDGE_FADE },
  // The screen already keeps its content inside the horizontal safe area.
  lane: { position: "absolute", left: 0, right: 0, alignItems: "center" },
  bar: { width: "100%", height: MatterSpace.hit, flexDirection: "row", alignItems: "center" },
  side: { flex: 1, flexDirection: "row", alignItems: "center" },
  trailing: { justifyContent: "flex-end" },
  center: { alignItems: "center", justifyContent: "center" },
  capsule: {
    height: MatterSpace.hit,
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: 2,
  },
  lone: { paddingHorizontal: 0 },
  item: {
    height: MatterSpace.hit,
    alignItems: "center",
    justifyContent: "center",
  },
});
