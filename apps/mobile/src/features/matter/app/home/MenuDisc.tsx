import { useGT } from "gt-react-native";
import { useEffect, useRef, type ComponentRef } from "react";
import { AccessibilityInfo, findNodeHandle, StyleSheet, View } from "react-native";
import Animated, {
  LayoutAnimationConfig,
  useAnimatedStyle,
  ZoomIn,
  ZoomOut,
} from "react-native-reanimated";

import { useMatterNeedsYouCount } from "../../attention/useNextAttention";

import type { DrawerMotion } from "../drawer/useDrawerMotion";
import { useShellPalette } from "../navigation/shellPalette";
import { HeaderDisc } from "./HeaderDisc";
import { NeedsYouBadge, useNeedsYouText } from "../ui/NeedsYouBadge";
import { MenuMorphGlyph } from "./MenuMorphGlyph";

/**
 * The page's menu button: opens and closes the drawer, its glyph bending as the page moves, and
 * VoiceOver returns to it when the drawer closes. While chats wait on the user it carries their
 * count, which shrinks away as the page leaves for the drawer (whose Needs You row shows it) and
 * grows back as the page lands.
 */
export function MenuDisc(props: { readonly drawer: DrawerMotion; readonly shown: boolean }) {
  const gt = useGT();
  const palette = useShellPalette();
  const { drawer, shown } = props;
  const disc = useRef<ComponentRef<typeof View>>(null);
  const wasRevealed = useRef(drawer.revealed);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- moves VoiceOver focus, a native system, back here
  useEffect(() => {
    const closed = wasRevealed.current && !drawer.revealed;
    wasRevealed.current = drawer.revealed;
    if (!closed || !shown) return;
    const node = findNodeHandle(disc.current);
    if (node != null) AccessibilityInfo.setAccessibilityFocus(node);
  }, [drawer.revealed, shown]);
  const needsYou = useMatterNeedsYouCount();
  const needsYouText = useNeedsYouText(needsYou);
  const badged = needsYou > 0 && !drawer.revealed;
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
          drawer.revealed
            ? gt`Close menu`
            : [gt`Menu`, badged ? needsYouText : null].filter(Boolean).join(", ")
        }
        expanded={drawer.revealed}
        onPress={drawer.toggle}
      >
        <MenuMorphGlyph
          offset={drawer.offset}
          width={drawer.width}
          reducedMotion={drawer.reducedMotion}
          color={palette.ink}
        />
      </HeaderDisc>
      {/* A count that comes or goes later grows in or shrinks away, as a tab bar item's does. */}
      <LayoutAnimationConfig skipEntering>
        {needsYou > 0 ? (
          <Animated.View
            pointerEvents="none"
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
