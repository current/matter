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
import { useState, type ReactNode } from "react";
import { StyleSheet, useWindowDimensions, View } from "react-native";
import { useSharedValue } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Screen, ScreenContainer } from "react-native-screens";

import { MatterColors, MATTER_REGULAR_WIDTH } from "../ui/tokens";
import { bottomNavMetrics } from "./bottomNavLayout";
import { MatterBottomNav } from "./MatterBottomNav";
import { ShellChromeContext } from "./shellChrome";
import { useShellPalette } from "./shellPalette";

export interface MatterShellOptions {
  readonly title: string;
  readonly icon: SFSymbol;
  readonly selectedIcon?: SFSymbol;
  /**
   * Home lays itself out around the nav. Every other scene ends above it, so its last rows stay
   * reachable; content fades out just above the nav.
   */
  readonly ownsBottomEdge?: boolean;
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
    /** Shown beside the scenes at regular width (iPad): the drawer, always open. */
    readonly sidebar: ReactNode;
  };

/**
 * The app's shell: one scene per nav item, Dockside's floating nav over them, and at regular
 * width the drawer as a sidebar. A scene mounts the first time it's chosen and stays mounted
 * (detached while hidden), so each item keeps its place.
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
  const palette = useShellPalette();
  const window = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const homeOffset = useSharedValue(0);
  const focused = state.routes[state.index]!;
  const [visited, setVisited] = useState<ReadonlySet<string>>(() => new Set([focused.key]));
  if (!visited.has(focused.key)) setVisited(new Set(visited).add(focused.key));

  const wide = window.width >= MATTER_REGULAR_WIDTH;
  const nav = bottomNavMetrics({
    count: state.routes.length,
    fontScale: window.fontScale,
    availableWidth: window.width - (wide ? SIDEBAR_WIDTH : 0),
    bottomInset: insets.bottom,
  });
  const chrome = { homeOffset, nav, sidebar: wide };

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

  return (
    <NavigationContent>
      <ShellChromeContext value={chrome}>
        <View style={[styles.fill, styles.row, { backgroundColor: palette.drawer }]}>
          {wide ? <View style={styles.sidebar}>{sidebar}</View> : null}
          <View style={styles.fill}>
            <ScreenContainer style={styles.fill}>
              {state.routes.map((route, index) => {
                if (!visited.has(route.key)) return null;
                const { options, render } = descriptors[route.key]!;
                const active = index === state.index;
                return (
                  <Screen
                    key={route.key}
                    enabled
                    activityState={active ? 2 : 0}
                    style={StyleSheet.absoluteFill}
                    accessibilityElementsHidden={!active}
                    importantForAccessibility={active ? "auto" : "no-hide-descendants"}
                  >
                    {options.ownsBottomEdge ? (
                      render()
                    ) : (
                      <View style={[styles.fill, styles.grouped, { paddingBottom: nav.reserved }]}>
                        {render()}
                        <View
                          pointerEvents="none"
                          style={[
                            styles.sceneFade,
                            {
                              bottom: nav.reserved,
                              experimental_backgroundImage: palette.sceneFade,
                            },
                          ]}
                        />
                      </View>
                    )}
                  </Screen>
                );
              })}
            </ScreenContainer>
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
              rideOffset={
                !wide && descriptors[focused.key]!.options.ownsBottomEdge ? homeOffset : null
              }
            />
          </View>
        </View>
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
