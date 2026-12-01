import type { ScopedThreadRef } from "@t3tools/contracts";
import { useGT } from "gt-react";
import { useState } from "react";

import { useIsAddonEnabled } from "~/addons/useAddonRegistry";
import { toastManager } from "~/components/ui/toast";
import { useThreadShell } from "~/state/entities";
import { MATTER_DESIGN_ADDON_ID } from "../matterDesignRoutes";

// Loaded on use, so the preview carries none of the canvas code until a snapshot.
const loadSnapshot = () => import("./snapshotPreviewToCanvas");

export interface PreviewSnapshotAction {
  readonly run: () => void;
  /** Why the page cannot be snapshotted right now, or null when it can. */
  readonly disabledReason: string | null;
}

/**
 * The preview's "Snapshot to canvas" (its More menu and the command palette): null while the
 * Matter Design add-on is off. The capture runs in the desktop webview, so a page streamed from
 * the environment's own browser (web clients) says so instead; agents reach both through
 * design_import_preview.
 */
export function usePreviewSnapshotAction(input: {
  readonly threadRef: ScopedThreadRef;
  readonly runtimeTabId: string | null;
  /** The page is drawn by this window's desktop webview. */
  readonly desktopPage: boolean;
  /** A page has loaded (not the empty state or a load failure). */
  readonly pageShown: boolean;
}): PreviewSnapshotAction | null {
  const gt = useGT();
  const enabled = useIsAddonEnabled(MATTER_DESIGN_ADDON_ID);
  const projectId = useThreadShell(input.threadRef)?.projectId ?? null;
  const [busy, setBusy] = useState(false);
  if (!enabled) return null;
  const disabledReason = !input.desktopPage
    ? gt("Snapshot reads the page in the desktop app's own browser")
    : !input.pageShown
      ? gt("Open a page to snapshot it")
      : busy
        ? gt("Taking a snapshot…")
        : null;
  const { threadRef, runtimeTabId } = input;
  return {
    disabledReason,
    run: () => {
      if (disabledReason !== null || runtimeTabId === null) {
        if (disabledReason !== null) toastManager.add({ type: "info", title: disabledReason });
        return;
      }
      setBusy(true);
      void loadSnapshot()
        .then(({ snapshotPreviewToCanvas }) =>
          snapshotPreviewToCanvas({ threadRef, runtimeTabId, projectId }),
        )
        .finally(() => setBusy(false));
    },
  };
}
