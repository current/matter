import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import {
  isAtomCommandInterrupted,
  runAtomCommand,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import type { CanvasWork } from "@t3tools/contracts/matterDesign/canvasLibrary";
import type { DesignFrame } from "@t3tools/contracts/matterDesign/designCanvas";
import {
  designCompareViewport,
  resolveDesignFrameLiveUrl,
} from "@t3tools/contracts/matterDesign/designLiveUrl";
import type { PreviewSessionSnapshot, PreviewViewportSetting } from "@t3tools/contracts/preview";
import {
  designTokenDeclarations,
  withDesignTokenStyle,
} from "@t3tools/shared/matterDesign/designCanvasTokens";
import { msg } from "gt-react";

import { commitBrowserViewportChange } from "~/browser/browserViewportActions";
import { isPreviewAvailableFor } from "~/browser/previewRuntime";
import { previewRuntimeTabId } from "~/browser/previewRuntimeTabId";
import { mSource as m } from "gt-react";
import { matterErrorText } from "../../../addons/matterErrorText";
import { readThreadPreviewState, setActivePreviewTab } from "~/previewStateStore";
import { rightPanelHostRef, useRightPanelStore } from "~/rightPanelStore";
import { appAtomRegistry } from "~/rpc/atomRegistry";
import { previewEnvironment } from "~/state/preview";
import { openPreviewSession } from "../../preview/openPreviewSession";
import { toastManager } from "../../ui/toast";
import { loadCanvasAssets } from "../canvasAssets";
import type { MatterDesignApi } from "../lib/matterDesignApi";
import { designCompareKey, showDesignComparison } from "./designCompareStore";

const sessionUrl = (session: PreviewSessionSnapshot) =>
  session.navStatus._tag === "Idle" ? null : session.navStatus.url;

/** The page a route resolves against: the chat's active preview tab, else any open one. */
function previewBaseUrl(threadRef: ScopedThreadRef): string | null {
  const state = readThreadPreviewState(threadRef);
  const active = state.activeTabId ? state.sessions[state.activeTabId] : undefined;
  return (
    (active ? sessionUrl(active) : null) ??
    Object.values(state.sessions)
      .map(sessionUrl)
      .find((url) => url !== null) ??
    null
  );
}

const fail = (title: string, description?: string) =>
  void toastManager.add({ type: "error", title, ...(description ? { description } : {}) });

/** The frame drawn by the canvas's own exporter at the screen's density, tokens included. */
async function renderFrame(
  work: CanvasWork,
  frame: DesignFrame,
  api: Pick<MatterDesignApi, "getAsset">,
) {
  const { exportCanvasTarget } = await import("../lib/canvasExport");
  const tokens = designTokenDeclarations(work.tokens, work.tokenTheme);
  const scale = typeof window !== "undefined" && window.devicePixelRatio >= 1.5 ? "2x" : "1x";
  return exportCanvasTarget(
    {
      frame: withDesignTokenStyle(frame, tokens),
      layerId: null,
      rect: { x: 0, y: 0, width: frame.width, height: frame.height },
    },
    await loadCanvasAssets(work.id, work.assets, api),
    scale,
    "png",
  );
}

/** Opens the frame's live page beside the chat, at the frame's width; resolves to its tab. */
async function openLivePage(
  threadRef: ScopedThreadRef,
  url: string,
  viewport: PreviewViewportSetting,
): Promise<string | null> {
  const state = readThreadPreviewState(threadRef);
  const existing = Object.values(state.sessions).find((session) => sessionUrl(session) === url);
  if (existing) {
    setActivePreviewTab(threadRef, existing.tabId);
    useRightPanelStore.getState().openBrowser(threadRef, existing.tabId);
    // The resize reports its own failure; the comparison still opens at the tab's width.
    await commitBrowserViewportChange(
      {
        threadRef,
        tabId: existing.tabId,
        runtimeTabId: previewRuntimeTabId(threadRef, state.serverEpoch, existing.tabId),
      },
      viewport,
    ).catch(() => undefined);
    return existing.tabId;
  }
  const result = await openPreviewSession({
    openPreview: (input) => runAtomCommand(appAtomRegistry, previewEnvironment.open, input),
    threadRef,
    url,
    viewport,
  });
  if (result._tag === "Failure") {
    if (!isAtomCommandInterrupted(result))
      fail(
        m(msg("Couldn't open the live page")),
        thrownErrorMessage(squashAtomCommandFailure(result), m) ?? undefined,
      );
    return null;
  }
  useRightPanelStore.getState().openBrowser(threadRef, result.value.tabId);
  return result.value.tabId;
}

/**
 * Compare with build: the frame's linked page opens in the chat's preview at the frame's width,
 * with the frame shown against it. False when nothing opened (each reason is a toast).
 */
export async function startDesignCompare(input: {
  readonly threadRef: ScopedThreadRef;
  readonly work: CanvasWork;
  readonly frame: DesignFrame;
  readonly api: Pick<MatterDesignApi, "getAsset">;
}): Promise<boolean> {
  // Read before any await: a side chat pane that unmounts meanwhile drops its host mapping.
  const threadRef = rightPanelHostRef(input.threadRef);
  const { frame } = input;
  if (!frame.liveUrl) return false;
  if (!isPreviewAvailableFor(threadRef.environmentId)) {
    fail(m(msg("The preview browser is unavailable here")));
    return false;
  }
  const url = resolveDesignFrameLiveUrl(frame.liveUrl, previewBaseUrl(threadRef));
  if (url === null) {
    fail(
      m(msg("Open your app in the preview first")),
      m(msg`${{ route: frame.liveUrl }} is a route, so it opens on the site the preview shows.`),
    );
    return false;
  }
  let image: Blob;
  try {
    image = await renderFrame(input.work, frame, input.api);
  } catch (cause) {
    fail(m(msg("Couldn't render the frame")), matterErrorText(cause));
    return false;
  }
  const tabId = await openLivePage(threadRef, url, {
    _tag: "freeform",
    ...designCompareViewport(frame),
  });
  if (tabId === null) return false;
  showDesignComparison(designCompareKey(threadRef, tabId), {
    title: frame.title,
    imageUrl: URL.createObjectURL(image),
    width: frame.width,
    height: frame.height,
  });
  return true;
}
