import {
  CommonActions,
  createNavigatorFactory,
  StackActions,
  TabActions,
  TabRouter,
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
import { useEffect, useEffectEvent, useLayoutEffect, useState, type ReactNode } from "react";
import { StyleSheet, useWindowDimensions, View } from "react-native";
import Animated, {
  FadeIn,
  FadeOut,
  runOnJS,
  useAnimatedReaction,
  useSharedValue,
} from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Screen, ScreenContainer } from "react-native-screens";

import { afterChatPageDrawn, chatOpeningKey } from "../chat/chatOpening";
import { drawerWidthFor } from "../drawer/drawerMotion";
import { PushRevealDrawer } from "../drawer/PushRevealDrawer";
import { useDrawerMotion } from "../drawer/useDrawerMotion";
import { MenuDisc } from "../home/MenuDisc";
import { MatterColors, useLayoutMargin } from "../ui/tokens";
import { bottomNavMetrics } from "./bottomNavLayout";
import { MatterBottomNav } from "./MatterBottomNav";
import { chatOpensInPage } from "./chatPlacement";
import { isRegularShell } from "./regularShell";
import type { ChatParams } from "./matterRoutes";
import { ShellChromeContext, type MatterSection } from "./shellChrome";
import { useShellPalette } from "./shellPalette";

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

/** The drawer's width when it stays open as a sidebar at regular width. */
const SIDEBAR_WIDTH = 320;
const SCENE_FADE = 24;
/** The longest the drawer waits on a chat's first page before it slides back regardless. */
const CHAT_DRAW_LIMIT_MS = 700;

type MatterShellNavigatorProps = DefaultNavigatorOptions<
  ParamListBase,
  string | undefined,
  TabNavigationState<ParamListBase>,
  MatterShellOptions,
  MatterShellEvents,
  unknown
> &
  TabRouterOptions & {
    /** Under the page on a phone, beside the scenes at regular width (iPad), always open there. */
    readonly sidebar: ReactNode;
    /** On a phone, Dockside's nav over every scene instead of the drawer. */
    readonly tabs: boolean;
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
}: MatterShellNavigatorProps) {
  const { state, descriptors, navigation, NavigationContent } = useNavigationBuilder<
    TabNavigationState<ParamListBase>,
    TabRouterOptions,
    TabActionHelpers<ParamListBase>,
    MatterShellOptions,
    MatterShellEvents
  >(TabRouter, { id, initialRouteName, backBehavior, children, screenOptions, screenListeners });
  const gt = useGT();
  const palette = useShellPalette();
  const window = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const margin = useLayoutMargin();
  const pageOffset = useSharedValue(0);
  const drawer = useDrawerMotion(pageOffset, drawerWidthFor(window.width, window.fontScale));
  const focused = state.routes[state.index]!;
  const [visited, setVisited] = useState<ReadonlySet<string>>(() => new Set([focused.key]));
  // UIKit infers a page's margins when it joins the window, at edges that touch it. A section shown
  // under the open drawer (a hidden one leaves the window, so revisits too) would keep its large
  // title off the leading edge, so it mounts again once the page is home. Home keeps its chat.
  const [pageHome, setPageHome] = useState(true);
  useAnimatedReaction(
    () => pageOffset.get() === 0,
    (now, before) => {
      if (now !== before) runOnJS(setPageHome)(now);
    },
  );
  const [unsettled, setUnsettled] = useState<ReadonlySet<string>>(() => new Set());
  const [mounts, setMounts] = useState<ReadonlyMap<string, number>>(() => new Map());
  const [searchingIn, setSearchingIn] = useState<string | null>(null);
  const [shown, setShown] = useState(focused.key);
  if (shown !== focused.key) {
    setShown(focused.key);
    if (!visited.has(focused.key)) setVisited(new Set(visited).add(focused.key));
    if (!pageHome && descriptors[focused.key]!.options.home !== true)
      setUnsettled(new Set(unsettled).add(focused.key));
  }
  if (pageHome && unsettled.size > 0) {
    const next = new Map(mounts);
    for (const key of unsettled) next.set(key, (next.get(key) ?? 0) + 1);
    setMounts(next);
    setUnsettled(new Set());
  }

  const wide = isRegularShell(window.width);
  const navShows = tabs && !wide;
  const pageDrawer = !wide && !tabs;
  const onHome = descriptors[focused.key]!.options.home === true;
  const inPage = chatOpensInPage({ wide, tabs });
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
      navigation.dispatch({ ...TabActions.jumpTo(route.name), target: state.key });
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
  const closeDrawer = () => drawer.closeAfterMount();
  // A chat's rows mount after its page does; a slide under way then would stall halfway.
  const closeWhenDrawn = useEffectEvent((params: object) => {
    const chat = (params as { readonly selected?: ChatParams }).selected;
    if (chat === undefined || !inPage) {
      closeDrawer();
      return undefined;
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
  const movePageChat = useEffectEvent((chat: ChatParams) => {
    setHomeChat(undefined);
    if (focused.name === "HomeTab") navigation.navigate("Chat", chat);
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the stored navigation setting, read from a file, decides placement: under the Tab Bar a chat left in Home's place (a link read before the setting, a switch, an iPad narrowed) moves over the shell, or goes if Home isn't showing
  useEffect(() => {
    if (!inPage && selected) movePageChat(selected);
  }, [inPage, selected]);
  // The section shown when it's called, not at this render: a page's search handlers outlive renders.
  const setSearching = (searching: boolean) => {
    const now = navigation.getState();
    setSearchingIn(searching ? now.routes[now.index]!.key : null);
  };
  const chrome = {
    nav,
    drawer: pageDrawer ? drawer : null,
    sidebar: wide,
    tabs: navShows,
    sections: state.routeNames as ReadonlyArray<MatterSection>,
    section: focused.name as MatterSection,
    openSection: (section: MatterSection) => {
      const index = state.routeNames.indexOf(section);
      if (index >= 0) select(index);
      // A new Home closes the drawer once it has drawn (above).
      if (inPage && section === "HomeTab") setHomeChat(undefined);
      else drawer.close();
    },
    openChat: inPage
      ? (next: ChatParams) => {
          // One action: jumpTo replaces the tab's params, so a setParams before it would be lost.
          navigation.dispatch({
            ...TabActions.jumpTo("HomeTab", { selected: next }),
            target: state.key,
          });
        }
      : null,
    chat,
    setSearching,
  };

  const scenes = (
    <ScreenContainer style={styles.fill}>
      {state.routes.map((route, index) => {
        if (!visited.has(route.key)) return null;
        const { options, render } = descriptors[route.key]!;
        const active = index === state.index;
        const reserved = options.home || !navShows ? 0 : nav.reserved;
        // A section's own first page has the menu button; a page pushed on it has Back there.
        const menu =
          pageDrawer &&
          !options.home &&
          active &&
          (route.state?.index ?? 0) === 0 &&
          searchingIn !== route.key;
        return (
          <Screen
            key={`${route.key}:${mounts.get(route.key) ?? 0}`}
            enabled
            activityState={active ? 2 : 0}
            style={StyleSheet.absoluteFill}
            accessibilityElementsHidden={!active}
            importantForAccessibility={active ? "auto" : "no-hide-descendants"}
          >
            {options.home ? (
              render()
            ) : (
              <View style={[styles.fill, styles.grouped, { paddingBottom: reserved }]}>
                {render()}
                {reserved > 0 ? (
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
                {menu ? (
                  <Animated.View
                    entering={drawer.reducedMotion ? undefined : FadeIn.duration(150)}
                    exiting={drawer.reducedMotion ? undefined : FadeOut.duration(120)}
                    style={[styles.menu, { top: insets.top, left: insets.left + margin }]}
                  >
                    <MenuDisc drawer={drawer} shown />
                  </Animated.View>
                ) : null}
              </View>
            )}
          </Screen>
        );
      })}
    </ScreenContainer>
  );

  return (
    <NavigationContent>
      <ShellChromeContext value={chrome}>
        {wide ? (
          <View style={[styles.fill, styles.row, { backgroundColor: palette.drawer }]}>
            <View style={styles.sidebar}>{sidebar}</View>
            <View style={styles.fill}>{scenes}</View>
          </View>
        ) : (
          // One tree for both phone navigations, so switching between them keeps every section's
          // place: under the Tab Bar the drawer stays shut and empty, and the nav rides the page.
          <PushRevealDrawer
            motion={drawer}
            drawer={pageDrawer ? sidebar : null}
            closeLabel={gt`Close menu`}
            dragOpens={
              !pageDrawer
                ? "none"
                : onHome
                  ? // A chat in Home's place keeps its sideways drags (code, tables) for itself.
                    chat
                    ? "edge"
                    : "page"
                  : (focused.state?.index ?? 0) === 0
                    ? "edge"
                    : "none"
            }
          >
            {scenes}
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
        )}
      </ShellChromeContext>
    </NavigationContent>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  row: { flexDirection: "row" },
  grouped: { backgroundColor: MatterColors.groupedBackground },
  sceneFade: { position: "absolute", left: 0, right: 0 },
  menu: { position: "absolute" },
  sidebar: {
    width: SIDEBAR_WIDTH,
    borderRightWidth: StyleSheet.hairlineWidth,
    borderRightColor: MatterColors.separator,
  },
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
