// Path edit mode: which `<path>` of an inline SVG layer the pen overlay edits, how a double-click
// or Enter picks it, and the layer edit that saves a changed path (refitting a drawn path's SVG).

import type { DesignFrame, DesignLayerEdit } from "@t3tools/contracts/matterDesign/designCanvas";
import { declaredStyles } from "@t3tools/shared/matterDesign/designCanvasLayers";
import { create } from "zustand";
import type { CanvasEditorApi } from "./CanvasEditorContext";
import {
  distanceToPath,
  fitPathBox,
  mapPath,
  parsePathData,
  roundPath,
  serializePathData,
  type PenPath,
  type PenPoint,
} from "./canvasPenTool";
import { isLayerLocked, type LayerItem } from "./canvasSelection";

export type CanvasPathEditTarget = {
  workId: string;
  pageId: string;
  frameId: string;
  /** The SVG layer (the selected one). */
  layerId: string;
  /** The `<path>` inside it being edited. */
  pathId: string;
};

export const useCanvasPathEditStore = create<{
  target: CanvasPathEditTarget | null;
  setTarget: (target: CanvasPathEditTarget | null) => void;
}>((set) => ({ target: null, setTarget: (target) => set({ target }) }));

export const endCanvasPathEdit = () => useCanvasPathEditStore.getState().setTarget(null);

type ElementNode = Extract<DesignFrame["layers"]["nodes"][number], { type: "element" }>;

const elementIn = (frame: DesignFrame | undefined, id: string): ElementNode | null => {
  const node = frame?.layers.nodes.find((item) => item.id === id);
  return node?.type === "element" ? node : null;
};

/** The `<path>` elements with path data inside an SVG layer, in document order. */
export function svgPathIds(frame: DesignFrame, svgLayerId: string): string[] {
  const nodes = new Map(frame.layers.nodes.map((node) => [node.id, node]));
  const found: string[] = [];
  const visit = (id: string) => {
    const node = nodes.get(id);
    if (node?.type !== "element") return;
    if (node.tag === "path" && node.attributes.d?.trim()) found.push(id);
    node.children.forEach(visit);
  };
  const svg = nodes.get(svgLayerId);
  if (svg?.type === "element" && svg.tag === "svg") svg.children.forEach(visit);
  return found;
}

/** An SVG element's user space → client pixels (CSS transforms, zoom and viewBox included). */
export function clientMatrixOf(element: Element | null): DOMMatrix | null {
  if (!(element instanceof SVGGraphicsElement)) return null;
  const matrix = element.getScreenCTM();
  return matrix ? DOMMatrix.fromMatrix(matrix) : null;
}

export const applyMatrix = (matrix: DOMMatrixReadOnly, point: PenPoint): PenPoint => ({
  x: matrix.a * point.x + matrix.c * point.y + matrix.e,
  y: matrix.b * point.x + matrix.d * point.y + matrix.f,
});

/** The path of `pathIds` nearest a client point, within `tolerance` client pixels. */
export function pathAtClientPoint(
  editor: Pick<CanvasEditorApi, "frame" | "elementFor">,
  frameId: string,
  pathIds: readonly string[],
  client: PenPoint,
  tolerance = Infinity,
): string | null {
  const frame = editor.frame(frameId);
  let best: string | null = null;
  let bestDistance = tolerance;
  for (const pathId of pathIds) {
    const matrix = clientMatrixOf(editor.elementFor({ kind: "layer", frameId, layerId: pathId }));
    const data = elementIn(frame, pathId)?.attributes.d;
    if (!matrix || !data) continue;
    const reach = distanceToPath(
      mapPath(parsePathData(data), (point) => applyMatrix(matrix, point)),
      client,
    );
    if (reach <= bestDistance) {
      best = pathId;
      bestDistance = reach;
    }
  }
  return best;
}

/**
 * Enters path edit on an SVG layer (a double-click on it, or Enter with it selected): the path
 * nearest `at` (a client point), else the first. False when the layer holds no editable path.
 */
export function startCanvasPathEdit(
  editor: CanvasEditorApi,
  item: LayerItem,
  at?: PenPoint,
): boolean {
  if (editor.readOnly) return false;
  const frame = editor.frame(item.frameId);
  if (!frame || elementIn(frame, item.layerId)?.tag !== "svg") return false;
  if (isLayerLocked(editor.layers(item.frameId), item.layerId)) return false;
  const paths = svgPathIds(frame, item.layerId);
  if (paths.length === 0) return false;
  const pathId = (at && pathAtClientPoint(editor, item.frameId, paths, at)) || paths[0]!;
  editor.select([item]);
  useCanvasPathEditStore.getState().setTarget({
    workId: editor.work.id,
    pageId: editor.page.id,
    frameId: item.frameId,
    layerId: item.layerId,
    pathId,
  });
  return true;
}

/** The edit target while it is still the sole selection on the shown page, and editable. */
export function activePathEdit(
  editor: Pick<CanvasEditorApi, "work" | "page" | "selection" | "frame" | "readOnly">,
  target: CanvasPathEditTarget | null,
): CanvasPathEditTarget | null {
  if (!target || editor.readOnly) return null;
  if (target.workId !== editor.work.id || target.pageId !== editor.page.id) return null;
  const [only, ...rest] = editor.selection;
  if (rest.length || only?.kind !== "layer") return null;
  if (only.frameId !== target.frameId || only.layerId !== target.layerId) return null;
  const frame = editor.frame(target.frameId);
  return frame && svgPathIds(frame, target.layerId).includes(target.pathId) ? target : null;
}

const PX = /^(-?\d*\.?\d+)px$/;
const pxOf = (value: string | undefined) => {
  const match = PX.exec(value?.trim() ?? "");
  return match ? Number(match[1]) : null;
};
const viewBoxOf = (value: string | undefined) => {
  const parts = (value ?? "")
    .trim()
    .split(/[\s,]+/)
    .map(Number);
  return parts.length === 4 && parts.every(Number.isFinite)
    ? { x: parts[0]!, y: parts[1]!, width: parts[2]!, height: parts[3]! }
    : null;
};

/**
 * The SVG box a saved path can refit: one path, untransformed, in an absolutely placed SVG drawn
 * at 1:1 (its CSS size in px equals its viewBox), as the pen tool draws them.
 */
function refittableBox(frame: DesignFrame, svg: ElementNode, path: ElementNode) {
  const children = svg.children.map((id) => elementIn(frame, id));
  if (children.length !== 1 || children[0] !== path || path.attributes.transform) return null;
  const style = declaredStyles(svg.attributes.style ?? "");
  if (style.get("position") !== "absolute") return null;
  if (["transform", "rotate", "scale", "translate"].some((name) => style.has(name))) return null;
  const viewBox = viewBoxOf(svg.attributes.viewBox);
  const left = pxOf(style.get("left"));
  const top = pxOf(style.get("top"));
  const width = pxOf(style.get("width"));
  const height = pxOf(style.get("height"));
  if (!viewBox || left === null || top === null || width === null || height === null) return null;
  if (Math.abs(width - viewBox.width) > 0.01 || Math.abs(height - viewBox.height) > 0.01)
    return null;
  return { viewBox, left, top };
}

const round = (value: number) => Number(value.toFixed(2));

/**
 * The layer edit that saves `path` (in the path's own coordinates). A drawn path's SVG refits
 * to the new bounds: its viewBox stays at 0,0, the path moves into it and the layer moves the
 * other way, so nothing shifts on screen. Any other SVG keeps its box and only the data changes.
 */
export function pathEditOperations(
  frame: DesignFrame,
  target: Pick<CanvasPathEditTarget, "layerId" | "pathId">,
  path: PenPath,
): DesignLayerEdit[] {
  const svg = elementIn(frame, target.layerId);
  const node = elementIn(frame, target.pathId);
  const fitted = fitPathBox(path);
  const box = svg && node ? refittableBox(frame, svg, node) : null;
  if (!box || !fitted)
    return [
      {
        type: "set_attributes",
        nodeId: target.pathId,
        attributes: { d: serializePathData(roundPath(path)) },
      },
    ];
  const { width, height } = fitted.box;
  return [
    {
      type: "set_attributes",
      nodeId: target.pathId,
      attributes: { d: serializePathData(fitted.path) },
    },
    {
      type: "set_attributes",
      nodeId: target.layerId,
      attributes: {
        viewBox: `0 0 ${width} ${height}`,
        ...(svg!.attributes.width !== undefined ? { width: String(width) } : {}),
        ...(svg!.attributes.height !== undefined ? { height: String(height) } : {}),
      },
    },
    {
      type: "set_styles",
      nodeId: target.layerId,
      styles: {
        left: `${round(box.left + fitted.box.x - box.viewBox.x)}px`,
        top: `${round(box.top + fitted.box.y - box.viewBox.y)}px`,
        width: `${width}px`,
        height: `${height}px`,
      },
    },
  ];
}
