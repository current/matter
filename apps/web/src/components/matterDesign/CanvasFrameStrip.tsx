import type { DesignFrame } from "@t3tools/contracts/matterDesign/designCanvas";
import { useGT, plural, part } from "gt-react";
import { PaletteIcon } from "lucide-react";
import { useState } from "react";

import { observeResize } from "../../lib/observeResize";
import { cn } from "../../lib/utils";
import { CanvasFramePreview } from "./editor/CanvasFramePreview";
import type { DesignRenderContext } from "./lib/designCanvas";

/** The canvas backdrop, so frames shown outside the editor sit on the same ground. */
const CANVAS_SURFACE_CLASS_NAME = "bg-(--canvas-backdrop)";

/** The strip's 128px less its 12px top padding: what shows of each frame before the crop. */
const THUMB_HEIGHT = 116;
const FRAME_GAP = 18;
/** The strip's 16px side padding. */
const SIDE_PADDING = 16;
/** A 300px card's strip, until the strip measures itself (a slim design rail is narrower). */
const DEFAULT_STRIP_WIDTH = 300;
const MAX_FRAMES = 4;
/** Past MAX_FRAMES the last place shows "+N" for the rest, in a tile this wide. */
const MORE_TILE_WIDTH = 36;
/** Pages taller than a phone are fitted like one; the rest runs off the bottom, as on the canvas. */
const MAX_FITTED_ASPECT = 2.2;

/**
 * One scale for every frame, so their relative sizes read as they do on the canvas. Frames fill
 * the strip's width and are cropped from the top, but the tallest still shows at least its top
 * half. `reserved` px of the width are taken by something else (the "+N" tile and its gap).
 */
function canvasFrameStripScale(
  frames: readonly Pick<DesignFrame, "width" | "height">[],
  innerWidth: number,
  reserved = 0,
) {
  if (frames.length === 0) return 1;
  const totalWidth = frames.reduce((sum, frame) => sum + frame.width, 0);
  const tallest = Math.max(
    ...frames.map((frame) => Math.min(frame.height, frame.width * MAX_FITTED_ASPECT)),
  );
  return Math.min(
    (2 * THUMB_HEIGHT) / tallest,
    (innerWidth - reserved - FRAME_GAP * (frames.length - 1)) / totalWidth,
  );
}

/**
 * Frames in miniature on the canvas backdrop, top-aligned and cropped at the strip's bottom edge,
 * which fades into the surface it sits on. With `onOpenFrame`, each frame is a button named after it.
 */
export function CanvasFrameStrip({
  frames,
  context,
  onOpenFrame,
  frameLabel,
  className,
}: {
  frames: readonly DesignFrame[];
  /** The work's fonts and images, so the miniatures match the frames on the canvas. */
  context?: DesignRenderContext;
  onOpenFrame?: (frame: DesignFrame) => void;
  /** Accessible name of a frame button; defaults to the frame title. */
  frameLabel?: (frame: DesignFrame) => string;
  className?: string;
}) {
  const more = frames.length > MAX_FRAMES ? frames.length - (MAX_FRAMES - 1) : 0;
  const shown = frames.slice(0, more ? MAX_FRAMES - 1 : MAX_FRAMES);
  const [stripWidth, setStripWidth] = useState(DEFAULT_STRIP_WIDTH);
  const measure = (element: HTMLDivElement | null) =>
    element
      ? observeResize(element, ([entry]) => {
          if (entry) setStripWidth(entry.borderBoxSize[0]?.inlineSize ?? DEFAULT_STRIP_WIDTH);
        })
      : undefined;
  const scale = canvasFrameStripScale(
    shown,
    stripWidth - 2 * SIDE_PADDING,
    more ? MORE_TILE_WIDTH + FRAME_GAP : 0,
  );
  const firstMore = frames[shown.length];
  return (
    <div
      ref={measure}
      data-canvas-frame-strip=""
      className={cn(
        "relative flex h-32 shrink-0 items-start justify-center-safe gap-4.5 overflow-clip px-4 pt-3",
        "[mask-image:linear-gradient(to_bottom,black_calc(100%-2rem),transparent)]",
        CANVAS_SURFACE_CLASS_NAME,
        className,
      )}
    >
      {shown.length === 0 ? (
        <PaletteIcon className="m-auto size-6 text-muted-foreground/50" aria-hidden />
      ) : (
        shown.map((frame) => (
          <StripFrame
            key={frame.id}
            frame={frame}
            scale={scale}
            context={context}
            {...(onOpenFrame
              ? { onOpen: () => onOpenFrame(frame), label: frameLabel?.(frame) ?? frame.title }
              : {})}
          />
        ))
      )}
      {more > 0 && firstMore && (
        <MoreFramesTile
          count={more}
          height={Math.min(THUMB_HEIGHT, Math.max(...shown.map((frame) => frame.height * scale)))}
          {...(onOpenFrame ? { onOpen: () => onOpenFrame(firstMore) } : {})}
        />
      )}
    </div>
  );
}

const TILE_RING =
  "ring-1 ring-foreground/6 group-hover/frame:ring-foreground/30 group-focus-visible/frame:ring-foreground/30";

/** "+N" for the frames past the strip's room, in a strip frame's place and outline. */
function MoreFramesTile({
  count,
  height,
  onOpen,
}: {
  count: number;
  height: number;
  onOpen?: () => void;
}) {
  const gt = useGT();
  const label = gt`${plural(
    { count },
    { one: part`${{ count }} more frame`, other: part`${{ count }} more frames` },
  )}`;
  const content = (
    <span
      className={cn(
        "flex shrink-0 items-center justify-center rounded-sm text-xs text-muted-foreground tabular-nums group-hover/frame:font-semibold group-hover/frame:text-foreground",
        TILE_RING,
      )}
      style={{ width: MORE_TILE_WIDTH, height }}
    >
      +{count}
    </span>
  );
  const shell = "group/frame block shrink-0 text-start";
  return onOpen ? (
    <button
      type="button"
      data-canvas-strip-more={count}
      className={cn(shell, "cursor-pointer outline-none")}
      aria-label={label}
      onClick={onOpen}
    >
      {content}
    </button>
  ) : (
    <div data-canvas-strip-more={count} role="img" aria-label={label} className={shell}>
      {content}
    </div>
  );
}

function StripFrame({
  frame,
  scale,
  context,
  onOpen,
  label,
}: {
  frame: DesignFrame;
  scale: number;
  context: DesignRenderContext | undefined;
  onOpen?: () => void;
  label?: string;
}) {
  const preview = { ...frame, style: frame.style ?? "" };
  const width = frame.width * scale;
  const content = (
    <span
      className={cn("block overflow-hidden rounded-sm", TILE_RING)}
      style={{ width, height: frame.height * scale }}
    >
      <span className="block origin-top-left" style={{ transform: `scale(${scale})` }}>
        <CanvasFramePreview frame={preview} {...(context ? { context } : {})} />
      </span>
    </span>
  );
  const shell = "group/frame block shrink-0 text-start";
  return onOpen ? (
    <button
      type="button"
      className={cn(shell, "cursor-pointer outline-none")}
      style={{ width }}
      aria-label={label}
      onClick={onOpen}
    >
      {content}
    </button>
  ) : (
    <div className={shell} style={{ width }}>
      {content}
    </div>
  );
}
