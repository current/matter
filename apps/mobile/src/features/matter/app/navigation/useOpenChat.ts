import { use } from "react";
import { useWindowDimensions } from "react-native";

import { chatOpensInPage, openChatAction } from "./chatPlacement";
import { isRegularShell } from "./regularShell";
import { useMatterNavigationMode } from "./matterNavigationStore";
import { useMatterRootNavigation, type ChatParams } from "./matterRoutes";
import { ShellChromeContext } from "./shellChrome";

/** Opens a chat where it belongs: in the page under the drawer, beside the sidebar, or pushed. */
export function useOpenChat(): (chat: ChatParams) => void {
  const chrome = use(ShellChromeContext);
  const root = useMatterRootNavigation();
  const wide = isRegularShell(useWindowDimensions().width);
  const mode = useMatterNavigationMode();
  return (chat) => {
    if (chrome?.openChat) {
      chrome.openChat(chat);
      return;
    }
    root.dispatch(openChatAction(chat, chatOpensInPage({ wide, tabs: mode.value === "tabs" })));
  };
}
