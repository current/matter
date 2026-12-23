import {
  CommonActions,
  createNavigatorFactory,
  StackActions,
  TabActions,
  TabRouter,
  useNavigation,
  useNavigationBuilder,
  type DefaultNavigatorOptions,
  type NavigationProp,
  type NavigatorTypeBag,
  type ParamListBase,
  type TabActionHelpers,
  type TabNavigationState,
  type TabRouterOptions,
  type TypedNavigator,
} from "@react-navigation/native";
import type { SFSymbol } from "expo-symbols";
import { useGT } from "gt-react-native";
import {
  use,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { StyleSheet, useColorScheme, useWindowDimensions, View } from "react-native";
import Animated, {
  useAnimatedStyle,
  withTiming,
  runOnJS,
  useAnimatedReaction,
  useSharedValue,
} from "react-native-reanimated";
import { KeyboardController } from "react-native-keyboard-controller";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Screen, ScreenContainer, Tabs } from "react-native-screens";
import type { NativeStackNavigationProp } from "@react-navigation/native-stack";

import { ShellBarItemsContext } from "../../../../native/header-shell-items";
import { notePostureCoverKeepable } from "../../../../native/posture-cover";
import { useMatterNeedsYouCount } from "../../attention/useNextAttention";
import { withNativeGlassHeaderItem } from "../../../layout/native-glass-header-items";
import { prepareChatRelayout } from "../chat/ChatMotionHeight";
import { useChatGround } from "../chat/chatColors";
import { afterChatPageDrawn, CHAT_DRAW_LIMIT_MS, chatOpeningKey } from "../chat/chatOpening";
import { DuoActionRail } from "../drawer/SidebarRail";
import { PushRevealDrawer, prepareSidebarTransition } from "../drawer/PushRevealDrawer";
import { useDrawerMotion, useDrawerRevealed, type DrawerMotion } from "../drawer/useDrawerMotion";
import { HeaderDisc } from "../home/HeaderDisc";
import { shouldWaitForDrawerClose } from "../home/homeOpening";
import { MenuDisc } from "../home/MenuDisc";
import { PlainGlassContext } from "../ui/GlassSurface";
import { MatterKeyCommands } from "../keyboard/MatterKeyCommands";
import { MSymbol } from "../ui/MSymbol";
import { useNeedsYouText } from "../ui/NeedsYouBadge";
import { MatterColors, MatterSpace, PAGE_COLUMN, useLayoutMargin } from "../ui/tokens";
import { bottomNavMetrics } from "./bottomNavLayout";
import { createDuoKeyboardRailStore, DuoKeyboardRail } from "./DuoKeyboardRail";
import { useSidebarButtonStyle } from "./sidebarButtonStyleStore";
import { GlassOpaqueContext } from "../ui/GlassSurface";
import { MATTER_REDUCED_TIMING } from "../ui/motion";
import { tapHaptic } from "../ui/haptics";
import { duoComposeIcon } from "./duoRailIcons";
import { HiddenPageHold } from "./HiddenPageHold";
import { MatterBottomNav } from "./MatterBottomNav";
import { chatOpensInPage } from "./chatPlacement";
import { useMatterRootNavigation, type ChatParams } from "./matterRoutes";
import {
  PageHomeContext,
  ShellChromeContext,
  SidebarOverlayContext,
  type MatterSection,
} from "./shellChrome";
import { DUO_LANDSCAPE_DISCS } from "./shellLayout";
import { createSidebarFolds } from "./sidebarFold";
import { TabletopDeck } from "./TabletopDeck";
import { useShellPalette } from "./shellPalette";
import { BOT_BAR_RESERVED } from "../botmode/botModeLayout";
import { useRestoreLastChat } from "./useRestoreLastChat";
import { useShellLayout, useTabletopDeck } from "./useShellLayout";

function FadingMenuDisc({
  drawer,
  visible,
  top,
  left,
}: {
  readonly drawer: DrawerMotion;
  readonly visible: boolean;
  readonly top: number;
  readonly left: number;
}) {
  const parentOpaque = use(GlassOpaqueContext);
  const [phase, setPhase] = useState<"hidden" | "fading" | "shown">("hidden");
  const opacity = useSharedValue(0);
  const reduced = drawer.reducedMotion;
  if ((visible && phase === "hidden") || (!visible && phase === "shown")) setPhase("fading");
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- UIKit can install glass only after the UI-thread fade, and must drop it before the exit.
  useLayoutEffect(() => {
    opacity.set(
      withTiming(
        visible ? 1 : 0,
        {
          ...MATTER_REDUCED_TIMING,
          duration: reduced ? MATTER_REDUCED_TIMING.duration : visible ? 150 : 120,
        },
        (finished) => {
          if (finished) runOnJS(setPhase)(visible ? "shown" : "hidden");
        },
      ),
    );
  }, [visible, reduced, opacity]);
  const fade = useAnimatedStyle(() => ({ opacity: opacity.get() }));
  if (phase === "hidden") return null;
  return (
    <Animated.View
      pointerEvents={visible ? "auto" : "none"}
      accessibilityElementsHidden={!visible}
      style={[styles.menu, { top, left }, fade]}
    >
      <GlassOpaqueContext value={parentOpaque && phase === "shown"}>
        <MenuDisc drawer={drawer} shown={visible} />
      </GlassOpaqueContext>
    </Animated.View>
  );
}

export interface MatterShellOptions {
  readonly title: string;
  readonly icon: SFSymbol;
  readonly selectedIcon?: SFSymbol;
  /** A red count on the nav item (Chats: the chats waiting on the user). */
  readonly badge?: number;
  /**
   * The chat home: the only scene a drag opens the drawer from, and with the tab bar the one
   * whose composer rests above the nav. Every other scene ends above the nav, its content fading
   * out just above it, and with the drawer it gets the menu button.
   */
  readonly home?: boolean;
}

function homeChat(routes: TabNavigationState<ParamListBase>["routes"]): ChatParams | undefined {
  const home = routes.find((route) => route.name === "HomeTab");
  return (home?.params as { readonly selected?: ChatParams } | undefined)?.selected;
}

type MatterShellEvents = {
  /** Before a nav item switches; a handler may prevent it. Reselecting pops the item's stack. */
  tabPress: { data: undefined; canPreventDefault: true };
};

const SCENE_FADE = 24;
/**
 * The sections that have no tab in the Duo's capsule, by the tab that holds them: each is a page
 * of that tab, attached only while it shows, as a tab group's sidebar items are. Every navigation
 * keeps them there, so a fold or a switch moves nothing.
 */
const HELD_BY: Readonly<Record<string, string>> = {
  ArchivedTab: "HomeTab",
  AsideTab: "HomeTab",
  BotsTab: "HomeTab",
  CanvasTab: "HomeTab",
  SearchTab: "HomeTab",
  UsageTab: "SettingsTab",
};
/** The Home navigation's home page: the chats list, which every other section goes back to. */
const HOME_PAGE = "ChatsTab";
/** How long a bar tab waits for an idle moment to mount before it mounts anyway. */
const PRELOAD_TIMEOUT_MS = 3_000;
const HOLDERS: ReadonlySet<string> = new Set(Object.values(HELD_BY));

type MatterShellNavigatorProps = DefaultNavigatorOptions<
  ParamListBase,
  string | undefined,
  TabNavigationState<ParamListBase>,
  MatterShellOptions,
  MatterShellEvents,
  unknown
> &
  TabRouterOptions & {
    /** Under the page on a phone, beside the scenes when split (iPad, the Duo's inner display). */
    readonly sidebar: ReactNode;
    /** On a phone, Dockside's nav over every scene instead of the drawer. */
    readonly tabs: boolean;
    readonly zenMode: boolean;
    /** Bot Mode's bar, floating over every section in place of the drawer and the nav. */
    readonly botBar?: ReactNode;
    /**
     * The Home navigation: no sidebar, drawer or nav in any posture. Chats is the home page, every
     * other section has Back to it, and every chat pushes over the shell.
     */
    readonly homeNav?: boolean;
  };

/**
 * The app's shell: one scene per section, on a page that slides aside to show the drawer (phone,
 * Sidebar) or under Dockside's nav (phone, Tab Bar), beside the sidebar at regular width. Scenes
 * mount when first chosen and stay mounted (detached while hidden), keeping each section's place.
 */
function MatterShellNavigator({
  id,
  initialRouteName,
  backBehavior,
  children,
  screenOptions,
  screenListeners,
  sidebar,
  tabs,
  zenMode,
  botBar = null,
  homeNav = false,
}: MatterShellNavigatorProps) {
  const { state, descriptors, navigation, NavigationContent } = useNavigationBuilder<
    TabNavigationState<ParamListBase>,
    TabRouterOptions,
    TabActionHelpers<ParamListBase>,
    MatterShellOptions,
    MatterShellEvents
  >(TabRouter, { id, initialRouteName, backBehavior, children, screenOptions, screenListeners });
  const gt = useGT();
  const needsYou = useMatterNeedsYouCount();
  const needsYouText = useNeedsYouText(needsYou);
  const root = useMatterRootNavigation();
  const palette = useShellPalette();
  const window = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const margin = useLayoutMargin();
  const layout = useShellLayout();
  const deck = useTabletopDeck();
  const focused = state.routes[state.index]!;
  const onHome = descriptors[focused.key]!.options.home === true;
  const zen = zenMode && onHome;
  // The Glass Bar is the whole navigation: no drawer or nav. Where a sidebar is pinned (the Duo as a
  // book or flat sideways, an iPad) its menu stays open as that sidebar; upright, closed or on a
  // phone it floats over one page.
  const botMode = botBar !== null;
  const barPinned =
    botMode && layout.split && !(layout.collapsible && layout.hinge?.axis === "horizontal");
  const barFloats = botMode && !barPinned;
  // When the Duo stands like a book its hinge still separates the two pages.
  const wide = layout.split && (!botMode || barPinned) && (!zen || layout.fold > 0) && !homeNav;
  const navShows = tabs && !wide && !botMode;
  // Wherever the Duo puts its vertical bar beside a page (folded on its left, else on the right),
  // the bar takes each page's bar items (the page reaches under it), and the shell's Search and
  // New chat join them, low. A sidebar pinned on the left would sit under a left bar, and the Duo
  // has none there.
  const verticalBar =
    !zen && !botMode && !navShows && (layout.rail === "right" || (layout.rail === "left" && !wide));
  // The bar holds Home, Tasks, Pull Requests and Settings as its tab bar, as Slack's holds its
  // capsule, with New chat apart at its foot; the sidebar lists the rest under Search. Closed and
  // sideways the bar is too short for them (UIKit folds the last behind a "…"), so there it holds
  // Search and New chat, and the drawer every destination.
  const barTabs = verticalBar && !homeNav && (wide || window.height > window.width);
  const pageOffset = useSharedValue(0);
  // Both flat orientations push the page aside. The half-open book stays on the crease.
  const pushes = wide && !botMode && layout.collapsible;
  const pageDrawer = !zen && !wide && !tabs && !botMode && !homeNav;
  // Folded beside the vertical bar the drawer slides over the page, which must stay put for the
  // bar to keep its items.
  const overlayDrawer = pageDrawer && verticalBar;
  // Under a left bar the page starts at the window's edge, so it slides the bar's width further.
  const drawer = useDrawerMotion(
    pageOffset,
    layout.drawerTravel +
      (verticalBar && layout.rail === "left" && !overlayDrawer ? layout.railWidth : 0),
  );
  // Each posture remembers its own fold, outside this navigator's state: each of its renders draws
  // every page again, so a fold re-renders only what reads it (`useSidebarFolded`).
  const [folds] = useState(createSidebarFolds);
  const foldPosture =
    layout.hinge?.axis === "horizontal" ? ("upright" as const) : ("book" as const);
  const foldSource = pushes ? { folds, posture: foldPosture } : null;
  // In landscape the page beside the open sidebar is a whole column, so the sidebar stays until its
  // toggle or a drag shuts it. Upright there is no room for both, so choosing a page shuts it.
  const sidebarStays = pushes && foldPosture === "book";
  const sidebarEdge = useSharedValue(0);
  const foldReduced = drawer.reducedMotion;
  const fold = (next: boolean) => {
    if (next === folds.get(foldPosture)) return;
    // Upright the sidebar leaves no page to type in, and the keyboard would cover its foot.
    if (!next && !sidebarStays && KeyboardController.isVisible()) void KeyboardController.dismiss();
    if (foldReduced || sidebarStays) prepareChatRelayout();
    folds.set(foldPosture, next);
  };
  // On the flat Duo, a chat taking Home's place shuts the sidebar in the commit that mounts it, so it lays
  // out once, at the page's new width; the slide waits for its rows (`PushRevealDrawer`).
  const shutForChat = (chat: ChatParams) => {
    if (!pushes || sidebarStays || folds.get(foldPosture)) return;
    if (!foldReduced) prepareSidebarTransition();
    prepareChatRelayout();
    folds.set(foldPosture, true, { chat: chatOpeningKey(chat.environmentId, chat.threadId) });
  };
  // The UI-thread pan outlives a rotation. Read the current fold when JS receives its request.
  const currentFold = useRef({ foldPosture, foldReduced });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the native pan survives rotation and must target the current posture and motion setting
  useLayoutEffect(() => {
    currentFold.current = { foldPosture, foldReduced };
  }, [foldPosture, foldReduced]);
  const lastFoldToken = useRef(0);
  const [requestFold] = useState(() => (open: boolean, start: "tap" | "gesture", uiToken = 0) => {
    if (uiToken > 0) {
      if (uiToken < lastFoldToken.current) return;
      lastFoldToken.current = uiToken;
    }
    const current = currentFold.current;
    if (open !== folds.get(current.foldPosture)) return;
    if (open && current.foldPosture === "upright" && KeyboardController.isVisible()) {
      void KeyboardController.dismiss();
    }
    // In landscape the chat takes the width the fold leaves it, in the commit that folds.
    if (current.foldReduced || current.foldPosture === "book") prepareChatRelayout();
    folds.set(current.foldPosture, !open, start, uiToken);
  });
  const bookFoldable = wide && layout.collapsible;
  const reveal = drawer.reveal;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a launch shows the sidebar open and the drawer shut, so the posture cover keeps a frame for the next launch only then
  useEffect(() => {
    const note = () =>
      notePostureCoverKeepable(!(bookFoldable && folds.get(foldPosture)) && !reveal.get());
    note();
    const unfold = folds.subscribe(note);
    const unreveal = reveal.subscribe(note);
    return () => {
      unfold();
      unreveal();
    };
  }, [bookFoldable, foldPosture, folds, reveal]);
  const sidebarFold: DrawerMotion = {
    kind: "sidebar",
    offset: sidebarEdge,
    reveal: { subscribe: folds.subscribe, get: () => !folds.get(foldPosture) },
    width: layout.sidebarWidth,
    reducedMotion: drawer.reducedMotion,
    open: () => fold(false),
    close: () => fold(true),
    closeAfterMount: () => undefined,
    toggle: () => fold(!folds.get(foldPosture)),
  };
  const [visited, setVisited] = useState<ReadonlySet<string>>(() => new Set([focused.key]));
  // UIKit infers a page's margins when it joins the window, at edges that touch it. A section shown
  // under the open drawer (a hidden one leaves the window, so revisits too) would keep its large
  // title off the leading edge, so it mounts again once the page is home (followed only while one
  // waits: each render here draws every page again).
  const [unsettled, setUnsettled] = useState<ReadonlySet<string>>(() => new Set());
  const [mounts, setMounts] = useState<ReadonlyMap<string, number>>(() => new Map());
  const waiting = unsettled.size > 0;
  const remountUnsettled = () => {
    setMounts((now) => {
      const next = new Map(now);
      for (const key of unsettled) next.set(key, (next.get(key) ?? 0) + 1);
      return next;
    });
    setUnsettled(new Set());
  };
  useAnimatedReaction(
    () => waiting && pageOffset.get() === 0,
    (home, before) => {
      if (home && home !== before) runOnJS(remountUnsettled)();
    },
    [unsettled],
  );
  const [searchingIn, setSearchingIn] = useState<string | null>(null);
  const [provenance, setProvenance] = useState(0);
  const [shown, setShown] = useState(focused.key);
  if (shown !== focused.key) {
    setShown(focused.key);
    if (!visited.has(focused.key)) setVisited(new Set(visited).add(focused.key));
  }
  // The bar's tabs mount one at a time while the app is idle, then join the window out of sight,
  // as UIKit's tab bar controller keeps its pages loaded: a tab whose page has yet to mount keeps
  // the last page on screen while it renders, which a first switch would wait on.
  const [preloaded, setPreloaded] = useState<ReadonlySet<string>>(() => new Set());
  const [prewarmed, setPrewarmed] = useState<ReadonlySet<string>>(() => new Set());
  const mountNext = barTabs
    ? (state.routes.find((route) => !(route.name in HELD_BY) && !visited.has(route.key))?.key ??
      null)
    : null;
  const prewarmNext = [...preloaded].find((key) => !prewarmed.has(key)) ?? null;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- an idle callback: mounts the bar's next tab, or prewarms the last one mounted
  useEffect(() => {
    if (mountNext === null && prewarmNext === null) return;
    const handle = requestIdleCallback(
      () => {
        if (prewarmNext !== null) {
          setPrewarmed((now) => new Set(now).add(prewarmNext));
        } else if (mountNext !== null) {
          setVisited((now) => new Set(now).add(mountNext));
          setPreloaded((now) => new Set(now).add(mountNext));
        }
      },
      { timeout: PRELOAD_TIMEOUT_MS },
    );
    return () => cancelIdleCallback(handle);
  }, [mountNext, prewarmNext]);

  const menuMotion = pageDrawer
    ? drawer
    : wide && !botMode && layout.collapsible
      ? sidebarFold
      : null;
  const menuDisc = pageDrawer && !verticalBar ? drawer : null;
  const screen = useNavigation();
  const chatGround = useChatGround().hex;
  const pageGround = onHome ? chatGround : MatterColors.groupedBackground;
  const light = useColorScheme() !== "dark";
  const railGround = layout.rail === null ? null : pageGround;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the iPhone Duo's rail is drawn by the screen around the shell, which can't see the page: it takes the ground of the section showing, as content under a status bar does
  useLayoutEffect(() => {
    if (railGround !== null) screen.setOptions({ contentStyle: { backgroundColor: railGround } });
  }, [screen, railGround]);
  const inPage = (!botMode || barPinned) && chatOpensInPage({ wide, tabs, home: homeNav });
  const homeRoute = state.routes.find((route) => route.name === "HomeTab");
  const selected = homeChat(state.routes);
  const chat = inPage ? (selected ?? null) : null;
  const nav = bottomNavMetrics({
    count: state.routes.length,
    fontScale: window.fontScale,
    availableWidth: window.width,
    bottomInset: insets.bottom,
  });

  const select = (index: number) => {
    const route = state.routes[index]!;
    const event = navigation.emit({ type: "tabPress", target: route.key, canPreventDefault: true });
    if (event.defaultPrevented) return;
    if (index !== state.index) {
      if (pageOffset.get() !== 0 && !overlayDrawer && descriptors[route.key]!.options.home !== true)
        setUnsettled((now) => new Set(now).add(route.key));
      // jumpTo replaces the tab's params, so it takes its own along: Home comes back with the chat
      // in its place, as a tab bar brings a tab back on the page it was left on.
      navigation.dispatch({ ...TabActions.jumpTo(route.name, route.params), target: state.key });
      return;
    }
    // Reselecting an item goes back to its first page, as UIKit's tab bar does.
    const stack = route.state;
    if (stack?.key && (stack.index ?? 0) > 0) {
      navigation.dispatch({ ...StackActions.popToTop(), target: stack.key });
    }
  };
  const setHomeChat = (next: ChatParams | undefined) => {
    if (homeRoute)
      navigation.dispatch({
        ...CommonActions.setParams({ selected: next }),
        source: homeRoute.key,
      });
  };

  const closeDrawer = () => {
    if (pushes) {
      if (!sidebarStays) fold(true);
    } else drawer.closeAfterMount();
  };
  // A chat's rows mount after its page does; a slide under way then would stall halfway.
  const closeWhenDrawn = useEffectEvent((params: object) => {
    if (
      !(pushes && !sidebarStays && !folds.get(foldPosture)) &&
      !shouldWaitForDrawerClose({
        offset: pageOffset.get(),
        revealed: drawer.reveal.get(),
      })
    ) {
      return undefined;
    }
    const chat = (params as { readonly selected?: ChatParams }).selected;
    if (chat !== undefined && inPage && pushes) {
      shutForChat(chat);
      return undefined;
    }
    if (chat === undefined || !inPage) {
      // On the flat Duo the sidebar folds by a render of its own, so it waits for this commit's frame.
      const frame = requestAnimationFrame(closeDrawer);
      return () => cancelAnimationFrame(frame);
    }
    return afterChatPageDrawn(
      chatOpeningKey(chat.environmentId, chat.threadId),
      closeDrawer,
      CHAT_DRAW_LIMIT_MS,
    );
  });
  const homeParams = homeRoute?.params;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- whatever takes Home's place (a chat from the drawer, Search, a sheet or a link) closes the drawer once it has drawn, so the page that slides back is that one; the offset lives on the UI thread
  useLayoutEffect(() => {
    // Every open, even of the chat already showing, is a new params object.
    if (homeParams) return closeWhenDrawn(homeParams);
  }, [homeParams]);
  // A section the drawer opens closes it by itself (openSection); a link only changes the route.
  const sectionParams = focused.name === "HomeTab" ? undefined : focused.params;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a link (a notification, a shortcut) opens a section from outside the shell, whose page would show behind the open drawer; the offset lives on the UI thread
  useLayoutEffect(() => {
    if (sectionParams) return closeWhenDrawn(sectionParams);
  }, [sectionParams]);
  const hasHomePage = state.routes.some((route) => route.name === HOME_PAGE);
  const movePageChat = useEffectEvent((chat: ChatParams) => {
    setHomeChat(undefined);
    const now = navigation.getState();
    if (homeNav && now.routes.some((route) => route.name === HOME_PAGE)) {
      navigation.dispatch({ ...TabActions.jumpTo(HOME_PAGE), target: now.key });
    }
    if (focused.name === "HomeTab") navigation.navigate("Chat", chat);
  });
  // Under the Home navigation a chat started from New Chat (or moved over the shell from Home's
  // place) closes back to the home page: once the chat covers the shell, the shell shows Chats.
  const leaveNewChat = useEffectEvent(() => {
    const now = navigation.getState();
    if (!homeNav || now.routes[now.index]?.name !== "HomeTab") return;
    if (root.getState()?.routes.at(-1)?.name !== "Chat") return;
    navigation.dispatch({ ...TabActions.jumpTo(HOME_PAGE), target: now.key });
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the root stack reports when a pushed page has covered the shell; only then can the section under it change unseen
  useEffect(
    () =>
      (screen as unknown as NativeStackNavigationProp<ParamListBase>).addListener(
        "transitionEnd",
        (event) => {
          if (event.data.closing) leaveNewChat();
        },
      ),
    [screen],
  );
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the stored navigation setting, read from a file, decides placement: under the Tab Bar or folded cover Home navigation, a chat left in Home's place moves over the shell
  useEffect(() => {
    if (!inPage && selected && (!homeNav || hasHomePage)) movePageChat(selected);
  }, [inPage, selected, homeNav, hasHomePage]);
  const enterHomeNav = useEffectEvent(() => {
    if (!homeNav || selected !== undefined) return;
    const now = navigation.getState();
    if (now.routes[now.index]?.name !== "HomeTab") return;
    if (!now.routes.some((route) => route.name === HOME_PAGE)) return;
    navigation.dispatch({ ...TabActions.jumpTo(HOME_PAGE), target: now.key });
  });
  const wasHomeNav = useRef(homeNav);
  const pendingHomeNav = useRef(false);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- folding onto the Duo cover screen moves an idle Home screen onto the full-screen HomeNavPage once ChatsTab joins the navigator
  useEffect(() => {
    if (!wasHomeNav.current && homeNav) pendingHomeNav.current = true;
    if (!homeNav) pendingHomeNav.current = false;
    wasHomeNav.current = homeNav;
    if (pendingHomeNav.current && homeNav && hasHomePage) {
      pendingHomeNav.current = false;
      enterHomeNav();
    }
  }, [homeNav, hasHomePage]);
  const adoptPushedChat = useEffectEvent(() => {
    if (!inPage || selected !== undefined) return;
    const rootState = root.getState();
    if (!rootState || rootState.routes.length !== 2) return;
    const top = rootState.routes[1];
    if (top?.name !== "Chat") return;
    const params = top.params as ChatParams | undefined;
    if (!params?.environmentId || !params.threadId) return;
    navigation.dispatch({
      ...TabActions.jumpTo("HomeTab", {
        selected: { environmentId: params.environmentId, threadId: params.threadId },
      }),
      target: state.key,
    });
    root.dispatch(StackActions.pop());
  });
  const wasInPage = useRef(inPage);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- unfolding from the Duo cover screen brings its pushed chat back beside the sidebar
  useEffect(() => {
    if (!wasInPage.current && inPage) adoptPushedChat();
    wasInPage.current = inPage;
  }, [inPage]);
  // Folding the Duo collapses the split as UIKit collapses a split view: a chat in Home's place
  // stays in view, and Home without one keeps the list, in the drawer, open where the sidebar was.
  const collapseToDrawer = useEffectEvent(() => {
    if (!pageDrawer || deck > 0 || !onHome || selected !== undefined) return;
    void KeyboardController.dismiss();
    pageOffset.set(drawer.width);
  });
  const wasWide = useRef(wide);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the fold is the window's, and the drawer's offset lives on the UI thread
  useLayoutEffect(() => {
    if (wasWide.current && !wide) collapseToDrawer();
    wasWide.current = wide;
  }, [wide]);
  // The section shown when it's called, not at this render: a page's search handlers outlive renders.
  const setSearching = (searching: boolean) => {
    const now = navigation.getState();
    setSearchingIn(searching ? now.routes[now.index]!.key : null);
  };
  const chrome = {
    zen,
    botMode,
    nav,
    drawer: pageDrawer ? drawer : null,
    sidebar: wide,
    menu: menuMotion,
    menuDisc,
    sidebarMode: wide ? ("column" as const) : ("drawer" as const),
    sidebarFold: foldSource,
    sidebarWidth: wide ? layout.sidebarWidth : layout.drawerTravel,
    toggleSidebar: () => menuMotion?.toggle(),
    verticalBar,
    barTabs,
    barTop: layout.barTop,
    tabs: navShows,
    sections: state.routeNames as ReadonlyArray<MatterSection>,
    section: focused.name as MatterSection,
    openSection: (section: MatterSection) => {
      const index = state.routeNames.indexOf(section);
      if (index >= 0) select(index);
      // A new Home closes the drawer once it has drawn (above). On the flat Duo the sidebar folds in the
      // same commit, so the new page first shows at its new width in the slide's first frame.
      if (inPage && section === "HomeTab") setHomeChat(undefined);
      if (pushes) {
        if (!sidebarStays) fold(true);
      } else if (!(inPage && section === "HomeTab")) drawer.close();
    },
    openChat: inPage
      ? (next: ChatParams) => {
          shutForChat(next);
          // One action: jumpTo replaces the tab's params, so a setParams before it would be lost.
          navigation.dispatch({
            ...TabActions.jumpTo("HomeTab", { selected: next }),
            target: state.key,
          });
        }
      : null,
    chat,
    setSearching,
    showHomePage: homeNav ? () => chrome.openSection(HOME_PAGE) : null,
  };
  useRestoreLastChat(zen ? { ...chrome, openChat: null } : chrome);
  const openSearch = () => {
    if (state.routeNames.includes("SearchTab")) chrome.openSection("SearchTab");
    else root.navigate("Search");
  };
  const [keyboardRail] = useState(createDuoKeyboardRailStore);
  // The short landscape rail has room for Search and New Chat only, so its menu takes the badge tint.
  const sidebarStyle = useSidebarButtonStyle().value;
  const barMenu = menuMotion?.kind === "drawer" ? menuMotion : null;
  // Followed only while chats wait: every render here draws every page again. Its name stays: the
  // open drawer hides the page, and with it this item, from VoiceOver.
  const barRevealed = useDrawerRevealed(
    sidebarStyle === "sidebar" && !barTabs && needsYou > 0 ? barMenu : null,
  );
  const badged = !barTabs && needsYou > 0 && barMenu !== null && !barRevealed;
  // Under the Home navigation each section's first page leads with Back to the home page, as a
  // pushed page would; the home page's own actions are its bar items, which the Duo's vertical
  // bar takes as it takes any page's.
  const homeBack = homeNav
    ? withNativeGlassHeaderItem({
        type: "button" as const,
        label: "",
        accessibilityLabel: gt`Back`,
        icon: { type: "sfSymbol" as const, name: "chevron.backward" as const },
        identifier: "home-back",
        onPress: () => chrome.openSection(HOME_PAGE),
      })
    : null;
  const homeBar = (route: (typeof state.routes)[number]) =>
    deck > 0
      ? { leading: [], toolbar: [], backOnDeck: true }
      : {
          leading: homeBack !== null && route.name !== HOME_PAGE ? [homeBack] : [],
          toolbar: [],
          backOnDeck: false,
          ...(pushes ? { titleLeadingReserve: MatterSpace.hit + 12 } : {}),
          ...(layout.rail ? { setKeyboardRail: keyboardRail.set } : {}),
        };
  const shellBar = homeNav
    ? homeBar(focused)
    : verticalBar
      ? {
          leading:
            barMenu === null
              ? []
              : [
                  sidebarStyle === "morph"
                    ? {
                        type: "custom" as const,
                        identifier: "shell-menu-morph",
                        hidesSharedBackground: true,
                        element: <MenuDisc drawer={barMenu} shown sidebar />,
                      }
                    : withNativeGlassHeaderItem({
                        type: "button" as const,
                        label: "",
                        // Named for its sidebar glyph, as the pinned sidebar's toggle is.
                        accessibilityLabel: [gt`Show Sidebar`, badged ? needsYouText : null]
                          .filter(Boolean)
                          .join(", "),
                        icon: { type: "sfSymbol" as const, name: "sidebar.left" as const },
                        // Each tint is its own native item: a reused one kept its old tint through a turn.
                        tintColor: badged ? MatterColors.orange : MatterColors.label,
                        identifier: badged ? "shell-menu-badged" : "shell-menu",
                        onPress: () => {
                          tapHaptic();
                          barMenu.toggle();
                        },
                      }),
                ],
          toolbar: barTabs
            ? []
            : [
                withNativeGlassHeaderItem({
                  type: "button" as const,
                  label: "",
                  accessibilityLabel: gt`Search`,
                  icon: { type: "sfSymbol" as const, name: "magnifyingglass" as const },
                  onPress: () => {
                    tapHaptic();
                    openSearch();
                  },
                }),
                withNativeGlassHeaderItem({
                  type: "button" as const,
                  label: "",
                  accessibilityLabel: gt`New chat`,
                  icon: { type: "image" as const, source: duoComposeIcon, tinted: true },
                  onPress: () => {
                    tapHaptic();
                    chrome.openSection("HomeTab");
                  },
                }),
              ],
          backOnDeck: false,
          ...(pushes ? { titleLeadingReserve: MatterSpace.hit + 12 } : {}),
          ...(layout.rail ? { setKeyboardRail: keyboardRail.set } : {}),
        }
      : pushes
        ? {
            leading: [],
            toolbar: [],
            backOnDeck: false,
            titleLeadingReserve: MatterSpace.hit + 12,
          }
        : deck > 0
          ? { leading: [], toolbar: [], backOnDeck: true }
          : null;
  // Each page takes its own items, so a section on its way out never shows another's Back.
  const withPageBar = (route: (typeof state.routes)[number], content: ReactNode) => (
    <HiddenPageHold hidden={route.key !== focused.key}>
      {homeNav ? (
        <ShellBarItemsContext value={homeBar(route)}>{content}</ShellBarItemsContext>
      ) : (
        content
      )}
    </HiddenPageHold>
  );

  // A section's page: its scene, with the menu disc on its first page and the tabletop deck.
  const page = (route: (typeof state.routes)[number], index: number) => {
    const { options, render } = descriptors[route.key]!;
    if (!visited.has(route.key)) return null;
    if (options.home) {
      return (
        <View key={mounts.get(route.key) ?? 0} style={styles.fill}>
          <PageHomeContext value={!unsettled.has(route.key)}>
            {withPageBar(route, render())}
          </PageHomeContext>
        </View>
      );
    }
    const active = index === state.index;
    // In the Duo's tabletop pose a section ends at the crease, over the deck's bar.
    const reserved = navShows ? nav.reserved : barFloats ? BOT_BAR_RESERVED : deck;
    // A section's own first page has the menu button; a page pushed on it has Back there.
    const firstPage = (route.state?.index ?? 0) === 0;
    const menu =
      menuDisc !== null && active && firstPage && searchingIn !== route.key && deck === 0;
    return (
      <View
        key={mounts.get(route.key) ?? 0}
        style={[styles.fill, styles.grouped, { paddingBottom: reserved }]}
      >
        <PageHomeContext value={!unsettled.has(route.key)}>
          {withPageBar(route, render())}
        </PageHomeContext>
        {navShows || barFloats ? (
          <View
            pointerEvents="none"
            style={[
              styles.sceneFade,
              {
                bottom: reserved,
                // Taller with the text, so a large row fades out instead of looking cut.
                height: Math.round(SCENE_FADE * Math.min(2, Math.max(1, window.fontScale))),
                experimental_backgroundImage: palette.sceneFade,
              },
            ]}
          />
        ) : null}
        {menuDisc ? (
          <FadingMenuDisc
            drawer={menuDisc}
            visible={menu}
            top={layout.barTop}
            left={insets.left + margin}
          />
        ) : null}
        <TabletopDeck
          ground={MatterColors.groupedBackground}
          fade={palette.sceneFade}
          column={PAGE_COLUMN + 2 * margin}
          leading={
            !firstPage && route.state?.key ? (
              <HeaderDisc
                label={gt`Back`}
                onPress={() =>
                  navigation.dispatch({ ...StackActions.pop(), target: route.state?.key })
                }
              >
                <MSymbol name="chevron.left" size={19} weight="semibold" color="label" />
              </HeaderDisc>
            ) : menuDisc !== null ? (
              <MenuDisc drawer={menuDisc} shown={active} sidebar />
            ) : homeNav && route.name !== HOME_PAGE ? (
              <HeaderDisc label={gt`Back`} onPress={() => chrome.openSection(HOME_PAGE)}>
                <MSymbol name="chevron.left" size={19} weight="semibold" color="label" />
              </HeaderDisc>
            ) : null
          }
        />
      </View>
    );
  };
  const holder = (route: (typeof state.routes)[number]) =>
    state.routes.find((tab) => tab.name === HELD_BY[route.name]) ?? route;
  const tabKey = holder(focused).key;
  const actions = barTabs
    ? state.routes.flatMap((route, index) => {
        if (route.name in HELD_BY) return [];
        const { options } = descriptors[route.key]!;
        return [
          {
            key: route.name,
            title: options.title,
            icon: options.icon,
            selected: route.key === tabKey,
            badge: options.home ? needsYou : options.badge,
            onPress: () => select(index),
          },
        ];
      })
    : [];

  // UIKit keeps the tab stacks warm. The Duo presents their controls in the same glass as the composer.
  const scenes = (
    <Tabs.Host
      navStateRequest={{ selectedScreenKey: tabKey, baseProvenance: provenance }}
      tabBarHidden
      ios={{ tabBarControllerMode: "tabBar" }}
      onTabSelectionRejected={({ nativeEvent }) => setProvenance(nativeEvent.provenance)}
      onTabSelected={({ nativeEvent }) => {
        setProvenance(nativeEvent.provenance);
        if (nativeEvent.actionOrigin === "programmaticJs") return;
        const index = state.routes.findIndex(
          (route) => route.key === nativeEvent.selectedScreenKey,
        );
        if (index >= 0) select(index);
      }}
    >
      {state.routes.map((route, index) => {
        if (route.name in HELD_BY) return null;
        const { options } = descriptors[route.key]!;
        const pages = HOLDERS.has(route.name)
          ? [route, ...state.routes.filter((held) => HELD_BY[held.name] === route.name)]
          : null;
        return (
          <Tabs.Screen
            key={route.key}
            screenKey={route.key}
            title=""
            tabBarItemAccessibilityLabel={options.title}
            ios={{
              contentReady: (pages ?? [route]).some((shown) => visited.has(shown.key)),
              prewarmRequest: prewarmed.has(route.key) ? 1 : 0,
              overrideScrollViewContentInsetAdjustmentBehavior: false,
            }}
          >
            {pages === null ? (
              page(route, index)
            ) : (
              <ScreenContainer style={styles.fill}>
                {pages.map((shown) => (
                  <Screen
                    key={shown.key}
                    activityState={
                      shown.key === focused.key || (shown.key === route.key && tabKey !== route.key)
                        ? 2
                        : 0
                    }
                    freezeOnBlur={false}
                    style={StyleSheet.absoluteFill}
                  >
                    {page(shown, state.routes.indexOf(shown))}
                  </Screen>
                ))}
              </ScreenContainer>
            )}
          </Tabs.Screen>
        );
      })}
    </Tabs.Host>
  );

  const focusedFirstPage = onHome || (focused.state?.index ?? 0) === 0;
  const focusedSearching = searchingIn === focused.key;
  const pageDrags = onHome
    ? // A chat in Home's place keeps its sideways drags (code, tables) for itself.
      chat
      ? ("edge" as const)
      : ("page" as const)
    : focusedFirstPage
      ? ("edge" as const)
      : ("none" as const);

  return (
    <NavigationContent>
      <PlainGlassContext value={sidebarStays}>
        <ShellChromeContext value={chrome}>
          {/* One tree for every navigation, split or not, so folding the Duo, turning it or
            switching navigations keeps every section's place: under the Tab Bar the drawer stays
            shut and empty, and the nav rides the page. */}
          <MatterKeyCommands>
            <PushRevealDrawer
              motion={drawer}
              drawer={barPinned ? botBar : wide || (pageDrawer && !overlayDrawer) ? sidebar : null}
              overlay={
                overlayDrawer ? (
                  <SidebarOverlayContext value>{sidebar}</SidebarOverlayContext>
                ) : null
              }
              split={
                wide
                  ? {
                      sidebar: layout.sidebarWidth,
                      folds: foldSource,
                      fold: layout.fold,
                      ground: pageGround,
                      // In light mode every page is nearly the sidebar's grey, as Settings' two panes.
                      line: light,
                      motion: pushes ? sidebarFold : null,
                      drags: pushes ? pageDrags : "none",
                      toggle: sidebarStays
                        ? {
                            left: insets.left + DUO_LANDSCAPE_DISCS.inset,
                            top: DUO_LANDSCAPE_DISCS.top,
                          }
                        : { left: insets.left + margin, top: layout.barTop },
                      hasBack: !focusedFirstPage,
                      hideToggle: !focusedFirstPage || focusedSearching,
                    }
                  : null
              }
              edge={sidebarEdge}
              requestFold={requestFold}
              noteSidebarDrag={folds.noteDrag}
              radius={layout.pageRadius}
              rail={
                // The Glass Bar's pages reach under the Duo's bar too, floating or beside its pinned
                // sidebar, so UIKit folds their bars' empty item row into it and the large title
                // rises to the top, level with the sidebar's search, as in Files.
                (verticalBar || botMode) && layout.rail !== null && railGround !== null
                  ? { side: layout.rail, width: layout.railWidth, color: railGround }
                  : null
              }
              // Named as the sidebar toggle it covers: the vertical bar's, the upright split's, or the
              // tabletop deck's.
              closeLabel={verticalBar || pushes || deck > 0 ? gt`Hide Sidebar` : gt`Close menu`}
              dragOpens={pageDrawer ? pageDrags : "none"}
            >
              <ShellBarItemsContext value={shellBar}>{scenes}</ShellBarItemsContext>
              {navShows ? (
                <MatterBottomNav
                  items={state.routes.map((route) => {
                    const { options } = descriptors[route.key]!;
                    return {
                      key: route.key,
                      title: options.title,
                      icon: options.icon,
                      selectedIcon: options.selectedIcon,
                      badge: options.badge,
                    };
                  })}
                  selectedIndex={state.index}
                  onSelect={select}
                  metrics={nav}
                />
              ) : null}
            </PushRevealDrawer>
          </MatterKeyCommands>
          {/* Outside the page, which clips, so the open menu's blur covers the whole window, the
            Duo's vertical bar included. */}
          {barFloats ? botBar : null}
          {barTabs && layout.rail ? (
            <DuoActionRail
              side={layout.rail}
              navs={actions}
              onNewChat={() => chrome.openSection("HomeTab")}
            />
          ) : null}
          {verticalBar && layout.rail ? (
            <DuoKeyboardRail side={layout.rail} store={keyboardRail} />
          ) : null}
        </ShellChromeContext>
      </PlainGlassContext>
    </NavigationContent>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  grouped: { backgroundColor: MatterColors.groupedBackground },
  sceneFade: { position: "absolute", left: 0, right: 0 },
  menu: { position: "absolute" },
});

type MatterShellTypeBag<ParamList extends ParamListBase> = NavigatorTypeBag<
  ParamList,
  string | undefined,
  TabNavigationState<ParamList>,
  MatterShellOptions,
  MatterShellEvents,
  {
    [RouteName in keyof ParamList]: NavigationProp<
      ParamList,
      RouteName,
      string | undefined,
      TabNavigationState<ParamList>,
      MatterShellOptions,
      MatterShellEvents
    >;
  },
  typeof MatterShellNavigator
>;

export function createMatterShellNavigator<const ParamList extends ParamListBase>(): TypedNavigator<
  MatterShellTypeBag<ParamList>
> {
  return createNavigatorFactory(MatterShellNavigator)();
}
