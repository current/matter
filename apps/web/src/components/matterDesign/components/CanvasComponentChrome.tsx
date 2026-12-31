// Component chrome on the canvas: the selected instance or main gets a ring in the canvas accent
// and a label with the component glyph and name, and component rows dragged from the Components
// panel drop onto frames as fresh instances. Mounted inside the selection overlay.

import type { DesignLayerEdit } from "@t3tools/contracts/matterDesign/designCanvas";
import {
  DESIGN_INSTANCE_OF_ATTRIBUTE,
  designComponentWouldCycle,
  designInstanceRootOf,
  designMainHolding,
} from "@t3tools/shared/matterDesign/designCanvasComponents";
import { DESIGN_LAYER_ATTRIBUTE } from "@t3tools/shared/matterDesign/designCanvasLayers";
import { useLayoutEffect, useRef, useState, type CSSProperties, type RefObject } from "react";

import { screenToWorld } from "~/components/matterDesign/lib/designCanvas";
import { useStableCallback } from "~/hooks/useStableCallback";
import { cn } from "~/lib/utils";
import { useCanvasEditor, type CanvasEditorApi } from "../editor/CanvasEditorContext";
import { elementBox, screenToWorldRect, type WorldRect } from "../editor/canvasMeasure";
import { frameAtPoint, isLayerLocked, isTextOnly } from "../editor/canvasSelection";
import {
  componentLabel,
  COMPONENT_DRAG_TYPE,
  componentRoleOf,
  freshInstance,
  withRootStyle,
} from "./canvasComponents";
import { InstanceIcon, MainComponentIcon } from "./ComponentIcons";

const HIDDEN_IN_GESTURE = "[[data-canvas-gesture]_&]:hidden";
const X = "var(--canvas-x)";
const Y = "var(--canvas-y)";
const Z = "var(--canvas-zoom)";
const boxStyle = (rect: WorldRect): CSSProperties => ({
  left: `calc(${X} + ${rect.x}px * ${Z})`,
  top: `calc(${Y} + ${rect.y}px * ${Z})`,
  width: `calc(${rect.width}px * ${Z})`,
  height: `calc(${rect.height}px * ${Z})`,
});

type Marked = { kind: "main" | "instance"; frameId: string; layerId: string; label: string };

/** The instance or main the single selected layer belongs to (itself or the nearest holder). */
function markedOf(editor: CanvasEditorApi): Marked | null {
  const only = editor.selection.length === 1 ? editor.selection[0] : undefined;
  const frame = only ? editor.frame(only.frameId) : undefined;
  if (only?.kind !== "layer" || !frame) return null;
  const role = componentRoleOf(editor.work, editor.page.id, frame, only.layerId);
  if (role?.kind === "instance") {
    const nearest = frame.layers.nodes.find((node) => node.id === role.nearestId);
    const of =
      nearest?.type === "element" ? nearest.attributes[DESIGN_INSTANCE_OF_ATTRIBUTE] : undefined;
    const component = (editor.work.components ?? []).find((item) => item.id === of);
    return component
      ? {
          kind: "instance",
          frameId: frame.id,
          layerId: role.nearestId,
          label: componentLabel(component),
        }
      : null;
  }
  const main = designMainHolding(editor.work, editor.page.id, frame, only.layerId);
  return main
    ? { kind: "main", frameId: frame.id, layerId: main.layerId, label: componentLabel(main) }
    : null;
}

/** Where a component dropped at a screen point lands: a container (null: the frame) and place. */
function dropTarget(
  editor: CanvasEditorApi,
  viewport: HTMLElement,
  componentId: string,
  clientX: number,
  clientY: number,
): {
  frameId: string;
  parentId: string | null;
  beforeId?: string;
  /** Free placement at the pointer, inside a positioned container. */
  at?: { left: number; top: number };
} | null {
  const box = viewport.getBoundingClientRect();
  const view = editor.camera.get();
  const hit = frameAtPoint(
    editor.page.frames.filter((frame) => frame.hidden !== true && frame.locked !== true),
    screenToWorld(view, clientX - box.left, clientY - box.top),
  );
  if (!hit) return null;
  const { frame } = hit;
  const frameRoot = editor.elementFor({ kind: "frame", frameId: frame.id });
  const index = editor.layers(frame.id);
  const shadow = frameRoot?.getRootNode();
  if (!frameRoot || !index || !(shadow instanceof ShadowRoot)) return null;
  const host = (layerId: string) => designMainHolding(editor.work, editor.page.id, frame, layerId);
  const parentId =
    shadow
      .elementsFromPoint(clientX, clientY)
      .map((element) => element.getAttribute(DESIGN_LAYER_ATTRIBUTE))
      .find((id): id is string => {
        if (!id) return false;
        const node = index.nodes.get(id);
        if (node?.type !== "element" || node.tag === "img" || node.tag === "svg") return false;
        if (isTextOnly(index, id) || isLayerLocked(index, id)) return false;
        // Inside an instance the drop would replace its content; inside a main it must not loop.
        if (designInstanceRootOf(frame, id).nearest !== null) return false;
        const main = host(id);
        return !main || !designComponentWouldCycle(editor.work, componentId, main.id);
      }) ?? null;
  const container =
    parentId === null
      ? frameRoot
      : editor.elementFor({ kind: "layer", frameId: frame.id, layerId: parentId });
  if (!container) return null;
  const style = getComputedStyle(container);
  const node = parentId === null ? null : index.nodes.get(parentId);
  const children = node?.type === "element" ? node.children : frame.layers.roots;
  if (style.display.includes("flex") || style.display.includes("grid")) {
    const row = style.display.includes("flex") && style.flexDirection.startsWith("row");
    const beforeId = children.find((id) => {
      const child = editor.elementFor({ kind: "layer", frameId: frame.id, layerId: id });
      if (!child) return false;
      const rect = child.getBoundingClientRect();
      return row ? clientX < rect.left + rect.width / 2 : clientY < rect.top + rect.height / 2;
    });
    return { frameId: frame.id, parentId, ...(beforeId ? { beforeId } : {}) };
  }
  if (parentId !== null && style.position === "static") return { frameId: frame.id, parentId };
  const rect = container.getBoundingClientRect();
  return {
    frameId: frame.id,
    parentId,
    at: {
      left: Math.round((clientX - rect.left) / view.zoom - container.clientLeft),
      top: Math.round((clientY - rect.top) / view.zoom - container.clientTop),
    },
  };
}

/** Places a fresh instance of `componentId` where it dropped, as one undo step, selected. */
async function dropComponentInstance(
  editor: CanvasEditorApi,
  viewport: HTMLElement,
  componentId: string,
  clientX: number,
  clientY: number,
) {
  if (editor.readOnly) return;
  const component = (editor.work.components ?? []).find((item) => item.id === componentId);
  const target = component ? dropTarget(editor, viewport, componentId, clientX, clientY) : null;
  const fresh = component && target ? freshInstance(editor.work, component) : null;
  if (!target || !fresh) return;
  const layers = target.at
    ? withRootStyle(fresh, `position:absolute;left:${target.at.left}px;top:${target.at.top}px`)
    : fresh;
  const operation: DesignLayerEdit = {
    type: "insert_layers",
    parentId: target.parentId,
    ...(target.beforeId ? { beforeId: target.beforeId } : {}),
    layers,
  };
  const saved = await editor.run({
    kind: "edit",
    frameId: target.frameId,
    operations: [operation],
  });
  if (saved) editor.select([{ kind: "layer", frameId: target.frameId, layerId: layers.roots[0]! }]);
}

export function CanvasComponentChrome({
  root,
  labelHidden = false,
  onMeasure,
}: {
  root: RefObject<HTMLElement | null>;
  /** The ringed component's box, or null without one; the size badge steps below it. */
  onMeasure?: (rect: WorldRect | null) => void;
  /** Another layer's hover label shows: the ring stays, the name steps aside for it. */
  labelHidden?: boolean;
}) {
  const editor = useCanvasEditor();
  const { selection, domVersion, page, camera, elementFor } = editor;
  const marked = markedOf(editor);
  const markedFrame = marked?.frameId;
  const markedLayer = marked?.layerId;
  // The last measurement, for the layer it measured: another layer's box is never shown.
  const [measured, setMeasured] = useState<{ key: string; rect: WorldRect } | null>(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- measures the marked layer's rendered DOM a frame after it changes
  useLayoutEffect(() => {
    if (!markedFrame || !markedLayer || editor.editingText) {
      onMeasure?.(null);
      return;
    }
    const id = requestAnimationFrame(() => {
      const viewport = root.current;
      const element = elementFor({ kind: "layer", frameId: markedFrame, layerId: markedLayer });
      const box =
        viewport && element ? elementBox(element, viewport.getBoundingClientRect()) : null;
      const rect = box ? screenToWorldRect(box, camera.get()) : null;
      setMeasured(rect ? { key: `${markedFrame}:${markedLayer}`, rect } : null);
      onMeasure?.(rect);
    });
    return () => cancelAnimationFrame(id);
  }, [
    camera,
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- a new page, selection or rendered DOM moves the marked layer; each one re-measures it
    domVersion,
    editor.editingText,
    elementFor,
    markedFrame,
    markedLayer,
    onMeasure,
    page,
    root,
    selection,
  ]);
  const rect =
    marked && measured?.key === `${marked.frameId}:${marked.layerId}` ? measured.rect : null;

  // Component rows dropped on the canvas; the viewport's own drop handling takes only files.
  const onDragOver = useStableCallback((event: DragEvent) => {
    if (!event.dataTransfer?.types.includes(COMPONENT_DRAG_TYPE) || editor.readOnly) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = "copy";
  });
  const onDrop = useStableCallback((event: DragEvent) => {
    const componentId = event.dataTransfer?.getData(COMPONENT_DRAG_TYPE);
    const viewport = root.current;
    if (!componentId || !viewport) return;
    event.preventDefault();
    void dropComponentInstance(editor, viewport, componentId, event.clientX, event.clientY);
  });
  const anchor = useRef<HTMLSpanElement>(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- listens for component drags on the viewport element, which this overlay does not render
  useLayoutEffect(() => {
    // The viewport's own ref isn't attached yet when this first runs; the anchor's is.
    const viewport = anchor.current?.closest<HTMLElement>("[data-canvas-viewport]");
    if (!viewport) return;
    viewport.addEventListener("dragover", onDragOver);
    viewport.addEventListener("drop", onDrop);
    return () => {
      viewport.removeEventListener("dragover", onDragOver);
      viewport.removeEventListener("drop", onDrop);
    };
  }, [onDragOver, onDrop]);

  const anchorElement = <span ref={anchor} hidden />;
  if (!marked || !rect || editor.editingText) return anchorElement;
  const Icon = marked.kind === "main" ? MainComponentIcon : InstanceIcon;
  return (
    <>
      {anchorElement}
      {/* A ring 3px outside the selection outline: solid for a main, dashed for an instance. */}
      <div
        data-canvas-component-outline={marked.kind}
        className={cn(
          "absolute -m-[3px] box-content border-(--canvas-accent)",
          marked.kind === "main" ? "border-2 p-px" : "border border-dashed p-0.5",
          HIDDEN_IN_GESTURE,
        )}
        style={boxStyle(rect)}
      />
      <span
        data-canvas-component-label={marked.kind}
        className={cn(
          "absolute flex h-4 max-w-60 items-center gap-1 rounded-sm bg-(--canvas-accent) px-1 text-2xs leading-none whitespace-nowrap text-(--canvas-accent-foreground)",
          HIDDEN_IN_GESTURE,
          labelHidden && "hidden",
        )}
        style={{
          left: `calc(${X} + ${rect.x}px * ${Z} - 2px)`,
          // 4px clear of the ring above.
          top: `calc(${Y} + ${rect.y}px * ${Z} - 23px)`,
        }}
      >
        <Icon aria-hidden className="size-2.5 shrink-0" />
        <span className="truncate">{marked.label}</span>
      </span>
    </>
  );
}
