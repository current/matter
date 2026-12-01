// Path fill and Path stroke: the paint of the shapes inside a selected inline SVG (what the pen
// tool draws, or any pasted icon). Written as SVG presentation attributes on each shape, as SVG
// files carry them; a CSS declaration of the same property on a shape is dropped so it shows.

import type { DesignLayerEdit } from "@t3tools/contracts";
import { declaredStyles } from "@t3tools/shared/matterDesign/designCanvasLayers";
import { useGT } from "gt-react";
import { SquareIcon } from "lucide-react";
import { ColorField } from "./ColorField";
import {
  InspectorIcon,
  InspectorNumberField,
  InspectorRow,
  InspectorSection,
  InspectorSelect,
} from "./InspectorControls";
import { formatNumber, isMixed, mergeValues, parsePx, single } from "./inspectorValues";
import { frameRootOf } from "./StyleSections";
import type { InspectorModel } from "./useInspectorModel";

const SHAPE_TAGS = new Set(["path", "rect", "circle", "ellipse", "line", "polyline", "polygon"]);
/** The server takes at most this many operations in one layer edit. */
const MAX_OPERATIONS = 100;
/** A new fill or stroke, as a drawn rectangle and a drawn path start. */
const DEFAULT_FILL = "#d9d9d9";
const DEFAULT_STROKE = "#000000";

type PaintAttribute = "fill" | "stroke" | "stroke-width" | "stroke-linecap" | "stroke-linejoin";
type PaintPatch = Partial<Record<PaintAttribute, string>>;
type Shape = { frameId: string; id: string; element: SVGGraphicsElement; style: string };
type LineCap = "butt" | "round" | "square";
type LineJoin = "miter" | "round" | "bevel";

/** Every shape inside the selected SVG layers, with its rendered element. */
function shapesOf(model: InspectorModel): Shape[] {
  return model.targets.flatMap((target) => {
    if (!target.svg || target.item.kind !== "layer") return [];
    const frameId = target.frame.id;
    const nodes = new Map(target.frame.layers.nodes.map((node) => [node.id, node]));
    const shapes: Shape[] = [];
    const visit = (id: string) => {
      const node = nodes.get(id);
      if (node?.type !== "element") return;
      const element = SHAPE_TAGS.has(node.tag)
        ? model.editor.elementFor({ kind: "layer", frameId, layerId: id })
        : null;
      if (element instanceof SVGGraphicsElement)
        shapes.push({ frameId, id, element, style: node.attributes.style ?? "" });
      node.children.forEach(visit);
    };
    visit(target.item.layerId);
    return shapes;
  });
}

const paintOf = (shape: Shape) => {
  const style = getComputedStyle(shape.element);
  return {
    fill: style.fill,
    stroke: style.stroke,
    width: parsePx(style.strokeWidth) ?? 1,
    cap: style.strokeLinecap as LineCap,
    join: (style.strokeLinejoin === "miter-clip" || style.strokeLinejoin === "arcs"
      ? "miter"
      : style.strokeLinejoin) as LineJoin,
  };
};

/** Shows a paint change on the live shapes only (dragging a colour, scrubbing a width). */
function previewPaint(shapes: readonly Shape[], patch: PaintPatch) {
  for (const { element } of shapes)
    for (const [name, value] of Object.entries(patch)) {
      element.style.removeProperty(name);
      element.setAttribute(name, value);
    }
}

/** Saves a paint change on every shape: one undo step. */
function commitPaint(model: InspectorModel, shapes: readonly Shape[], patch: PaintPatch) {
  const { editor } = model;
  if (model.readOnly || shapes.length === 0) return Promise.resolve();
  const byFrame = new Map<string, DesignLayerEdit[]>();
  for (const shape of shapes) {
    const declared = declaredStyles(shape.style);
    const shadowing = Object.keys(patch).filter((name) => declared.has(name));
    const operations = byFrame.get(shape.frameId) ?? [];
    byFrame.set(shape.frameId, operations);
    operations.push({ type: "set_attributes", nodeId: shape.id, attributes: { ...patch } });
    if (shadowing.length)
      operations.push({
        type: "set_styles",
        nodeId: shape.id,
        styles: Object.fromEntries(shadowing.map((name) => [name, null])),
      });
  }
  return editor.batch(async () => {
    for (const [frameId, operations] of byFrame)
      for (let at = 0; at < operations.length; at += MAX_OPERATIONS) {
        const saved = await editor.run({
          kind: "edit",
          frameId,
          operations: operations.slice(at, at + MAX_OPERATIONS),
        });
        if (!saved)
          editor.discardPreview(
            shapes.map((shape) => ({ kind: "layer", frameId: shape.frameId, layerId: shape.id })),
          );
      }
  });
}

const painted = (value: string) => value !== "none";

export function PathSections({ model }: { model: InspectorModel }) {
  const gt = useGT();
  const shapes = shapesOf(model);
  if (shapes.length === 0) return null;
  const paints = shapes.map(paintOf);
  const disabled = model.readOnly;
  const preview = (patch: PaintPatch) => previewPaint(shapes, patch);
  const commit = (patch: PaintPatch) => void commitPaint(model, shapes, patch);
  const filled = paints.filter((paint) => painted(paint.fill));
  const stroked = paints.filter((paint) => painted(paint.stroke) && paint.width > 0);
  const fill = mergeValues(filled.map((paint) => paint.fill));
  const stroke = mergeValues(stroked.map((paint) => paint.stroke));
  const width = mergeValues(stroked.map((paint) => paint.width));
  const cap = mergeValues(stroked.map((paint) => paint.cap));
  const join = mergeValues(stroked.map((paint) => paint.join));
  return (
    <>
      <InspectorSection
        title={gt("Path fill")}
        empty={filled.length === 0}
        disabled={disabled}
        onAdd={() => commit({ fill: DEFAULT_FILL })}
      >
        <ColorField
          value={fill ?? null}
          ariaLabel={gt("Path fill color")}
          tokens={false}
          disabled={disabled}
          frameRoot={frameRootOf(model)}
          onPreview={(next) => preview({ fill: next })}
          onCommit={(next) => commit({ fill: next })}
          removeLabel={gt("Remove {name}", { name: gt("Path fill") })}
          onRemove={() => commit({ fill: "none" })}
        />
      </InspectorSection>
      <InspectorSection
        title={gt("Path stroke")}
        empty={stroked.length === 0}
        disabled={disabled}
        onAdd={() => commit({ stroke: DEFAULT_STROKE, "stroke-width": "1" })}
      >
        <ColorField
          value={stroke ?? null}
          ariaLabel={gt("Path stroke color")}
          tokens={false}
          disabled={disabled}
          frameRoot={frameRootOf(model)}
          onPreview={(next) => preview({ stroke: next })}
          onCommit={(next) => commit({ stroke: next })}
          removeLabel={gt("Remove {name}", { name: gt("Path stroke") })}
          onRemove={() => commit({ stroke: "none" })}
        />
        <InspectorRow columns={1}>
          <InspectorNumberField
            label={<InspectorIcon icon={SquareIcon} />}
            ariaLabel={gt("Stroke width")}
            value={isMixed(width) ? null : (width ?? null)}
            mixed={isMixed(width)}
            unit=""
            min={0}
            step={0.5}
            disabled={disabled}
            onPreview={(value) => preview({ "stroke-width": formatNumber(value) })}
            onCommit={(input) => {
              // Unitless: the SVG's own units, which a drawn path keeps at one per pixel.
              if (input.kind === "length")
                commit({ "stroke-width": formatNumber(Math.max(0, input.value)) });
            }}
          />
        </InspectorRow>
        <InspectorRow>
          <InspectorSelect<LineCap>
            ariaLabel={gt("Stroke cap")}
            value={single(cap)}
            mixed={isMixed(cap)}
            disabled={disabled}
            options={[
              { value: "butt", label: gt("Butt cap") },
              { value: "round", label: gt("Round cap") },
              { value: "square", label: gt("Square cap") },
            ]}
            onChange={(next) => commit({ "stroke-linecap": next })}
          />
          <InspectorSelect<LineJoin>
            ariaLabel={gt("Stroke join")}
            value={single(join)}
            mixed={isMixed(join)}
            disabled={disabled}
            options={[
              { value: "miter", label: gt("Miter join") },
              { value: "round", label: gt("Round join") },
              { value: "bevel", label: gt("Bevel join") },
            ]}
            onChange={(next) => commit({ "stroke-linejoin": next })}
          />
        </InspectorRow>
      </InspectorSection>
    </>
  );
}
