import { useNavigation } from "@react-navigation/native";
import { useGT } from "gt-react-native";
import { useEffect, useEffectEvent } from "react";
import { Keyboard, Pressable, StyleSheet, useWindowDimensions, View } from "react-native";
import { useReanimatedKeyboardAnimation } from "react-native-keyboard-controller";
import Animated, { interpolate, useAnimatedStyle, useSharedValue } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { useWorkspaceEnvironments } from "../../../../state/workspace";
import { drawerWidthFor } from "../drawer/drawerMotion";
import { MatterDrawer } from "../drawer/MatterDrawer";
import { PushRevealDrawer } from "../drawer/PushRevealDrawer";
import { useDrawerMotion, type DrawerMotion } from "../drawer/useDrawerMotion";
import { useMatterRootNavigation } from "../navigation/matterRoutes";
import { useShellChrome } from "../navigation/shellChrome";
import { useShellPalette } from "../navigation/shellPalette";
import { MSymbol } from "../ui/MSymbol";
import { MatterSpace } from "../ui/tokens";
import { HeaderDisc } from "./HeaderDisc";
import { HOME_COMPOSER_EMPTY_HEIGHT, HomeComposerStandIn } from "./HomeComposerStandIn";
import { HomeGreeting } from "./HomeGreeting";
import { HOME_COMPOSER_MARGIN, homeComposerLift, homeComposerRestBottom } from "./homeLayout";
import { MenuMorphGlyph } from "./MenuMorphGlyph";

const HEADER_MARGIN = 16;
const COMPOSER_MAX_WIDTH = 640;
/** The greeting keeps this much room from the header and the composer, or fades away. */
const GREETING_CLEARANCE = 16;

/**
 * Sleeve's Home: the greeting and a composer that starts a new chat. On a phone the page slides
 * aside to show the Chats drawer beneath it; at regular width the drawer is the shell's sidebar.
 */
export function HomeScreen() {
  const gt = useGT();
  const chrome = useShellChrome();
  const window = useWindowDimensions();
  const motion = useDrawerMotion(chrome.homeOffset, drawerWidthFor(window.width));
  const navigation = useNavigation();
  const closeDrawer = useEffectEvent(() => motion.close());
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- reselecting Home in the nav (a navigator event) closes the drawer
  useEffect(() => navigation.addListener("tabPress" as never, () => closeDrawer()), [navigation]);

  if (chrome.sidebar) return <HomePage motion={null} />;
  return (
    <PushRevealDrawer motion={motion} drawer={<MatterDrawer />} closeLabel={gt("Close chats")}>
      <HomePage motion={motion} />
    </PushRevealDrawer>
  );
}

/** A connected machine to start chats on, else any saved one. */
function useHomeEnvironmentId(): string | null {
  const environments = useWorkspaceEnvironments();
  const connected = environments.find((environment) => environment.connectionState === "connected");
  return (connected ?? environments[0])?.environmentId ?? null;
}

function HomePage(props: { readonly motion: DrawerMotion | null }) {
  const gt = useGT();
  const palette = useShellPalette();
  const chrome = useShellChrome();
  const insets = useSafeAreaInsets();
  const root = useMatterRootNavigation();
  const environmentId = useHomeEnvironmentId();
  const keyboard = useReanimatedKeyboardAnimation();
  const restBottom = homeComposerRestBottom(chrome.nav, insets.bottom);
  const headerBottom = insets.top + MatterSpace.hit;
  const region = useSharedValue(0);
  const block = useSharedValue(0);

  const composerStyle = useAnimatedStyle(() => ({
    transform: [{ translateY: -homeComposerLift(-keyboard.height.get(), restBottom) }],
  }));
  // The greeting stays centred in the room the keyboard leaves, and fades if it no longer fits.
  const greetingStyle = useAnimatedStyle(() => {
    const lift = homeComposerLift(-keyboard.height.get(), restBottom);
    const fits = block.get() + GREETING_CLEARANCE * 2 <= region.get() - lift;
    return {
      opacity: fits ? 1 : interpolate(lift, [0, 80], [1, 0], "clamp"),
      transform: [{ translateY: -lift / 2 }],
    };
  });

  const { motion } = props;
  return (
    <View style={[styles.fill, { backgroundColor: palette.ground }]}>
      <Pressable accessible={false} style={StyleSheet.absoluteFill} onPress={Keyboard.dismiss} />
      <Animated.View
        pointerEvents="box-none"
        style={[
          styles.greeting,
          { top: headerBottom, bottom: restBottom + HOME_COMPOSER_EMPTY_HEIGHT },
          greetingStyle,
        ]}
        onLayout={(event) => {
          region.set(event.nativeEvent.layout.height);
        }}
      >
        <HomeGreeting
          onLayout={(event) => {
            block.set(event.nativeEvent.layout.height);
          }}
        />
      </Animated.View>
      <View
        style={[
          styles.header,
          {
            paddingTop: insets.top,
            paddingLeft: insets.left + HEADER_MARGIN,
            paddingRight: insets.right + HEADER_MARGIN,
          },
        ]}
      >
        {motion ? (
          <HeaderDisc
            label={motion.revealed ? gt("Close chats") : gt("Open chats")}
            expanded={motion.revealed}
            onPress={motion.toggle}
          >
            <MenuMorphGlyph
              offset={motion.offset}
              width={motion.width}
              reducedMotion={motion.reducedMotion}
              color={palette.ink}
            />
          </HeaderDisc>
        ) : (
          <View />
        )}
        <HeaderDisc label={gt("Voice Mode")} onPress={() => root.navigate("MatterVoiceMode")}>
          <MSymbol name="waveform" size={18} weight="medium" tintColor={palette.ink} />
        </HeaderDisc>
      </View>
      <Animated.View
        pointerEvents="box-none"
        style={[
          styles.composerDock,
          {
            bottom: restBottom,
            paddingLeft: insets.left + HOME_COMPOSER_MARGIN,
            paddingRight: insets.right + HOME_COMPOSER_MARGIN,
          },
          composerStyle,
        ]}
      >
        <View style={styles.composer}>
          <HomeComposerStandIn
            environmentId={environmentId}
            onSent={(chat) => root.navigate("Chat", chat)}
          />
        </View>
      </Animated.View>
    </View>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  header: {
    position: "absolute",
    top: 0,
    left: 0,
    right: 0,
    flexDirection: "row",
    justifyContent: "space-between",
  },
  greeting: { position: "absolute", left: 0, right: 0, justifyContent: "center" },
  composerDock: { position: "absolute", left: 0, right: 0, alignItems: "center" },
  composer: { width: "100%", maxWidth: COMPOSER_MAX_WIDTH },
});
