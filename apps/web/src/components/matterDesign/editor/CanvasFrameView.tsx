import type { ThreadId } from "@t3tools/contracts/baseSchemas";
import type { DesignFrame } from "@t3tools/contracts/matterDesign/designCanvas";
import { memo, useLayoutEffect, useRef } from "react";
import { useGT } from "gt-react";
import type { DesignRenderContext } from "~/components/matterDesign/lib/designCanvas";
import { ImageIcon, LockIcon } from "../icons";
import { cn } from "~/lib/utils";
import { TreeRowRenameInput } from "../ui/TreeRow";
import { useFadePresence } from "./CanvasAgentActivity";
import { CanvasAgentLiveRain } from "./CanvasAgentLiveRain";
import { canvasBreakpointViewRects, type CanvasBreakpointViewRect } from "./canvasBreakpointViews";
import type { FrameDom } from "./CanvasEditorContext";
import type { CanvasFrameCuller } from "./canvasFrameCulling";
import { BreakpointDeviceIcon } from "../inspector/BreakpointsSection";
import { FRAME_HOST_ATTRIBUTE } from "./canvasSelection";
import { useCanvasAgentProvider } from "./useCanvasAgentProvider";
import { useCanvasFrameRendering } from "./useCanvasFrameRendering";

/** Screen pixels the label row reaches past the frame's sides, so its title lines up with the edge. */
const LABEL_INSET = 6;
/** The label row's height on screen (22px row and 3px gap), for the room it needs above a frame. */
export const CANVAS_FRAME_LABEL_HEIGHT = 25;
/** Below this on-screen width the label keeps its room for the title and drops the size. */
const LABEL_SIZE_MIN_WIDTH = 160;

const UNZOOMED = () => 1;

/** Whether a frame's label has room for its size at this zoom. */
export const frameLabelShowsSize = (frame: Pick<DesignFrame, "width">, zoom: number) =>
  frame.width * zoom >= LABEL_SIZE_MIN_WIDTH;

/**
 * One design frame (see `useCanvasFrameRendering`), with a rendering of each of its breakpoints
 * in a row to its right.
 */
export const CanvasFrameView = memo(function CanvasFrameView({
  workId,
  frame,
  context,
  liveZoom = UNZOOMED,
  showSize = false,
  selected,
  hovered,
  agentActive,
  agentThreadId = null,
  cover = false,
  labelHidden = false,
  canRename = false,
  editingLayerId = null,
  renaming = false,
  culler = null,
  pinned = false,
  activeBreakpoint = null,
  onRename,
  onRenameDone,
  onRegister,
}: {
  /** The work whose motion playback this frame follows. */
  workId: string;
  frame: DesignFrame;
  context: DesignRenderContext;
  /** The live camera's zoom, which the label is drawn at; the viewport keeps it up to date. */
  liveZoom?: () => number;
  /** The label has room for the frame's size (`frameLabelShowsSize`). */
  showSize?: boolean;
  selected: boolean;
  hovered: boolean;
  agentActive: boolean;
  /** Who is writing this frame (the chat's provider), shown beside the label's status dot. */
  agentThreadId?: ThreadId | null;
  /** The work's cover (its library thumbnail): a marker leads the label. */
  cover?: boolean;
  /** Another frame sits where the label would go: the label stays out of its way. */
  labelHidden?: boolean;
  /** The label hints that a double-click renames the frame. */
  canRename?: boolean;
  /** The layer the user is typing in: it keeps its content while the rest of the frame updates. */
  editingLayerId?: string | null;
  /** The frame is renamed in its label: the title becomes a field. */
  renaming?: boolean;
  /** Keeps the frame's layers out of the DOM until it nears the camera (the viewport's). */
  culler?: CanvasFrameCuller | null;
  /** Built and shown wherever the camera is: selected, edited or written by an agent. */
  pinned?: boolean;
  /** The breakpoint view of this frame the user works in (its width), or null. */
  activeBreakpoint?: number | null;
  /** The renamed title, or null when renaming was cancelled. */
  onRename?: (frameId: string, title: string | null) => void;
  /** After Enter or Escape ended a rename: the canvas takes the keyboard back. */
  onRenameDone?: () => void;
  onRegister: (key: string, dom: FrameDom | null, options?: { quiet?: boolean }) => void;
}) {
  const gt = useGT();
  const host = useCanvasFrameRendering({
    viewKey: frame.id,
    workId,
    frame,
    context,
    editingLayerId: activeBreakpoint === null ? editingLayerId : null,
    culler,
    pinned,
    primary: true,
    onRegister,
  });
  // The label is drawn at screen size: scaled back by the zoom, offsets converted to world units.
  // Its `--canvas-zoom` is the live camera's, set here and by the viewport as the camera moves
  // (the world keeps the variable from the frames themselves), and `100%` follows the frame's
  // width while it is being resized.
  const label = useRef<HTMLDivElement>(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- gives a new label the live camera's zoom, which changes outside React
  useLayoutEffect(() => {
    label.current?.style.setProperty("--canvas-zoom", String(liveZoom()));
  }, [liveZoom]);
  // A locked frame is out of reach: its label neither lights up nor offers a rename.
  const locked = frame.locked === true;
  const zoom = "var(--canvas-zoom, 1)";
  const rain = useFadePresence(agentActive);
  return (
    <div
      className="absolute"
      style={{ left: frame.x, top: frame.y, width: frame.width, height: frame.height }}
    >
      <div
        ref={label}
        data-canvas-frame-label={frame.id}
        className={cn(
          "group/frame-label absolute bottom-full flex origin-bottom-left cursor-default items-center pb-0.75 whitespace-nowrap select-none",
          labelHidden && !selected && !renaming && "hidden",
        )}
        style={{
          left: `calc(${-LABEL_INSET}px / ${zoom})`,
          width: `calc(100% * ${zoom} + ${LABEL_INSET * 2}px)`,
          transform: `scale(calc(1 / ${zoom}))`,
        }}
      >
        <div
          // The frame label: the title muted on the canvas, full ink on hover, in the accent
          // while selected; no fill of its own. A locked frame's stays muted.
          // It wraps the rename hint onto a clipped second line whenever the full title and
          // the hint don't both fit, so the hint never shows beside a truncated title.
          className={cn(
            "flex h-[22px] min-w-0 flex-wrap content-start items-center rounded-md px-1.5 text-xs",
            !renaming && "overflow-hidden",
            selected
              ? "text-(--canvas-accent)"
              : locked
                ? "text-muted-foreground"
                : hovered
                  ? "text-foreground"
                  : "text-muted-foreground hover:text-foreground",
          )}
        >
          <span className="flex h-[22px] max-w-full min-w-0 items-center gap-1.5">
            {cover && (
              <span
                role="img"
                aria-label={gt`Cover`}
                data-canvas-cover-marker=""
                className="flex shrink-0"
              >
                <ImageIcon aria-hidden className="size-3" strokeWidth={2} />
              </span>
            )}
            {renaming && onRename ? (
              <span data-canvas-ui="" className="flex w-40 min-w-0">
                <TreeRowRenameInput
                  defaultValue={frame.title}
                  label={gt`Rename frame`}
                  maxLength={120}
                  onCancel={() => onRename(frame.id, null)}
                  onCommit={(value) => onRename(frame.id, value)}
                  onDone={onRenameDone}
                />
              </span>
            ) : (
              <span className="truncate">{frame.title}</span>
            )}
            {/* The layers panel's lock glyph, in the label's colour. */}
            {locked && (
              <span
                role="img"
                aria-label={gt`Locked`}
                data-canvas-frame-locked=""
                className="flex shrink-0"
              >
                <LockIcon className="size-3" strokeWidth={2} />
              </span>
            )}
          </span>
          {canRename && !locked && !renaming && (
            <span
              data-canvas-frame-rename-hint=""
              className="ms-2 hidden h-[22px] shrink-0 items-center text-2xs text-muted-foreground/72 group-hover/frame-label:flex"
            >
              {gt`Double-click to rename`}
            </span>
          )}
        </div>
        {/* The rain runs leftward toward the label, named by who works (or "Working"), with
            the frame's size kept after it. */}
        {rain.mounted && (
          <span
            data-canvas-agent-status=""
            className="ms-auto flex min-w-0 flex-1 items-center justify-end gap-1.5 pe-1.5 transition-opacity duration-400 ease-out motion-reduce:transition-none"
            style={{ opacity: rain.visible ? 1 : 0 }}
          >
            <CanvasAgentLiveRain visible className="max-w-24 flex-1" />
            <CanvasAgentName threadId={agentThreadId} />
          </span>
        )}
        {!selected && showSize && (
          <span
            className={cn(
              "shrink-0 pe-1.5 text-2xs text-muted-foreground/72 tabular-nums group-hover/frame-label:hidden",
              !rain.mounted && "ms-auto",
            )}
          >
            {Math.round(frame.width)} × {Math.round(frame.height)}
          </span>
        )}
      </div>
      {/* Frames sit edge to edge on the canvas: no shadow or outline of their own. */}
      <div ref={host} {...{ [FRAME_HOST_ATTRIBUTE]: frame.id }} className="size-full" />
      {frame.breakpoints?.length
        ? canvasBreakpointViewRects(frame).map((view) => (
            <CanvasBreakpointView
              key={view.key}
              view={view}
              workId={workId}
              frame={frame}
              context={context}
              liveZoom={liveZoom}
              active={activeBreakpoint === view.breakpoint.width}
              editingLayerId={activeBreakpoint === view.breakpoint.width ? editingLayerId : null}
              culler={culler}
              pinned={pinned && activeBreakpoint === view.breakpoint.width}
              onRegister={onRegister}
            />
          ))
        : null}
    </div>
  );
});

/**
 * One breakpoint of a frame, rendered at its width beside the frame (`canvasBreakpointViewRects`):
 * the frame's own content, laid out where its breakpoint rules apply. It moves with the frame
 * (it sits in the frame's wrapper) and is selected into, not dragged on its own.
 */
const CanvasBreakpointView = memo(function CanvasBreakpointView({
  view,
  workId,
  frame,
  context,
  liveZoom,
  active,
  editingLayerId,
  culler,
  pinned,
  onRegister,
}: {
  view: CanvasBreakpointViewRect;
  workId: string;
  frame: DesignFrame;
  context: DesignRenderContext;
  liveZoom: () => number;
  /** The view the user works in: its label shows in the accent. */
  active: boolean;
  editingLayerId: string | null;
  culler: CanvasFrameCuller | null;
  pinned: boolean;
  onRegister: (key: string, dom: FrameDom | null, options?: { quiet?: boolean }) => void;
}) {
  const host = useCanvasFrameRendering({
    viewKey: view.key,
    workId,
    frame,
    context,
    editingLayerId,
    culler,
    pinned,
    primary: false,
    onRegister,
  });
  const label = useRef<HTMLDivElement>(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- gives a new label the live camera's zoom, which changes outside React
  useLayoutEffect(() => {
    label.current?.style.setProperty("--canvas-zoom", String(liveZoom()));
  }, [liveZoom]);
  const zoom = "var(--canvas-zoom, 1)";
  const { width, name } = view.breakpoint;
  return (
    <div
      className="absolute top-0"
      style={{ left: `calc(100% + ${view.offset}px)`, width, height: view.height }}
    >
      <div
        ref={label}
        data-canvas-breakpoint-label={frame.id}
        data-canvas-breakpoint-width={width}
        className="@container absolute bottom-full flex origin-bottom-left cursor-default items-center pb-0.75 whitespace-nowrap select-none"
        style={{
          left: `calc(${-LABEL_INSET}px / ${zoom})`,
          width: `calc(100% * ${zoom} + ${LABEL_INSET * 2}px)`,
          transform: `scale(calc(1 / ${zoom}))`,
        }}
      >
        <div
          className={cn(
            "flex h-[22px] min-w-0 items-center overflow-hidden rounded-md px-1.5 text-xs",
            active ? "text-(--canvas-accent)" : "text-muted-foreground hover:text-foreground",
          )}
        >
          <span className="flex min-w-0 items-center gap-1.5">
            <span aria-hidden className="flex shrink-0 [&_svg]:size-3">
              <BreakpointDeviceIcon width={width} />
            </span>
            <span className="truncate">{name}</span>
          </span>
        </div>
        {/* Its size, from the on-screen width the frame label shows its own at (160px + insets). */}
        <span className="ms-auto hidden shrink-0 pe-1.5 text-2xs text-muted-foreground/72 tabular-nums @min-[172px]:inline">
          {width} × {Math.round(view.height)}
        </span>
        {/* The view being edited: a 1px screen-space outline, drawn in the label's unscaled space. */}
        {active && (
          <div
            aria-hidden
            className="pointer-events-none absolute top-full border border-(--canvas-accent)"
            style={{
              left: LABEL_INSET,
              right: LABEL_INSET,
              height: `calc(${view.height}px * ${zoom})`,
            }}
          />
        )}
      </div>
      <div ref={host} data-canvas-breakpoint-view={view.key} className="size-full" />
    </div>
  );
});

/** Who writes a frame (the chat's provider), or "Working" before that is known. */
function CanvasAgentName({ threadId }: { threadId: ThreadId | null }) {
  const gt = useGT();
  const name = useCanvasAgentProvider(threadId)?.name;
  return (
    <span
      data-canvas-agent-name=""
      className="min-w-0 shrink truncate text-2xs font-medium text-(--canvas-agent)"
    >
      {name ?? gt({ context: "an agent is editing this design frame" })`Working`}
    </span>
  );
}
