import {
  CommonActions,
  StackActions,
  type NavigationAction,
  type NavigationState,
  type PartialState,
} from "@react-navigation/native";

import { chatKey } from "./chatPlacement";
import type { ChatParams } from "./matterRoutes";

type StateRoute = NavigationState["routes"][number];

/** The chat an action opens through the classic app's `Thread` route, or null for any other. */
export function classicThreadChat(action: NavigationAction): ChatParams | null {
  const payload = action.payload as
    | { readonly name?: unknown; readonly params?: Readonly<Record<string, unknown>> }
    | undefined;
  if (payload?.name !== "Thread") return null;
  const environmentId = payload.params?.environmentId;
  const threadId = payload.params?.threadId;
  return typeof environmentId === "string" && typeof threadId === "string"
    ? { environmentId, threadId }
    : null;
}

/**
 * Classic screens mounted beside `Chat` (the Agents sheet, Files, Review) open chats through the
 * classic `Thread` route, which this app lacks, so React Navigation drops them silently. This lands
 * them on `Chat` as `useOpenLinkedChat` would; asked for the chat under it, the asker closes.
 */
export function classicThreadRedirect(
  action: NavigationAction,
  root: NavigationState,
  sidebar: boolean,
): NavigationAction | null {
  const chat = classicThreadChat(action);
  if (chat === null) return null;
  const asker = root.routes.findIndex((route) => route.key === action.source);
  const under = asker > 0 ? root.routes[asker - 1] : root.routes[root.index];
  if (under === undefined) return null;
  if (chatKey(shownChat(under)) === chatKey(chat)) {
    return asker > 0 ? { ...StackActions.pop(root.routes.length - asker), target: root.key } : null;
  }
  if (under.name === "Main" && sidebar) {
    return {
      ...CommonActions.navigate(
        "Main",
        { screen: "HomeTab", params: { selected: chat } },
        { pop: true },
      ),
      target: root.key,
    };
  }
  // A sheet gives way to the chat, as the classic app's replace did; anything else pushes it.
  return asker > 0 && action.type === "REPLACE"
    ? { ...StackActions.replace("Chat", chat), source: root.routes[asker]!.key, target: root.key }
    : { ...StackActions.push("Chat", chat), target: root.key };
}

/** The chat a root route shows: a pushed chat, or the one in Home's place. */
function shownChat(route: StateRoute): ChatParams | undefined {
  if (route.name === "Chat") return route.params as ChatParams | undefined;
  if (route.name !== "Main") return undefined;
  const shell = route.state as PartialState<NavigationState> | NavigationState | undefined;
  const home = shell?.routes.find((candidate) => candidate.name === "HomeTab");
  return (home?.params as { readonly selected?: ChatParams } | undefined)?.selected;
}
