import { useGT } from "gt-react-native";
import { useEffect, useRef, type ComponentRef } from "react";
import { AccessibilityInfo, StyleSheet, View } from "react-native";
import Animated, {
  LayoutAnimationConfig,
  useAnimatedStyle,
  ZoomIn,
  ZoomOut,
} from "react-native-reanimated";

import { useMatterNeedsYouCount } from "../../attention/useNextAttention";

import { useDrawerRevealed, type DrawerMotion } from "../drawer/useDrawerMotion";
import { useShellPalette } from "../navigation/shellPalette";
import { HeaderDisc } from "./HeaderDisc";
import { DuoRailGlyph } from "../navigation/DuoRailGlyph";
import { NeedsYouBadge, useNeedsYouText } from "../ui/NeedsYouBadge";
import { useScreenReaderEnabled } from "../ui/useScreenReaderEnabled";
import { MenuMorphGlyph } from "./MenuMorphGlyph";

/**
 * The page's menu button: opens and closes the drawer, its glyph bending as the page moves, and
 * VoiceOver returns to it when the drawer closes. Beside a pinned sidebar it folds the sidebar to
 * its icon rail and back. While chats wait on the user it carries their count, which shrinks away
 * as the page leaves for the drawer (whose Needs You row shows it) and grows back as it lands.
 */
export function MenuDisc(props: {
  readonly drawer: DrawerMotion;
  readonly shown: boolean;
  /**
   * On the iPhone Duo's tabletop deck the drawer is the sidebar every other posture pins or slides
   * over, so the disc takes the sidebar toggle's glyph and name rather than the phone's menu.
   */
  readonly sidebar?: boolean;
}) {
  const gt = useGT();
  const palette = useShellPalette();
  const { drawer, shown } = props;
  const disc = useRef<ComponentRef<typeof View>>(null);
  const screenReader = useScreenReaderEnabled();
  const revealed = useDrawerRevealed(drawer);
  const wasRevealed = useRef(revealed);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- moves VoiceOver focus, a native system, back here while VoiceOver runs
  useEffect(() => {
    const closed = wasRevealed.current && !revealed;
    wasRevealed.current = revealed;
    if (!closed || !shown || !screenReader || disc.current === null) return;
    AccessibilityInfo.sendAccessibilityEvent(disc.current, "focus");
  }, [revealed, shown, screenReader]);
  const needsYou = useMatterNeedsYouCount();
  const needsYouText = useNeedsYouText(needsYou);
  const badged = needsYou > 0 && !revealed;
  const { offset, width } = drawer;
  const badgeStyle = useAnimatedStyle(() => {
    const open = Math.min(1, Math.max(0, offset.get() / width));
    // Gone in the slide's first third, before the drawer's row shows the count.
    const shown = 1 - Math.min(1, open * 3);
    return { opacity: shown, transform: [{ scale: 0.5 + 0.5 * shown }] };
  });
  return (
    <View>
      <HeaderDisc
        ref={disc}
        label={
          drawer.kind === "sidebar" || props.sidebar
            ? [revealed ? gt`Hide Sidebar` : gt`Show Sidebar`, badged ? needsYouText : null]
                .filter(Boolean)
                .join(", ")
            : revealed
              ? gt`Close menu`
              : [gt`Menu`, badged ? needsYouText : null].filter(Boolean).join(", ")
        }
        expanded={revealed}
        onPress={drawer.toggle}
      >
        {props.sidebar ? (
          <DuoRailGlyph name="sidebar.left" size={18} tintColor={palette.ink} />
        ) : (
          <MenuMorphGlyph
            offset={drawer.offset}
            width={drawer.width}
            reducedMotion={drawer.reducedMotion}
            color={palette.ink}
          />
        )}
      </HeaderDisc>
      {/* A count that comes or goes later grows in or shrinks away, as a tab bar item's does. */}
      <LayoutAnimationConfig skipEntering>
        {needsYou > 0 ? (
          <Animated.View
            pointerEvents="none"
            accessibilityElementsHidden
            importantForAccessibility="no-hide-descendants"
            entering={ZoomIn.springify().damping(16).stiffness(320)}
            exiting={ZoomOut.duration(160)}
            style={styles.badge}
          >
            <Animated.View style={badgeStyle}>
              <NeedsYouBadge count={needsYou} />
            </Animated.View>
          </Animated.View>
        ) : null}
      </LayoutAnimationConfig>
    </View>
  );
}

// On the disc's top trailing shoulder, as a badge sits on an app icon's.
const styles = StyleSheet.create({ badge: { position: "absolute", top: -3, right: -5 } });
