import type { DesignFrame, DesignLayerTree, ThreadId } from "@t3tools/contracts";
import { memo, useLayoutEffect, useRef } from "react";
import { useGT } from "gt-react";
import {
  attachDesignFrameRenderer,
  type DesignFrameRenderer,
  type DesignRenderContext,
} from "~/components/matterDesign/lib/designCanvas";
import { useStableCallback } from "~/hooks/useStableCallback";
import { ImageIcon, LockIcon } from "../icons";
import { cn } from "~/lib/utils";
import { TreeRowRenameInput } from "../ui/TreeRow";
import { rememberRemovedLayers, useFadePresence } from "./CanvasAgentActivity";
import { CanvasAgentLiveRain } from "./CanvasAgentLiveRain";
import type { FrameDom } from "./CanvasEditorContext";
import type { CanvasFrameCuller } from "./canvasFrameCulling";
import { FRAME_HOST_ATTRIBUTE } from "./canvasSelection";
import { useCanvasAgentProvider } from "./useCanvasAgentProvider";
import { watchCanvasFrameMotion } from "./canvasMotion";

/** Screen pixels the label row reaches past the frame's sides, so its title lines up with the edge. */
const LABEL_INSET = 6;
/** The label row's height on screen (22px row and 3px gap), for the room it needs above a frame. */
export const CANVAS_FRAME_LABEL_HEIGHT = 25;
/** Below this on-screen width the label keeps its room for the title and drops the size. */
const LABEL_SIZE_MIN_WIDTH = 160;

const UNZOOMED = () => 1;
/** What an unbuilt frame renders: its root alone, in the frame's fill. */
const NO_LAYERS: DesignLayerTree = { roots: [], nodes: [] };

/** Whether a frame's label has room for its size at this zoom. */
export const frameLabelShowsSize = (frame: Pick<DesignFrame, "width">, zoom: number) =>
  frame.width * zoom >= LABEL_SIZE_MIN_WIDTH;

/**
 * One design frame. Its content lives in an open shadow root built from the layer model; there
 * is no iframe, so the editor can hit-test, measure and edit layers directly. Updates patch
 * that DOM by layer ID, so one changed layer changes one element.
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
  /** The renamed title, or null when renaming was cancelled. */
  onRename?: (frameId: string, title: string | null) => void;
  /** After Enter or Escape ended a rename: the canvas takes the keyboard back. */
  onRenameDone?: () => void;
  onRegister: (frameId: string, dom: FrameDom | null, options?: { quiet?: boolean }) => void;
}) {
  const gt = useGT();
  const host = useRef<HTMLDivElement>(null);
  const renderer = useRef<{ shadow: ShadowRoot; frame: DesignFrameRenderer } | null>(null);
  const registered = useRef<string | null>(null);
  /**
   * The frame's layers are in its DOM. Until the frame first comes near the camera (or is
   * pinned), only its root is, in the frame's own fill; without a culler every frame is built.
   */
  const built = useRef(culler === null);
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
  /** What the registered `build` does (FrameDom), set once the callbacks below exist. */
  const buildNow = useRef<() => void>(() => {});
  /**
   * Brings the DOM to the frame as last rendered: its root only, or every layer once built.
   * `quiet`: a build of the culler's, which re-renders the editor only if it was waited for.
   */
  const sync = useStableCallback((quiet: boolean) => {
    const current = renderer.current;
    if (!current) return;
    // Where removed layers were, for the agent's delete flash, before they leave the DOM.
    if (built.current && previousLayers.current !== frame.layers) {
      const kept = new Set(frame.layers.nodes.map((node) => node.id));
      const gone = previousLayers.current.nodes.flatMap((node) => {
        if (node.type !== "element" || kept.has(node.id)) return [];
        const element = current.frame.element(node.id);
        return element ? [[node.id, element] as const] : [];
      });
      if (gone.length) rememberRemovedLayers(frame, current.frame.root, gone);
    }
    previousLayers.current = frame.layers;
    const content = built.current ? frame : { ...frame, layers: NO_LAYERS };
    const changed = current.frame.update(content, context, { skipLayerId: editingLayerId });
    // A render rewrites layer styles and may recreate animations: they take the playback again.
    if (changed) motion.current?.reapply();
    // Registering bumps the editor's DOM version, so measurements follow real changes only.
    if (!changed && registered.current === frame.id) return;
    registered.current = frame.id;
    onRegister(
      frame.id,
      {
        host: host.current!,
        shadow: current.shadow,
        root: current.frame.root,
        layer: current.frame.element,
        restore: current.frame.restore,
        build: () => buildNow.current(),
        built: built.current,
      },
      { quiet },
    );
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- patches the shadow DOM by layer ID when the frame's content changes
  useLayoutEffect(
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- sync renders the content (layers, style, keyframes); the wrapper applies position and size
    () => sync(false),
    [frame.layers, frame.style, frame.keyframes, frame.id, context, editingLayerId, onRegister],
  );
  // Culling: the frame's layers come into the DOM when it nears the camera (pinned frames at
  // once); a built frame out of reach skips rendering and keeps its DOM for when it returns.
  const near = useRef(culler === null);
  const pinnedNow = useRef(pinned);
  const pendingBuild = useRef<(() => void) | null>(null);
  /** Puts the layers in the DOM now (the culler's turn, a pin, or a caller measuring them). */
  const materialize = useStableCallback((quiet: boolean) => {
    pendingBuild.current?.();
    pendingBuild.current = null;
    if (built.current) return;
    built.current = true;
    sync(quiet);
  });
  const reconcile = useStableCallback(() => {
    const wanted = near.current || pinnedNow.current;
    if (!wanted) {
      pendingBuild.current?.();
      pendingBuild.current = null;
    } else if (!built.current) {
      if (pinnedNow.current || !culler) materialize(false);
      else if (!pendingBuild.current)
        pendingBuild.current = culler.build(frame.id, () => materialize(true));
    }
    host.current?.style.setProperty(
      "content-visibility",
      built.current && !wanted ? "hidden" : null,
    );
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- hands the registered DOM handle its build, which measuring callers run outside React
  useLayoutEffect(() => {
    buildNow.current = () => {
      materialize(false);
      reconcile();
    };
  }, [materialize, reconcile]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- follows the culler, which tracks the live camera outside React
  useLayoutEffect(() => {
    if (!culler) return;
    const unwatch = culler.watch(frame.id, (value) => {
      near.current = value;
      reconcile();
    });
    return () => {
      unwatch();
      pendingBuild.current?.();
      pendingBuild.current = null;
    };
  }, [culler, frame.id, reconcile]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a frame pinned by the selection, an edit or an agent builds and shows at once
  useLayoutEffect(() => {
    pinnedNow.current = pinned;
    reconcile();
  }, [pinned, reconcile]);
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
          </span>
          {canRename && !locked && !renaming && (
            <span
              data-canvas-frame-rename-hint=""
              className="ms-2 hidden h-[22px] shrink-0 items-center text-2xs text-muted-foreground/72 group-hover/frame-label:flex"
            >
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
