import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { useRouter } from "@tanstack/react-router";
import { useEffect, useState } from "react";

import { buildThreadRouteParams } from "~/threadRoutes";
import { useCanvasCache } from "../canvasWorkCache";
import { useCanvasEditor } from "../editor/CanvasEditorContext";
import { designFrameAtWidth } from "../lib/designBreakpoints";
import { isMatterDesignPage } from "../matterDesignRoutes";
import { offerDesignCompare } from "./designCompareStore";
import { designCompareFrameId } from "./designCompareTarget";
import { startDesignCompare } from "./startDesignCompare";

/**
 * Compare with build for this editor's frames: null while the canvas has no chat beside it,
 * whose preview the live page opens in. `offer` lists the selected linked frame in the
 * command palette (one caller per editor).
 */
export function useDesignCompare(options: { readonly offer?: boolean } = {}) {
  const editor = useCanvasEditor();
  const cache = useCanvasCache();
  // Optional: editor tests render without a router.
  const router = useRouter({ warn: false });
  const [owner] = useState(() => Symbol("design-compare"));
  const threadRef =
    editor.threadId && cache.environmentId
      ? scopeThreadRef(cache.environmentId, editor.threadId)
      : null;
  const start = threadRef
    ? (frameId: string) => {
        const stored = editor.frame(frameId);
        if (!stored) return;
        // A breakpoint being edited compares at its width.
        const width = editor.breakpointOf({ kind: "frame", frameId });
        const frame = width === null ? stored : designFrameAtWidth(stored, width);
        void startDesignCompare({ threadRef, work: editor.work, frame, api: cache.api }).then(
          (opened) => {
            // The full-size canvas has no preview panel: the chat it is linked to shows it.
            if (opened && router && isMatterDesignPage(router.state.location.pathname))
              void router.navigate({
                to: "/$environmentId/$threadId",
                params: buildThreadRouteParams(threadRef),
              });
          },
        );
      }
    : null;
  const offered = options.offer && start ? designCompareFrameId(editor) : null;
  const offeredTitle = offered ? (editor.frame(offered)?.title ?? "") : "";
  const offerStart = offered && start ? () => start(offered) : null;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- publishes the selected linked frame to the command palette's module store, outside this editor.
  useEffect(() => {
    if (!offerStart) return;
    return offerDesignCompare({ owner, title: offeredTitle, start: offerStart });
  }, [offerStart, offeredTitle, owner]);
  return start;
}
