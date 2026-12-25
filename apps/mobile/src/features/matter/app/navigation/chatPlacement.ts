import {
  CommonActions,
  type NavigationAction,
  type NavigationState,
  type PartialState,
} from "@react-navigation/native";

import type { ChatParams } from "./matterRoutes";

/**
 * Where a chat opens. With a drawer (a phone's Sidebar navigation) or beside the iPad's sidebar it
 * is the page itself, in Home's place, so the drawer opens from it and closes back to it. Under the
 * phone's Tab Bar there is no drawer, and under the Home navigation no sidebar at any width, so it
 * pushes over the shell with Back.
 */
export function chatOpensInPage(shell: {
  readonly wide: boolean;
  readonly tabs: boolean;
  readonly home?: boolean;
}) {
  return !shell.home && (shell.wide || !shell.tabs);
}

function normalizeChatParams(chat: ChatParams): ChatParams {
  const runId = typeof chat.runId === "string" ? chat.runId.trim() : "";
  const requestId = typeof chat.requestId === "string" ? chat.requestId.trim() : "";
  return {
    environmentId: chat.environmentId,
    threadId: chat.threadId,
    ...(runId ? { runId } : {}),
    ...(requestId ? { requestId } : {}),
  };
}

/** Opens a chat from a page outside the shell (Search, a sheet, a link), where it belongs. */
export function openChatAction(chat: ChatParams, inPage: boolean): NavigationAction {
  const params = normalizeChatParams(chat);
  // `pop`: from a page pushed over the shell (Search on a phone), back to the shell rather than a
  // second one pushed over it.
  return inPage
    ? CommonActions.navigate({
        name: "Main",
        params: { screen: "HomeTab", params: { selected: params } },
        pop: true,
      })
    : CommonActions.navigate({ name: "Chat", params });
}

/**
 * The chat pushed over the shell that takes Home's place as the Duo unfolds: the one that shows,
 * whatever it was opened from. A page over it (a room, a sheet) stays, since the native stack only
 * takes pages off its top; the chat follows once that page has gone.
 */
export function pushedChatShowing(
  routes: ReadonlyArray<{ readonly name: string; readonly params?: object }>,
): ChatParams | null {
  const top = routes.length > 1 ? routes.at(-1) : undefined;
  const chat = top?.name === "Chat" ? (top.params as ChatParams | undefined) : undefined;
  return chat?.environmentId && chat.threadId
    ? { environmentId: chat.environmentId, threadId: chat.threadId }
    : null;
}

/** The chat in front: one pushed over the shell, else the one in Home's place. */
export function chatShowing(state: NavigationState | undefined): ChatParams | null {
  const routes = state?.routes ?? [];
  if (routes.length > 1) return pushedChatShowing(routes);
  const shell = routes[0]?.state;
  const page = shell?.routes[shell.index ?? 0];
  if (page?.name !== "HomeTab") return null;
  return (page.params as { readonly selected?: ChatParams } | undefined)?.selected ?? null;
}

type LinkState = PartialState<NavigationState>;

/** A link to a chat (a notification, a shortcut) lands where a chat opens on this device. */
export function withLinkedChatPlacement(state: LinkState, inPage: boolean): LinkState {
  if (!inPage) return state;
  const top = state.routes.at(-1);
  if (top?.name !== "Chat") return state;
  const chat = top.params as ChatParams | undefined;
  if (!chat?.environmentId || !chat.threadId) return state;
  return {
    routes: [
      {
        name: "Main",
        state: {
          routes: [
            {
              name: "HomeTab",
              params: { selected: normalizeChatParams(chat) },
            },
          ],
        },
      },
    ],
  };
}

export function chatKey(chat: ChatParams | null | undefined): string | null {
  return chat ? `${chat.environmentId}:${chat.threadId}` : null;
}
