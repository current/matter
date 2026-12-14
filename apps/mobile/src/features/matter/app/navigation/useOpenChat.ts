import { StackActions } from "@react-navigation/native";
import { EnvironmentId, ThreadId } from "@t3tools/contracts";
import { use } from "react";
import { useWindowDimensions } from "react-native";

import { startOpeningEnvironmentThread } from "../../../../state/threads";

import { chatOpensInPage, openChatAction } from "./chatPlacement";
import { isRegularShell } from "./regularShell";
import { useMatterNavigationMode } from "./matterNavigationStore";
import { useMatterRootNavigation, type ChatParams } from "./matterRoutes";
import { ShellChromeContext } from "./shellChrome";

/**
 * Starts loading a chat a row was touched on, ahead of the tap that opens it, as the desktop
 * sidebar loads on pointerdown. Data only: a touch that becomes a scroll opens nothing.
 */
export function preloadChat(chat: ChatParams) {
  startOpeningEnvironmentThread(
    EnvironmentId.make(chat.environmentId),
    ThreadId.make(chat.threadId),
  );
}

/** Opens a chat where it belongs: in the page under the drawer, beside the sidebar, or pushed. */
export function useOpenChat(): (chat: ChatParams) => void {
  const chrome = use(ShellChromeContext);
  const root = useMatterRootNavigation();
  const wide = isRegularShell(useWindowDimensions());
  const mode = useMatterNavigationMode();
  return (chat) => {
    if (chrome?.openChat) {
      chrome.openChat(chat);
      return;
    }
    root.dispatch(
      openChatAction(
        chat,
        !mode.bot && chatOpensInPage({ wide, tabs: !mode.zen && mode.value === "tabs" }),
      ),
    );
  };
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
  return (chat) => {
    if (chrome?.sidebar && chrome.openChat) chrome.openChat(chat);
    // Push, not navigate: navigating to the focused Chat route would only swap its params.
    else root.dispatch(StackActions.push("Chat", chat));
  };
}
