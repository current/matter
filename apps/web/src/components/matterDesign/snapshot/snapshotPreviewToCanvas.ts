import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import type { ProjectId } from "@t3tools/contracts/baseSchemas";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import type { CanvasWork } from "@t3tools/contracts/matterDesign/canvasLibrary";
import type { PreviewSnapshot } from "@t3tools/contracts/matterDesign/previewSnapshot";
import { previewSnapshotCaptureExpression } from "@t3tools/shared/matterDesign/previewSnapshotCapture";
import { msg } from "gt-react";

import { browserSurfaceElementId } from "~/browser/browserSurfaceStore";
import { toastManager } from "~/components/ui/toast";
import { mSource as m } from "gt-react";
import { matterErrorText } from "../../../addons/matterErrorText";
import { randomUUID } from "~/lib/utils";
import { rightPanelHostRef, useRightPanelStore } from "~/rightPanelStore";
import { openCanvasPane } from "../canvasPaneOpen";
import { useCanvasEditorStore } from "../canvasStores";
import { matterDesignSurfaceId } from "../matterDesignSurface";
import { matterDesignApiFor } from "../rpc/matterDesignRpcApi";

/** Dropped lines a toast shows before "and N more". */
const TOAST_DROPPED_LINES = 3;

/** The desktop preview's webview for a tab, where the capture runs in the page itself. */
export const previewWebview = (runtimeTabId: string) =>
  document.getElementById(browserSurfaceElementId(runtimeTabId))?.querySelector("webview") ?? null;

/**
 * Where a snapshot goes: the work open beside this chat (on the page it shows), else the work
 * this chat used last, else a new work in the chat's project named after the page.
 */
async function snapshotTarget(input: {
  readonly threadRef: ScopedThreadRef;
  readonly projectId: ProjectId | null;
  readonly title: string;
}): Promise<{ work: CanvasWork; pageId: string }> {
  const { threadRef } = input;
  const api = matterDesignApiFor(threadRef.environmentId);
  const chatPage = (work: CanvasWork) =>
    work.chats.find((chat) => chat.threadId === threadRef.threadId)?.pageId;
  const pageOf = (work: CanvasWork, preferred: string | null | undefined) =>
    work.pages.some((page) => page.id === preferred) ? preferred! : work.pages[0]!.id;

  const beside = useCanvasEditorStore.getState().shownBeside[threadRef.threadId]?.workId;
  if (beside) {
    const work = await api.get({ workId: beside });
    const surface = useRightPanelStore
      .getState()
      .byThreadKey[scopedThreadKey(rightPanelHostRef(threadRef))]?.surfaces.find(
        (entry) => entry.id === matterDesignSurfaceId(beside),
      );
    const shown = surface?.kind === "design" ? surface.pageId : null;
    return { work, pageId: pageOf(work, shown ?? chatPage(work)) };
  }
  const [recent] = (await api.list({ threadId: threadRef.threadId, limit: 1 })).works;
  if (recent) {
    const work = await api.get({ workId: recent.id });
    return { work, pageId: pageOf(work, chatPage(work)) };
  }
  const created = await api.create({
    id: randomUUID(),
    title: input.title,
    projectId: input.projectId,
  });
  const work = await api.bindChat({
    workId: created.id,
    pageId: created.pages[0]!.id,
    threadId: threadRef.threadId,
  });
  return { work, pageId: created.pages[0]!.id };
}

const pageTitle = (snapshot: PreviewSnapshot) => {
  if (snapshot.title.trim()) return snapshot.title.trim().slice(0, 120);
  try {
    return new URL(snapshot.url).host || m(msg("Snapshot"));
  } catch {
    return m(msg("Snapshot"));
  }
};

/**
 * "Snapshot to canvas": captures what the desktop preview shows, imports it as a new frame
 * (the server flattens it and runs the canvas sanitizer), then opens the canvas on that frame.
 */
export async function snapshotPreviewToCanvas(input: {
  readonly threadRef: ScopedThreadRef;
  readonly runtimeTabId: string;
  readonly projectId: ProjectId | null;
}): Promise<void> {
  const failed = (cause: unknown) => {
    toastManager.add({
      type: "error",
      title: m(msg("Could not snapshot the page")),
      description: matterErrorText(cause),
    });
  };
  const webview = previewWebview(input.runtimeTabId);
  if (!webview) {
    failed(new Error(m(msg("The page is not open in this window's preview."))));
    return;
  }
  try {
    // Untrusted page output: the server decodes it and imports it through the sanitizer.
    const snapshot = (await webview.executeJavaScript(
      previewSnapshotCaptureExpression(),
    )) as PreviewSnapshot;
    const target = await snapshotTarget({
      threadRef: input.threadRef,
      projectId: input.projectId,
      title: pageTitle(snapshot),
    });
    const result = await matterDesignApiFor(input.threadRef.environmentId).importSnapshot({
      workId: target.work.id,
      pageId: target.pageId,
      snapshot,
    });
    openCanvasPane(input.threadRef, result.work.id, result.pageId);
    useCanvasEditorStore.getState().requestReveal({
      workId: result.work.id,
      pageId: result.pageId,
      items: [{ kind: "frame", frameId: result.frameId }],
    });
    const shown = result.dropped.slice(0, TOAST_DROPPED_LINES);
    const more = result.dropped.length - shown.length;
    toastManager.add({
      type: "success",
      title: m(msg`Snapshot added to ${{ work: result.work.title }}`),
      ...(shown.length > 0
        ? {
            description: [
              ...shown,
              ...(more > 0 ? [m(msg`and ${{ count: more }} more`)] : []),
            ].join(" · "),
          }
        : {}),
    });
  } catch (cause) {
    failed(cause);
  }
}
