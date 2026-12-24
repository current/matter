import { use, useEffect, useState } from "react";

import { SidebarOverlayContext, useShellChrome, useSidebarMode } from "../navigation/shellChrome";
import { useDrawerRevealed } from "./useDrawerMotion";

/** Past the slide, which has settled by about 0.3 s. */
const SLID_MS = 400;

/**
 * Whether the sidebar shows, in whichever form this posture gives it, and has slid in: what its rows
 * read then (a working chat's step) commits new words, and a commit under the slide holds its frames.
 */
export function useSidebarShows(): boolean {
  const chrome = useShellChrome();
  const overlay = use(SidebarOverlayContext);
  const mode = useSidebarMode(chrome);
  const revealed = useDrawerRevealed(chrome.drawer);
  const shows = overlay || mode === "drawer" ? revealed : mode === "column";
  const [slid, setSlid] = useState(shows);
  if (!shows && slid) setSlid(false);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a timer: the rows start reading once the slide has ended
  useEffect(() => {
    if (!shows) return;
    const timer = setTimeout(() => setSlid(true), SLID_MS);
    return () => clearTimeout(timer);
  }, [shows]);
  return shows && slid;
}
