import {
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
import { useState, type ReactNode } from "react";
import { StyleSheet, useWindowDimensions, View } from "react-native";
import { Easing, useSharedValue, withTiming } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Screen, ScreenContainer } from "react-native-screens";

import { drawerWidthFor } from "../drawer/drawerMotion";
import { PushRevealDrawer } from "../drawer/PushRevealDrawer";
import { useDrawerMotion } from "../drawer/useDrawerMotion";
import { MatterColors, MATTER_REGULAR_WIDTH } from "../ui/tokens";
import { bottomNavMetrics } from "./bottomNavLayout";
import { NAV_SWAP_DURATION } from "./MatterBottomNav";
import { MatterBottomNav } from "./MatterBottomNav";
import { ShellChromeContext, type MatterSection } from "./shellChrome";
import { useShellPalette } from "./shellPalette";

export interface MatterShellOptions {
  readonly title: string;
  readonly icon: SFSymbol;
  readonly selectedIcon?: SFSymbol;
  /**
   * The chat home: no nav (its composer owns the bottom edge), and the only scene a drag opens
   * the drawer from. Every other scene ends above the nav, its content fading out just above it.
   */
  readonly home?: boolean;
}

type MatterShellEvents = {
  /** Before a nav item switches; a handler may prevent it. Reselecting pops the item's stack. */
  tabPress: { data: undefined; canPreventDefault: true };
};

/** The drawer's width when it stays open as a sidebar at regular width. */
const SIDEBAR_WIDTH = 320;
const SCENE_FADE = 24;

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
  };

/**
 * The app's shell: one scene per section. On a phone the scenes share one page that slides aside
 * to show the drawer, and every section but Home floats Dockside's nav, which rides with the page.
 * At regular width the drawer is a sidebar and there is no nav. A scene mounts the first time
 * it's chosen and stays mounted (detached while hidden), so each section keeps its place.
 */
function MatterShellNavigator({
  id,
  initialRouteName,
  backBehavior,
  children,
  screenOptions,
  screenListeners,
  sidebar,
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
  const pageOffset = useSharedValue(0);
  const drawer = useDrawerMotion(pageOffset, drawerWidthFor(window.width, window.fontScale));
  const homeEnter = useSharedValue(1);
  const focused = state.routes[state.index]!;
  const [visited, setVisited] = useState<ReadonlySet<string>>(() => new Set([focused.key]));
  if (!visited.has(focused.key)) setVisited(new Set(visited).add(focused.key));

  const wide = window.width >= MATTER_REGULAR_WIDTH;
  const onHome = descriptors[focused.key]!.options.home === true;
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
      if (!wide && descriptors[route.key]?.options.home && !onHome) {
        homeEnter.set(0);
        homeEnter.set(
          withTiming(1, { duration: NAV_SWAP_DURATION, easing: Easing.out(Easing.cubic) }),
        );
      }
      navigation.dispatch({ ...TabActions.jumpTo(route.name), target: state.key });
      return;
    }
    // Reselecting an item goes back to its first page, as UIKit's tab bar does.
    const stack = route.state;
    if (stack?.key && (stack.index ?? 0) > 0) {
      navigation.dispatch({ ...StackActions.popToTop(), target: stack.key });
    }
  };
  const chrome = {
    nav,
    drawer: wide ? null : drawer,
    sidebar: wide,
    sections: state.routeNames as ReadonlyArray<MatterSection>,
    section: focused.name as MatterSection,
    openSection: (section: MatterSection) => {
      const index = state.routeNames.indexOf(section);
      if (index >= 0) select(index);
      drawer.close();
    },
    homeEnter,
  };

  const scenes = (
    <ScreenContainer style={styles.fill}>
      {state.routes.map((route, index) => {
        if (!visited.has(route.key)) return null;
        const { options, render } = descriptors[route.key]!;
        const active = index === state.index;
        const reserved = options.home || wide ? 0 : nav.reserved;
        return (
          <Screen
            key={route.key}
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
                      { bottom: reserved, experimental_backgroundImage: palette.sceneFade },
                    ]}
                  />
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
          <PushRevealDrawer
            motion={drawer}
            drawer={sidebar}
            closeLabel={gt("Close menu")}
            dragOpens={onHome}
          >
            {scenes}
            <MatterBottomNav
              items={state.routes.map((route) => {
                const { options } = descriptors[route.key]!;
                return {
                  key: route.key,
                  title: options.title,
                  icon: options.icon,
                  selectedIcon: options.selectedIcon,
                };
              })}
              selectedIndex={state.index}
              onSelect={select}
              metrics={nav}
              visible={!onHome}
            />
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
  sceneFade: { position: "absolute", left: 0, right: 0, height: SCENE_FADE },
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
