// Handles for the gradient fill open in the inspector. Drags write through the inspector's own
// preview and commit, so undo is the inspector's; Shift snaps angles to 15° and points to the
// layer's edges and centre; a press on the line adds a stop, dragging one off removes it.

import type { DesignFrame } from "@t3tools/contracts/matterDesign/designCanvas";
import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type RefObject,
} from "react";
import { cn } from "~/lib/utils";
import { screenToWorld } from "../lib/designCanvas";
import { formatGradient, type Gradient } from "../inspector/inspectorValues";
import { selectionKey } from "../canvasStores";
import { useCanvasEditor } from "./CanvasEditorContext";
import { elementBox, screenToWorldRect, type Point, type WorldRect } from "./canvasMeasure";
import {
  conicPoint,
  conicProject,
  conicRadius,
  dragGradient,
  insertStop,
  linearPoint,
  linearProject,
  parseConicCenter,
  parseRadialShape,
  radialPoint,
  radialProject,
  radialRadiusPoint,
  type GradientBox,
  type GradientDragTarget,
} from "./canvasGradientGeometry";
import {
  GRADIENT_HANDLES_ATTRIBUTE,
  useCanvasGradientSessionStore,
  type CanvasGradientSession,
} from "./canvasGradientSession";

/** Screen pixels the conic angle handle sits outside the stop ring. */
const ANGLE_HANDLE_OFFSET = 16;

const X = "var(--canvas-x)";
const Y = "var(--canvas-y)";
const Z = "var(--canvas-zoom)";

/** The selection handles' look: white with the canvas accent's outline. */
const HANDLE_CLASS_NAME =
  "pointer-events-auto absolute -translate-1/2 border border-(--canvas-accent) bg-white after:absolute after:-inset-1 after:content-['']";
/** A colour stop: its own colour inside a white ring, outlined in the accent. */
const STOP_CLASS_NAME =
  "pointer-events-auto absolute -translate-1/2 rounded-full border-2 border-white ring-1 ring-(--canvas-accent) cursor-grab after:absolute after:-inset-1 after:rounded-full after:content-['']";

type Drag = {
  pointerId: number;
  /** Released and committed: the draft shows until the session catches up. */
  done: boolean;
  target: GradientDragTarget;
  /** The gradient when the drag started (with a stop already added by a press on the line). */
  base: Gradient;
  /** The session's gradient when the drag started, so a committed drag yields to the session. */
  sessionValue: string;
  draft: Gradient;
  /** A stop dragged off its line: the draft leaves it out; `pointer` is where it is drawn. */
  removing: boolean;
  pointer: Point;
  changed: boolean;
};

const sortedGradient = (gradient: Gradient): Gradient => ({
  ...gradient,
  stops: gradient.stops.toSorted((a, b) => a.position - b.position),
});

function rotated(style: CSSStyleDeclaration) {
  if (style.rotate !== "none" && Number.parseFloat(style.rotate)) return true;
  const match = /^matrix\(([^)]+)\)$/.exec(style.transform);
  const [, b = 0, c = 0] = match ? match[1]!.split(",").map(Number) : [];
  return b !== 0 || c !== 0;
}

/** The layer's background box (its padding box) in world pixels, or null when it can't carry handles. */
function measureBox(
  element: Element | null,
  viewport: Element | null,
  view: { x: number; y: number; zoom: number },
): WorldRect | null {
  if (!element || !viewport) return null;
  const style = getComputedStyle(element);
  if (rotated(style)) return null;
  const screen = elementBox(element, viewport.getBoundingClientRect());
  if (!screen) return null;
  const rect = screenToWorldRect(screen, view);
  const [top, right, bottom, left] = [
    style.borderTopWidth,
    style.borderRightWidth,
    style.borderBottomWidth,
    style.borderLeftWidth,
  ].map((value) => Number.parseFloat(value) || 0);
  const width = rect.width - left! - right!;
  const height = rect.height - top! - bottom!;
  return width > 0 && height > 0 ? { x: rect.x + left!, y: rect.y + top!, width, height } : null;
}

/** Everything the handles of one gradient need, in layer pixels. */
function layoutOf(gradient: Gradient, box: GradientBox) {
  const stops = gradient.stops;
  if (gradient.type === "linear") {
    const points = stops.map((stop) => linearPoint(gradient.angle, box, stop.position));
    return { type: "linear" as const, points, line: [points[0]!, points.at(-1)!] as const };
  }
  if (gradient.type === "radial") {
    const shape = parseRadialShape(gradient.shape, box);
    if (!shape) return null;
    const points = stops.map((stop) => radialPoint(shape, stop.position));
    return { type: "radial" as const, points, shape, radius: radialRadiusPoint(shape) };
  }
  const center = parseConicCenter(gradient.shape, box);
  if (!center) return null;
  const radius = conicRadius(box);
  const points = stops.map((stop) =>
    conicPoint(center, radius, gradient.angle + stop.position * 3.6),
  );
  return { type: "conic" as const, points, center, radius };
}

/**
 * The handles of the gradient open in the inspector, over its layer. `root` is the viewport,
 * whose box the overlay's coordinates start from.
 */
export function CanvasGradientHandles({
  root,
  frames,
}: {
  root: RefObject<HTMLElement | null>;
  /** The page's frames as shown: a moved frame moves the handles with it. */
  frames: readonly DesignFrame[];
}) {
  const { elementFor, camera, domVersion, editingText, readOnly } = useCanvasEditor();
  const session = useCanvasGradientSessionStore((state) => state.session);
  const [box, setBox] = useState<WorldRect | null>(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- measures the layer's rendered box a frame after its DOM changes
  useLayoutEffect(() => {
    if (!session) return;
    const id = requestAnimationFrame(() =>
      setBox(measureBox(elementFor(session.item), root.current, camera.get())),
    );
    return () => cancelAnimationFrame(id);
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- a new DOM version or moved frame moves the layer: measure again
  }, [session, elementFor, camera, root, domVersion, frames]);
  if (!session || !box || editingText || readOnly) return null;
  return (
    <GradientHandleLayer key={selectionKey(session.item)} root={root} session={session} box={box} />
  );
}

/** The guide lines: a white underlay, the accent line, and a wide invisible stroke to press. */
const STROKES = [
  { className: "stroke-white/90", width: 3, hit: false },
  { className: "stroke-(--canvas-accent)", width: 1, hit: false },
  { className: "cursor-copy stroke-transparent [pointer-events:stroke]", width: 12, hit: true },
] as const;

type PointerLike = { clientX: number; clientY: number; shiftKey: boolean; pointerId: number };
type DragHandlers = {
  move: (event: PointerLike) => void;
  finish: (event: PointerLike, commit: boolean) => void;
  cancel: () => void;
};

function GradientHandleLayer({
  root,
  session,
  box,
}: {
  root: RefObject<HTMLElement | null>;
  session: CanvasGradientSession;
  box: WorldRect;
}) {
  const { camera, viewport } = useCanvasEditor();
  const [drag, setDrag] = useState<Drag | null>(null);
  // The window's listeners call the latest render's handlers. A dragged stop's own element can
  // leave mid-drag (dragged off its line), so the drag doesn't rely on pointer capture.
  const handlers = useRef<DragHandlers | null>(null);
  const dragging = drag !== null && !drag.done;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- follows the pointer and Escape on the window while a handle is dragged
  useEffect(() => {
    if (!dragging) return;
    const onMove = (event: PointerEvent) => handlers.current?.move(event);
    const onUp = (event: PointerEvent) => handlers.current?.finish(event, true);
    const onCancel = (event: PointerEvent) => handlers.current?.finish(event, false);
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      handlers.current?.cancel();
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onCancel);
    window.addEventListener("keydown", onKey, true);
    return () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onCancel);
      window.removeEventListener("keydown", onKey, true);
    };
  }, [dragging]);

  // A committed drag shows until the session catches up with it.
  const sessionValue = formatGradient(session.gradient);
  const active = drag && drag.sessionValue === sessionValue ? drag : null;
  const live = active && !active.done ? active : null;
  const gradient = active ? active.draft : sortedGradient(session.gradient);
  const layout = layoutOf(gradient, box);

  const localPoint = (event: Pick<PointerLike, "clientX" | "clientY">): Point | null => {
    const element = root.current;
    if (!element) return null;
    const rect = element.getBoundingClientRect();
    const at = screenToWorld(camera.get(), event.clientX - rect.left, event.clientY - rect.top);
    return { x: at.x - box.x, y: at.y - box.y };
  };
  const start = (event: React.PointerEvent, target: GradientDragTarget, base = gradient) => {
    if (event.button !== 0) return;
    const point = localPoint(event);
    if (!point) return;
    event.preventDefault();
    event.stopPropagation();
    const added = base !== gradient;
    if (added) session.preview(base);
    setDrag({
      pointerId: event.pointerId,
      done: false,
      target,
      base,
      sessionValue,
      draft: base,
      removing: false,
      pointer: point,
      changed: added,
    });
  };
  /** A press on the line (or ring) adds a stop there and drags it. */
  const startOnLine = (event: React.PointerEvent) => {
    const point = localPoint(event);
    if (!point || !layout) return;
    const position =
      layout.type === "linear"
        ? linearProject(gradient.angle, box, point).position
        : layout.type === "radial"
          ? radialProject(layout.shape, point).position
          : conicProject(layout.center, layout.radius, gradient.angle, point).position;
    const { stops, index } = insertStop(gradient.stops, Math.min(100, Math.max(0, position)));
    start(event, { kind: "stop", index }, { ...gradient, stops });
  };
  const next: DragHandlers = {
    move: (event) => {
      if (!live || event.pointerId !== live.pointerId) return;
      const point = localPoint(event);
      if (!point) return;
      const moved = dragGradient(live.base, live.target, point, {
        box,
        zoom: camera.get().zoom,
        shift: event.shiftKey,
      });
      session.preview(moved.draft);
      setDrag({ ...live, ...moved, pointer: point, changed: true });
    },
    finish: (event, commit) => {
      if (!live || event.pointerId !== live.pointerId) return;
      if (commit && live.changed) {
        session.commit(live.draft);
        setDrag({ ...live, done: true, removing: false });
        return;
      }
      if (live.changed) session.preview(session.gradient);
      setDrag(null);
    },
    cancel: () => {
      if (!live) return;
      session.preview(session.gradient);
      setDrag(null);
    },
  };
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- hands this render's handlers to the window listeners above
  useLayoutEffect(() => {
    handlers.current = next;
  });
  if (!layout) return null;

  const place = (point: Point): CSSProperties => ({
    left: `calc(${X} + ${box.x + point.x}px * ${Z})`,
    top: `calc(${Y} + ${box.y + point.y}px * ${Z})`,
  });
  const svgBox: CSSProperties = {
    left: `calc(${X} + ${box.x}px * ${Z})`,
    top: `calc(${Y} + ${box.y}px * ${Z})`,
    width: `calc(${box.width}px * ${Z})`,
    height: `calc(${box.height}px * ${Z})`,
  };
  const line = (from: Point, to: Point) =>
    STROKES.map(({ className, width, hit }) => (
      <line
        key={width}
        x1={from.x}
        y1={from.y}
        x2={to.x}
        y2={to.y}
        strokeWidth={width}
        vectorEffect="non-scaling-stroke"
        className={className}
        onPointerDown={hit ? startOnLine : undefined}
      />
    ));
  const angleTip =
    layout.type === "conic"
      ? conicPoint(
          layout.center,
          layout.radius + ANGLE_HANDLE_OFFSET / viewport.zoom,
          gradient.angle,
        )
      : null;
  // A stop dragged off its line is out of the draft; it follows the pointer, faded.
  const removed =
    live?.removing && live.target.kind === "stop" ? live.base.stops[live.target.index] : null;

  return (
    <div
      {...{ [GRADIENT_HANDLES_ATTRIBUTE]: "" }}
      data-canvas-ui=""
      className="pointer-events-none absolute inset-0 [[data-canvas-gesture]_&]:hidden"
    >
      <svg
        aria-hidden
        className="pointer-events-none absolute overflow-visible"
        style={svgBox}
        viewBox={`0 0 ${box.width} ${box.height}`}
        preserveAspectRatio="none"
      >
        {layout.type === "linear" && line(layout.line[0], layout.line[1])}
        {layout.type === "radial" && (
          <>
            <ellipse
              cx={layout.shape.center.x}
              cy={layout.shape.center.y}
              rx={layout.shape.radius.x}
              ry={layout.shape.radius.y}
              fill="none"
              strokeDasharray="4 3"
              vectorEffect="non-scaling-stroke"
              className="stroke-(--canvas-accent)/60"
            />
            {line(layout.shape.center, layout.radius)}
          </>
        )}
        {layout.type === "conic" &&
          STROKES.map(({ className, width, hit }) => (
            <circle
              key={width}
              cx={layout.center.x}
              cy={layout.center.y}
              r={layout.radius}
              fill="none"
              strokeWidth={width}
              vectorEffect="non-scaling-stroke"
              className={className}
              onPointerDown={hit ? startOnLine : undefined}
            />
          ))}
        {angleTip && layout.type === "conic" && (
          <line
            x1={layout.center.x}
            y1={layout.center.y}
            x2={angleTip.x}
            y2={angleTip.y}
            strokeWidth={1}
            vectorEffect="non-scaling-stroke"
            className="stroke-(--canvas-accent)"
          />
        )}
      </svg>
      {gradient.stops.map((stop, index) =>
        layout.type === "linear" && (index === 0 || index === gradient.stops.length - 1) ? null : (
          <div
            // Stops are positional, like the CSS list they come from.
            // oxlint-disable-next-line no-array-index-key
            key={`stop:${index}`}
            data-canvas-ui=""
            data-canvas-gradient-stop={index}
            className={cn(STOP_CLASS_NAME, "size-2.5")}
            style={{ ...place(layout.points[index]!), background: stop.color }}
            onPointerDown={(event) => start(event, { kind: "stop", index })}
          />
        ),
      )}
      {removed && live && (
        <div
          className={cn(STOP_CLASS_NAME, "pointer-events-none size-2.5 opacity-40")}
          style={{ ...place(live.pointer), background: removed.color }}
        />
      )}
      {layout.type === "linear" &&
        (["start", "end"] as const).map((end) => {
          const index = end === "start" ? 0 : gradient.stops.length - 1;
          return (
            <div
              key={end}
              data-canvas-ui=""
              data-canvas-gradient-handle={end}
              className={cn(STOP_CLASS_NAME, "size-3")}
              style={{ ...place(layout.points[index]!), background: gradient.stops[index]!.color }}
              onPointerDown={(event) => start(event, { kind: "end", end })}
            />
          );
        })}
      {layout.type !== "linear" && (
        <div
          data-canvas-ui=""
          data-canvas-gradient-handle="center"
          className={cn(HANDLE_CLASS_NAME, "size-2.5 cursor-move rounded-full")}
          style={place(layout.type === "radial" ? layout.shape.center : layout.center)}
          onPointerDown={(event) => start(event, { kind: "center" })}
        />
      )}
      {layout.type === "radial" && (
        <div
          data-canvas-ui=""
          data-canvas-gradient-handle="radius"
          className={cn(HANDLE_CLASS_NAME, "size-[7px] cursor-ew-resize")}
          style={place(layout.radius)}
          onPointerDown={(event) => start(event, { kind: "radius" })}
        />
      )}
      {angleTip && (
        <div
          data-canvas-ui=""
          data-canvas-gradient-handle="angle"
          className={cn(HANDLE_CLASS_NAME, "size-[7px] cursor-grab rounded-full")}
          style={place(angleTip)}
          onPointerDown={(event) => start(event, { kind: "angle" })}
        />
      )}
    </div>
  );
}
