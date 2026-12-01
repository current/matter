import type { DesignFrame, ScopedThreadRef, ThreadId } from "@t3tools/contracts";
import { DESIGN_LAYER_ATTRIBUTE } from "@t3tools/shared/matterDesign/designCanvasLayers";
import { useGT } from "gt-react";
import { PaletteIcon, XIcon } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";

import { observeResize } from "../../lib/observeResize";
import { cn } from "../../lib/utils";
import { Button } from "../ui/button";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { useCanvasPreviewContext } from "./canvasAssets";
import { selectionSignature, useCanvasEditorStore } from "./canvasStores";
import { useCanvasCache, useCanvasWork } from "./canvasWorkCache";
import { CanvasFramePreview } from "./editor/CanvasFramePreview";
import { indexLayers, layerLabel } from "./editor/canvasSelection";
import type { DesignRenderContext } from "./lib/designCanvas";
import { MatterDesignScope } from "./MatterDesignScope";

/** A selected frame (`layerId` null) or a layer inside it, as the chip's tile shows it. */
export type CanvasSelectionPreview = { frame: DesignFrame; layerId: string | null };

export type CanvasSelectionCardData = {
  /** The first selected objects, up to three, for the tile. */
  previews: readonly CanvasSelectionPreview[];
  /** The work's fonts and images, so the tile draws the selection as the canvas does. */
  previewContext: DesignRenderContext;
  title: string;
  subtitle: string;
  remove: () => void;
};

const MAX_TILE_PREVIEWS = 3;
type SelectionPublication = { surfaces: number; clear?: () => void };
const selectionPublications = new Map<ThreadId, SelectionPublication>();

/**
 * What is selected on the canvas open beside this chat, as a composer chip. The selection
 * reaches the agent through the server's per-turn design context, as identifiers only, so the
 * message stays clean.
 */
export function useCanvasSelectionCard(threadId: ThreadId): CanvasSelectionCardData | null {
  const gt = useGT();
  const { api } = useCanvasCache();
  const beside = useCanvasEditorStore((state) => state.shownBeside[threadId]);
  const selection = useCanvasEditorStore((state) =>
    beside ? state.selection[beside.workId] : undefined,
  );
  const dismissed = useCanvasEditorStore((state) => state.dismissedChip[threadId]);
  const dismiss = useCanvasEditorStore((state) => state.dismissChip);
  // Reads the work the open canvas already loaded; never fetches on its own.
  const { data: work } = useCanvasWork(beside?.workId ?? null, { enabled: false });
  const previewContext = useCanvasPreviewContext(beside?.workId ?? "", work?.assets);
  const signature = selectionSignature(selection);
  const active = Boolean(selection && selection.items.length > 0 && dismissed !== signature);
  const card = ((): CanvasSelectionCardData | null => {
    if (!active || !selection || !work) return null;
    const page = work.pages.find((item) => item.id === selection.pageId);
    const first = selection.items[0]!;
    const frame = page?.frames.find((item) => item.id === first.frameId);
    if (!frame) return null;
    const name =
      first.kind === "frame" ? frame.title : layerLabel(indexLayers(frame.layers), first.layerId);
    const previews = selection.items.slice(0, MAX_TILE_PREVIEWS).flatMap((item) => {
      const itemFrame = page?.frames.find((candidate) => candidate.id === item.frameId);
      return itemFrame
        ? [{ frame: itemFrame, layerId: item.kind === "layer" ? item.layerId : null }]
        : [];
    });
    return {
      previews,
      previewContext,
      remove: () => dismiss(threadId, signature),
      title:
        selection.items.length > 1
          ? gt("{name} + {count} more", { name, count: selection.items.length - 1 })
          : name,
      subtitle:
        first.kind === "frame"
          ? gt("Design frame · {design}", { design: work.title })
          : gt("Selected on the design · {frame}", { frame: frame.title }),
    };
  })();
  // The main and embedded composers can both show this chat; only the last one clears.
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- counts the composers that publish this chat's selection to the server, so the last to unmount clears it.
  useEffect(() => {
    const publication = selectionPublications.get(threadId) ?? { surfaces: 0 };
    publication.surfaces++;
    selectionPublications.set(threadId, publication);
    return () => {
      publication.surfaces--;
      // A replacement composer can mount in the same React commit.
      queueMicrotask(() => {
        if (publication.surfaces > 0 || selectionPublications.get(threadId) !== publication) return;
        selectionPublications.delete(threadId);
        publication.clear?.();
      });
    };
  }, [threadId]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- keeps the server's copy of the selection in step, so the next turn carries exactly what the chip shows.
  useEffect(() => {
    const publication = selectionPublications.get(threadId)!;
    if (!beside) {
      publication.clear?.();
      delete publication.clear;
      return;
    }
    const target = {
      threadId,
      workId: beside.workId,
      pageId: selection?.pageId ?? work?.pages[0]?.id ?? "page-main",
    };
    const timer = setTimeout(() => {
      const items =
        active && selection
          ? selection.items.slice(0, 50).map((item) => ({
              frameId: item.frameId,
              layerId: item.kind === "layer" ? item.layerId : null,
            }))
          : [];
      if (items.length)
        publication.clear = () => {
          void api.setChatSelection({ ...target, items: [] }).catch(() => {});
        };
      else delete publication.clear;
      void api.setChatSelection({ ...target, items }).catch(() => {});
    }, 40);
    return () => clearTimeout(timer);
  }, [active, api, beside, selection, threadId, work]);
  return card;
}

export function CanvasSelectionCard({ card }: { card: CanvasSelectionCardData }) {
  const gt = useGT();
  const removeLabel = gt("Don't send this selection");
  return (
    <div data-canvas-selection-chip="" data-matter-design-selection-chip="">
      <span data-matter-design-selection-tile="">
        <SelectionTile previews={card.previews} context={card.previewContext} />
      </span>
      <span className="flex min-w-0 flex-1 flex-col gap-px">
        <span className="truncate text-xs leading-tight font-medium text-foreground">
          {card.title}
        </span>
        <span className="flex min-w-0 items-center gap-1 text-2xs leading-tight text-muted-foreground">
          <PaletteIcon className="size-3 shrink-0" aria-hidden />
          <span className="truncate">{card.subtitle}</span>
        </span>
      </span>
      <SharedTooltipTrigger
        label={removeLabel}
        render={
          <Button variant="ghost" size="icon-xs" aria-label={removeLabel} onClick={card.remove} />
        }
      >
        <XIcon />
      </SharedTooltipTrigger>
    </div>
  );
}

/** One object fills the tile; several stack like cards, the first at the back. */
function SelectionTile({
  previews,
  context,
}: {
  previews: readonly CanvasSelectionPreview[];
  context: DesignRenderContext;
}) {
  const [first] = previews;
  if (!first) return <PaletteIcon className="size-4" aria-hidden />;
  if (previews.length === 1)
    return (
      <span
        className="flex size-full items-center justify-center overflow-hidden rounded-[inherit]"
        aria-hidden
      >
        <SelectionPreview
          preview={first}
          context={context}
          size={36}
          fit={first.layerId ? 28 : 32}
        />
      </span>
    );
  return (
    <span className="relative block h-7 w-[30px]" aria-hidden>
      {previews.map((preview, index) => (
        <span
          key={`${preview.frame.id}:${preview.layerId ?? ""}`}
          className="absolute flex size-5.5 items-center justify-center overflow-hidden rounded-sm border border-foreground/8 bg-card"
          style={{ left: index * 4, top: index * 3 }}
        >
          <SelectionPreview preview={preview} context={context} size={20} fit={16} />
        </span>
      ))}
    </span>
  );
}

type Box = { x: number; y: number; width: number; height: number };

const sameBox = (a: Box, b: Box) =>
  Math.abs(a.x - b.x) < 0.5 &&
  Math.abs(a.y - b.y) < 0.5 &&
  Math.abs(a.width - b.width) < 0.5 &&
  Math.abs(a.height - b.height) < 0.5;

/**
 * A frame fitted whole, or a layer zoomed to fill a `size` square (fitted within `fit`) with the
 * frame around it cropped. The layer's box is measured from the rendered preview, since flow
 * layout only exists once the frame is in the DOM.
 */
function SelectionPreview({
  preview,
  context,
  size,
  fit,
}: {
  preview: CanvasSelectionPreview;
  context: DesignRenderContext;
  size: number;
  fit: number;
}) {
  const { frame, layerId } = preview;
  const rendered = { ...frame, style: frame.style ?? "" };
  const scaled = useRef<HTMLSpanElement>(null);
  const [layerBox, setLayerBox] = useState<Box | null>(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- measures the layer in the preview's shadow DOM (flow layout exists only once rendered), again as the work's fonts apply.
  useLayoutEffect(() => {
    const host = scaled.current?.firstElementChild;
    if (!host || !layerId) {
      setLayerBox(null);
      return;
    }
    const measure = () => {
      const hostRect = host.getBoundingClientRect();
      if (hostRect.width <= 0) return;
      const rect = host.shadowRoot
        ?.querySelector(`[${DESIGN_LAYER_ATTRIBUTE}="${CSS.escape(layerId)}"]`)
        ?.getBoundingClientRect();
      if (!rect || rect.width <= 0 || rect.height <= 0) {
        setLayerBox(null);
        return;
      }
      const unit = hostRect.width / frame.width;
      const next = {
        x: (rect.left - hostRect.left) / unit,
        y: (rect.top - hostRect.top) / unit,
        width: rect.width / unit,
        height: rect.height / unit,
      };
      setLayerBox((current) => (current && sameBox(current, next) ? current : next));
    };
    measure();
    // Layout size only: the zoom transform never retriggers it.
    return observeResize(host, measure);
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- the frame and the work's fonts change the layer's layout, so it is measured again once they render.
  }, [context, frame.width, layerId, rendered]);
  // One element tree for both shapes, so measuring the layer never remounts the preview.
  const box = layerBox ?? { x: 0, y: 0, width: frame.width, height: frame.height };
  const scale = Math.min(fit / box.width, fit / box.height, layerBox ? 2 : Infinity);
  const x = layerBox ? size / 2 - (box.x + box.width / 2) * scale : 0;
  const y = layerBox ? size / 2 - (box.y + box.height / 2) * scale : 0;
  return (
    <span
      className={cn(
        "relative block shrink-0 overflow-hidden",
        !layerBox && "rounded-sm ring-1 ring-foreground/10",
      )}
      style={
        layerBox
          ? { width: size, height: size }
          : { width: frame.width * scale, height: frame.height * scale }
      }
    >
      <span
        ref={scaled}
        className="absolute top-0 left-0 block origin-top-left"
        style={{ transform: `translate(${x}px, ${y}px) scale(${scale})` }}
      >
        <CanvasFramePreview frame={rendered} context={context} />
      </span>
    </span>
  );
}

function ComposerChip({ threadId }: { threadId: ThreadId }) {
  const card = useCanvasSelectionCard(threadId);
  return card ? <CanvasSelectionCard card={card} /> : null;
}

/** The composer's chip for the design shown beside this chat (loaded lazily by the composer). */
export default function CanvasSelectionChip({ threadRef }: { threadRef: ScopedThreadRef }) {
  return (
    <MatterDesignScope environmentId={threadRef.environmentId}>
      <ComposerChip threadId={threadRef.threadId} />
    </MatterDesignScope>
  );
}
