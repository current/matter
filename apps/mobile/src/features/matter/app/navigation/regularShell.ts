import { Dimensions, Platform } from "react-native";

import { currentNativeLayoutMetrics } from "../../../../native/native-layout-metrics";
import { chatOpensInPage } from "./chatPlacement";
import { readHomeNavigation } from "./homeNavigation";
import { readBotMode, readMatterNavigationMode } from "./matterNavigationStore";
import { isSplitShell, windowFold } from "./shellLayout";

/**
 * The sidebar stays beside the page at the iPad's regular width and on the iPhone Duo's inner
 * display; any other iPhone keeps its navigation in landscape too.
 */
export function isRegularShell(window: { readonly width: number; readonly height: number }) {
  return (
    Platform.OS === "ios" &&
    isSplitShell({ width: window.width, height: window.height, isPad: Platform.isPad })
  );
}

/**
 * Whether the shell pins its sidebar beside the page now (`ShellLayout.split`), for code outside
 * React. The window alone can't tell tabletop, where the Duo's inner display keeps its drawer.
 */
export function isSplitShellNow() {
  if (readHomeNavigation()) return false;
  const window = Dimensions.get("window");
  return (
    isRegularShell(window) &&
    windowFold(currentNativeLayoutMetrics(), window)?.axis !== "horizontal"
  );
}

/** Where a chat opens right now, for code outside React (links, notifications). */
export function chatOpensInPageNow() {
  if (readBotMode()) return false;
  return chatOpensInPage({
    wide: isRegularShell(Dimensions.get("window")),
    tabs: readMatterNavigationMode() === "tabs",
    home: readHomeNavigation(),
  });
}
