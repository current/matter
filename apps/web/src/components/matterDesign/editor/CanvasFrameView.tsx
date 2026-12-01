import type { DesignFrame, ThreadId } from "@t3tools/contracts";
import { memo, useLayoutEffect, useRef } from "react";
import { useGT } from "gt-react";
import {
  attachDesignFrameRenderer,
  type DesignFrameRenderer,
  type DesignRenderContext,
} from "~/components/matterDesign/lib/designCanvas";
import { ImageIcon, LockIcon } from "../icons";
import { cn } from "~/lib/utils";
import { TreeRowRenameInput } from "../ui/TreeRow";
import { rememberRemovedLayers, useFadePresence } from "./CanvasAgentActivity";
import { CanvasAgentLiveRain } from "./CanvasAgentLiveRain";
import type { FrameDom } from "./CanvasEditorContext";
import { FRAME_HOST_ATTRIBUTE } from "./canvasSelection";
import { useCanvasAgentProvider } from "./useCanvasAgentProvider";
import { watchCanvasFrameMotion } from "./canvasMotion";

/** Screen pixels the label row reaches past the frame's sides, so its title lines up with the edge. */
const LABEL_INSET = 6;
/** The label row's height on screen (22px row and 3px gap), for the room it needs above a frame. */
export const CANVAS_FRAME_LABEL_HEIGHT = 25;
/** Below this on-screen width the label keeps its room for the title and drops the size. */
const LABEL_SIZE_MIN_WIDTH = 160;

/**
 * One design frame. Its content lives in an open shadow root built from the layer model; there
 * is no iframe, so the editor can hit-test, measure and edit layers directly. Updates patch
 * that DOM by layer ID, so one changed layer changes one element.
 */
export const CanvasFrameView = memo(function CanvasFrameView({
  workId,
  frame,
  context,
  zoom,
  selected,
  hovered,
  agentActive,
  agentThreadId = null,
  cover = false,
  labelHidden = false,
  canRename = false,
  editingLayerId = null,
  renaming = false,
  onRename,
  onRenameDone,
  onRegister,
}: {
  /** The work whose motion playback this frame follows. */
  workId: string;
  frame: DesignFrame;
  context: DesignRenderContext;
  zoom: number;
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
  /** The renamed title, or null when renaming was cancelled. */
  onRename?: (frameId: string, title: string | null) => void;
  /** After Enter or Escape ended a rename: the canvas takes the keyboard back. */
  onRenameDone?: () => void;
  onRegister: (frameId: string, dom: FrameDom | null) => void;
}) {
  const gt = useGT();
  const host = useRef<HTMLDivElement>(null);
  const renderer = useRef<{ shadow: ShadowRoot; frame: DesignFrameRenderer } | null>(null);
  const registered = useRef<string | null>(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- attaches the frame renderer to the host's shadow root, a DOM tree React does not own
  useLayoutEffect(() => {
    const element = host.current!;
    const shadow = element.shadowRoot ?? element.attachShadow({ mode: "open" });
    if (renderer.current?.shadow !== shadow)
      renderer.current = { shadow, frame: attachDesignFrameRenderer(shadow, { shaders: "live" }) };
    return () => {
      registered.current = null;
      onRegister(frame.id, null);
    };
  }, [frame.id, onRegister]);
  const motion = useRef<ReturnType<typeof watchCanvasFrameMotion> | null>(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- applies the work's motion playback (a store outside React) to the frame root, which React does not own
  useLayoutEffect(() => {
    const watch = watchCanvasFrameMotion(workId, frame.id, renderer.current!.frame.root);
    motion.current = watch;
    return () => {
      motion.current = null;
      watch.stop();
    };
  }, [workId, frame.id]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- frees the WebGL contexts and still frames the frame's shader layers hold
  useLayoutEffect(() => () => renderer.current?.frame.dispose(), []);
  const previousLayers = useRef(frame.layers);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- patches the shadow DOM by layer ID when the frame's content changes
  useLayoutEffect(() => {
    const current = renderer.current;
    if (!current) return;
    // Where removed layers were, for the agent's delete flash, before they leave the DOM.
    if (previousLayers.current !== frame.layers) {
      const kept = new Set(frame.layers.nodes.map((node) => node.id));
      const gone = previousLayers.current.nodes.flatMap((node) => {
        if (node.type !== "element" || kept.has(node.id)) return [];
        const element = current.frame.element(node.id);
        return element ? [[node.id, element] as const] : [];
      });
      // oxlint-disable-next-line react/exhaustive-effect-dependencies -- layers and style are the content; the wrapper applies position and size
      if (gone.length) rememberRemovedLayers(frame, current.frame.root, gone);
      previousLayers.current = frame.layers;
    }
    const changed = current.frame.update(frame, context, { skipLayerId: editingLayerId });
    // A render rewrites layer styles and may recreate animations: they take the playback again.
    if (changed) motion.current?.reapply();
    // Registering bumps the editor's DOM version, so measurements follow real changes only.
    if (!changed && registered.current === frame.id) return;
    registered.current = frame.id;
    onRegister(frame.id, {
      host: host.current!,
      shadow: current.shadow,
      root: current.frame.root,
      layer: current.frame.element,
      restore: current.frame.restore,
    });
  }, [frame.layers, frame.style, frame.keyframes, frame.id, context, editingLayerId, onRegister]);
  // The label is drawn at screen size: scaled back by the zoom, offsets converted to world units.
  // The viewport's live `--canvas-zoom` keeps it right while a pan or zoom has not settled yet,
  // and `100%` follows the frame's width while it is being resized.
  const labelWidth = frame.width * zoom;
  // A locked frame is out of reach: its label neither lights up nor offers a rename.
  const locked = frame.locked === true;
  const liveZoom = `var(--canvas-zoom, ${zoom})`;
  const rain = useFadePresence(agentActive);
  return (
    <div
      className="absolute"
      style={{ left: frame.x, top: frame.y, width: frame.width, height: frame.height }}
    >
      <div
        data-canvas-frame-label={frame.id}
        className={cn(
          "group/frame-label absolute bottom-full flex origin-bottom-left cursor-default items-center pb-0.75 whitespace-nowrap select-none",
          labelHidden && !selected && !renaming && "hidden",
        )}
        style={{
          left: `calc(${-LABEL_INSET}px / ${liveZoom})`,
          width: `calc(100% * ${liveZoom} + ${LABEL_INSET * 2}px)`,
          transform: `scale(calc(1 / ${liveZoom}))`,
        }}
      >
        <div
          // The frame label: the title muted on the canvas, full ink on hover, in the accent
          // while selected; no fill of its own. A locked frame's stays muted.
          className={cn(
            "flex h-[22px] min-w-0 items-center gap-1.5 rounded-md px-1.5 text-xs",
            selected
              ? "text-(--canvas-accent)"
              : locked
                ? "text-muted-foreground"
                : hovered
                  ? "text-foreground"
                  : "text-muted-foreground hover:text-foreground",
          )}
        >
          {cover && (
            <span
              role="img"
              aria-label={gt("Cover")}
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
                label={gt("Rename frame")}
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
              aria-label={gt("Locked")}
              data-canvas-frame-locked=""
              className="flex shrink-0"
            >
              <LockIcon className="size-3" strokeWidth={2} />
            </span>
          )}
          {canRename && !locked && !renaming && (
            <span className="ms-0.5 hidden min-w-0 shrink-[100] truncate text-2xs text-muted-foreground/72 group-hover/frame-label:inline">
              {gt("Double-click to rename")}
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
        {!selected && labelWidth >= LABEL_SIZE_MIN_WIDTH && (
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
      {name ?? gt("Working", { $context: "an agent is editing this design frame" })}
    </span>
  );
}
