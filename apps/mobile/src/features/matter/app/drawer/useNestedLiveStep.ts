import { useAtomValue } from "@effect/atom-react";
import { deriveLiveActivityPhrase } from "@t3tools/client-runtime/matter/live-activity-summary";
import { Atom } from "effect/reactivity";
import { useMessages } from "gt-react-native";
import { use } from "react";

import { environmentThreadDetails } from "../../../../state/threads";
import { SidebarOverlayContext, useShellChrome, useSidebarMode } from "../navigation/shellChrome";
import type { DrawerChatsEntry } from "./drawerChats";
import { useDrawerRevealed } from "./useDrawerMotion";

const NO_THREAD_ATOM = Atom.make(null);

/** Whether the sidebar shows, in whichever form this posture gives it. */
function useSidebarShows(): boolean {
  const chrome = useShellChrome();
  const overlay = use(SidebarOverlayContext);
  const mode = useSidebarMode(chrome);
  const revealed = useDrawerRevealed(chrome.drawer);
  return overlay || mode === "drawer" ? revealed : mode === "column";
}

/**
 * What a working subagent is doing now, from its own thread, as the Mac Timeline's nested rows
 * say it; null while it isn't answering or says nothing yet. Read only while the sidebar shows:
 * the list holds a handful of these rows, and a shut drawer holds no thread open.
 */
export function useNestedLiveStep(entry: Extract<DrawerChatsEntry, { type: "chat" }>) {
  const messages = useMessages();
  const shows = useSidebarShows();
  const works = entry.state.tone === "running" && entry.preview.kind === "responding";
  const phrase = useAtomValue(
    works && shows ? environmentThreadDetails.threadAtom(entry.item.ref) : NO_THREAD_ATOM,
    (thread) =>
      thread === null
        ? null
        : deriveLiveActivityPhrase(thread.projection, entry.item.title, messages),
  );
  return { phrase, shows, runs: entry.state.tone === "running" };
}
