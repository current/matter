import type {
  NavigationProp,
  NavigatorScreenParams,
  ParamListBase,
  RouteProp,
} from "@react-navigation/native";
import type { NativeStackNavigationProp } from "@react-navigation/native-stack";
import { useNavigation, useRoute } from "@react-navigation/native";

import type { MatterSettingsStackParamList } from "../settings/MatterSettingsTab";

export type ChatParams = { readonly environmentId: string; readonly threadId: string };
export type PairMachineParams = {
  readonly pairingUrl?: string;
  readonly autoConnect?: string;
  /** Pair another address for this saved machine instead of adding a new one. */
  readonly routeFor?: string;
};

export type ChatsStackParamList = {
  /** `selected` is the chat beside the list at regular width. */
  Chats: { readonly selected?: ChatParams } | undefined;
  PullRequests: undefined;
  Usage: undefined;
};
export type TasksStackParamList = { Tasks: undefined };
export type CanvasStackParamList = { Canvas: undefined };
export type SettingsStackParamList = MatterSettingsStackParamList;
export type SearchStackParamList = { Search: undefined };

export type MatterTabParamList = {
  // No `| undefined` on stacks a link enters below their root: the linking config's nested
  // `initialRouteName` is only typed for a plain NavigatorScreenParams.
  ChatsTab: NavigatorScreenParams<ChatsStackParamList>;
  TasksTab: NavigatorScreenParams<TasksStackParamList> | undefined;
  CanvasTab: NavigatorScreenParams<CanvasStackParamList> | undefined;
  SettingsTab: NavigatorScreenParams<SettingsStackParamList>;
  SearchTab: NavigatorScreenParams<SearchStackParamList> | undefined;
};

export type MatterRootParamList = {
  /** Only while no machine is saved. */
  Welcome: undefined;
  Pair: PairMachineParams | undefined;
  Main: NavigatorScreenParams<MatterTabParamList> | undefined;
  /** Pushed over the tabs, so the composer owns the bottom edge as the tab bar slides away. */
  Chat: ChatParams;
  PairMachine: PairMachineParams | undefined;
  Account: undefined;
};

/**
 * The new app's screens see their own navigator's routes, not the classic RootNavigator that
 * `useNavigation()` is typed for app-wide.
 */
export function useMatterNavigation<ParamList extends ParamListBase = MatterRootParamList>() {
  return useNavigation<NativeStackNavigationProp<ParamList>>();
}

/** Navigates the root stack from any screen inside it (tabs included). */
export function useMatterRootNavigation(): NavigationProp<MatterRootParamList> {
  const navigation = useNavigation<NavigationProp<ParamListBase>>();
  let root = navigation;
  while (root.getParent()) root = root.getParent()!;
  return root as unknown as NavigationProp<MatterRootParamList>;
}

export function useMatterRoute<
  ParamList extends ParamListBase,
  RouteName extends keyof ParamList,
>() {
  return useRoute<RouteProp<ParamList, RouteName>>();
}
