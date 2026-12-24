import { use } from "react";

import { SidebarOverlayContext, useShellChrome, useSidebarMode } from "../navigation/shellChrome";
import { useDrawerRevealed } from "./useDrawerMotion";

/** Whether the sidebar shows, in whichever form this posture gives it. */
export function useSidebarShows(): boolean {
  const chrome = useShellChrome();
  const overlay = use(SidebarOverlayContext);
  const mode = useSidebarMode(chrome);
  const revealed = useDrawerRevealed(chrome.drawer);
  return overlay || mode === "drawer" ? revealed : mode === "column";
}
