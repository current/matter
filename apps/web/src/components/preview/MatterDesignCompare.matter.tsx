import type { PreviewViewportSetting, ScopedThreadRef } from "@t3tools/contracts";
import { useGT } from "gt-react";
import { Columns2Icon, LayersIcon, XIcon } from "lucide-react";
import { useEffect, useState, type ReactNode, type Ref, type RefObject } from "react";

import { useBrowserSurfaceStore } from "~/browser/browserSurfaceStore";
import type { ServerBrowserHandle } from "~/browser/ServerBrowserSurface";
import { observeResize } from "~/lib/observeResize";
import { cn } from "~/lib/utils";
import { useThreadPreviewState } from "~/previewStateStore";
import {
  closeDesignComparison,
  designCompareKey,
  updateDesignComparison,
  useDesignCompareStore,
  type DesignComparison,
} from "../matterDesign/compare/designCompareStore";
import { COMPACT_SLIDER_CLASS_NAME, compactSliderFill } from "../matterDesign/ui/compactSlider";
import { IconButton } from "../matterDesign/ui/icon-button";
import { Toggle, ToggleGroup } from "../ui/toggle-group";

/** Where the page's viewport is drawn inside the preview body, and screen px per page px. */
interface PageBox {
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
  readonly unit: number;
  /** Height of the page's own bar (a streamed tab's control strip) above its viewport area. */
  readonly chrome?: number;
}

/**
 * Matter fork: the preview panel's body, plus Compare with build. While the tab compares a
 * design frame it shows the frame over the page (overlay) or in a column beside it; without a
 * comparison it is the body in one plain flex row.
 */
export function MatterDesignCompareBody(props: {
  readonly bodyRef: Ref<HTMLDivElement>;
  readonly threadRef: ScopedThreadRef;
  readonly tabId: string | null;
  readonly runtimeTabId: string | null;
  readonly zoomFactor: number;
  /** A server-streamed tab's surface; null for a desktop webview tab. */
  readonly serverSurface: RefObject<ServerBrowserHandle | null> | null;
  readonly children: ReactNode;
}) {
  const { bodyRef, children, threadRef, tabId, runtimeTabId, zoomFactor, serverSurface } = props;
  const compareKey = tabId ? designCompareKey(threadRef, tabId) : null;
  const comparison = useDesignCompareStore((state) =>
    compareKey ? state.byTab[compareKey] : undefined,
  );
  const [root, setRoot] = useState<HTMLDivElement | null>(null);
  const side = comparison?.mode === "side";
  const draw = (box: PageBox | null) =>
    !comparison ? null : side ? (
      <SideDesign box={box} comparison={comparison} />
    ) : box ? (
      <PageOverlay box={box} comparison={comparison} />
    ) : null;
  return (
    <div className="relative flex min-h-0 flex-1 flex-col" data-matter-design-compare="">
      {comparison && compareKey && side ? (
        <CompareToolbar compareKey={compareKey} comparison={comparison} />
      ) : null}
      <div ref={setRoot} className="relative flex min-h-0 flex-1">
        {/* Side by side, a streamed page sizes its canvas by its own aspect instead of
            letterboxing it to the column's centre, so page and frame both start under their
            headers. Taller pages still fit the column (centred, as the surface maps input). */}
        <div
          ref={bodyRef}
          className={cn(
            "relative min-h-0 flex-1 overflow-hidden",
            side && "[&_canvas.object-contain]:h-auto [&_canvas.object-contain]:max-h-full",
          )}
        >
          {children}
        </div>
        {comparison && compareKey ? (
          <>
            {root && serverSurface ? (
              <ServerPageBox
                root={root}
                surface={serverSurface}
                threadRef={threadRef}
                tabId={tabId!}
              >
                {draw}
              </ServerPageBox>
            ) : root && runtimeTabId ? (
              <DesktopPageBox runtimeTabId={runtimeTabId} zoomFactor={zoomFactor}>
                {draw}
              </DesktopPageBox>
            ) : (
              draw(null)
            )}
            {side ? null : (
              <CompareToolbar compareKey={compareKey} comparison={comparison} floating />
            )}
          </>
        ) : null}
      </div>
    </div>
  );
}

/** Whether a preview tab shows a comparison, and how: the panel hides its device toolbar beside one. */
export function useDesignComparisonMode(threadRef: ScopedThreadRef, tabId: string | null) {
  const key = tabId ? designCompareKey(threadRef, tabId) : null;
  return useDesignCompareStore((state) => (key ? (state.byTab[key]?.mode ?? null) : null));
}

/**
 * The frame in the column beside the page, at the page's top and scale so the two read row by
 * row, centred with the page's own side inset on both sides; a column narrower than the page
 * (a scrollbar's gutter) scales it down rather than clipping its right edge. Before the page has
 * painted, the frame fits the column instead.
 */
function SideDesign({ box, comparison }: { box: PageBox | null; comparison: DesignComparison }) {
  const gt = useGT();
  const [aside, setAside] = useState<HTMLElement | null>(null);
  const [columnWidth, setColumnWidth] = useState<number | null>(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- reads the column's inner width from the DOM whenever it resizes.
  useEffect(() => {
    if (!aside) return;
    const measure = () => setColumnWidth(aside.clientWidth);
    measure();
    return observeResize(aside, measure);
  }, [aside]);
  const placed = box && columnWidth !== null ? sideDesignBox(box, comparison, columnWidth) : null;
  return (
    <aside
      ref={setAside}
      data-design-compare-side=""
      className="relative w-1/2 min-w-0 shrink-0 scrollbar-gutter-both overflow-x-hidden overflow-y-auto border-s border-border"
    >
      {box?.chrome ? (
        // Mirrors the page's control strip, so both columns start their picture at one line.
        <div
          className="sticky top-0 z-10 flex items-center gap-1.5 border-b border-border bg-background px-2 text-xs text-muted-foreground"
          style={{ height: box.chrome }}
        >
          <span className="truncate">{gt("Design")}</span>
          <span className="shrink-0 tabular-nums text-muted-foreground/72">
            {comparison.width} × {comparison.height}
          </span>
        </div>
      ) : null}
      {placed ? (
        <img
          alt={comparison.title}
          src={comparison.imageUrl}
          draggable={false}
          className="absolute block max-w-none select-none"
          style={placed}
        />
      ) : (
        <div className="flex min-h-full p-4">
          <img
            alt={comparison.title}
            src={comparison.imageUrl}
            draggable={false}
            className="m-auto block h-auto max-w-full select-none"
            style={{ width: comparison.width }}
          />
        </div>
      )}
    </aside>
  );
}

function sideDesignBox(box: PageBox, comparison: DesignComparison, columnWidth: number) {
  const inset = Math.max(0, box.left);
  const width = Math.max(0, Math.min(comparison.width * box.unit, columnWidth - 2 * inset));
  return {
    left: (columnWidth - width) / 2,
    top: box.top,
    width,
    height: (width * comparison.height) / comparison.width,
  };
}

/** The frame image over the page's viewport, at page pixels; it takes no pointer input. */
function PageOverlay({ box, comparison }: { box: PageBox; comparison: DesignComparison }) {
  return (
    <div
      aria-hidden
      data-design-compare-overlay=""
      className="pointer-events-none absolute z-40 overflow-hidden"
      style={{ left: box.left, top: box.top, width: box.width, height: box.height }}
    >
      <img
        alt=""
        src={comparison.imageUrl}
        draggable={false}
        className="block max-w-none select-none"
        style={{
          width: comparison.width * box.unit,
          height: comparison.height * box.unit,
          opacity: comparison.opacity,
        }}
      />
    </div>
  );
}

/** A desktop webview reports where its viewport sits in the slot, as the agent cursor reads it. */
function DesktopPageBox({
  runtimeTabId,
  zoomFactor,
  children,
}: {
  runtimeTabId: string;
  zoomFactor: number;
  children: (box: PageBox | null) => ReactNode;
}) {
  const content = useBrowserSurfaceStore((state) => state.byTabId[runtimeTabId]?.content ?? null);
  return children(
    content
      ? {
          left: content.x - content.scrollLeft,
          top: content.y - content.scrollTop,
          width: content.width,
          height: content.height,
          unit: zoomFactor * content.scale,
        }
      : null,
  );
}

const sizedViewport = (setting: PreviewViewportSetting | undefined) =>
  setting && setting._tag !== "fill" ? { width: setting.width, height: setting.height } : null;

/** A streamed tab draws its viewport into a canvas, letterboxed to the viewport's aspect. */
function ServerPageBox(props: {
  root: HTMLElement;
  surface: RefObject<ServerBrowserHandle | null>;
  threadRef: ScopedThreadRef;
  tabId: string;
  children: (box: PageBox | null) => ReactNode;
}) {
  const session = useThreadPreviewState(props.threadRef).sessions[props.tabId];
  const viewport = sizedViewport(session?.viewport);
  const zoom = session?.zoomFactor ?? 1;
  const viewportWidth = viewport?.width ?? null;
  const viewportHeight = viewport?.height ?? null;
  const { root, surface } = props;
  const [box, setBox] = useState<PageBox | null>(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- measures the streamed canvas's box in the DOM whenever it or the panel resizes.
  useEffect(() => {
    let stopResize: (() => void) | undefined;
    const attach = () => {
      const canvas = surface.current?.canvas();
      if (!canvas) return false;
      const measure = () => {
        const rect = canvas.getBoundingClientRect();
        const origin = root.getBoundingClientRect();
        const chrome = rect.top - origin.top;
        if (viewportWidth === null || viewportHeight === null) {
          setBox({
            left: rect.left - origin.left,
            top: rect.top - origin.top,
            width: rect.width,
            height: rect.height,
            unit: zoom,
            chrome,
          });
          return;
        }
        const fit = Math.min(rect.width / viewportWidth, rect.height / viewportHeight);
        const width = viewportWidth * fit;
        const height = viewportHeight * fit;
        setBox({
          left: rect.left - origin.left + (rect.width - width) / 2,
          top: rect.top - origin.top + (rect.height - height) / 2,
          width,
          height,
          unit: fit * zoom,
          chrome,
        });
      };
      measure();
      stopResize = observeResize([canvas, root], measure);
      return true;
    };
    if (attach()) return () => stopResize?.();
    // The surface offers its canvas only once the stream paints a frame, which sizes the canvas.
    const mutations = new MutationObserver(() => {
      if (attach()) mutations.disconnect();
    });
    mutations.observe(root, {
      childList: true,
      subtree: true,
      attributeFilter: ["width", "height"],
    });
    return () => {
      mutations.disconnect();
      stopResize?.();
    };
  }, [surface, root, viewportWidth, viewportHeight, zoom]);
  return props.children(box);
}

function CompareToolbar({
  compareKey,
  comparison,
  floating = false,
}: {
  compareKey: string;
  comparison: DesignComparison;
  floating?: boolean;
}) {
  const gt = useGT();
  const percent = Math.round(comparison.opacity * 100);
  const sliderStyle = compactSliderFill(comparison.opacity);
  return (
    <div
      data-design-compare-toolbar=""
      className={cn(
        "flex items-center gap-2 text-xs",
        floating
          ? "absolute bottom-3 left-1/2 z-40 max-w-[calc(100%-1.5rem)] -translate-x-1/2 rounded-lg border border-border bg-popover py-1 ps-2.5 pe-1 text-popover-foreground shadow-lg/5"
          : "h-9.5 shrink-0 border-b border-border/70 bg-background ps-3 pe-1.5",
      )}
    >
      <span className="min-w-0 flex-1 truncate text-muted-foreground">{comparison.title}</span>
      <ToggleGroup
        aria-label={gt("Comparison view")}
        className="shrink-0"
        value={[comparison.mode]}
        onValueChange={(value) => {
          const mode = value[0];
          if (mode === "overlay" || mode === "side") updateDesignComparison(compareKey, { mode });
        }}
      >
        <Toggle aria-label={gt("Overlay on the page")} value="overlay">
          <LayersIcon className="size-3.5" />
        </Toggle>
        <Toggle aria-label={gt("Side by side")} value="side">
          <Columns2Icon className="size-3.5" />
        </Toggle>
      </ToggleGroup>
      {comparison.mode === "overlay" ? (
        <>
          <input
            aria-label={gt("Design opacity")}
            className={cn(COMPACT_SLIDER_CLASS_NAME, "w-24 shrink-0")}
            type="range"
            min={0}
            max={100}
            step={5}
            value={percent}
            style={sliderStyle}
            onChange={(event) =>
              updateDesignComparison(compareKey, {
                opacity: Number(event.currentTarget.value) / 100,
              })
            }
          />
          <span aria-hidden className="w-8 shrink-0 text-end text-muted-foreground tabular-nums">
            {percent}%
          </span>
        </>
      ) : null}
      <IconButton
        label={gt("Close comparison")}
        tooltip={gt("Close comparison")}
        onClick={() => closeDesignComparison(compareKey)}
      >
        <XIcon />
      </IconButton>
    </div>
  );
}
