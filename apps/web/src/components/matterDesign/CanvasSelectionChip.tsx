import type { ThreadId } from "@t3tools/contracts/baseSchemas";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { useGT } from "gt-react";
import { FrameIcon, LayersIcon, XIcon } from "lucide-react";
import { useEffect } from "react";

import { Button } from "../ui/button";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import {
  type CanvasBreakpointView,
  selectionSignature,
  useCanvasEditorStore,
} from "./canvasStores";
import { useCanvasCache, useCanvasWork } from "./canvasWorkCache";
import { indexLayers, layerLabel } from "./editor/canvasSelection";
import { MatterDesignScope } from "./MatterDesignScope";

export type CanvasSelectionCardData = {
  kind: "frame" | "layer";
  /** What is selected, and for a layer the frame it sits in. */
  label: string;
  remove: () => void;
};

/** The breakpoint view an item is in (null: the frame's own width). */
const breakpointOf = (
  item: { frameId: string; breakpoint?: number | null | undefined },
  active: CanvasBreakpointView | undefined,
) =>
  item.breakpoint !== undefined
    ? item.breakpoint
    : active?.frameId === item.frameId
      ? active.width
      : null;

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
  const activeBreakpoint = useCanvasEditorStore((state) =>
    beside ? state.breakpoints[beside.workId] : undefined,
  );
  const dismissed = useCanvasEditorStore((state) => state.dismissedChip[threadId]);
  const dismiss = useCanvasEditorStore((state) => state.dismissChip);
  // Reads the work the open canvas already loaded; never fetches on its own.
  const { data: work } = useCanvasWork(beside?.workId ?? null, { enabled: false });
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
    const shown =
      selection.items.length > 1
        ? gt`${{ name }} + ${{ count: selection.items.length - 1 }} more`
        : name;
    const width = breakpointOf(first, activeBreakpoint);
    const breakpoint = frame.breakpoints?.find((item) => item.width === width);
    return {
      kind: first.kind,
      label: [
        first.kind === "frame" ? shown : gt`${{ selection: shown }} · ${{ frame: frame.title }}`,
        breakpoint?.name,
      ]
        .filter(Boolean)
        .join(" · "),
      remove: () => dismiss(threadId, signature),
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
          ? selection.items.slice(0, 50).map((item) => {
              const breakpoint = breakpointOf(item, activeBreakpoint);
              return {
                frameId: item.frameId,
                layerId: item.kind === "layer" ? item.layerId : null,
                ...(breakpoint === null ? {} : { breakpoint }),
              };
            })
          : [];
      if (items.length)
        publication.clear = () => {
          void api.setChatSelection({ ...target, items: [] }).catch(() => {});
        };
      else delete publication.clear;
      void api.setChatSelection({ ...target, items }).catch(() => {});
    }, 40);
    return () => clearTimeout(timer);
  }, [active, activeBreakpoint, api, beside, selection, threadId, work]);
  return card;
}

/** The text after the label's last spaced separator ("Overview - Desktop" → " - Desktop"). */
const LABEL_TAIL = /\s[-–—·/|]\s[^-–—·/|]{1,24}$/u;

/** One line: the selection's glyph and name (a layer with its frame), and ×. */
export function CanvasSelectionCard({ card }: { card: CanvasSelectionCardData }) {
  const gt = useGT();
  const removeLabel = gt`Don't send this selection`;
  const Glyph = card.kind === "frame" ? FrameIcon : LayersIcon;
  // A long label is cut before its last segment, so it never ends on a dangling separator.
  const tail = LABEL_TAIL.exec(card.label)?.[0] ?? "";
  const head = card.label.slice(0, card.label.length - tail.length);
  return (
    <div data-canvas-selection-chip="" data-matter-design-selection-chip="">
      <Glyph className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
      <SharedTooltipTrigger
        label={card.label}
        render={
          <span
            data-matter-design-selection-chip-label=""
            className="flex min-w-0 flex-1 text-xs leading-tight whitespace-pre text-foreground"
          />
        }
      >
        <span data-matter-design-selection-chip-head="" className="min-w-0 truncate">
          {head}
        </span>
        {tail && <span className="shrink-0">{tail}</span>}
      </SharedTooltipTrigger>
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
