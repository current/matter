import { useGT } from "gt-react-native";
import { useEffect, useRef, type ComponentRef } from "react";
import { AccessibilityInfo, findNodeHandle, StyleSheet, View } from "react-native";

import { useMatterNeedsYouCount } from "../../attention/useNextAttention";

import type { DrawerMotion } from "../drawer/useDrawerMotion";
import { useShellPalette } from "../navigation/shellPalette";
import { HeaderDisc } from "./HeaderDisc";
import { NeedsYouBadge, useNeedsYouText } from "../ui/NeedsYouBadge";
import { MenuMorphGlyph } from "./MenuMorphGlyph";

/**
 * The page's menu button: opens and closes the drawer, its glyph bending as the page moves. When
 * the drawer closes, VoiceOver returns to it, as it does to the button that opened a UIKit menu.
 * While chats wait on the user it carries their count, as a tab bar item would; the drawer's
 * Needs You row takes it over while the drawer is open.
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
      {badged ? <NeedsYouBadge count={needsYou} style={styles.badge} /> : null}
    </View>
  );
}

// On the disc's top trailing shoulder, as a badge sits on an app icon's.
const styles = StyleSheet.create({ badge: { position: "absolute", top: -3, right: -5 } });
