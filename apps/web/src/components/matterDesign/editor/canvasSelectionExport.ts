import { matterErrorText } from "../../../addons/matterErrorText";
import { ClipboardApiUnavailableError } from "../../../hooks/useCopyToClipboard";
import type { CanvasExportEntry, CanvasWork } from "@t3tools/contracts/matterDesign/canvasLibrary";
import type { DesignFrame } from "@t3tools/contracts/matterDesign/designCanvas";
import type { CanvasCodeFlavor } from "@t3tools/shared/matterDesign/designCanvasCode";
import {
  designFrameTokenMode,
  designTokenModes,
  designWorkTokenDeclarations,
  designWorkTokens,
  withDesignTokenStyle,
} from "@t3tools/shared/matterDesign/designCanvasTokens";
import { msg, plural, part } from "gt-react";
import { mSource as m } from "gt-react";
import { downloadBlob } from "../lib/downloadBlob";
import type { CanvasExportTarget } from "~/components/matterDesign/lib/canvasExport";
import {
  combinedPdfOrder,
  combinedPdfQuality,
  defaultExportEntry,
  exportFileName,
  preferredExportFormat,
  textExportLabel,
} from "~/components/matterDesign/lib/canvasExportSettings";
import { toastManager } from "../../ui/toast";
import { loadCanvasAssets } from "../canvasAssets";
import { selectionKey, type CanvasSelectionItem } from "../canvasStores";
import type { CanvasEditorApi } from "./CanvasEditorContext";
import { isTextOnly, layerLabel } from "./canvasSelection";
import { runCanvasJob } from "./canvasToasts";

/** A frame or layer ready to render, with its box on the canvas for ordering and copying. */
export type CanvasExportNode = {
  item: CanvasSelectionItem;
  label: string;
  target: CanvasExportTarget;
  origin: { x: number; y: number };
};

/** The rows saved on a node, kept in each node's own data. */
export const exportEntriesOf = (editor: CanvasEditorApi, item: CanvasSelectionItem) =>
  editor.page.exportSettings?.[selectionKey(item)];

/** The file label: the layer name, else the first 20 characters of its text. */
function exportNodeLabel(editor: CanvasEditorApi, item: CanvasSelectionItem): string {
  const frame = editor.frame(item.frameId);
  if (item.kind === "frame") return frame?.title ?? m(msg("Frame"));
  const index = editor.layers(item.frameId);
  const node = index?.nodes.get(item.layerId);
  if (!index || !node) return frame?.title ?? m(msg("Layer"));
  if (node.type === "element" && node.attributes["data-name"]?.trim())
    return node.attributes["data-name"].trim();
  const text =
    node.type === "text"
      ? node.text
      : isTextOnly(index, node.id)
        ? node.children
            .map((child) => index.nodes.get(child))
            .map((child) => (child?.type === "text" ? child.text : ""))
            .join(" ")
        : "";
  return text.trim() ? textExportLabel(text) : layerLabel(index, item.layerId);
}

/**
 * What to render for each item. A layer's rectangle comes from the live layout, converted
 * to frame pixels, so the export matches what the canvas shows.
 */
function exportNodes(
  editor: CanvasEditorApi,
  items: readonly CanvasSelectionItem[],
): CanvasExportNode[] {
  const tokens = designWorkTokenDeclarations(editor.work);
  return items.flatMap((item): CanvasExportNode[] => {
    const saved = editor.frame(item.frameId);
    if (!saved) return [];
    const frame = withDesignTokenStyle(saved, tokens(saved));
    const label = exportNodeLabel(editor, item);
    if (item.kind === "frame")
      return [
        {
          item,
          label,
          target: {
            frame,
            layerId: null,
            rect: { x: 0, y: 0, width: frame.width, height: frame.height },
          },
          origin: { x: frame.x, y: frame.y },
        },
      ];
    // Off camera, a frame may not hold its layers yet (⌘⇧E exports every row on the page).
    editor.buildFrame(item.frameId);
    const root = editor.elementFor({ kind: "frame", frameId: item.frameId });
    const element = editor.elementFor(item);
    if (!root || !element) return [];
    const frameBox = root.getBoundingClientRect();
    const box = element.getBoundingClientRect();
    const scale = frameBox.width / frame.width || 1;
    const rect = {
      x: (box.left - frameBox.left) / scale,
      y: (box.top - frameBox.top) / scale,
      width: box.width / scale,
      height: box.height / scale,
    };
    if (rect.width < 1 || rect.height < 1) return [];
    return [
      {
        item,
        label,
        target: { frame, layerId: item.layerId, rect },
        origin: { x: frame.x + rect.x, y: frame.y + rect.y },
      },
    ];
  });
}

/** One frame or layer as an image file, rendered the way an export row renders it. */
export async function renderCanvasSelectionImage(
  editor: CanvasEditorApi,
  item: CanvasSelectionItem,
  format: "png" | "jpg",
): Promise<Blob | null> {
  const [node] = exportNodes(editor, [item]);
  if (!node) return null;
  const { exportCanvasTarget } = await import("~/components/matterDesign/lib/canvasExport");
  const assets = await loadCanvasAssets(editor.work.id, editor.work.assets);
  return exportCanvasTarget(node.target, assets, "1x", format);
}

/** ⌘⇧E: the selection, else every node on the page that has export rows. */
export function exportShortcutItems(editor: CanvasEditorApi): CanvasSelectionItem[] {
  if (editor.selection.length > 0) return [...editor.selection];
  return Object.keys(editor.page.exportSettings ?? {}).flatMap((key): CanvasSelectionItem[] => {
    const [kind, frameId, layerId] = key.split(":");
    if (!frameId || !editor.frame(frameId)) return [];
    if (kind === "frame") return [{ kind: "frame", frameId }];
    return layerId && editor.layers(frameId)?.nodes.has(layerId)
      ? [{ kind: "layer", frameId, layerId }]
      : [];
  });
}

/**
 * Every node × every row becomes its own file, one after another. Nodes without rows use
 * the default row. Returns the number of files saved.
 */
async function exportNodeFiles(
  editor: CanvasEditorApi,
  items: readonly CanvasSelectionItem[],
): Promise<number> {
  const nodes = exportNodes(editor, items);
  if (nodes.length === 0) return 0;
  const { exportCanvasTarget, exportCanvasTargetsPdf } =
    await import("~/components/matterDesign/lib/canvasExport");
  const assets = await loadCanvasAssets(editor.work.id, editor.work.assets);
  const fallback: readonly CanvasExportEntry[] = [defaultExportEntry(preferredExportFormat())];
  let files = 0;
  for (const node of nodes) {
    const entries = exportEntriesOf(editor, node.item) ?? fallback;
    for (const entry of entries) {
      const blob =
        entry.format === "pdf"
          ? await exportCanvasTargetsPdf([node.target], assets, entry.quality ?? "high", node.label)
          : await exportCanvasTarget(node.target, assets, entry.scale, entry.format, {
              durationMs: entry.durationMs,
              fps: entry.fps,
              // Video is opaque where the page colour has alpha: the colour alone, unblended.
              pageColor: editor.page.color?.slice(0, 7),
            });
      downloadBlob(blob, exportFileName(node.label, entry.suffix, entry.format));
      files++;
    }
  }
  return files;
}

/** "Export combined PDF": one page per node, in reading order. */
async function exportCombinedPdf(
  editor: CanvasEditorApi,
  items: readonly CanvasSelectionItem[],
): Promise<number> {
  const nodes = combinedPdfOrder(
    exportNodes(editor, items).map((node) => ({
      node,
      box: { ...node.origin, width: node.target.rect.width, height: node.target.rect.height },
    })),
  ).map(({ node }) => node);
  if (nodes.length === 0) return 0;
  const { exportCanvasTargetsPdf } = await import("~/components/matterDesign/lib/canvasExport");
  const quality = combinedPdfQuality(nodes.map((node) => exportEntriesOf(editor, node.item)));
  const label = nodes.length === 1 ? nodes[0]!.label : "Combined";
  downloadBlob(
    await exportCanvasTargetsPdf(
      nodes.map((node) => node.target),
      await loadCanvasAssets(editor.work.id, editor.work.assets),
      quality,
      label,
    ),
    exportFileName(label, "", "pdf"),
  );
  return 1;
}

/** ⇧⌘C: the selection at the screen's pixel ratio, composited when several. */
async function copySelectionAsPng(editor: CanvasEditorApi, items: readonly CanvasSelectionItem[]) {
  const nodes = exportNodes(editor, items);
  if (nodes.length === 0) return false;
  // Browsers offer no clipboard on a plain http address.
  const clipboard: Clipboard | undefined = navigator.clipboard;
  if (!clipboard || typeof ClipboardItem === "undefined")
    throw new Error(
      m(msg("Image copying is unavailable. Use a secure browser connection or save the image.")),
    );
  // Safari allows a copy only within the click, so nothing is awaited before the write.
  await clipboard.write([
    new ClipboardItem({
      "image/png": Promise.all([
        import("~/components/matterDesign/lib/canvasExport"),
        loadCanvasAssets(editor.work.id, editor.work.assets),
      ]).then(([{ exportCanvasComposite }, assets]) =>
        exportCanvasComposite(
          nodes.map(({ target, origin }) => ({ target, origin })),
          assets,
          Math.max(1, window.devicePixelRatio || 1),
        ),
      ),
    }),
  ]);
  return true;
}

/** ⌥R and ⌥T: one node as a React component, with inline styles or Tailwind. */
/** The mode a frame renders in when it is not the work's default, for its code's `data-mode`. */
function exportTokenMode(work: CanvasWork, frame: DesignFrame): string | undefined {
  const page = work.pages.find((item) => item.frames.some((other) => other.id === frame.id));
  const mode = designFrameTokenMode(work, page, frame);
  return mode === undefined || mode === designTokenModes(work)[0]!.id ? undefined : mode;
}

async function copySelectionAsCode(
  editor: CanvasEditorApi,
  item: CanvasSelectionItem,
  flavor: CanvasCodeFlavor,
) {
  const frame = editor.frame(item.frameId);
  if (!frame) return false;
  const clipboard: Clipboard | undefined = navigator.clipboard;
  if (!clipboard) throw new ClipboardApiUnavailableError({ target: "text" });
  const work = editor.work;
  const title = `${work.title} / ${exportNodeLabel(editor, item)}`;
  const code = import("@t3tools/shared/matterDesign/designCanvasCode").then(
    ({ canvasNodeToReact }) =>
      canvasNodeToReact({
        frame,
        layerId: item.kind === "layer" ? item.layerId : null,
        flavor,
        title,
        date: new Date(),
        tokens: designWorkTokens(work),
        tokenModes: designTokenModes(work),
        tokenMode: exportTokenMode(work, frame),
        work,
      }),
  );
  if (typeof ClipboardItem === "undefined") await clipboard.writeText(await code);
  else
    await clipboard.write([
      new ClipboardItem({
        "text/plain": code.then((text) => new Blob([text], { type: "text/plain" })),
      }),
    ]);
  return true;
}

const clipboardDenied = (cause: unknown) =>
  cause instanceof DOMException && cause.name === "NotAllowedError";

/**
 * The shared feedback for export and copy commands, wherever they are started. Exports run
 * under the app's progress toast, which turns into their success or error toast.
 */
export function makeCanvasExportActions(editor: CanvasEditorApi) {
  const failure = (title: string) => (cause: unknown) => ({
    title: clipboardDenied(cause)
      ? m(msg("Clipboard access denied. Allow clipboard permissions and try again."))
      : title,
    description: clipboardDenied(cause) ? undefined : matterErrorText(cause),
  });
  const failed = (title: string) => (cause: unknown) =>
    toastManager.add({ type: "error", ...failure(title)(cause) });
  const exportJob = (job: () => Promise<number>, inlineProgress = false) =>
    runCanvasJob(inlineProgress ? null : m(msg("Exporting…")), job, {
      success: (files) =>
        files > 0
          ? m(
              msg`${plural(
                { count: files },
                {
                  one: part`Exported ${{ count: files }} file`,
                  other: part`Exported ${{ count: files }} files`,
                },
              )}`,
            )
          : null,
      failure: failure(m(msg("Export failed"))),
    });
  return {
    /** `inlineProgress`: the caller shows the job's progress itself, so no progress toast. */
    exportFiles: (
      items: readonly CanvasSelectionItem[],
      options?: { readonly inlineProgress?: boolean },
    ) => exportJob(() => exportNodeFiles(editor, items), options?.inlineProgress),
    exportCombinedPdf: (items: readonly CanvasSelectionItem[]) =>
      exportJob(() => exportCombinedPdf(editor, items)),
    copyPng: (items: readonly CanvasSelectionItem[]) =>
      copySelectionAsPng(editor, items).then(
        (copied) => {
          if (copied) toastManager.add({ type: "success", title: m(msg("Copied as PNG")) });
        },
        failed(m(msg("Copy as PNG failed"))),
      ),
    copyCode: (item: CanvasSelectionItem, flavor: CanvasCodeFlavor) =>
      copySelectionAsCode(editor, item, flavor).then(
        (copied) => {
          if (copied)
            toastManager.add({
              type: "success",
              title:
                flavor === "css"
                  ? m(msg("Copied as React"))
                  : m(msg("Copied as React with Tailwind")),
            });
        },
        failed(m(msg("Copy failed"))),
      ),
  };
}
