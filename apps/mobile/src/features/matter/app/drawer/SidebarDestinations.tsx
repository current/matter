import { useRef, useState, type ReactElement } from "react";
import {
  PlatformColor,
  Pressable,
  StyleSheet,
  Text,
  View,
  type LayoutRectangle,
} from "react-native";
import Animated, { FadeIn, FadeOut } from "react-native-reanimated";

import { MMeasured } from "../ui/MMeasured";
import { GLASS_PLATTER, GlassControl, useGlassPlatter } from "../ui/GlassMaterial";
import { selectionHaptic } from "../ui/haptics";
import { MSymbol } from "../ui/MSymbol";
import { MachineTroubleBadge } from "../machines/MachineTroubleBadge";
import { NeedsYouBadge, useNeedsYouText } from "../ui/NeedsYouBadge";
import { MatterColors, MatterSpace, useMatterTint } from "../ui/tokens";
import { SIDEBAR_GLYPH } from "./DrawerRows";
import type { SidebarNav } from "./SidebarRail";

const PRESSED = MatterColors.secondaryFill;
/** A raised label over the sidebar: white in light, a step above it in dark. */
const HINT_GROUND = PlatformColor("tertiarySystemBackground");
/** The name a long press shows, centred under its button. */
const HINT_WIDTH = 160;
const CAPSULE = MatterSpace.hit + 2 * GLASS_PLATTER.inset;

/**
 * The sidebar's destinations as one glass capsule of glyph buttons under its header, as UIKit
 * groups a toolbar's: 44pt targets (narrower only when they would not fit), one glyph size and
 * weight, the shown one tinted on the selection platter, and a red count where chats wait. The
 * capsule spans the content edges. A long press shows the name.
 */
export function SidebarDestinations(props: {
  readonly items: ReadonlyArray<SidebarNav>;
  readonly edge: number;
  /** The trailing content edge, which the last button's fill ends on. */
  readonly trailing: number;
  /** Wraps a destination whose long press opens a menu instead of its name (Needs You). */
  readonly wrap?: (nav: SidebarNav, button: ReactElement) => ReactElement;
}) {
  const [width, setWidth] = useState(0);
  const [hint, setHint] = useState<{ readonly key: string; readonly center: number } | null>(null);
  const frames = useRef(new Map<string, LayoutRectangle>());
  const count = props.items.length;
  const inner = width - 2 * GLASS_PLATTER.inset;
  const size = width > 0 ? Math.min(MatterSpace.hit, Math.floor(inner / count)) : MatterSpace.hit;
  const hinted = hint ? props.items.find((nav) => nav.key === hint.key) : undefined;
  return (
    <MMeasured
      accessibilityRole="toolbar"
      onSize={(size) => setWidth(size.width)}
      style={[styles.row, { marginLeft: props.edge, marginRight: props.trailing }]}
    >
      <GlassControl
        radius={CAPSULE / 2}
        style={styles.capsule}
        overlay={props.items.map((nav) => (
          <View key={nav.key} style={[styles.slot, { width: size }]}>
            {nav.badge ? (
              <View style={styles.badge}>
                <NeedsYouBadge count={nav.badge} />
              </View>
            ) : nav.alert ? (
              <MachineTroubleBadge style={styles.alert} />
            ) : null}
          </View>
        ))}
      >
        {props.items.map((nav) => {
          const button = (
            <DestinationButton
              key={nav.key}
              nav={nav}
              size={size}
              onLayout={(frame) => frames.current.set(nav.key, frame)}
              onHint={
                props.wrap && nav.badge
                  ? undefined
                  : (shown) => {
                      const frame = frames.current.get(nav.key);
                      if (!shown || !frame) return setHint(null);
                      selectionHaptic();
                      setHint({ key: nav.key, center: frame.x + frame.width / 2 });
                    }
              }
            />
          );
          return props.wrap && nav.badge ? (
            <View key={nav.key}>{props.wrap(nav, button)}</View>
          ) : (
            button
          );
        })}
      </GlassControl>
      {hint && hinted ? (
        <Animated.View
          pointerEvents="none"
          entering={FadeIn.duration(100)}
          exiting={FadeOut.duration(100)}
          style={[
            styles.hintLane,
            { left: Math.max(0, Math.min(hint.center - HINT_WIDTH / 2, width - HINT_WIDTH)) },
          ]}
        >
          <View style={[styles.hint, { backgroundColor: HINT_GROUND }]}>
            <Text
              numberOfLines={1}
              maxFontSizeMultiplier={1.4}
              style={[styles.hintText, { color: MatterColors.label }]}
            >
              {hinted.title}
            </Text>
          </View>
        </Animated.View>
      ) : null}
    </MMeasured>
  );
}

function DestinationButton(props: {
  readonly nav: SidebarNav;
  readonly size: number;
  readonly onLayout: (frame: LayoutRectangle) => void;
  readonly onHint: ((shown: boolean) => void) | undefined;
}) {
  const tint = useMatterTint();
  const platter = useGlassPlatter();
  const { nav } = props;
  const badgeText = useNeedsYouText(nav.badge ?? 0);
  const label = [nav.title, badgeText, nav.alert].filter(Boolean).join(", ");
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={nav.selected ? { selected: true } : undefined}
      accessibilityShowsLargeContentViewer
      accessibilityLargeContentTitle={nav.title}
      onLayout={(event) => props.onLayout(event.nativeEvent.layout)}
      onPress={nav.onPress}
      delayLongPress={300}
      onLongPress={props.onHint ? () => props.onHint?.(true) : undefined}
      onPressOut={props.onHint ? () => props.onHint?.(false) : undefined}
      style={({ pressed }) => [
        styles.button,
        { width: props.size },
        pressed || nav.selected ? { backgroundColor: pressed ? PRESSED : platter } : null,
      ]}
    >
      <MSymbol
        name={nav.icon}
        size={SIDEBAR_GLYPH}
        weight="medium"
        tintColor={nav.selected ? tint : MatterColors.label}
      />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  row: {
    // The header's capsule sits 2pt over its 48pt row: this keeps the two capsules 8pt apart.
    paddingTop: 6,
    paddingBottom: 6,
    // The name a long press shows hangs over the list below.
    zIndex: 2,
  },
  capsule: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    padding: GLASS_PLATTER.inset,
  },
  button: {
    height: MatterSpace.hit,
    borderRadius: MatterSpace.hit / 2,
    borderCurve: "continuous",
    alignItems: "center",
    justifyContent: "center",
  },
  slot: { height: MatterSpace.hit },
  alert: { position: "absolute", top: 4, right: 3 },
  badge: { position: "absolute", top: 0, right: -2 },
  hintLane: {
    position: "absolute",
    top: CAPSULE + 4,
    width: HINT_WIDTH,
    alignItems: "center",
  },
  hint: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 8,
    borderCurve: "continuous",
    boxShadow: "0 2px 10px rgba(0,0,0,0.18)",
  },
  hintText: { fontSize: 13, lineHeight: 16, fontWeight: "500" },
});
