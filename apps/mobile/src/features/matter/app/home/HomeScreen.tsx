import type { NativeStackNavigationOptions } from "@react-navigation/native-stack";
import { asideSessionIdOfThread } from "@t3tools/client-runtime/matter/aside";
import {
  EnvironmentId,
  isMatterBotTopicThreadId,
  MATTER_ROOM_THREAD_PREFIX,
  matterBotMainThreadId,
  ThreadId,
} from "@t3tools/contracts";
import {
  createContext,
  use,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { useGT } from "gt-react-native";
import { Pressable, StyleSheet, useWindowDimensions, View } from "react-native";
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
  type SharedValue,
} from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { MATTER_REDUCED_TIMING } from "../ui/motion";
import { GlassOpaqueContext } from "../ui/GlassSurface";
import { scopedThreadKey } from "../../../../lib/scopedEntities";
import { useWorkspaceEnvironments } from "../../../../state/workspace";
import { BotChatInvite } from "../bots/BotChatInvite";
import { BotTitleHeightContext } from "../chat/ChatHeaderEdge";
import { useDuoStageFor } from "../chat/bot/duoStage";
import { useChatGround } from "../chat/chatColors";
import { primeComposerHeight } from "../chat/ChatComposerDock";
import { afterCommitMount } from "../chat/ChatMotionHeight";
import { PageChat } from "../chat/ChatScreen";
import { PageChatBarContext, useOpeningChatBar, type CompactChatBar } from "../chat/chatHeader";
import { afterChatPageDrawn, chatOpeningKey } from "../chat/chatOpening";
import { composerKeyboardOffset, useComposerRestPadding } from "../composer/ComposerCard";
import { LiveCallLane } from "../phone/LiveCallLane";
import {
  afterComposerFocusHandoff,
  clearComposerFocusHandoff,
  handOffComposerFocus,
} from "../composer/composerFocusHandoff";
import { readNewTaskFlowState } from "../../../threads/new-task-flow-state";
import { MATTER_HOME_DRAFT_FLOW_KEY, moveTypedAfterSend } from "../composer/carriedDrafts";
import { holdKeyboard } from "../composer/keyboardHold";
import { makeOneRowBox, oneRowDown, oneRowRoom } from "../composer/oneRowBox";
import { MatterChatComposer, type ComposerThreadRef } from "../composer/MatterChatComposer";
import { createCardStackNavigator } from "../navigation/createCardStackNavigator";
import { chatKey } from "../navigation/chatPlacement";
import { useLastChat } from "../navigation/lastChatStore";
import type { ChatParams } from "../navigation/matterRoutes";
import { pageOptions } from "../navigation/matterScreenOptions";
import { useOpenChat } from "../navigation/useOpenChat";
import {
  PageContentWidthContext,
  PageSlideContext,
  useShellChrome,
} from "../navigation/shellChrome";
import { DUO_LANDSCAPE_DISCS, tabletopPadOverKeyboard } from "../navigation/shellLayout";
import { TabletopDeck, useTabletopPad } from "../navigation/TabletopDeck";
import {
  usePageBarCapacity,
  useTabletopDeck,
  useShellLayout,
  usePageWidthPick,
} from "../navigation/useShellLayout";
import { withSteadyClock } from "../ui/steadyClock";
import { MatterSpace, useChatColumn, useBarReach, useLayoutMargin } from "../ui/tokens";
import { HomeGreeting } from "./HomeGreeting";
import { homeComposerRise, homeComposerTabsLift } from "./homeLayout";
import { BOT_BAR_EDGE_FADE, BOT_BAR_RESERVED } from "../botmode/botModeLayout";
import { MMeasured } from "../ui/MMeasured";
import { MSymbol } from "../ui/MSymbol";
import { HeaderDisc } from "./HeaderDisc";
import { MenuDisc } from "./MenuDisc";
import { ZenChatPage } from "../zen/ZenPage";
import { ZenLanding } from "./ZenLanding";
import {
  pageSlideLayout,
  usePageSlideDock,
  usePageSlideShift,
} from "../navigation/PageSlideLayout";

/** The greeting keeps this much room from the header and the composer, or fades away. */
const GREETING_CLEARANCE = 16;
/** The composer's height when Home last laid out, so Home coming back centres its greeting at once. */
let lastComposerHeight = 0;
/**
 * Home fades out over a chat opening in its place once the chat has drawn and its field has the
 * keyboard, or after this long: a chat opening cold can take most of a second to mount.
 */
const HOME_LEAVE_LIMIT_MS = 1500;
/** How long a launch keeps Home bare for the chat it reopens before offering Home itself. */
const LAUNCH_BARE_LIMIT_MS = 2500;
const HOME_FADE_MS = 220;
/** The greeting goes as Home starts leaving, before the chat's rows show through it. */
const GREETING_LEAVE_MS = 150;
/** The chat's bar changes as the fade starts, so the page starts changing at once too. */
const HOME_FADE_EASING = Easing.out(Easing.quad);

/** A connected machine to start chats on, else any saved one. */
function useHomeEnvironmentId(): EnvironmentId | null {
  const environments = useWorkspaceEnvironments();
  const connected = environments.find((environment) => environment.connectionState === "connected");
  const id = (connected ?? environments[0])?.environmentId;
  return id === undefined ? null : EnvironmentId.make(id);
}

const HomeStack = createCardStackNavigator<{ Home: undefined }>();
/** Where the bar starts (the shell's `barTop`): inside Home's screen the inset also counts the bar. */
const WindowTopInset = createContext(0);

/**
 * Home leaving for a chat opening in its place: over the chat until the chat's first page has
 * drawn, then fading out, so the page never cuts from one to the other. The bar stays Home's
 * until the fade starts, so the chat's title comes with its page.
 */
interface HomeLeave {
  readonly key: string;
  readonly fading: boolean;
  /** Over the chat a launch reopens, Home is only that chat's ground. */
  readonly bare: boolean;
}
/** The greeting's share of Home's opacity while Home leaves for a chat. */
const HomeGreetingShown = createContext<SharedValue<number> | null>(null);
const HomeLeaveContext = createContext<{
  readonly leave: HomeLeave | null;
  /** The ground to draw in place of Home's page while a launch reopens a chat. */
  readonly bare: string | null;
  readonly fade: () => void;
  readonly left: () => void;
}>({ leave: null, bare: null, fade: () => {}, left: () => {} });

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
interface ChatBar {
  readonly key: string;
  readonly options: NativeStackNavigationOptions;
  readonly compact: CompactChatBar | null;
}
const chatBars = new Map<string, ChatBar>();
const CHAT_BARS_KEPT = 24;

function rememberChatBar(bar: ChatBar) {
  const { key } = bar;
  chatBars.delete(key);
  chatBars.set(key, bar);
  const oldest = chatBars.keys().next().value;
  if (chatBars.size > CHAT_BARS_KEPT && oldest !== undefined) chatBars.delete(oldest);
}

/** By id alone: a launch knows it before the bots or the thread's shell have loaded. */
const isBotChat = (threadId: string | undefined) =>
  threadId !== undefined &&
  (threadId.startsWith(matterBotMainThreadId("")) || isMatterBotTopicThreadId(threadId));

/**
 * The chat this launch is about to reopen in Home's place (null inside while its record is read),
 * or null once Home stands for itself: a greeting and composer shown first would only be swapped.
 */
function useLaunchChat(): { readonly chat: ChatParams | null } | null {
  const last = useLastChat();
  const inPage = useShellChrome().openChat !== null;
  const [late, setLate] = useState(false);
  const chat = last.settled ? last.reopening : last.value;
  const launching = inPage && !late && (chat !== null || !last.loaded);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- ends the bare page on a timer, so a slow machine still leaves Home to type on
  useEffect(() => {
    if (!launching) return;
    const timer = setTimeout(() => setLate(true), LAUNCH_BARE_LIMIT_MS);
    return () => clearTimeout(timer);
  }, [launching]);
  return launching ? { chat } : null;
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
  const [chatBar, setChatBar] = useState<ChatBar | null>(null);
  if (chatBar !== null && chatBar.key !== shown) setChatBar(null);
  const [leave, setLeave] = useState<HomeLeave | null>(null);
  const [lastShown, setLastShown] = useState(shown);
  const launch = useLaunchChat();
  if (lastShown !== shown) {
    setLastShown(shown);
    setLeave(
      lastShown === null && shown !== null
        ? { key: shown, fading: false, bare: launch !== null }
        : null,
    );
  }
  // The vertical bar carries the toggle as a bar item, and a pinned sidebar its own toggle. In
  // tabletop the page's deck carries it, under the crease.
  const disc =
    useTabletopDeck() > 0 || asideSessionIdOfThread(chrome.chat?.threadId) !== null
      ? null
      : chrome.menuDisc;
  const capacity = usePageBarCapacity();
  const opening = useOpeningChatBar(chrome.chat, disc !== null, capacity);
  // The screen reaches under the Duo's vertical bar, where only its own ground shows.
  const homeGround = useChatGround().hex;
  const bareGround = useChatGround(
    useDuoStageFor(isBotChat((chrome.chat ?? launch?.chat)?.threadId)),
  ).hex;
  const bare = (shown === null ? launch !== null : leave?.bare === true) ? bareGround : null;
  const ground = bare ?? homeGround;
  // Choose the items in the same commit as the width. Waiting for the chat's layout effect
  // would rebuild the native bar a second time on the first moving frames.
  const current = shown === null ? null : chatBar?.key === shown ? chatBar : chatBars.get(shown);
  const compact = current?.compact;
  const bar: NativeStackNavigationOptions =
    shown === null || opening === null || (leave !== null && !leave.fading)
      ? { ...HOME_BAR, contentStyle: { backgroundColor: ground } }
      : !current
        ? { ...opening, contentStyle: { backgroundColor: ground } }
        : compact && compact.count > capacity
          ? { ...current.options, unstable_headerRightItems: () => compact.items }
          : current.options;
  // The native title centres on the navigation controller. The capsule tracks the visible pane.
  const layout = useShellLayout();
  const title =
    chrome.sidebarFold && typeof bar.headerTitle === "function" ? bar.headerTitle : null;
  // The strip under the rail takes the ground of the bot's chat beside it.
  const stage = useDuoStageFor(
    title !== null && chrome.chat?.threadId.startsWith(MATTER_ROOM_THREAD_PREFIX) === false,
  );
  const stageGround = useChatGround(stage).hex;
  const slide = use(PageSlideContext);
  const edge = slide?.contentEdge;
  const visible = slide?.visible;
  const windowWidth = useWindowDimensions().width;
  // Upright the clock, Island and More occupy the trailing end even on the narrow page.
  const reserve = layout.statusBand ? 204 : 0;
  const pageWidth = usePageWidthPick((width) => (reserve ? width : 0));
  const [titleHeight, setTitleHeight] = useState<number | null>(null);
  const titleWidth = Math.min(320, windowWidth - chrome.sidebarWidth - reserve - 2 * margin);
  const titleStyle = useAnimatedStyle(() => {
    if (!reserve) return { transform: [{ translateX: (edge?.get() ?? 0) / 2 }] };
    const width = visible?.get() ?? pageWidth;
    const centre = Math.min(width / 2, width - reserve - titleWidth / 2);
    return { transform: [{ translateX: centre - windowWidth / 2 }] };
  });
  const setPageBar = (
    chat: ChatParams,
    options: NativeStackNavigationOptions,
    compact: CompactChatBar | null = null,
  ) => {
    const key = chatKey(chat);
    if (key === null) return;
    const next = { key, options, compact };
    rememberChatBar(next);
    setChatBar(next);
  };
  return (
    <View style={styles.fill}>
      <WindowTopInset value={chrome.barTop}>
        <BotTitleHeightContext value={titleHeight}>
          <PageChatBarContext value={setPageBar}>
            <HomeLeaveContext
              value={{
                leave,
                bare,
                fade: () => setLeave((current) => current && { ...current, fading: true }),
                left: () => setLeave(null),
              }}
            >
              <HomeStack.Navigator screenLayout={pageSlideLayout}>
                <HomeStack.Screen
                  name="Home"
                  component={HomeContent}
                  options={
                    title
                      ? {
                          ...bar,
                          headerTitle: "",
                          title: "",
                          ...(stage ? { contentStyle: { backgroundColor: stageGround } } : {}),
                        }
                      : bar
                  }
                />
              </HomeStack.Navigator>
            </HomeLeaveContext>
          </PageChatBarContext>
        </BotTitleHeightContext>
      </WindowTopInset>
      {title ? (
        <Animated.View
          pointerEvents="box-none"
          style={[
            styles.menu,
            {
              top: edge ? DUO_LANDSCAPE_DISCS.top : chrome.barTop,
              left: 0,
              width: windowWidth - layout.railWidth,
              alignItems: "center",
            },
            titleStyle,
          ]}
        >
          <MMeasured
            onSize={(size) => setTitleHeight(Math.ceil(size.height))}
            style={{ maxWidth: titleWidth }}
          >
            {title({ children: bar.title ?? "" })}
          </MMeasured>
        </Animated.View>
      ) : null}
      {stage && chrome.chat ? (
        // Held against the rail while the page slides, as the bar's own items are.
        <View style={[styles.menu, styles.invite, { right: layout.railWidth }]}>
          <BotChatInvite chat={chrome.chat} />
        </View>
      ) : null}
      {disc ? (
        // Over the bar, as a section's disc is: an RN view inside the bar doesn't keep a tap from
        // it. A chat's bar keeps room for it (`useChatHeader`).
        <View style={[styles.menu, { top: chrome.barTop, left: insets.left + margin }]}>
          <MenuDisc drawer={disc} shown={chrome.section === "HomeTab"} />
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
      {chrome.chat ? (
        chrome.zen ? (
          <ZenChatPage key={key}>
            <PageChat chat={chrome.chat} />
          </ZenChatPage>
        ) : (
          <PageChat key={key} chat={chrome.chat} />
        )
      ) : null}
      {chrome.chat === null || leaving !== null ? (
        <HomeLayer
          leaving={leaving === null ? null : chrome.chat}
          fading={leaving?.fading ?? false}
          onFade={home.fade}
          onLeft={home.left}
        >
          {home.bare !== null ? (
            <View style={[styles.fill, { backgroundColor: home.bare }]} />
          ) : chrome.zen ? (
            <ZenLanding>
              <HomePage />
            </ZenLanding>
          ) : (
            <HomePage />
          )}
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
  const parentOpaque = use(GlassOpaqueContext);
  const opacity = useSharedValue(1);
  const greeting = useSharedValue(1);
  const chrome = useShellChrome();
  const drawerOffset = chrome.drawer?.offset ?? null;
  const { leaving } = props;
  // An upright pick mounts the chat wide under Home. Keep Home at its old width until the
  // rows replace it, even when the fold commits before the navigation action.
  const page = use(PageContentWidthContext);
  const pageSlide = use(PageSlideContext);
  const picking = page?.pickEdge != null;
  const leavingNow = leaving !== null && !picking;
  const picked = useRef(false);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- fades the greeting on the UI thread as Home starts leaving, on the steady clock so the chat mounting under it can't make it jump
  useLayoutEffect(() => {
    if (!leavingNow) greeting.set(1);
    else if (!reduced) {
      greeting.set(
        withSteadyClock(withTiming(0, { duration: GREETING_LEAVE_MS, easing: HOME_FADE_EASING })),
      );
    }
  }, [leavingNow, reduced, greeting]);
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
    const threadKey = scopedThreadKey(EnvironmentId.make(environmentId), ThreadId.make(threadId));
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
      if (!reduced && drawerOffset !== null && drawerOffset.get() > 0.5) {
        opacity.set(0);
        return left();
      }
      // The chat's bar goes up first, while Home still covers the page: its items take the UI
      // thread a few frames to mount, which would hold a fade already under way and then cut it.
      fade();
    };
    const limit = setTimeout(() => {
      // Drop any pending handoff if we gave up waiting so the keyboard never pops unexpectedly later.
      clearComposerFocusHandoff(threadKey);
      start();
    }, HOME_LEAVE_LIMIT_MS);
    cancelDrawn = afterChatPageDrawn(
      chatOpeningKey(environmentId, threadId),
      () => {
        cancelFocus = afterComposerFocusHandoff(threadKey, start);
      },
      HOME_LEAVE_LIMIT_MS,
      picking,
    );
    return () => {
      if (!started) clearComposerFocusHandoff(threadKey);
      cancel();
    };
  }, [environmentId, threadId, reduced, opacity, drawerOffset, picking]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- starts the fade on the UI thread once the commit that put up the chat's bar has mounted
  useLayoutEffect(() => {
    if (!props.fading) {
      picked.current = false;
      return;
    }
    if (picking) {
      picked.current = true;
      return;
    }
    if (picked.current && !reduced) return left();
    let active = true;
    afterCommitMount(() => {
      if (!active) return;
      runOnUI(() => {
        "worklet";
        requestAnimationFrame(() => {
          opacity.set(
            withSteadyClock(
              withTiming(
                0,
                reduced
                  ? MATTER_REDUCED_TIMING
                  : { duration: HOME_FADE_MS, easing: HOME_FADE_EASING },
                (finished) => {
                  if (finished) runOnJS(left)();
                },
              ),
            ),
          );
        });
      })();
    });
    return () => {
      active = false;
    };
  }, [props.fading, opacity, picking, reduced]);
  // Read the same edge as the page, so the greeting leaves on the first moving frame.
  const edge = picking ? page.pickEdge : null;
  const sidebarWidth = chrome.sidebarWidth;
  const style = useAnimatedStyle(() => ({
    opacity: !reduced && edge !== null && edge.get() < sidebarWidth - 0.5 ? 0 : opacity.get(),
  }));
  return (
    // Home goes at once when it has left: a control's own exit morph would keep its ancestors, the
    // composer's circle among them, drawn over the chat until the morph ends.
    <LayoutAnimationConfig skipExiting>
      <Animated.View
        // Home keeps its touches until it fades: "none" turns off interaction under it, which
        // resigns its field before the chat's can take the keyboard.
        pointerEvents={props.fading ? "none" : "auto"}
        style={[StyleSheet.absoluteFill, picking ? { width: page.narrowest } : null, style]}
      >
        <PageContentWidthContext value={picking ? null : page}>
          <PageSlideContext value={picking ? null : pageSlide}>
            <GlassOpaqueContext value={parentOpaque && !props.fading}>
              <HomeGreetingShown value={greeting}>{props.children}</HomeGreetingShown>
            </GlassOpaqueContext>
          </PageSlideContext>
        </PageContentWidthContext>
      </Animated.View>
    </LayoutAnimationConfig>
  );
}

function HomePage() {
  const gt = useGT();
  const ground = useChatGround().hex;
  const chrome = useShellChrome();
  const openChat = useOpenChat();
  const mountedRef = useRef(true);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- track mount lifetime so a late async send never navigates after Home leaves
  useEffect(
    () => () => {
      mountedRef.current = false;
    },
    [],
  );
  // The outbox already owns the message. Open the chat immediately while the host creates the thread.
  const openQueuedChat = (thread: ComposerThreadRef) => {
    if (!mountedRef.current) return;
    if (KeyboardController.isVisible()) {
      const threadKey = scopedThreadKey(thread.environmentId, thread.threadId);
      const homeKey = readNewTaskFlowState(MATTER_HOME_DRAFT_FLOW_KEY).draftKey;
      handOffComposerFocus(threadKey);
      const deliver = (typed: string) => moveTypedAfterSend(homeKey, typed, threadKey);
      if (!chrome.openChat) {
        return holdKeyboard({ threadKey, deliver, open: () => openChat(thread) });
      }
      afterComposerFocusHandoff(threadKey, () => deliver(""));
    }
    openChat(thread);
  };
  const environmentId = useHomeEnvironmentId();
  const keyboard = useReanimatedKeyboardAnimation();
  const restPadding = useComposerRestPadding();
  // The composer rests above whatever floats at the foot: the Tab Bar's nav or the Glass Bar.
  const tabsLift = chrome.tabs
    ? homeComposerTabsLift(chrome.nav.reserved, restPadding)
    : chrome.botMode && !chrome.sidebar
      ? homeComposerTabsLift(BOT_BAR_RESERVED - BOT_BAR_EDGE_FADE, restPadding)
      : 0;
  const headerBottom = use(WindowTopInset) + MatterSpace.hit;
  // The composer grows with text size and with what's typed; the greeting keeps above it.
  const [composerHeight, setComposerHeight] = useState(() => lastComposerHeight);
  // In the Duo's tabletop pose the greeting keeps above the crease, and the composer rises on the
  // lower half without moving it.
  const deck = useTabletopDeck();
  const slack = Math.max(0, deck - composerHeight - tabsLift);
  // The composer fills the deck under its bar as a pad, folding to its own height as the keyboard
  // (which covers the whole deck) rises.
  const pad = useTabletopPad();
  // Always applied, as the chat's dock does: a removed animated style keeps its last height.
  const padStyle = useAnimatedStyle(() => ({
    minHeight: tabletopPadOverKeyboard(pad, -keyboard.height.get()),
  }));
  const [box] = useState(makeOneRowBox);
  const onBox = useAnimatedStyle(() => ({ transform: [{ translateY: oneRowDown(box) }] }));
  const region = useSharedValue(0);
  const block = useSharedValue(0);
  const leaveShown = use(HomeGreetingShown);

  // The chat's own column and reach to the Duo's bar, so the card holds still as a chat takes
  // Home's place.
  const column = useChatColumn() + 2 * useLayoutMargin();
  const reach = useBarReach();
  const dockFrame = usePageSlideDock(reach.left, reach.right);
  const greetingShift = usePageSlideShift(0);
  // On the nav with the keyboard down, then on the keyboard as the nav sinks under it.
  const tabsStyle = useAnimatedStyle(() => ({
    transform: [{ translateY: -tabsLift * (1 - keyboard.progress.get()) }],
  }));
  // The greeting stays centred in the room the keyboard leaves, and fades if it no longer fits.
  const greetingStyle = useAnimatedStyle(() => {
    const lift =
      homeComposerRise(-keyboard.height.get(), keyboard.progress.get(), restPadding, tabsLift) -
      slack;
    const rise = Math.max(0, lift - oneRowDown(box));
    // By where the box comes to rest, or the greeting would dim while the box still closes.
    const settled = Math.max(0, lift - oneRowRoom(box));
    const fits = block.get() + GREETING_CLEARANCE * 2 <= region.get() - settled;
    return {
      opacity: (fits ? 1 : interpolate(rise, [0, 80], [1, 0], "clamp")) * (leaveShown?.get() ?? 1),
      transform: [{ translateX: greetingShift.get() }, { translateY: -rise / 2 }],
    };
  });

  return (
    <View style={[styles.fill, { backgroundColor: ground }]}>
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
          { top: headerBottom, bottom: Math.max(composerHeight + tabsLift, deck) },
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
      {pad > 0 ? (
        <TabletopDeck
          ground={ground}
          column={column}
          leading={
            chrome.menuDisc ? (
              <MenuDisc drawer={chrome.menuDisc} shown={chrome.section === "HomeTab"} sidebar />
            ) : chrome.showHomePage ? (
              <HeaderDisc label={gt`Back`} onPress={chrome.showHomePage}>
                <MSymbol name="chevron.left" size={19} weight="semibold" color="label" />
              </HeaderDisc>
            ) : null
          }
        />
      ) : null}
      <KeyboardStickyView
        pointerEvents="box-none"
        style={StyleSheet.absoluteFill}
        offset={{ closed: 0, opened: composerKeyboardOffset(restPadding) }}
      >
        <Animated.View pointerEvents="box-none" style={[styles.composerDock, dockFrame, tabsStyle]}>
          {/* Outside the composer's measured height, which a chat's dock opens with. */}
          <Animated.View
            pointerEvents="box-none"
            style={[styles.composer, { maxWidth: column }, onBox]}
          >
            <LiveCallLane thread={null} />
          </Animated.View>
          <MMeasured
            style={[styles.composer, { maxWidth: column }]}
            onSize={(size) => {
              // The pad's height says nothing about the composer's in any other pose.
              if (pad > 0) return;
              lastComposerHeight = Math.round(size.height);
              setComposerHeight(lastComposerHeight);
            }}
          >
            <Animated.View style={padStyle}>
              <MatterChatComposer
                environmentId={environmentId}
                readOnly={false}
                hidden={false}
                grow={pad > 0}
                box={box}
                onCardLayout={(height) => {
                  if (pad === 0) primeComposerHeight(height);
                }}
                onSent={openQueuedChat}
              />
            </Animated.View>
          </MMeasured>
        </Animated.View>
      </KeyboardStickyView>
    </View>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  menu: { position: "absolute" },
  invite: { top: 23 },
  greeting: { position: "absolute", left: 0, right: 0, justifyContent: "center" },
  composerDock: { position: "absolute", left: 0, right: 0, bottom: 0, alignItems: "center" },
  composer: { width: "100%" },
});
