import type { NativeStackNavigationOptions } from "@react-navigation/native-stack";
import { EnvironmentId, ThreadId } from "@t3tools/contracts";
import {
  createContext,
  use,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useState,
  type ReactNode,
} from "react";
import { Platform, Pressable, StyleSheet, View } from "react-native";
import {
  KeyboardController,
  KeyboardStickyView,
  useReanimatedKeyboardAnimation,
} from "react-native-keyboard-controller";
import Animated, {
  Easing,
  interpolate,
  LayoutAnimationConfig,
  runOnJS,
  runOnUI,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withTiming,
} from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { useComposerBottomInset } from "../../../../components/ComposerSurface";
import { scopedThreadKey } from "../../../../lib/scopedEntities";
import { createV5StackNavigator } from "../../../../native/createV5StackNavigator";
import { useQuietThreadShell } from "../../../../state/entities";
import { useWorkspaceEnvironments } from "../../../../state/workspace";
import { primeComposerHeight } from "../chat/ChatComposerDock";
import { afterCommitMount } from "../chat/ChatMotionHeight";
import { PageChat } from "../chat/ChatScreen";
import { PageChatBarContext, useOpeningChatBar } from "../chat/chatHeader";
import { afterChatPageDrawn, chatOpeningKey } from "../chat/chatOpening";
import { afterComposerFocusHandoff, handOffComposerFocus } from "../composer/composerFocusHandoff";
import { MatterChatComposer, type ComposerThreadRef } from "../composer/MatterChatComposer";
import { chatKey } from "../navigation/chatPlacement";
import type { ChatParams } from "../navigation/matterRoutes";
import { pageOptions } from "../navigation/matterScreenOptions";
import { useOpenChat } from "../navigation/useOpenChat";
import { useShellChrome } from "../navigation/shellChrome";
import { useShellPalette } from "../navigation/shellPalette";
import { withSteadyClock } from "../ui/steadyClock";
import { MatterSpace, useLayoutMargin } from "../ui/tokens";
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
/**
 * Home fades out over a chat opening in its place once the chat has drawn and its field has the
 * keyboard, or after this long: a chat opening cold can take most of a second to mount.
 */
const HOME_LEAVE_LIMIT_MS = 1500;
const HOME_FADE_MS = 220;
/** The chat's bar changes as the fade starts, so the page starts changing at once too. */
const HOME_FADE_EASING = Easing.out(Easing.quad);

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
 * Home leaving for a chat opening in its place: over the chat until the chat's first page has
 * drawn, then fading out, so the page never cuts from one to the other. The bar stays Home's
 * until the fade starts, so the chat's title comes with its page.
 */
interface HomeLeave {
  readonly key: string;
  readonly fading: boolean;
}
const HomeLeaveContext = createContext<{
  readonly leave: HomeLeave | null;
  readonly fade: () => void;
  readonly left: () => void;
}>({ leave: null, fade: () => {}, left: () => {} });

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
  const [leave, setLeave] = useState<HomeLeave | null>(null);
  const [lastShown, setLastShown] = useState(shown);
  if (lastShown !== shown) {
    setLastShown(shown);
    setLeave(lastShown === null && shown !== null ? { key: shown, fading: false } : null);
  }
  const opening = useOpeningChatBar(chrome.chat, chrome.drawer !== null);
  const bar =
    shown === null || opening === null || (leave !== null && !leave.fading)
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
          <HomeLeaveContext
            value={{
              leave,
              fade: () => setLeave((current) => current && { ...current, fading: true }),
              left: () => setLeave(null),
            }}
          >
            <HomeStack.Navigator>
              <HomeStack.Screen name="Home" component={HomeContent} options={bar} />
            </HomeStack.Navigator>
          </HomeLeaveContext>
        </PageChatBarContext>
      </WindowTopInset>
      {chrome.drawer ? (
        // Over the bar, as a section's disc is: an RN view inside the bar doesn't keep a tap from
        // it. A chat's bar keeps room for it (`useChatHeader`).
        <View style={[styles.menu, { top: insets.top, left: insets.left + margin }]}>
          <MenuDisc drawer={chrome.drawer} shown={chrome.section === "HomeTab"} />
        </View>
      ) : null}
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
  const key = chatKey(chrome.chat);
  const home = use(HomeLeaveContext);
  const leaving = home.leave !== null && home.leave.key === key ? home.leave : null;
  return (
    <>
      {chrome.chat ? <PageChat key={key} chat={chrome.chat} /> : null}
      {chrome.chat === null || leaving !== null ? (
        <HomeLayer
          leaving={leaving === null ? null : chrome.chat}
          fading={leaving?.fading ?? false}
          onFade={home.fade}
          onLeft={home.left}
        >
          <HomePage />
        </HomeLayer>
      ) : null}
    </>
  );
}

/**
 * Home over the chat taking its place, fading out once the chat has drawn and its field has the
 * keyboard.
 */
function HomeLayer(props: {
  readonly leaving: ChatParams | null;
  readonly fading: boolean;
  readonly onFade: () => void;
  readonly onLeft: () => void;
  readonly children: ReactNode;
}) {
  const reduced = useReducedMotion();
  const opacity = useSharedValue(1);
  const drawerOffset = useShellChrome().drawer?.offset ?? null;
  const { leaving } = props;
  const environmentId = leaving?.environmentId ?? null;
  const threadId = leaving?.threadId ?? null;
  const fade = useEffectEvent(() => props.onFade());
  const left = useEffectEvent(() => props.onLeft());
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- waits on the chat's first native draw and keyboard handoff, then fades on the UI thread
  useLayoutEffect(() => {
    if (environmentId === null || threadId === null) {
      opacity.set(1);
      return;
    }
    // Home's field holds the keyboard until the chat's has mounted to take it.
    let started = false;
    let cancelDrawn = () => {};
    let cancelFocus = () => {};
    const cancel = () => {
      started = true;
      cancelDrawn();
      cancelFocus();
      clearTimeout(limit);
    };
    const start = () => {
      if (started) return;
      cancel();
      // Under the open drawer the page swaps as its slide starts, as a drawer's page does: a fade
      // would show both pages over the sliding strip.
      if (reduced || (drawerOffset !== null && drawerOffset.get() > 0.5)) {
        opacity.set(0);
        return left();
      }
      // The chat's bar goes up first, while Home still covers the page: its items take the UI
      // thread a few frames to mount, which would hold a fade already under way and then cut it.
      fade();
    };
    const limit = setTimeout(start, HOME_LEAVE_LIMIT_MS);
    cancelDrawn = afterChatPageDrawn(
      chatOpeningKey(environmentId, threadId),
      () => {
        cancelFocus = afterComposerFocusHandoff(
          scopedThreadKey(EnvironmentId.make(environmentId), ThreadId.make(threadId)),
          start,
        );
      },
      HOME_LEAVE_LIMIT_MS,
    );
    return cancel;
  }, [environmentId, threadId, reduced, opacity, drawerOffset]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- starts the fade on the UI thread once the commit that put up the chat's bar has mounted
  useLayoutEffect(() => {
    if (!props.fading) return;
    afterCommitMount(() =>
      runOnUI(() => {
        "worklet";
        requestAnimationFrame(() => {
          opacity.set(
            withSteadyClock(
              withTiming(0, { duration: HOME_FADE_MS, easing: HOME_FADE_EASING }, (finished) => {
                if (finished) runOnJS(left)();
              }),
            ),
          );
        });
      })(),
    );
  }, [props.fading, opacity]);
  const style = useAnimatedStyle(() => ({ opacity: opacity.get() }));
  return (
    // Home goes at once when it has left: a control's own exit morph would keep its ancestors, the
    // composer's circle among them, drawn over the chat until the morph ends.
    <LayoutAnimationConfig skipExiting>
      <Animated.View
        // Home keeps its touches until it fades: "none" turns off interaction under it, which
        // resigns its field before the chat's can take the keyboard.
        pointerEvents={props.fading ? "none" : "auto"}
        style={[StyleSheet.absoluteFill, style]}
      >
        {props.children}
      </Animated.View>
    </LayoutAnimationConfig>
  );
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
              onSent={setStarting}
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
            if (KeyboardController.isVisible()) {
              handOffComposerFocus(scopedThreadKey(thread.environmentId, thread.threadId));
            }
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
  greeting: { position: "absolute", left: 0, right: 0, justifyContent: "center" },
  composerDock: { position: "absolute", left: 0, right: 0, bottom: 0, alignItems: "center" },
  composer: { width: "100%", maxWidth: COMPOSER_MAX_WIDTH },
});
