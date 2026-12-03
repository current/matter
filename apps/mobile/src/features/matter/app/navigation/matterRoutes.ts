import type {
  NavigationProp,
  NavigatorScreenParams,
  ParamListBase,
  RouteProp,
} from "@react-navigation/native";
import type { NativeStackNavigationProp } from "@react-navigation/native-stack";
import { useNavigation, useRoute } from "@react-navigation/native";

import type { MatterVoiceModeRouteParams } from "../../../matter-voice/MatterVoiceModeScreen";
import type { MatterSettingsStackParamList } from "../settings/MatterSettingsTab";

export type ChatParams = { readonly environmentId: string; readonly threadId: string };
export type PairMachineParams = {
  readonly pairingUrl?: string;
  readonly autoConnect?: string;
  /** Pair another address for this saved machine instead of adding a new one. */
  readonly routeFor?: string;
};

/** The tab bar's Chats list. `selected` is the chat beside it at regular width. */
export type ChatsStackParamList = {
  Chats: { readonly selected?: ChatParams } | undefined;
  PullRequests: undefined;
  Usage: undefined;
};
export type TasksStackParamList = { Tasks: undefined };
export type CanvasStackParamList = { Canvas: undefined };
export type SettingsStackParamList = MatterSettingsStackParamList;
export type SearchStackParamList = { Search: undefined };

export type PullRequestsStackParamList = { PullRequests: undefined };
export type UsageStackParamList = { Usage: undefined };

/**
 * The shell's sections. With the sidebar: Home, Tasks, Canvas, Pull Requests, Usage and Settings,
 * all in the drawer. With the tab bar: Home, Chats, Tasks, Canvas and Settings, the nav's items.
 */
export type MatterShellParamList = {
  HomeTab: { readonly selected?: ChatParams } | undefined;
  ChatsTab: NavigatorScreenParams<ChatsStackParamList> | undefined;
  TasksTab: NavigatorScreenParams<TasksStackParamList> | undefined;
  CanvasTab: NavigatorScreenParams<CanvasStackParamList> | undefined;
  PullRequestsTab: NavigatorScreenParams<PullRequestsStackParamList> | undefined;
  UsageTab: NavigatorScreenParams<UsageStackParamList> | undefined;
  // No `| undefined` on a stack a link enters below its root: the linking config's nested
  // `initialRouteName` is only typed for a plain NavigatorScreenParams.
  SettingsTab: NavigatorScreenParams<SettingsStackParamList>;
};

export type MatterRootParamList = {
  /** Only while no machine is saved. */
  Welcome: undefined;
  Pair: PairMachineParams | undefined;
  Main: NavigatorScreenParams<MatterShellParamList> | undefined;
  /** Pushed over the shell, so the composer owns the bottom edge. */
  Chat: ChatParams;
  /** The chats' search capsule opens it. */
  Search: undefined;
  PullRequests: undefined;
  Usage: undefined;
  MatterVoiceMode: MatterVoiceModeRouteParams | undefined;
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
