import { StackActions } from "@react-navigation/native";
import * as Option from "effect/Option";
import { use } from "react";
import { useWindowDimensions } from "react-native";

import { appAtomRegistry } from "../../../../state/atom-registry";
import { environmentThreadDetails, startOpeningEnvironmentThread } from "../../../../state/threads";

import { chatPreloadTarget } from "../chat/chatCreation";
import { chatOpensInPage, openChatAction } from "./chatPlacement";
import { isRegularShell } from "./regularShell";
import { useHomeNavigation } from "./homeNavigation";
import { useMatterNavigationMode } from "./matterNavigationStore";
import { useMatterRootNavigation, type ChatParams } from "./matterRoutes";
import { ShellChromeContext } from "./shellChrome";

/**
 * Starts loading a chat a row was touched on, ahead of the tap that opens it, as the desktop
 * sidebar loads on pointerdown. Data only: a touch that becomes a scroll opens nothing.
 * Aside sessions use HTTP outside the thread store, and queued creations are skipped inside
 * `startOpeningEnvironmentThread` until delivered.
 */
export function preloadChat(chat: ChatParams) {
  const target = chatPreloadTarget(chat);
  if (target === null) return;
  startOpeningEnvironmentThread(target.environmentId, target.threadId);
}

/** The longest an open waits for the chat's rows; a slower chat shows its empty page. */
const ROWS_WAIT_MS = 150;
let latestOpen = 0;

/**
 * Runs `open` once the chat has rows, so its page arrives drawn. Mounting the page first holds the
 * JS thread, and the rows with it, for longer than reading them takes. A later open wins.
 */
export function openWithRows(chat: ChatParams, open: () => void) {
  latestOpen += 1;
  const turn = latestOpen;
  const target = chatPreloadTarget(chat);
  if (target === null || !startOpeningEnvironmentThread(target.environmentId, target.threadId))
    return open();
  const state = environmentThreadDetails.stateAtom(target);
  const loaded = () => {
    const { data, status } = appAtomRegistry.get(state);
    return Option.isSome(data) || status === "deleted";
  };
  if (loaded()) return open();
  const finish = () => {
    clearTimeout(timer);
    unsubscribe();
    if (turn === latestOpen) open();
  };
  const timer = setTimeout(finish, ROWS_WAIT_MS);
  const unsubscribe = appAtomRegistry.subscribe(state, () => {
    if (loaded()) finish();
  });
}

/** Opens a chat where it belongs: in the page under the drawer, beside the sidebar, or pushed. */
export function useOpenChat(): (chat: ChatParams) => void {
  const chrome = use(ShellChromeContext);
  const root = useMatterRootNavigation();
  const wide = isRegularShell(useWindowDimensions());
  const mode = useMatterNavigationMode();
  const home = useHomeNavigation();
  return (chat) =>
    openWithRows(chat, () => {
      if (chrome?.openChat) {
        chrome.openChat(chat);
        return;
      }
      root.dispatch(
        openChatAction(
          chat,
          !mode.bot && chatOpensInPage({ wide, tabs: !mode.zen && mode.value === "tabs", home }),
        ),
      );
    });
}

/**
 * Search: on the Duo's inner display it is a section (the page half beside the sidebar, or above
 * the tabletop deck), so it never crosses the crease; elsewhere it pushes.
 */
export function useOpenSearch(): () => void {
  const chrome = use(ShellChromeContext);
  const root = useMatterRootNavigation();
  return () => {
    if (chrome?.sections.includes("SearchTab")) chrome.openSection("SearchTab");
    else root.navigate("Search");
  };
}

/**
 * Opens a chat a chat links to (a subagent's, a thread link). Beside the sidebar it takes the
 * page half, as a section does, so nothing crosses the Duo's crease; elsewhere it pushes over the
 * chat with Back.
 */
export function useOpenLinkedChat(): (chat: ChatParams) => void {
  const chrome = use(ShellChromeContext);
  const root = useMatterRootNavigation();
  return (chat) =>
    openWithRows(chat, () => {
      if (chrome?.sidebar && chrome.openChat) chrome.openChat(chat);
      // Push, not navigate: navigating to the focused Chat route would only swap its params.
      else root.dispatch(StackActions.push("Chat", chat));
    });
}
