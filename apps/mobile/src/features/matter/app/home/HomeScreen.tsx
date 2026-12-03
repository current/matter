import { useGT } from "gt-react-native";
import { useState } from "react";
import { Keyboard, Pressable, StyleSheet, View } from "react-native";
import { useReanimatedKeyboardAnimation } from "react-native-keyboard-controller";
import Animated, {
  interpolate,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
} from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { useWorkspaceEnvironments } from "../../../../state/workspace";
import { useMatterRootNavigation } from "../navigation/matterRoutes";
import { useShellChrome } from "../navigation/shellChrome";
import { useShellPalette } from "../navigation/shellPalette";
import { MSymbol } from "../ui/MSymbol";
import { MatterSpace, useLayoutMargin } from "../ui/tokens";
import { HeaderDisc } from "./HeaderDisc";
import { HomeComposerStandIn } from "./HomeComposerStandIn";
import { HomeGreeting } from "./HomeGreeting";
import { homeComposerLift, homeComposerRestBottom } from "./homeLayout";
import { MenuMorphGlyph } from "./MenuMorphGlyph";

const COMPOSER_MAX_WIDTH = 640;
/** The greeting keeps this much room from the header and the composer, or fades away. */
const GREETING_CLEARANCE = 16;
/** Returning from a section, the composer rises this far into place as the nav sinks. */
const ENTER_RISE = 24;

/** A connected machine to start chats on, else any saved one. */
function useHomeEnvironmentId(): string | null {
  const environments = useWorkspaceEnvironments();
  const connected = environments.find((environment) => environment.connectionState === "connected");
  return (connected ?? environments[0])?.environmentId ?? null;
}

/**
 * Sleeve's Home: the greeting and a composer that starts a new chat, with no nav. On a phone the
 * shell's page slides aside to show the drawer beneath it; at regular width the drawer is the
 * shell's sidebar.
 */
export function HomeScreen() {
  const gt = useGT();
  const palette = useShellPalette();
  const chrome = useShellChrome();
  const insets = useSafeAreaInsets();
  const root = useMatterRootNavigation();
  const environmentId = useHomeEnvironmentId();
  const keyboard = useReanimatedKeyboardAnimation();
  const reducedMotion = useReducedMotion();
  const enter = chrome.homeEnter;
  const margin = useLayoutMargin();
  const restBottom = homeComposerRestBottom(insets.bottom);
  const headerBottom = insets.top + MatterSpace.hit;
  // The composer grows with text size and with what's typed; the greeting keeps above it.
  const [composerHeight, setComposerHeight] = useState(0);
  const region = useSharedValue(0);
  const block = useSharedValue(0);

  const composerStyle = useAnimatedStyle(() => ({
    opacity: enter.get(),
    transform: [
      {
        translateY:
          -homeComposerLift(-keyboard.height.get(), restBottom) +
          (reducedMotion ? 0 : (1 - enter.get()) * ENTER_RISE),
      },
    ],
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

  const motion = chrome.drawer;
  return (
    <View style={[styles.fill, { backgroundColor: palette.ground }]}>
      <Pressable accessible={false} style={StyleSheet.absoluteFill} onPress={Keyboard.dismiss} />
      <Animated.View
        pointerEvents="none"
        style={[
          styles.greeting,
          { top: headerBottom, bottom: restBottom + composerHeight },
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
            paddingLeft: insets.left + margin,
            paddingRight: insets.right + margin,
          },
        ]}
      >
        {motion ? (
          <HeaderDisc
            label={motion.revealed ? gt("Close menu") : gt("Menu")}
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
            paddingLeft: insets.left + margin,
            paddingRight: insets.right + margin,
          },
          composerStyle,
        ]}
      >
        <View
          style={styles.composer}
          onLayout={(event) => setComposerHeight(Math.round(event.nativeEvent.layout.height))}
        >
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
