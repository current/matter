import { EnvironmentId } from "@t3tools/contracts";
import { useGT } from "gt-react-native";
import { useState } from "react";
import { Platform, Pressable, StyleSheet, View } from "react-native";
import {
  KeyboardController,
  KeyboardStickyView,
  useReanimatedKeyboardAnimation,
} from "react-native-keyboard-controller";
import Animated, { interpolate, useAnimatedStyle, useSharedValue } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { useComposerBottomInset } from "../../../../components/ComposerSurface";
import { useWorkspaceEnvironments } from "../../../../state/workspace";
import { ChatView } from "../chat/ChatScreen";
import { MatterChatComposer, type ComposerThreadRef } from "../composer/MatterChatComposer";
import { useMatterRootNavigation } from "../navigation/matterRoutes";
import { useShellChrome } from "../navigation/shellChrome";
import { useShellPalette } from "../navigation/shellPalette";
import { MSymbol } from "../ui/MSymbol";
import { MatterSpace, useLayoutMargin } from "../ui/tokens";
import { HeaderDisc } from "./HeaderDisc";
import { HomeGreeting } from "./HomeGreeting";
import { homeComposerRise, homeComposerTabsLift } from "./homeLayout";
import { MenuDisc } from "./MenuDisc";

const COMPOSER_MAX_WIDTH = 640;
/** The greeting keeps this much room from the header and the composer, or fades away. */
const GREETING_CLEARANCE = 16;
// ComposerCard's gap under the card without the keyboard: its HOME_INDICATOR_TUCK on an iPhone.
const CARD_TUCK = Platform.OS === "ios" && !Platform.isPad ? 9 : 0;

/** A connected machine to start chats on, else any saved one. */
function useHomeEnvironmentId(): EnvironmentId | null {
  const environments = useWorkspaceEnvironments();
  const connected = environments.find((environment) => environment.connectionState === "connected");
  const id = (connected ?? environments[0])?.environmentId;
  return id === undefined ? null : EnvironmentId.make(id);
}

/**
 * Sleeve's Home: the greeting and the composer that starts a new chat. Under the Sidebar
 * navigation the page slides aside to show the drawer beneath it; under the Tab Bar the composer
 * rests on the nav. At regular width the drawer is the sidebar, and a chat opens here.
 */
export function HomeScreen() {
  const chrome = useShellChrome();
  if (chrome.sidebar && chrome.chat) {
    return (
      <ChatView key={`${chrome.chat.environmentId}/${chrome.chat.threadId}`} chat={chrome.chat} />
    );
  }
  return <HomePage />;
}

function HomePage() {
  const gt = useGT();
  const palette = useShellPalette();
  const chrome = useShellChrome();
  const insets = useSafeAreaInsets();
  const root = useMatterRootNavigation();
  const environmentId = useHomeEnvironmentId();
  const keyboard = useReanimatedKeyboardAnimation();
  const margin = useLayoutMargin();
  const composerInset = useComposerBottomInset();
  const restPadding = Math.max(12, composerInset - CARD_TUCK);
  const tabsLift = chrome.tabs ? homeComposerTabsLift(chrome.nav.reserved, restPadding) : 0;
  const headerBottom = insets.top + MatterSpace.hit;
  // The composer grows with text size and with what's typed; the greeting keeps above it.
  const [composerHeight, setComposerHeight] = useState(0);
  const region = useSharedValue(0);
  const block = useSharedValue(0);

  // On the nav with the keyboard down, then on the keyboard as the nav sinks under it.
  const tabsStyle = useAnimatedStyle(() => ({
    transform: [{ translateY: -tabsLift * (1 - keyboard.progress.get()) }],
  }));
  // The greeting stays centred in the room the keyboard leaves, and fades if it no longer fits.
  const greetingStyle = useAnimatedStyle(() => {
    const rise = homeComposerRise(
      -keyboard.height.get(),
      keyboard.progress.get(),
      restPadding,
      tabsLift,
    );
    const fits = block.get() + GREETING_CLEARANCE * 2 <= region.get() - rise;
    return {
      opacity: fits ? 1 : interpolate(rise, [0, 80], [1, 0], "clamp"),
      transform: [{ translateY: -rise / 2 }],
    };
  });

  const openChat = (chat: ComposerThreadRef) => {
    if (chrome.openChat) chrome.openChat(chat);
    else root.navigate("Chat", { environmentId: chat.environmentId, threadId: chat.threadId });
  };

  return (
    <View style={[styles.fill, { backgroundColor: palette.ground }]}>
      {/* KeyboardController's dismiss reaches the composer's native editor; RN's doesn't. */}
      <Pressable
        accessible={false}
        style={StyleSheet.absoluteFill}
        onPress={() => void KeyboardController.dismiss()}
      />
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
        {chrome.drawer ? (
          <MenuDisc drawer={chrome.drawer} shown={chrome.section === "HomeTab"} />
        ) : (
          <View />
        )}
        <HeaderDisc label={gt("Voice Mode")} onPress={() => root.navigate("MatterVoiceMode")}>
          <MSymbol name="waveform" size={18} weight="medium" tintColor={palette.ink} />
        </HeaderDisc>
      </View>
      <Animated.View
        pointerEvents="none"
        style={[
          styles.greeting,
          { top: headerBottom, bottom: composerHeight + tabsLift },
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
      <KeyboardStickyView
        pointerEvents="box-none"
        style={StyleSheet.absoluteFill}
        offset={{ closed: 0, opened: composerInset }}
      >
        <Animated.View
          pointerEvents="box-none"
          style={[
            styles.composerDock,
            { paddingLeft: insets.left, paddingRight: insets.right },
            tabsStyle,
          ]}
        >
          <View
            style={styles.composer}
            onLayout={(event) => setComposerHeight(Math.round(event.nativeEvent.layout.height))}
          >
            <MatterChatComposer
              environmentId={environmentId}
              readOnly={false}
              hidden={false}
              onSendStart={() => {}}
              onSent={(closingKeyboard, thread) => {
                if (closingKeyboard) void KeyboardController.dismiss();
                openChat(thread);
              }}
            />
          </View>
        </Animated.View>
      </KeyboardStickyView>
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
  composerDock: { position: "absolute", left: 0, right: 0, bottom: 0, alignItems: "center" },
  composer: { width: "100%", maxWidth: COMPOSER_MAX_WIDTH },
});
