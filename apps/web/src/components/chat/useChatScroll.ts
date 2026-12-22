import { useEffect, useState, useSyncExternalStore } from "react";

import { useStableCallback } from "../../hooks/useStableCallback";
import { createChatScrollView, type ChatScrollView } from "./chatScrollView";
import { createPageScrollController, type TimelineScrollKey } from "./pageScrollController";

/** One pane's scroller. Its position is remembered per thread, apart from any other pane's. */
export function useChatScroll(pane?: string) {
  const [scroll] = useState(() => createChatScrollView(pane));
  const pill = useSyncExternalStore(scroll.subscribe, scroll.readShownPill);
  return { scroll, pill };
}

/** Page Up, Page Down, Home and End from a composer that has nowhere of its own to scroll. */
export function useChatScrollKeys(
  scroll: ChatScrollView,
  loadOldestHistory?: ((signal: AbortSignal) => Promise<unknown> | undefined) | undefined,
) {
  const [pages] = useState(() =>
    createPageScrollController({
      getContainer: scroll.pageContainer,
      getScrollPaddingBottomPx: () => 0,
    }),
  );
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a held page key scrolls on timers that must stop with the chat
  useEffect(() => () => pages.dispose(), [pages]);

  const onKeyDown = useStableCallback((key: TimelineScrollKey, repeat: boolean) => {
    if (key === "PageUp" || key === "PageDown") {
      scroll.stopReveal();
      pages.handleKeyDown(key);
      return true;
    }
    if (!loadOldestHistory && !scroll.canTravel()) return false;
    if (repeat) return true;
    pages.dispose();
    if (key === "End") scroll.latest();
    else void scroll.reveal(() => 0, { animated: true, prepare: loadOldestHistory });
    return true;
  });
  return { onKeyDown, onKeyUp: pages.handleKeyUp, onRelease: pages.releaseActiveKey };
}
