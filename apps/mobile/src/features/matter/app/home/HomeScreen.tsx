import type { NativeStackNavigationOptions } from "@react-navigation/native-stack";
import { EnvironmentId } from "@t3tools/contracts";
import { useGT } from "gt-react-native";
import { createContext, use, useEffect, useEffectEvent, useState } from "react";
import { Platform, Pressable, StyleSheet, View } from "react-native";
import {
  KeyboardController,
  KeyboardStickyView,
  useReanimatedKeyboardAnimation,
} from "react-native-keyboard-controller";
import Animated, { interpolate, useAnimatedStyle, useSharedValue } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { useComposerBottomInset } from "../../../../components/ComposerSurface";
import { createV5StackNavigator } from "../../../../native/createV5StackNavigator";
import { useQuietThreadShell } from "../../../../state/entities";
import { useWorkspaceEnvironments } from "../../../../state/workspace";
import { primeComposerHeight } from "../chat/ChatComposerDock";
import { PageChat } from "../chat/ChatScreen";
import { PageChatBarContext, useOpeningChatBar } from "../chat/chatHeader";
import { MatterChatComposer, type ComposerThreadRef } from "../composer/MatterChatComposer";
import { chatKey } from "../navigation/chatPlacement";
import { useMatterRootNavigation, type ChatParams } from "../navigation/matterRoutes";
import { pageOptions } from "../navigation/matterScreenOptions";
import { useOpenChat } from "../navigation/useOpenChat";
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
/** How long Home waits for a connected machine to create a chat it started before opening it. */
const CREATE_WAIT_MS = 1000;
/** The composer's height when Home last laid out, so Home coming back centres its greeting at once. */
let lastComposerHeight = 0;

/** A connected machine to start chats on, else any saved one. */
function useHomeEnvironmentId(): EnvironmentId | null {
  const environments = useWorkspaceEnvironments();
  const connected = environments.find((environment) => environment.connectionState === "connected");
  const id = (connected ?? environments[0])?.environmentId;
  return id === undefined ? null : EnvironmentId.make(id);
}

const HomeStack = createV5StackNavigator<{ Home: undefined }>();
/** The window's top inset. Inside Home's screen the inset also counts the bar the greeting sits under. */
const WindowTopInset = createContext(0);

/**
 * Home's bar stays shown, empty and clear under the greeting: UIKit always animates a hidden bar
 * back in, so a chat opening here would draw its bar sliding down from above the screen.
 */
const HOME_BAR = {
  ...pageOptions("", false),
  headerBackVisible: false,
  headerTransparent: true,
  unstable_headerSubtitle: undefined,
  unstable_headerLeftItems: () => [],
  unstable_headerRightItems: () => [],
};

/** Each chat's bar as it last drew it, newest last: a chat opened again shows its menus at once. */
const chatBars = new Map<string, NativeStackNavigationOptions>();
const CHAT_BARS_KEPT = 24;

function rememberChatBar(key: string, options: NativeStackNavigationOptions) {
  chatBars.delete(key);
  chatBars.set(key, options);
  const oldest = chatBars.keys().next().value;
  if (chatBars.size > CHAT_BARS_KEPT && oldest !== undefined) chatBars.delete(oldest);
}

/**
 * Home's place in the shell: one native screen, so a chat opened here keeps its native bar.
 */
export function HomeScreen() {
  const chrome = useShellChrome();
  const insets = useSafeAreaInsets();
  const margin = useLayoutMargin();
  const shown = chatKey(chrome.chat);
  // The bar changes in the commit that changes the page. A chat's own bar comes a commit after
  // it mounts; until then, the one it last drew, or one from the thread's shell.
  const [chatBar, setChatBar] = useState<{
    readonly key: string;
    readonly options: NativeStackNavigationOptions;
  } | null>(null);
  if (chatBar !== null && chatBar.key !== shown) setChatBar(null);
  const opening = useOpeningChatBar(chrome.chat, chrome.drawer !== null);
  const bar =
    shown === null || opening === null
      ? HOME_BAR
      : chatBar?.key === shown
        ? chatBar.options
        : (chatBars.get(shown) ?? opening);
  const setPageBar = (chat: ChatParams, options: NativeStackNavigationOptions) => {
    const key = chatKey(chat);
    if (key === null) return;
    rememberChatBar(key, options);
    setChatBar({ key, options });
  };
  return (
    <View style={styles.fill}>
      <WindowTopInset value={insets.top}>
        <PageChatBarContext value={setPageBar}>
          <HomeStack.Navigator>
            <HomeStack.Screen name="Home" component={HomeContent} options={bar} />
          </HomeStack.Navigator>
        </PageChatBarContext>
      </WindowTopInset>
      {chrome.chat === null ? (
        <GreetingDiscs />
      ) : chrome.drawer ? (
        // Over the room the chat's bar keeps for it (`useChatHeader`), as a section's disc is.
        <View style={[styles.menu, { top: insets.top, left: insets.left + margin }]}>
          <MenuDisc drawer={chrome.drawer} shown={chrome.section === "HomeTab"} />
        </View>
      ) : null}
    </View>
  );
}

/** The greeting's discs, over the bar: an RN view inside the bar doesn't keep a tap from it. */
function GreetingDiscs() {
  const gt = useGT();
  const palette = useShellPalette();
  const chrome = useShellChrome();
  const insets = useSafeAreaInsets();
  const root = useMatterRootNavigation();
  const margin = useLayoutMargin();
  return (
    <View
      pointerEvents="box-none"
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
      <HeaderDisc label={gt`Voice Mode`} onPress={() => root.navigate("MatterVoiceMode")}>
        <MSymbol name="waveform" size={18} weight="medium" tintColor={palette.ink} />
      </HeaderDisc>
    </View>
  );
}

/**
 * Sleeve's Home: the greeting and the composer that starts a new chat, or the chat open in its
 * place. Under the Sidebar navigation the page slides aside to show the drawer beneath it, chat
 * and all; under the Tab Bar the composer rests on the nav and chats push over it. At regular
 * width the drawer is the sidebar beside it.
 */
function HomeContent() {
  const chrome = useShellChrome();
  if (chrome.chat) return <PageChat key={chatKey(chrome.chat)} chat={chrome.chat} />;
  return <HomePage />;
}

function HomePage() {
  const palette = useShellPalette();
  const chrome = useShellChrome();
  const insets = useSafeAreaInsets();
  const openChat = useOpenChat();
  const [starting, setStarting] = useState<ComposerThreadRef | null>(null);
  const environmentId = useHomeEnvironmentId();
  const keyboard = useReanimatedKeyboardAnimation();
  const composerInset = useComposerBottomInset();
  const restPadding = Math.max(12, composerInset - CARD_TUCK);
  const tabsLift = chrome.tabs ? homeComposerTabsLift(chrome.nav.reserved, restPadding) : 0;
  const headerBottom = use(WindowTopInset) + MatterSpace.hit;
  // The composer grows with text size and with what's typed; the greeting keeps above it.
  const [composerHeight, setComposerHeight] = useState(() => lastComposerHeight);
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

  return (
    <View style={[styles.fill, { backgroundColor: palette.ground }]}>
      {/* KeyboardController's dismiss reaches the composer's native editor; RN's doesn't. */}
      <Pressable
        accessible={false}
        style={StyleSheet.absoluteFill}
        onPress={() => void KeyboardController.dismiss()}
      />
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
            onLayout={(event) => {
              primeComposerHeight(event.nativeEvent.layout.height);
              lastComposerHeight = Math.round(event.nativeEvent.layout.height);
              setComposerHeight(lastComposerHeight);
            }}
          >
            <MatterChatComposer
              environmentId={environmentId}
              readOnly={false}
              hidden={false}
              onSendStart={() => {}}
              onSent={(closingKeyboard, thread) => {
                // The emptied composer mounts first: UIKit animates frames set during the
                // keyboard's hide, which slid the mic across the row.
                if (closingKeyboard) requestAnimationFrame(() => void KeyboardController.dismiss());
                setStarting(thread);
              }}
            />
          </View>
        </Animated.View>
      </KeyboardStickyView>
      {starting === null ? null : (
        <OpenWhenCreated
          key={chatKey(starting)}
          thread={starting}
          onOpen={(thread) => {
            setStarting(null);
            openChat(thread);
          }}
        />
      )}
    </View>
  );
}

/**
 * Opens a chat Home just started once its machine has created it, so the chat draws whole (its
 * bar, composer and message) instead of filling in piece by piece after Home is gone. An offline
 * machine creates it later: that chat opens at once, its message waiting in it.
 */
function OpenWhenCreated(props: {
  readonly thread: ComposerThreadRef;
  readonly onOpen: (thread: ComposerThreadRef) => void;
}) {
  const created = useQuietThreadShell(props.thread) !== null;
  const connected = useWorkspaceEnvironments().some(
    (environment) =>
      environment.environmentId === props.thread.environmentId &&
      environment.connectionState === "connected",
  );
  const open = useEffectEvent(() => props.onOpen(props.thread));
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- waits on the machine's copy of the new thread, with a timer in case it never comes
  useEffect(() => {
    if (created || !connected) {
      open();
      return;
    }
    const timer = setTimeout(open, CREATE_WAIT_MS);
    return () => clearTimeout(timer);
  }, [created, connected]);
  return null;
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  menu: { position: "absolute" },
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
