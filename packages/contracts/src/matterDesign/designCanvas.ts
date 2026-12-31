import * as Schema from "effect/Schema";
import { TrimmedNonEmptyString } from "../baseSchemas.ts";
import { DesignFrameLiveUrl } from "./designLiveUrl.ts";

export const DESIGN_CANVAS_MAX_FRAMES = 48;
/** Serialized inline-styled HTML of one frame. Inline styles cost more bytes than classes. */
export const DESIGN_CANVAS_MAX_SOURCE_BYTES = 192 * 1024;
export const DESIGN_CANVAS_MAX_LAYERS = 3000;
export const DESIGN_CANVAS_MAX_DEPTH = 64;
/**
 * Layers one inline SVG may hold (its root, shapes, definitions and title text). They count
 * toward the frame's layer, depth and source limits too; this keeps one icon from taking them.
 */
export const DESIGN_CANVAS_MAX_SVG_LAYERS = 1000;
export const DESIGN_FRAME_MIN_SIZE = 16;
export const DESIGN_FRAME_MAX_WIDTH = 4096;
export const DESIGN_FRAME_MAX_HEIGHT = 16384;
export const DESIGN_CANVAS_MIN_ZOOM = 0.05;
export const DESIGN_CANVAS_MAX_ZOOM = 8;
const Coordinate = Schema.Finite.check(
  Schema.isBetween({ minimum: -1_000_000, maximum: 1_000_000 }),
);
export const DesignFrameWidth = Schema.Int.check(
  Schema.isBetween({ minimum: DESIGN_FRAME_MIN_SIZE, maximum: DESIGN_FRAME_MAX_WIDTH }),
);
export const DesignFrameHeight = Schema.Int.check(
  Schema.isBetween({ minimum: DESIGN_FRAME_MIN_SIZE, maximum: DESIGN_FRAME_MAX_HEIGHT }),
);
/**
 * A design-token mode's id (`light`, `dark`, `high-contrast`): the `data-mode` value exported
 * CSS switches on, so it stays a lowercase slug.
 */
export const CanvasTokenModeId = Schema.String.check(Schema.isPattern(/^[a-z][a-z0-9-]{0,31}$/));
export type CanvasTokenModeId = typeof CanvasTokenModeId.Type;
/** "hug": the height follows the content, as an open window measures it; "fixed" keeps it. */
export const DesignFrameHeightMode = Schema.Literals(["fixed", "hug"]);
export type DesignFrameHeightMode = typeof DesignFrameHeightMode.Type;
export const DesignFrameId = Schema.String.check(
  Schema.isPattern(/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,79}$/),
);
export const DesignLayerId = DesignFrameId;
const LayerString = Schema.String.check(Schema.isMaxLength(DESIGN_CANVAS_MAX_SOURCE_BYTES));
/** An agent's HTML write: its description is where agents read the size of one write. */
const GroupHtml = LayerString.annotate({
  description:
    "ONE visual group, at most 20 elements (an inline SVG counts as one) or 2,000 characters, about 15 lines of HTML: a heading block, a row or two, a button group or a card. A new section is its container with the heading; its rows are the next calls (parentId the container).",
});
/** Inline declarations of the frame itself (its fill, layout and padding). */
export const DesignFrameStyle = Schema.String.check(Schema.isMaxLength(16 * 1024));
/** Keyframes rules one frame may hold, and steps one rule may hold. */
export const DESIGN_FRAME_MAX_KEYFRAMES = 32;
export const DESIGN_KEYFRAMES_MAX_STEPS = 32;
/**
 * Names a frame's `@keyframes` rule. Names are the frame's own: the renderer scopes them per
 * frame, so two frames' rules never meet.
 */
export const DesignKeyframesName = Schema.String.check(
  Schema.isPattern(/^[a-zA-Z_][a-zA-Z0-9_-]{0,63}$/),
);
/** One `@keyframes` rule: steps in order, each with its offsets ("0%", "40%,60%"). */
export const DesignKeyframes = Schema.Struct({
  name: DesignKeyframesName,
  steps: Schema.Array(
    Schema.Struct({
      offsets: Schema.String.check(
        Schema.isPattern(
          /^(?:100|\d{1,2}(?:\.\d{1,3})?)%(?:,(?:100|\d{1,2}(?:\.\d{1,3})?)%){0,9}$/,
        ),
      ),
      style: Schema.String.check(Schema.isMaxLength(4096)),
    }),
  ).check(Schema.isMaxLength(DESIGN_KEYFRAMES_MAX_STEPS)),
});
export type DesignKeyframes = typeof DesignKeyframes.Type;
export const DesignFrameKeyframes = Schema.Array(DesignKeyframes).check(
  Schema.isMaxLength(DESIGN_FRAME_MAX_KEYFRAMES),
);
export const DesignLayer = Schema.Union([
  Schema.Struct({
    id: DesignLayerId,
    type: Schema.Literal("element"),
    tag: Schema.String.check(Schema.isMaxLength(32)),
    attributes: Schema.Record(Schema.String, LayerString),
    children: Schema.Array(DesignLayerId).check(Schema.isMaxLength(DESIGN_CANVAS_MAX_LAYERS)),
  }),
  Schema.Struct({ id: DesignLayerId, type: Schema.Literal("text"), text: LayerString }),
]);
export type DesignLayer = typeof DesignLayer.Type;
export const DesignLayerTree = Schema.Struct({
  roots: Schema.Array(DesignLayerId).check(Schema.isMaxLength(DESIGN_CANVAS_MAX_LAYERS)),
  nodes: Schema.Array(DesignLayer).check(Schema.isMaxLength(DESIGN_CANVAS_MAX_LAYERS)),
});
export type DesignLayerTree = typeof DesignLayerTree.Type;
export const DesignViewport = Schema.Struct({
  x: Coordinate,
  y: Coordinate,
  zoom: Schema.Finite.check(
    Schema.isBetween({ minimum: DESIGN_CANVAS_MIN_ZOOM, maximum: DESIGN_CANVAS_MAX_ZOOM }),
  ),
});
export type DesignViewport = typeof DesignViewport.Type;
/** One `duplicate` operation's copy: its root and every original layer ID mapped to its copy. */
export const DesignLayerDuplicate = Schema.Struct({
  sourceId: DesignLayerId,
  newId: DesignLayerId,
  idMap: Schema.Record(Schema.String, DesignLayerId),
});
export type DesignLayerDuplicate = typeof DesignLayerDuplicate.Type;
/** The last layer edit a frame applied, so a retried mutation ID returns the same result. */
export const DesignLayerEditReceipt = Schema.Struct({
  mutationId: DesignFrameId,
  fingerprint: Schema.String,
  createdNodeIds: Schema.Array(DesignLayerId),
  /** Present when the edit duplicated layers. */
  duplicates: Schema.optional(Schema.Array(DesignLayerDuplicate).check(Schema.isMaxLength(100))),
  /** Declarations the edit left out (agent edits only), as the first answer reported them. */
  dropped: Schema.optional(Schema.Array(Schema.String).check(Schema.isMaxLength(100))),
});
export type DesignLayerEditReceipt = typeof DesignLayerEditReceipt.Type;
/** One axis of a layout grid: `count` stretched tracks, `gutter` apart, `margin` from each edge. */
export const DesignLayoutGridTrack = Schema.Struct({
  count: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 48 })),
  gutter: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: DESIGN_FRAME_MAX_HEIGHT })),
  margin: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: DESIGN_FRAME_MAX_HEIGHT })),
});
export type DesignLayoutGridTrack = typeof DesignLayoutGridTrack.Type;
/** A frame's layout grid: editor guides only, never rendered into the design or its exports. */
export const DesignLayoutGrid = Schema.Struct({
  columns: Schema.optional(DesignLayoutGridTrack),
  rows: Schema.optional(DesignLayoutGridTrack),
  visible: Schema.Boolean,
});
export type DesignLayoutGrid = typeof DesignLayoutGrid.Type;
/** Breakpoints one frame may hold besides its own width. */
export const DESIGN_FRAME_MAX_BREAKPOINTS = 6;
/**
 * A narrower width the frame also designs for. Desktop-first: the frame's own width is the base,
 * and a layer's override at a breakpoint (`data-bp-style-<width>`) applies wherever the frame
 * renders at that width or narrower, the narrowest matching override winning.
 */
export const DesignFrameBreakpoint = Schema.Struct({
  name: TrimmedNonEmptyString.check(Schema.isMaxLength(40)),
  width: DesignFrameWidth,
  /** The frame root's declarations at this width and narrower, over the frame's `style`. */
  style: Schema.optional(DesignFrameStyle),
  /** A hugging frame's last measured content height at this width. */
  height: Schema.optional(DesignFrameHeight),
});
export type DesignFrameBreakpoint = typeof DesignFrameBreakpoint.Type;
export const DesignFrame = Schema.Struct({
  id: DesignFrameId,
  title: TrimmedNonEmptyString.check(Schema.isMaxLength(120)),
  x: Coordinate,
  y: Coordinate,
  width: DesignFrameWidth,
  height: DesignFrameHeight,
  /** Present only for "hug"; the stored height is then the last measured content height. */
  heightMode: Schema.optional(Schema.Literal("hug")),
  revision: Schema.Int.check(Schema.isGreaterThanOrEqualTo(1)),
  style: Schema.optional(DesignFrameStyle),
  /** The frame's `@keyframes` rules, which layer `animation` styles name. */
  keyframes: Schema.optional(DesignFrameKeyframes),
  layers: DesignLayerTree,
  lastLayerEdit: Schema.optional(DesignLayerEditReceipt),
  /** Hidden from the canvas (the frame's eye in the layers panel). Absent means shown. */
  hidden: Schema.optional(Schema.Boolean),
  /** Not selectable or editable on the canvas (the frame's lock). Absent means unlocked. */
  locked: Schema.optional(Schema.Boolean),
  layoutGrid: Schema.optional(DesignLayoutGrid),
  /** The token mode this frame renders in; absent follows its page, then the work. */
  tokenMode: Schema.optional(CanvasTokenModeId),
  /** Where a prototype flow starts (present mode opens here). Absent means it does not. */
  flowStart: Schema.optional(Schema.Boolean),
  /** The running app's page this frame is built as (a URL or a route), for Compare with build. */
  liveUrl: Schema.optional(DesignFrameLiveUrl),
  /** Narrower widths the frame also designs for, widest first. Absent means none. */
  breakpoints: Schema.optional(
    Schema.Array(DesignFrameBreakpoint).check(Schema.isMaxLength(DESIGN_FRAME_MAX_BREAKPOINTS)),
  ),
});
export type DesignFrame = typeof DesignFrame.Type;
/**
 * Zero creates; an existing view requires its current revision. HTML may carry <style>
 * blocks and `css` adds a stylesheet: both are inlined into layer styles on import.
 */
export const DesignFramePutInput = Schema.Struct({
  id: DesignFrameId,
  title: TrimmedNonEmptyString.check(Schema.isMaxLength(120)),
  html: Schema.String.check(Schema.isMaxLength(DESIGN_CANVAS_MAX_SOURCE_BYTES)),
  css: Schema.optional(Schema.String.check(Schema.isMaxLength(DESIGN_CANVAS_MAX_SOURCE_BYTES))),
  style: Schema.optional(DesignFrameStyle),
  width: DesignFrameWidth,
  height: DesignFrameHeight,
  /** Without it a replaced frame keeps its mode and a new one is fixed. */
  heightMode: Schema.optional(DesignFrameHeightMode),
  x: Schema.optional(Coordinate),
  y: Schema.optional(Coordinate),
  expectedRevision: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
});
export type DesignFramePutInput = typeof DesignFramePutInput.Type;

const StylePatch = Schema.Record(Schema.String, Schema.NullOr(LayerString));
const SetTextEdit = Schema.Struct({
  type: Schema.Literal("set_text"),
  nodeId: DesignLayerId,
  text: LayerString,
});
const SetAttributesEdit = Schema.Struct({
  type: Schema.Literal("set_attributes"),
  nodeId: DesignLayerId,
  attributes: Schema.Record(Schema.String, Schema.NullOr(LayerString)),
});
/** Re-inserts known layers with their IDs, e.g. to undo a delete. IDs must be unused. */
const InsertLayersEdit = Schema.Struct({
  type: Schema.Literal("insert_layers"),
  parentId: Schema.NullOr(DesignLayerId),
  beforeId: Schema.optional(DesignLayerId),
  layers: DesignLayerTree,
});
const MoveEdit = Schema.Struct({
  type: Schema.Literal("move"),
  nodeId: DesignLayerId,
  parentId: Schema.NullOr(DesignLayerId),
  beforeId: Schema.optional(DesignLayerId),
});
const DeleteEdit = Schema.Struct({ type: Schema.Literal("delete"), nodeId: DesignLayerId });
export const DesignLayerEdit = Schema.Union([
  SetTextEdit,
  SetAttributesEdit,
  /** With `breakpoint` (one of the frame's breakpoint widths), patches that width's override. */
  Schema.Struct({
    type: Schema.Literal("set_styles"),
    nodeId: DesignLayerId,
    styles: StylePatch,
    breakpoint: Schema.optional(DesignFrameWidth),
  }),
  Schema.Struct({
    type: Schema.Literal("set_frame_styles"),
    styles: StylePatch,
    breakpoint: Schema.optional(DesignFrameWidth),
  }),
  /**
   * Adds or replaces the frame's `@keyframes` rules written in `css` (by name) and removes
   * those `remove` names.
   */
  Schema.Struct({
    type: Schema.Literal("set_keyframes"),
    css: Schema.optional(LayerString),
    remove: Schema.optional(
      Schema.Array(DesignKeyframesName).check(Schema.isMaxLength(DESIGN_FRAME_MAX_KEYFRAMES)),
    ),
  }),
  Schema.Struct({
    type: Schema.Literal("insert_html"),
    parentId: Schema.NullOr(DesignLayerId),
    beforeId: Schema.optional(DesignLayerId),
    html: GroupHtml,
    css: Schema.optional(LayerString),
    /** Reject an empty sanitized insert when it is replacing existing content. */
    requireContent: Schema.optional(Schema.Boolean),
  }),
  InsertLayersEdit,
  MoveEdit,
  DeleteEdit,
  /**
   * Copies a layer and its subtree with new IDs. Without parentId the copy goes right after
   * the original; with it (null is the frame root) before beforeId or at the end.
   */
  Schema.Struct({
    type: Schema.Literal("duplicate"),
    nodeId: DesignLayerId,
    parentId: Schema.optional(Schema.NullOr(DesignLayerId)),
    beforeId: Schema.optional(DesignLayerId),
  }),
  /** Removes a layer and puts the parsed HTML, with new IDs, in the same sibling slot. */
  Schema.Struct({
    type: Schema.Literal("replace_html"),
    nodeId: DesignLayerId,
    html: GroupHtml,
    css: Schema.optional(LayerString),
  }),
]);
export type DesignLayerEdit = typeof DesignLayerEdit.Type;
/**
 * An edit as the server applied it, so a client can replay it without parsing HTML or CSS:
 * set_styles becomes the resulting style attribute, insert_html and duplicate the layers they
 * created, replace_html those layers followed by the delete. Frame styles travel separately
 * as the frame's resulting style.
 */
export const DesignLayerAppliedEdit = Schema.Union([
  SetTextEdit,
  SetAttributesEdit,
  InsertLayersEdit,
  MoveEdit,
  DeleteEdit,
]);
export type DesignLayerAppliedEdit = typeof DesignLayerAppliedEdit.Type;
/**
 * `expectedRevision` is optional for editor and agent edits alike: without it, the batch
 * merges onto the latest revision and fails only when a target layer no longer exists.
 * With it, a stale revision refuses the batch.
 */
export const DesignLayersEditInput = Schema.Struct({
  frameId: DesignFrameId,
  expectedRevision: Schema.optional(Schema.Int.check(Schema.isGreaterThanOrEqualTo(1))),
  mutationId: DesignFrameId,
  operations: Schema.Array(DesignLayerEdit).check(Schema.isMinLength(1), Schema.isMaxLength(100)),
});
export type DesignLayersEditInput = typeof DesignLayersEditInput.Type;
