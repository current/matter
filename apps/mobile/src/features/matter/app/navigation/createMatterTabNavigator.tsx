import {
  createNavigatorFactory,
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
import { useState } from "react";
import { Platform, type NativeSyntheticEvent } from "react-native";
import { Tabs, type TabSelectedEvent, type TabSelectionRejectedEvent } from "react-native-screens";

import { useMatterTint } from "../ui/tokens";

export interface MatterTabOptions {
  readonly title: string;
  readonly icon: SFSymbol;
  readonly selectedIcon?: SFSymbol;
  /** iOS 26's search tab: detached at the trailing edge, its field in the bar. */
  readonly search?: boolean;
  readonly badge?: string;
}

type MatterTabNavigatorProps = DefaultNavigatorOptions<
  ParamListBase,
  string | undefined,
  TabNavigationState<ParamListBase>,
  MatterTabOptions,
  MatterTabEvents,
  unknown
> &
  TabRouterOptions;

/**
 * Tabs as a real UITabBarController (react-native-screens' Tabs.Host): Liquid Glass, the search
 * tab, and on iPad the sidebar-adaptable tab bar. A tab renders once it has been chosen.
 */
function MatterTabNavigator({
  id,
  initialRouteName,
  backBehavior,
  children,
  screenOptions,
  screenListeners,
}: MatterTabNavigatorProps) {
  const { state, descriptors, navigation, NavigationContent } = useNavigationBuilder<
    TabNavigationState<ParamListBase>,
    TabRouterOptions,
    TabActionHelpers<ParamListBase>,
    MatterTabOptions,
    MatterTabEvents
  >(TabRouter, { id, initialRouteName, backBehavior, children, screenOptions, screenListeners });
  const tint = useMatterTint();
  const [provenance, setProvenance] = useState(0);
  const focusedKey = state.routes[state.index]!.key;
  const [visited, setVisited] = useState<ReadonlySet<string>>(() => new Set([focusedKey]));
  if (!visited.has(focusedKey)) setVisited(new Set(visited).add(focusedKey));
  return (
    <NavigationContent>
      <Tabs.Host
        navStateRequest={{ selectedScreenKey: focusedKey, baseProvenance: provenance }}
        ios={{
          tabBarTintColor: tint,
          tabBarControllerMode: Platform.OS === "ios" && Platform.isPad ? "tabSidebar" : "tabBar",
        }}
        onTabSelectionRejected={({
          nativeEvent,
        }: NativeSyntheticEvent<TabSelectionRejectedEvent>) =>
          setProvenance(nativeEvent.provenance)
        }
        onTabSelected={({ nativeEvent }: NativeSyntheticEvent<TabSelectedEvent>) => {
          setProvenance(nativeEvent.provenance);
          if (nativeEvent.actionOrigin === "programmaticJs") return;
          const route = state.routes.find((r) => r.key === nativeEvent.selectedScreenKey);
          if (!route || route.key === focusedKey) return;
          navigation.dispatch({ ...TabActions.jumpTo(route.name), target: state.key });
        }}
      >
        {state.routes.map((route) => {
          const { options, render } = descriptors[route.key]!;
          const ready = visited.has(route.key);
          return (
            <Tabs.Screen
              key={route.key}
              screenKey={route.key}
              title={options.title}
              badgeValue={options.badge}
              tabBarItemAccessibilityLabel={options.title}
              ios={{
                icon: { type: "sfSymbol", name: options.icon },
                selectedIcon: options.selectedIcon
                  ? { type: "sfSymbol", name: options.selectedIcon }
                  : undefined,
                role: options.search ? "search" : undefined,
                // iOS 27 detaches the search tab only while it activates its field.
                automaticallyActivatesSearch: options.search ? true : undefined,
                contentReady: ready,
              }}
            >
              {ready ? render() : null}
            </Tabs.Screen>
          );
        })}
      </Tabs.Host>
    </NavigationContent>
  );
}

type MatterTabEvents = Record<string, never>;

type MatterTabTypeBag<ParamList extends ParamListBase> = NavigatorTypeBag<
  ParamList,
  string | undefined,
  TabNavigationState<ParamList>,
  MatterTabOptions,
  MatterTabEvents,
  {
    [RouteName in keyof ParamList]: NavigationProp<
      ParamList,
      RouteName,
      string | undefined,
      TabNavigationState<ParamList>,
      MatterTabOptions,
      MatterTabEvents
    >;
  },
  typeof MatterTabNavigator
>;

export function createMatterTabNavigator<const ParamList extends ParamListBase>(): TypedNavigator<
  MatterTabTypeBag<ParamList>
> {
  return createNavigatorFactory(MatterTabNavigator)();
}
