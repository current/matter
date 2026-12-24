import type { MenuAction } from "@react-native-menu/menu";
import type {
  NativeStackHeaderItem,
  NativeStackHeaderItemMenu,
} from "@react-navigation/native-stack";
import type { SFSymbol } from "expo-symbols";
import { useEffect, useSyncExternalStore } from "react";
import { Image, Pressable, StyleSheet, useColorScheme, View, type ColorValue } from "react-native";
import { useReanimatedKeyboardAnimation } from "react-native-keyboard-controller";
import Animated, { useAnimatedStyle, useSharedValue, withSpring } from "react-native-reanimated";

import type { KeyboardRailItem } from "../../../../native/header-shell-items";
import { AccessibleMenuView } from "../ui/AccessibleMenuView";
import { GLASS_PLATTER, GlassLayer } from "../ui/GlassMaterial";
import { MSymbol } from "../ui/MSymbol";
import { MatterColors, MatterSpace, menuTint } from "../ui/tokens";
import { MATTER_QUICK_SPRING } from "../ui/motion";
import { RAIL_CAPSULE, railEntranceX, railHandoffX } from "./railHandoff";

// Matches ComposerCard's KEYBOARD_GAP so the pill's bottom aligns with the composer above the keys.
const KEYBOARD_GAP = 8;
const ITEM_PITCH = 50;
const CAPSULE = RAIL_CAPSULE;
const PRESSED = MatterColors.secondaryFill;

export interface DuoKeyboardRailStore {
  readonly set: (ownerId: string, items: ReadonlyArray<KeyboardRailItem> | null) => void;
  readonly subscribe: (listener: () => void) => () => void;
  readonly getSnapshot: () => ReadonlyArray<KeyboardRailItem> | null;
}

export function createDuoKeyboardRailStore(): DuoKeyboardRailStore {
  let owner: string | null = null;
  let snapshot: ReadonlyArray<KeyboardRailItem> | null = null;
  const listeners = new Set<() => void>();
  const notify = () => {
    for (const listener of listeners) listener();
  };
  return {
    set(ownerId, items) {
      if (items === null) {
        if (owner !== ownerId) return;
        owner = null;
        snapshot = null;
        notify();
        return;
      }
      owner = ownerId;
      snapshot = items;
      notify();
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    getSnapshot() {
      return snapshot;
    },
  };
}

/**
 * The Duo's vertical keyboard-up action capsule (keyboard dismiss + page trailing actions),
 * drawn in the composer's Liquid Glass and aligned flush with the composer's bottom edge.
 */
export function DuoKeyboardRail(props: {
  readonly side: "left" | "right";
  readonly store: DuoKeyboardRailStore;
}) {
  const items = useSyncExternalStore(props.store.subscribe, props.store.getSnapshot);
  const keyboard = useReanimatedKeyboardAnimation();
  const up = items !== null && items.length > 0;
  const shown = useSharedValue(0);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the items mount mid-travel, when the keyboard already reports where it will end
  useEffect(() => {
    shown.set(up ? withSpring(1, MATTER_QUICK_SPRING) : 0);
  }, [shown, up]);
  const { side } = props;
  const lift = useAnimatedStyle(() => {
    const handoff = railHandoffX(keyboard.progress.get(), "keys", side);
    const entrance = railEntranceX(shown.get(), side);
    return {
      transform: [
        { translateX: Math.abs(handoff) > Math.abs(entrance) ? handoff : entrance },
        { translateY: keyboard.height.get() },
      ],
    };
  });
  if (items === null || items.length === 0) return null;
  const lone = items.length === 1;
  return (
    <Animated.View
      pointerEvents="box-none"
      style={[styles.rail, { [props.side]: CAPSULE / 2, bottom: KEYBOARD_GAP }, lift]}
    >
      <GlassLayer radius={CAPSULE / 2} style={styles.capsule}>
        {items.map((item, index) => (
          <RailControl key={item.identifier ?? `${item.type}:${index}`} item={item} lone={lone} />
        ))}
      </GlassLayer>
    </Animated.View>
  );
}

function RailControl(props: { readonly item: KeyboardRailItem; readonly lone: boolean }) {
  const dark = useColorScheme() === "dark";
  const { item, lone } = props;
  const label = item.accessibilityLabel || item.label || "";
  const glyph = renderIcon(item.icon, item.tintColor);
  if (item.type === "menu" && !item.disabled) {
    const run = new Map<string, () => void>();
    const actions = convertMenuActions(item.menu.items, dark, run, "rail");
    return (
      <AccessibleMenuView
        accessible
        accessibilityRole="button"
        accessibilityLabel={label}
        accessibilityShowsLargeContentViewer
        accessibilityLargeContentTitle={label}
        title={item.menu.title}
        actions={actions}
        themeVariant={dark ? "dark" : "light"}
        onPressAction={({ nativeEvent }) => run.get(nativeEvent.event)?.()}
      >
        <View style={[styles.button, lone && styles.loneButton]}>{glyph}</View>
      </AccessibleMenuView>
    );
  }
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityShowsLargeContentViewer
      accessibilityLargeContentTitle={label}
      accessibilityState={item.disabled ? { disabled: true } : undefined}
      disabled={item.disabled}
      onPress={item.type === "button" ? item.onPress : undefined}
      style={({ pressed }) => [
        styles.button,
        lone && styles.loneButton,
        pressed ? styles.pressed : null,
        item.disabled ? styles.disabled : null,
      ]}
    >
      {glyph}
    </Pressable>
  );
}

type HeaderIcon =
  | Extract<NativeStackHeaderItem, { type: "button" }>["icon"]
  | NativeStackHeaderItemMenu["icon"];

function renderIcon(icon: HeaderIcon, tintColor?: ColorValue) {
  if (!icon) return null;
  if (icon.type === "sfSymbol") {
    return (
      <MSymbol
        name={icon.name as SFSymbol}
        size={19}
        weight="medium"
        color="label"
        {...(tintColor ? { tintColor } : {})}
      />
    );
  }
  if (icon.type === "image") {
    return (
      <Image
        source={icon.source}
        style={[
          styles.image,
          icon.tinted === false ? null : { tintColor: tintColor ?? MatterColors.label },
        ]}
        resizeMode="contain"
      />
    );
  }
  return null;
}

type MenuElement = NativeStackHeaderItemMenu["menu"]["items"][number];

function convertMenuActions(
  items: ReadonlyArray<MenuElement>,
  dark: boolean,
  run: Map<string, () => void>,
  prefix: string,
): MenuAction[] {
  return items.flatMap<MenuAction>((item, index) => {
    if ("hidden" in item && item.hidden) return [];
    const id = `${prefix}:${index}`;
    const symbolName = item.icon?.type === "sfSymbol" ? item.icon.name : undefined;
    const destructive = "destructive" in item && item.destructive === true;
    const image = symbolName ? { image: symbolName, imageColor: menuTint(dark, destructive) } : {};
    if (item.type === "submenu") {
      return [
        {
          id,
          title: item.label ?? "",
          ...image,
          displayInline: item.inline === true,
          subactions: convertMenuActions(item.items, dark, run, id),
        },
      ];
    }
    if (!item.disabled && item.onPress) run.set(id, item.onPress);
    const subtitle = item.description;
    return [
      {
        id,
        title: item.label,
        ...(subtitle ? { subtitle } : {}),
        ...image,
        attributes: { disabled: item.disabled === true, destructive },
        ...(item.state === "on" ? { state: "on" as const } : {}),
      },
    ];
  });
}

const styles = StyleSheet.create({
  rail: { position: "absolute", alignItems: "center" },
  capsule: { padding: GLASS_PLATTER.inset },
  button: {
    width: MatterSpace.hit,
    height: ITEM_PITCH,
    borderRadius: MatterSpace.hit / 2,
    borderCurve: "continuous",
    alignItems: "center",
    justifyContent: "center",
  },
  loneButton: { height: MatterSpace.hit },
  pressed: { backgroundColor: PRESSED },
  disabled: { opacity: 0.35 },
  image: { width: 20, height: 20 },
});
