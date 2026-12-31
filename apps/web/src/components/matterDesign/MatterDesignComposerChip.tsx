import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { lazy, Suspense } from "react";

import { useIsAddonEnabled } from "../../addons/useAddonRegistry";
import { useCanvasEditorStore } from "./canvasStores";
import { MATTER_DESIGN_ADDON_ID } from "./matterDesignRoutes";

const CanvasSelectionChip = lazy(() => import("./CanvasSelectionChip"));

/**
 * One line in the composer: while a design is open beside this chat, what is selected on it
 * shows as a removable chip (and reaches the agent with the next turn).
 */
export function MatterDesignComposerChip({ threadRef }: { threadRef: ScopedThreadRef }) {
  const enabled = useIsAddonEnabled(MATTER_DESIGN_ADDON_ID);
  const beside = useCanvasEditorStore((state) => state.shownBeside[threadRef.threadId]);
  if (!enabled || !beside) return null;
  return (
    <Suspense fallback={null}>
      <CanvasSelectionChip threadRef={threadRef} />
    </Suspense>
  );
}
