// The pen tool's canvas layer: drawing a new path (P) and editing an SVG's path in place
// (double-click). While either runs it takes the canvas's presses; pans and the wheel still reach
// the viewport. Geometry lives in canvasPenTool; saving in canvasPathEdit.

import type { DesignFrame, DesignViewport } from "@t3tools/contracts/matterDesign/designCanvas";
import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";
import { screenToWorld } from "~/components/matterDesign/lib/designCanvas";
import { useStableCallback } from "~/hooks/useStableCallback";
import { cn } from "~/lib/utils";
import { useCanvasEditorStore } from "../canvasStores";
import type { CanvasCommands } from "./canvasCommands";
import { useCanvasEditor } from "./CanvasEditorContext";
import { DRAG_THRESHOLD } from "./canvasGestures";
import {
  activePathEdit,
  applyMatrix,
  clientMatrixOf,
  endCanvasPathEdit,
  pathAtClientPoint,
  pathEditOperations,
  svgPathIds,
  useCanvasPathEditStore,
  type CanvasPathEditTarget,
} from "./canvasPathEdit";
import {
  constrainAngle,
  deleteNodes,
  hitTestPath,
  mapPath,
  moveHandle,
  moveNodes,
  parsePathData,
  pathBounds,
  penLayerHtml,
  penNodeKey,
  serializePathData,
  splitSegment,
  toggleSmooth,
  translatePath,
  type PenHandleSide,
  type PenNode,
  type PenNodeRef,
  type PenPath,
  type PenPoint,
} from "./canvasPenTool";
import { isCanvasKeyTarget } from "./canvasShortcuts";
import { frameAtPoint } from "./canvasSelection";

/** How close (screen px) a press comes to an anchor, handle or segment to take it. */
const PEN_HIT_RADIUS = 6;
/** Arrow keys move selected anchors by one unit, eight with Shift (as layers nudge). */
const NUDGE = 1;
const NUDGE_SHIFT = 8;

const LAYER_CLASS_NAME = "absolute inset-0 select-none";
/** 1.5px, so the accent covers a thin path's own stroke rather than blending into a darker line. */
const OUTLINE_CLASS_NAME = "stroke-(--canvas-accent) [stroke-width:1.5]";
/** White in the accent, a step larger than the selection handle; filled when selected. */
const ANCHOR_CLASS_NAME = "fill-white stroke-(--canvas-accent) [stroke-width:1.25]";
const ANCHOR_SELECTED_CLASS_NAME =
  "fill-(--canvas-accent) stroke-(--canvas-accent) [stroke-width:1.25]";
/** Half an anchor square's side, in screen pixels (the first anchor of a closing path is larger). */
const ANCHOR_HALF = 4.5;
const ANCHOR_HALF_LARGE = 5.5;
const HANDLE_RADIUS = 3.5;

const distance = (a: PenPoint, b: PenPoint) => Math.hypot(a.x - b.x, a.y - b.y);
const mirror = (anchor: PenPoint, point: PenPoint) => ({
  x: 2 * anchor.x - point.x,
  y: 2 * anchor.y - point.y,
});

function useLiveCamera(): DesignViewport {
  const { camera } = useCanvasEditor();
  const [view, setView] = useState(() => camera.get());
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- follows the live camera, which pans and zooms outside React
  useEffect(() => camera.subscribe(setView), [camera]);
  return view;
}

/** Keys the layer handles itself, before the canvas's shortcuts (a capture listener on it). */
function useLayerKeys(
  root: RefObject<HTMLDivElement | null>,
  onKey: (event: KeyboardEvent) => boolean,
) {
  const handle = useStableCallback((event: KeyboardEvent) => {
    const element = root.current;
    if (!element || !isCanvasKeyTarget(event.target, element) || event.metaKey || event.ctrlKey)
      return;
    if (!onKey(event)) return;
    event.preventDefault();
    event.stopPropagation();
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a capture keydown listener on the viewport takes Enter, Esc, Delete and arrows before its shortcuts
  useEffect(() => {
    const element = root.current;
    if (!element) return;
    element.addEventListener("keydown", handle, true);
    return () => element.removeEventListener("keydown", handle, true);
  }, [root, handle]);
}

const square = ({ x, y }: PenPoint, half: number) =>
  `M${x - half} ${y - half}h${half * 2}v${half * 2}h${-half * 2}Z`;
const dot = ({ x, y }: PenPoint, radius: number) =>
  `M${x - radius} ${y}a${radius} ${radius} 0 1 0 ${radius * 2} 0a${radius} ${radius} 0 1 0 ${-radius * 2} 0Z`;

type AnchorMark = { at: PenPoint; selected: boolean; large?: boolean };

/**
 * Anchors (9×9 squares, filled when selected) and handles (lines to 7px dots), in screen pixels.
 * Each kind is one path, however many points there are.
 */
function PenMarks({
  anchors,
  handles,
}: {
  anchors: readonly AnchorMark[];
  handles: readonly PenNode[];
}) {
  const knobs = handles.flatMap((node) =>
    [node.in, node.out].flatMap((at) => (at ? [{ from: node.anchor, at }] : [])),
  );
  const squares = (selected: boolean) =>
    anchors
      .filter((mark) => mark.selected === selected)
      .map((mark) => square(mark.at, mark.large ? ANCHOR_HALF_LARGE : ANCHOR_HALF))
      .join("");
  return (
    <>
      <path
        d={knobs.map(({ from, at }) => `M${from.x} ${from.y}L${at.x} ${at.y}`).join("")}
        fill="none"
        className="stroke-(--canvas-accent)"
      />
      <path
        data-canvas-pen-handles={knobs.length}
        d={knobs.map(({ at }) => dot(at, HANDLE_RADIUS)).join("")}
        className={ANCHOR_CLASS_NAME}
      />
      <path
        data-canvas-pen-anchors={anchors.length}
        d={squares(false)}
        className={ANCHOR_CLASS_NAME}
      />
      <path d={squares(true)} className={ANCHOR_SELECTED_CLASS_NAME} />
    </>
  );
}

/** A path being drawn, in world pixels, and the frame its first anchor fell in. */
type Draft = { nodes: PenNode[]; frameId: string | null };

/**
 * Saves a drawn path: an SVG layer in the frame its first anchor fell in, else a new frame around
 * it. Selects it; one undo step.
 */
async function saveDrawnPath(commands: CanvasCommands, draft: Draft, closed: boolean) {
  if (draft.nodes.length < 2) return;
  const editor = commands.editor();
  const path: PenPath = [{ nodes: draft.nodes, closed }];
  const frame = draft.frameId ? editor.frame(draft.frameId) : undefined;
  if (frame) {
    const html = penLayerHtml(translatePath(path, -frame.x, -frame.y));
    if (html) await commands.insertIntoFrame(frame.id, html, { select: true });
    return;
  }
  const bounds = pathBounds(path);
  if (!bounds) return;
  const x = Math.floor(bounds.x);
  const y = Math.floor(bounds.y);
  const rect = {
    x,
    y,
    width: Math.max(16, Math.ceil(bounds.x + bounds.width) - x),
    height: Math.max(16, Math.ceil(bounds.y + bounds.height) - y),
  };
  const html = penLayerHtml(translatePath(path, -x, -y));
  if (!html) return;
  await editor.batch(async () => {
    const created = await commands.createFrame(rect, html);
    if (created?.content)
      commands
        .editor()
        .select([{ kind: "layer", frameId: created.frameId, layerId: created.content.layerId }]);
  });
}

type DrawDrag = {
  pointer: number;
  /** The anchor whose handles the drag pulls out. */
  index: number;
  closing: boolean;
  start: PenPoint;
  moved: boolean;
};

function PenDrawLayer({
  root,
  frames,
  panning,
}: {
  root: RefObject<HTMLDivElement | null>;
  frames: readonly DesignFrame[];
  panning: boolean;
}) {
  const { camera, commands } = useCanvasEditor();
  const setTool = useCanvasEditorStore((state) => state.setTool);
  const view = useLiveCamera();
  const [draft, setDraftState] = useState<Draft | null>(null);
  const [hover, setHover] = useState<PenPoint | null>(null);
  // The draft as handlers and the unmount save see it (state renders it).
  const current = useRef<Draft | null>(null);
  const drag = useRef<DrawDrag | null>(null);
  const setDraft = (next: Draft | null) => {
    current.current = next;
    setDraftState(next);
  };

  const finish = (closed: boolean) => {
    const done = current.current;
    setDraft(null);
    setHover(null);
    if (done) void saveDrawnPath(commands, done, closed);
    setTool("move");
  };
  // Switching tools (or leaving the canvas) keeps what was drawn, as Enter does.
  const saveOnUnmount = useStableCallback(() => {
    const done = current.current;
    current.current = null;
    if (done) void saveDrawnPath(commands, done, false);
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- saves a path still being drawn when the tool changes and this layer unmounts
  useEffect(() => () => saveOnUnmount(), [saveOnUnmount]);

  useLayerKeys(root, (event) => {
    if (event.key === "Enter" || event.key === "Escape") {
      finish(false);
      return true;
    }
    const nodes = current.current?.nodes;
    if ((event.key === "Backspace" || event.key === "Delete") && nodes?.length) {
      setDraft(nodes.length > 1 ? { ...current.current!, nodes: nodes.slice(0, -1) } : null);
      return true;
    }
    return false;
  });

  const localOf = (event: { clientX: number; clientY: number }): PenPoint => {
    const box = root.current!.getBoundingClientRect();
    return { x: event.clientX - box.left, y: event.clientY - box.top };
  };
  const worldOf = (local: PenPoint) => screenToWorld(camera.get(), local.x, local.y);
  const screenOf = (point: PenPoint) => ({
    x: view.x + point.x * view.zoom,
    y: view.y + point.y * view.zoom,
  });
  /** Whether a press at `local` lands on this drawn anchor (live camera, screen pixels). */
  const onAnchor = (node: PenNode | undefined, local: PenPoint) => {
    if (!node) return false;
    const live = camera.get();
    const at = { x: live.x + node.anchor.x * live.zoom, y: live.y + node.anchor.y * live.zoom };
    return distance(at, local) <= PEN_HIT_RADIUS;
  };

  const onPointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();
    root.current?.focus({ preventScroll: true });
    event.currentTarget.setPointerCapture(event.pointerId);
    const local = localOf(event);
    const nodes = current.current?.nodes ?? [];
    const start = { pointer: event.pointerId, start: local, moved: false };
    setHover(null);
    // The first anchor closes the path; the last one pulls its handles out again.
    if (nodes.length > 1 && onAnchor(nodes[0], local)) {
      drag.current = { ...start, index: 0, closing: true };
      return;
    }
    const last = nodes.at(-1);
    if (onAnchor(last, local)) {
      drag.current = { ...start, index: nodes.length - 1, closing: false };
      return;
    }
    let world = worldOf(local);
    if (last && event.shiftKey) world = constrainAngle(last.anchor, world);
    setDraft({
      nodes: [...nodes, { anchor: world, in: null, out: null }],
      frameId: current.current
        ? current.current.frameId
        : (frameAtPoint(frames, world)?.frame.id ?? null),
    });
    drag.current = { ...start, index: nodes.length, closing: false };
  };

  const onPointerMove = (event: React.PointerEvent<HTMLDivElement>) => {
    event.stopPropagation();
    const local = localOf(event);
    const world = worldOf(local);
    const active = drag.current;
    const draftNow = current.current;
    if (!active || active.pointer !== event.pointerId || !draftNow) {
      const last = draftNow?.nodes.at(-1);
      setHover(last && event.shiftKey ? constrainAngle(last.anchor, world) : world);
      return;
    }
    if (!active.moved && distance(local, active.start) < DRAG_THRESHOLD) return;
    active.moved = true;
    // Dragging pulls the anchor's handles out symmetrically (the one ahead under the pointer).
    const nodes = draftNow.nodes.slice();
    const node = nodes[active.index]!;
    const out = event.shiftKey ? constrainAngle(node.anchor, world) : world;
    nodes[active.index] = { anchor: node.anchor, out, in: mirror(node.anchor, out) };
    setDraft({ ...draftNow, nodes });
  };

  const onPointerUp = (event: React.PointerEvent<HTMLDivElement>) => {
    event.stopPropagation();
    const active = drag.current;
    if (!active || active.pointer !== event.pointerId) return;
    drag.current = null;
    if (event.currentTarget.hasPointerCapture(event.pointerId))
      event.currentTarget.releasePointerCapture(event.pointerId);
    if (active.closing) finish(true);
  };

  const nodes = draft?.nodes ?? [];
  const shown = nodes.map((node) => ({
    anchor: screenOf(node.anchor),
    in: node.in && screenOf(node.in),
    out: node.out && screenOf(node.out),
  }));
  const last = shown.at(-1);
  // While a press is down there is no hover: the band shows only between presses.
  const hoverAt = hover ? screenOf(hover) : null;
  const closing =
    hoverAt !== null && shown.length > 1 && distance(shown[0]!.anchor, hoverAt) <= PEN_HIT_RADIUS;
  return (
    <div
      data-canvas-pen=""
      className={cn(
        LAYER_CLASS_NAME,
        "cursor-crosshair",
        panning ? "pointer-events-none" : "pointer-events-auto",
      )}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerUp}
      onPointerLeave={() => setHover(null)}
      onContextMenu={(event) => {
        event.preventDefault();
        event.stopPropagation();
      }}
    >
      <svg aria-hidden className="absolute inset-0 size-full overflow-visible">
        {shown.length > 1 ? (
          <path
            data-canvas-pen-draft=""
            d={serializePathData([{ nodes: shown, closed: false }])}
            fill="none"
            className={OUTLINE_CLASS_NAME}
          />
        ) : null}
        {last && hoverAt ? (
          <path
            d={`M${last.anchor.x} ${last.anchor.y} C${(last.out ?? last.anchor).x} ${(last.out ?? last.anchor).y} ${hoverAt.x} ${hoverAt.y} ${hoverAt.x} ${hoverAt.y}`}
            fill="none"
            className={cn(OUTLINE_CLASS_NAME, "opacity-60")}
          />
        ) : null}
        <PenMarks
          anchors={shown.map((node, index) => ({
            at: node.anchor,
            // The last anchor is the one being drawn from; the first grows when a click closes.
            selected: index === shown.length - 1 || (index === 0 && closing),
            large: index === 0 && closing,
          }))}
          handles={shown.length > 1 ? [shown[0]!, last!] : last ? [last] : []}
        />
      </svg>
    </div>
  );
}

type EditDrag =
  | {
      kind: "anchors";
      pointer: number;
      start: PenPoint;
      startUser: PenPoint;
      base: PenPath;
      refs: PenNodeRef[];
      moved: boolean;
      /** What the drag shows now; a press that added a point saves it even without a drag. */
      latest: PenPath | null;
    }
  | {
      kind: "handle";
      pointer: number;
      start: PenPoint;
      base: PenPath;
      ref: PenNodeRef;
      side: PenHandleSide;
      moved: boolean;
      latest: PenPath | null;
    };

const refOfKey = (key: string): PenNodeRef => {
  const [subpath, index] = key.split(":").map(Number);
  return { subpath: subpath!, index: index! };
};

/** Handles show on selected anchors and on the anchors either side of them. */
function handleShownFor(path: PenPath, selected: ReadonlySet<string>) {
  return (ref: PenNodeRef) => {
    const subpath = path[ref.subpath];
    if (!subpath) return false;
    const count = subpath.nodes.length;
    const near = [ref.index, ref.index - 1, ref.index + 1].flatMap((index) =>
      subpath.closed ? [(index + count) % count] : index >= 0 && index < count ? [index] : [],
    );
    return near.some((index) => selected.has(penNodeKey({ subpath: ref.subpath, index })));
  };
}

function PathEditLayer({
  root,
  target,
  panning,
}: {
  root: RefObject<HTMLDivElement | null>;
  target: CanvasPathEditTarget;
  panning: boolean;
}) {
  const editor = useCanvasEditor();
  const { camera, domVersion } = editor;
  const view = useLiveCamera();
  const pathItem = { kind: "layer", frameId: target.frameId, layerId: target.pathId } as const;
  const frame = editor.frame(target.frameId);
  const node = frame?.layers.nodes.find((item) => item.id === target.pathId);
  const saved = node?.type === "element" ? (node.attributes.d ?? "") : "";
  const savedPath = parsePathData(saved);
  const [preview, setPreview] = useState<PenPath | null>(null);
  const path = preview ?? savedPath;
  const [selected, setSelected] = useState<ReadonlySet<string>>(() => new Set());
  // The path's user space → world pixels, measured from the DOM whenever the frame renders; the
  // live camera then places it on screen without measuring again.
  const [userToWorld, setUserToWorld] = useState<DOMMatrix | null>(null);
  const drag = useRef<EditDrag | null>(null);

  const measure = useStableCallback(() => {
    const client = clientMatrixOf(editor.elementFor(pathItem));
    const box = root.current?.getBoundingClientRect();
    if (!client || !box) return setUserToWorld(null);
    const live = camera.get();
    setUserToWorld(
      new DOMMatrix()
        .scale(1 / live.zoom)
        .translate(-live.x, -live.y)
        .translate(-box.left, -box.top)
        .multiply(client),
    );
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync, react/exhaustive-effect-dependencies -- measures the rendered path's transform again whenever the frame re-renders or the path changes
  useLayoutEffect(() => measure(), [measure, domVersion, saved, target.pathId]);

  const toScreen = userToWorld
    ? new DOMMatrix().translate(view.x, view.y).scale(view.zoom).multiply(userToWorld)
    : null;
  const screenPath = toScreen ? mapPath(path, (point) => applyMatrix(toScreen, point)) : [];
  const handleShown = handleShownFor(path, selected);

  const pathElement = () => editor.elementFor(pathItem);
  const showLive = (next: PenPath) => {
    setPreview(next);
    pathElement()?.setAttribute("d", serializePathData(next));
  };
  const save = async (next: PenPath) => {
    showLive(next);
    const current = editor.frame(target.frameId);
    if (!current) return;
    const result = await editor.run({
      kind: "edit",
      frameId: target.frameId,
      operations: pathEditOperations(current, target, next),
    });
    if (!result) editor.discardPreview([pathItem]);
    setPreview(null);
  };
  const removeSelected = () => {
    const next = deleteNodes(path, [...selected].map(refOfKey));
    setSelected(new Set());
    if (next.some((subpath) => subpath.nodes.length > 1)) return void save(next);
    // Nothing left: the path goes, and the SVG with it when it held only this path.
    const others = frame ? svgPathIds(frame, target.layerId).length > 1 : false;
    endCanvasPathEdit();
    void editor.run({
      kind: "edit",
      frameId: target.frameId,
      operations: [{ type: "delete", nodeId: others ? target.pathId : target.layerId }],
    });
    if (!others) editor.select([]);
  };

  useLayerKeys(root, (event) => {
    if (drag.current) {
      if (event.key !== "Escape") return false;
      // Escape mid-drag puts the path back as it was saved.
      drag.current = null;
      editor.discardPreview([pathItem]);
      setPreview(null);
      return true;
    }
    if (event.key === "Enter" || event.key === "Escape") {
      endCanvasPathEdit();
      return true;
    }
    if (event.key === "Backspace" || event.key === "Delete") {
      if (selected.size) removeSelected();
      return true;
    }
    const arrows: Record<string, [number, number]> = {
      ArrowLeft: [-1, 0],
      ArrowRight: [1, 0],
      ArrowUp: [0, -1],
      ArrowDown: [0, 1],
    };
    const step = arrows[event.key];
    if (!step || !selected.size) return false;
    const by = event.shiftKey ? NUDGE_SHIFT : NUDGE;
    void save(moveNodes(path, [...selected].map(refOfKey), step[0] * by, step[1] * by));
    return true;
  });

  const localOf = (event: { clientX: number; clientY: number }): PenPoint => {
    const box = root.current!.getBoundingClientRect();
    return { x: event.clientX - box.left, y: event.clientY - box.top };
  };
  const userOf = (local: PenPoint) => (toScreen ? applyMatrix(toScreen.inverse(), local) : local);

  const onPointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0 || !toScreen) return;
    const local = localOf(event);
    const hit = hitTestPath(screenPath, local, PEN_HIT_RADIUS, handleShown);
    if (!hit) {
      // Another path of the same SVG takes the edit; anywhere else ends it, and the press goes on
      // to the canvas (selecting what is there, or a marquee).
      const other =
        frame &&
        pathAtClientPoint(
          editor,
          target.frameId,
          svgPathIds(frame, target.layerId).filter((id) => id !== target.pathId),
          { x: event.clientX, y: event.clientY },
          PEN_HIT_RADIUS,
        );
      if (!other) return endCanvasPathEdit();
      event.preventDefault();
      event.stopPropagation();
      setSelected(new Set());
      useCanvasPathEditStore.getState().setTarget({ ...target, pathId: other });
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    root.current?.focus({ preventScroll: true });
    event.currentTarget.setPointerCapture(event.pointerId);
    const start = { pointer: event.pointerId, start: local, moved: false };
    if (hit.kind === "handle") {
      drag.current = {
        kind: "handle",
        ...start,
        base: path,
        ref: hit.ref,
        side: hit.side,
        latest: null,
      };
      return;
    }
    if (hit.kind === "segment") {
      const split = splitSegment(path, hit.ref, hit.t);
      showLive(split.path);
      setSelected(new Set([penNodeKey(split.inserted)]));
      drag.current = {
        kind: "anchors",
        ...start,
        startUser: userOf(local),
        base: split.path,
        refs: [split.inserted],
        latest: split.path,
      };
      return;
    }
    const key = penNodeKey(hit.ref);
    if (event.altKey) {
      setSelected(new Set([key]));
      void save(toggleSmooth(path, hit.ref));
      return;
    }
    const next = event.shiftKey
      ? new Set(
          selected.has(key) ? [...selected].filter((item) => item !== key) : [...selected, key],
        )
      : selected.has(key)
        ? selected
        : new Set([key]);
    setSelected(next);
    drag.current = {
      kind: "anchors",
      ...start,
      startUser: userOf(local),
      base: path,
      refs: next.has(key) ? [...next].map(refOfKey) : [],
      latest: null,
    };
  };

  const onPointerMove = (event: React.PointerEvent<HTMLDivElement>) => {
    const active = drag.current;
    if (!active || active.pointer !== event.pointerId) return;
    event.stopPropagation();
    const local = localOf(event);
    if (!active.moved && distance(local, active.start) < DRAG_THRESHOLD) return;
    active.moved = true;
    const user = userOf(local);
    if (active.kind === "anchors") {
      if (!active.refs.length) return;
      const delta = { x: user.x - active.startUser.x, y: user.y - active.startUser.y };
      const along = event.shiftKey ? constrainAngle({ x: 0, y: 0 }, delta) : delta;
      active.latest = moveNodes(active.base, active.refs, along.x, along.y);
    } else {
      const anchor = active.base[active.ref.subpath]!.nodes[active.ref.index]!.anchor;
      const at = event.shiftKey ? constrainAngle(anchor, user) : user;
      active.latest = moveHandle(active.base, active.ref, active.side, at, {
        independent: event.altKey,
      });
    }
    showLive(active.latest);
  };

  const onPointerUp = (event: React.PointerEvent<HTMLDivElement>) => {
    const active = drag.current;
    if (!active || active.pointer !== event.pointerId) return;
    event.stopPropagation();
    drag.current = null;
    if (event.currentTarget.hasPointerCapture(event.pointerId))
      event.currentTarget.releasePointerCapture(event.pointerId);
    if (event.type === "pointercancel") {
      editor.discardPreview([pathItem]);
      return setPreview(null);
    }
    if (active.latest) void save(active.latest);
  };

  return (
    <div
      data-canvas-path-edit={target.pathId}
      className={cn(LAYER_CLASS_NAME, panning ? "pointer-events-none" : "pointer-events-auto")}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerUp}
      onContextMenu={(event) => {
        event.preventDefault();
        event.stopPropagation();
      }}
    >
      <svg aria-hidden className="absolute inset-0 size-full overflow-visible">
        <path d={serializePathData(screenPath)} fill="none" className={OUTLINE_CLASS_NAME} />
        <PenMarks
          anchors={screenPath.flatMap((subpath, s) =>
            subpath.nodes.map((node, index) => ({
              at: node.anchor,
              selected: selected.has(penNodeKey({ subpath: s, index })),
            })),
          )}
          handles={screenPath.flatMap((subpath, s) =>
            subpath.nodes.filter((_, index) => handleShown({ subpath: s, index })),
          )}
        />
      </svg>
    </div>
  );
}

/**
 * The pen layer: drawing while the Pen tool is on, path editing while an SVG's path is in edit
 * (and still the selection, with the Move tool). Nothing renders otherwise. `panning` (Space or the
 * Hand tool) lets presses through to the viewport.
 */
export function CanvasPenLayer({
  root,
  frames,
  panning,
}: {
  root: RefObject<HTMLDivElement | null>;
  frames: readonly DesignFrame[];
  panning: boolean;
}) {
  const editor = useCanvasEditor();
  const tool = useCanvasEditorStore((state) => state.tool);
  const target = useCanvasPathEditStore((state) => state.target);
  const editing = tool === "move" ? activePathEdit(editor, target) : null;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- path edit lives in a store outside React; it ends once its SVG is no longer the selection or the tool changes
  useEffect(() => {
    if (target && !editing) endCanvasPathEdit();
  }, [target, editing]);
  if (tool === "pen" && !editor.readOnly)
    return <PenDrawLayer root={root} frames={frames} panning={panning} />;
  if (editing)
    return <PathEditLayer key={editing.pathId} root={root} target={editing} panning={panning} />;
  return null;
}
