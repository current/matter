import { Dimensions, Platform } from "react-native";

import { MATTER_REGULAR_WIDTH } from "../ui/tokens";
import { chatOpensInPage } from "./chatPlacement";
import { readMatterNavigationMode } from "./matterNavigationStore";

/** The iPad's regular width shows the sidebar; an iPhone keeps its navigation in landscape too. */
export function isRegularShell(width: number) {
  return Platform.OS === "ios" && Platform.isPad && width >= MATTER_REGULAR_WIDTH;
}

/** Where a chat opens right now, for code outside React (links, notifications). */
export function chatOpensInPageNow() {
  return chatOpensInPage({
    wide: isRegularShell(Dimensions.get("window").width),
    tabs: readMatterNavigationMode() === "tabs",
  });
}
