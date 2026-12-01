import * as Schema from "effect/Schema";

import { TrimmedNonEmptyString } from "../baseSchemas.ts";
import { CanvasId, CanvasImageMimeType, CanvasWork } from "./canvasLibrary.ts";
import { DesignFrameId } from "./designCanvas.ts";

/**
 * A page captured in Matter's preview for "Snapshot to canvas": the visible DOM with computed
 * styles flattened to the values that differ from each tag's defaults. It is untrusted page
 * content; the server turns it into HTML and imports it through the canvas sanitizer.
 */
const PREVIEW_SNAPSHOT_MAX_NODES = 2400;
const PREVIEW_SNAPSHOT_MAX_IMAGES = 48;
/** Base64 characters of every image together (about 4 MiB of bytes). */
const PREVIEW_SNAPSHOT_MAX_IMAGE_CHARS = 5_600_000;
const MAX_TEXT = 64_000;
const MAX_VALUE = 4000;

const Rect = Schema.Struct({
  x: Schema.Finite,
  y: Schema.Finite,
  width: Schema.Finite,
  height: Schema.Finite,
});

const StyleMap = Schema.Record(
  Schema.String.check(Schema.isMaxLength(64)),
  Schema.String.check(Schema.isMaxLength(MAX_VALUE)),
);

export interface PreviewSnapshotText {
  readonly text: string;
}
export interface PreviewSnapshotElement {
  readonly tag: string;
  readonly style?: { readonly [property: string]: string };
  readonly attrs?: { readonly [name: string]: string };
  /** Border box in viewport coordinates. */
  readonly rect?: typeof Rect.Type;
  /** How far the element's own content reaches below its top edge, padding and border included. */
  readonly contentHeight?: number;
  /** spacer: keeps the space of a part left out; fixed: drawn at its viewport position. */
  readonly layout?: "spacer" | "fixed";
  /** An inline SVG's markup, presentation attributes resolved from computed styles. */
  readonly svg?: string;
  /** The `images` entry an img, canvas, video or rasterized SVG draws. */
  readonly image?: string;
  readonly children?: ReadonlyArray<PreviewSnapshotNode>;
}
export type PreviewSnapshotNode = PreviewSnapshotText | PreviewSnapshotElement;

const PreviewSnapshotText = Schema.Struct({
  text: Schema.String.check(Schema.isMaxLength(MAX_TEXT)),
});
const PreviewSnapshotElement: Schema.Codec<PreviewSnapshotElement> = Schema.Struct({
  tag: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(64)),
  style: Schema.optionalKey(StyleMap),
  attrs: Schema.optionalKey(StyleMap),
  rect: Schema.optionalKey(Rect),
  contentHeight: Schema.optionalKey(Schema.Finite),
  layout: Schema.optionalKey(Schema.Literals(["spacer", "fixed"])),
  svg: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(64_000))),
  image: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(64))),
  children: Schema.optionalKey(
    Schema.Array(
      Schema.suspend((): Schema.Codec<PreviewSnapshotNode> => PreviewSnapshotNode),
    ).check(Schema.isMaxLength(PREVIEW_SNAPSHOT_MAX_NODES)),
  ),
});
export const PreviewSnapshotNode: Schema.Codec<PreviewSnapshotNode> = Schema.Union([
  PreviewSnapshotText,
  PreviewSnapshotElement,
]);

export const PreviewSnapshotImage = Schema.Struct({
  id: Schema.String.check(Schema.isMaxLength(64)),
  mimeType: CanvasImageMimeType,
  data: Schema.String.check(
    Schema.isMaxLength(2_796_204),
    Schema.isPattern(/^[A-Za-z0-9+/]+={0,2}$/),
  ),
});
export type PreviewSnapshotImage = typeof PreviewSnapshotImage.Type;

export const PreviewSnapshot = Schema.Struct({
  url: Schema.String.check(Schema.isMaxLength(4096)),
  title: Schema.String.check(Schema.isMaxLength(1000)),
  viewport: Schema.Struct({ width: Schema.Finite, height: Schema.Finite }),
  scroll: Schema.Struct({ x: Schema.Finite, y: Schema.Finite }),
  /** The `html` element. */
  root: PreviewSnapshotElement,
  /** Font families the visible text uses and the page loaded. */
  fonts: Schema.Array(Schema.String.check(Schema.isMaxLength(200))).check(Schema.isMaxLength(64)),
  images: Schema.Array(PreviewSnapshotImage).check(Schema.isMaxLength(PREVIEW_SNAPSHOT_MAX_IMAGES)),
  /** What the capture left out (cross-origin images, iframes), one line each. */
  skipped: Schema.Array(Schema.String.check(Schema.isMaxLength(500))).check(Schema.isMaxLength(50)),
  /** The node cap cut the capture short. */
  truncated: Schema.Boolean,
}).check(
  Schema.makeFilter((snapshot) =>
    snapshot.images.reduce((total, image) => total + image.data.length, 0) <=
    PREVIEW_SNAPSHOT_MAX_IMAGE_CHARS
      ? true
      : "The snapshot's images exceed 4 MiB together.",
  ),
);
export type PreviewSnapshot = typeof PreviewSnapshot.Type;

export const CanvasImportSnapshotInput = Schema.Struct({
  workId: CanvasId,
  pageId: CanvasId,
  /** An unused frame ID; the server picks one without it. */
  frameId: Schema.optional(DesignFrameId),
  /** The frame's title; the page title (or its URL) without it. */
  title: Schema.optional(TrimmedNonEmptyString.check(Schema.isMaxLength(120))),
  snapshot: PreviewSnapshot,
});
export type CanvasImportSnapshotInput = typeof CanvasImportSnapshotInput.Type;

export const CanvasImportSnapshotResult = Schema.Struct({
  work: CanvasWork,
  pageId: CanvasId,
  frameId: DesignFrameId,
  /** What the capture, the flattening and the canvas sanitizer left out, one line each. */
  dropped: Schema.Array(Schema.String),
  fonts: Schema.Struct({
    used: Schema.Array(Schema.String),
    added: Schema.Array(Schema.String),
    missing: Schema.Array(Schema.Struct({ family: Schema.String, reason: Schema.String })),
  }),
  images: Schema.Int,
  /** Parts of the page became empty placeholders to fit the canvas's limits. */
  truncated: Schema.Boolean,
});
export type CanvasImportSnapshotResult = typeof CanvasImportSnapshotResult.Type;
