import { useGT } from "gt-react-native";
import { use, useEffect, useRef, type ComponentRef } from "react";
import { AccessibilityInfo, StyleSheet, View } from "react-native";
import Animated, {
  FadeIn,
  FadeOut,
  LayoutAnimationConfig,
  ReduceMotion,
  useAnimatedStyle,
  withSpring,
  withTiming,
  type EntryExitAnimationFunction,
} from "react-native-reanimated";

import { isDuoDevice } from "../../../../lib/device-type";
import { useDeviceType } from "../../../../native/native-layout-metrics";
import { useMatterNeedsYouCount } from "../../attention/useNextAttention";

import { useDrawerRevealed, type DrawerMotion } from "../drawer/useDrawerMotion";
import { useSidebarButtonStyle } from "../navigation/sidebarButtonStyleStore";
import { tapHaptic } from "../ui/haptics";
import { ShellChromeContext } from "../navigation/shellChrome";
import { useShellPalette } from "../navigation/shellPalette";
import { HeaderDisc } from "./HeaderDisc";
import { MSymbol } from "../ui/MSymbol";
import { MATTER_EASE_OUT, MATTER_REDUCED_FADE_MS } from "../ui/motion";
import { NeedsYouBadge, useNeedsYouText } from "../ui/NeedsYouBadge";
import { useScreenReaderEnabled } from "../ui/useScreenReaderEnabled";
import { MenuMorphGlyph } from "./MenuMorphGlyph";
import { StageSidebarGlyph } from "./StageSidebarGlyph";

const BADGE_SPRING = {
  duration: 240,
  dampingRatio: 0.9,
  reduceMotion: ReduceMotion.Never,
} as const;

const BADGE_IN: EntryExitAnimationFunction = () => {
  "worklet";
  return {
    initialValues: { opacity: 0, transform: [{ scale: 0.85 }] },
    animations: {
      opacity: withTiming(1, {
        duration: 180,
        easing: MATTER_EASE_OUT,
        reduceMotion: ReduceMotion.Never,
      }),
      transform: [{ scale: withSpring(1, BADGE_SPRING) }],
    },
  };
};

const BADGE_OUT: EntryExitAnimationFunction = () => {
  "worklet";
  const timing = {
    duration: 160,
    easing: MATTER_EASE_OUT,
    reduceMotion: ReduceMotion.Never,
  };
  return {
    initialValues: { opacity: 1, transform: [{ scale: 1 }] },
    animations: {
      opacity: withTiming(0, timing),
      transform: [{ scale: withTiming(0.85, timing) }],
    },
  };
};

const BADGE_REDUCED_IN = FadeIn.duration(MATTER_REDUCED_FADE_MS).reduceMotion(ReduceMotion.Never);
const BADGE_REDUCED_OUT = FadeOut.duration(MATTER_REDUCED_FADE_MS).reduceMotion(ReduceMotion.Never);

/**
 * The page's menu button: opens and closes the drawer, its glyph bending as the page moves, and
 * VoiceOver returns to it when the drawer closes. Beside a pinned sidebar it closes and reopens the
 * sidebar. While chats wait on the user it carries their count, which shrinks away
 * as the page leaves for the drawer (whose Needs You row shows it) and grows back as it lands.
 */
export function MenuDisc(props: {
  readonly drawer: DrawerMotion;
  readonly shown: boolean;
  /** Split and tabletop know this is the sidebar even before the native hinge metrics arrive. */
  readonly sidebar?: boolean;
  /** When a parent UI-thread tap gesture drives rapid toggles, keep only VoiceOver activation. */
  readonly touchHandledByParent?: boolean;
}) {
  const gt = useGT();
  const palette = useShellPalette();
  const { drawer, shown } = props;
  const sidebarStyle = useSidebarButtonStyle().value;
  const duo = isDuoDevice(useDeviceType());
  const sidebar = props.sidebar || drawer.kind === "sidebar" || duo;
  const landscape = use(ShellChromeContext)?.sidebarFold?.posture === "book";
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
  const { offset, width, reducedMotion } = drawer;
  const badgeStyle = useAnimatedStyle(() => {
    const open = Math.min(1, Math.max(0, offset.get() / width));
    // Gone in the slide's first third, before the drawer's row shows the count.
    const shown = 1 - Math.min(1, open * 3);
    return { opacity: shown, transform: [{ scale: reducedMotion ? 1 : 0.85 + 0.15 * shown }] };
  });
  return (
    <View>
      <HeaderDisc
        ref={disc}
        touchHandledByParent={props.touchHandledByParent}
        label={
          sidebar
            ? [revealed ? gt`Hide Sidebar` : gt`Show Sidebar`, badged ? needsYouText : null]
                .filter(Boolean)
                .join(", ")
            : revealed
              ? gt`Close menu`
              : [gt`Menu`, badged ? needsYouText : null].filter(Boolean).join(", ")
        }
        expanded={revealed}
        onPress={() => {
          tapHaptic();
          drawer.toggle();
        }}
      >
        {sidebar && sidebarStyle === "sidebar" ? (
          landscape ? (
            <StageSidebarGlyph open={revealed} color={palette.ink} />
          ) : (
            <MSymbol name="sidebar.left" size={19} weight="medium" tintColor={palette.ink} />
          )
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
            entering={reducedMotion ? BADGE_REDUCED_IN : BADGE_IN}
            exiting={reducedMotion ? BADGE_REDUCED_OUT : BADGE_OUT}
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
