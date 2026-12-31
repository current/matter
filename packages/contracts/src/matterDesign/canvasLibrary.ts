import * as Schema from "effect/Schema";
import * as SchemaTransformation from "effect/SchemaTransformation";
import { ProjectId, ThreadId, TrimmedNonEmptyString } from "../baseSchemas.ts";
import {
  DESIGN_CANVAS_MAX_FRAMES,
  CanvasTokenModeId,
  DESIGN_FRAME_MAX_BREAKPOINTS,
  DesignFrame,
  DesignFrameBreakpoint,
  DesignFrameHeight,
  DesignFrameHeightMode,
  DesignLayoutGrid,
  DesignFrameId,
  DesignFramePutInput,
  DesignFrameStyle,
  DesignFrameWidth,
  DesignLayerAppliedEdit,
  DesignLayerEditReceipt,
  DesignLayerId,
  DesignLayersEditInput,
  DesignLayerTree,
  DesignViewport,
} from "./designCanvas.ts";
import { DesignFrameLiveUrl } from "./designLiveUrl.ts";

export const CanvasId = DesignFrameId;
/**
 * The stable refusal every Matter Design RPC, stream and agent tool answers while the add-on is
 * off (`MatterDesignRpcError.code` on the wire, the tool error's message for agents).
 */
export const DESIGN_CANVAS_DISABLED_CODE = "ADDON_DISABLED";
export const DESIGN_CANVAS_DISABLED_MESSAGE =
  "Matter Design is off. Turn it on in Settings → Bots and add-ons.";
/** The camera a new page starts with; a page still at it has never been placed. */
export const CANVAS_DEFAULT_VIEWPORT: DesignViewport = { x: 64, y: 80, zoom: 0.5 };
export const CANVAS_MAX_PAGES = 32;
export const CANVAS_MAX_COMMENT_THREADS = 200;
export const CANVAS_MAX_COMMENT_MESSAGES = 50;
const CANVAS_MAX_COMMENT_LENGTH = 4000;
const Title = TrimmedNonEmptyString.check(Schema.isMaxLength(120));
const Coordinate = Schema.Finite.check(
  Schema.isBetween({ minimum: -1_000_000, maximum: 1_000_000 }),
);
const CommentText = TrimmedNonEmptyString.check(Schema.isMaxLength(CANVAS_MAX_COMMENT_LENGTH));

export const CanvasCommentAuthor = Schema.Union([
  Schema.Struct({ kind: Schema.Literal("user") }),
  Schema.Struct({ kind: Schema.Literal("agent"), threadId: ThreadId }),
]);
export type CanvasCommentAuthor = typeof CanvasCommentAuthor.Type;
export const CanvasCommentMessage = Schema.Struct({
  id: CanvasId,
  author: CanvasCommentAuthor,
  text: CommentText,
  createdAt: Schema.String,
  /** When its author last edited it. */
  editedAt: Schema.optional(Schema.String),
});
export type CanvasCommentMessage = typeof CanvasCommentMessage.Type;
/** A comment thread pinned to a point inside a frame, optionally to one of its layers. */
export const CanvasCommentThread = Schema.Struct({
  id: CanvasId,
  frameId: DesignFrameId,
  layerId: Schema.NullOr(DesignLayerId),
  /**
   * Pin offset in frame pixels: from the layer's top-left corner when layerId is set, so the
   * pin moves with that layer, otherwise from the frame's top-left corner.
   */
  x: Coordinate,
  y: Coordinate,
  status: Schema.Literals(["open", "resolved"]),
  createdAt: Schema.String,
  updatedAt: Schema.String,
  messages: Schema.Array(CanvasCommentMessage).check(
    Schema.isMinLength(1),
    Schema.isMaxLength(CANVAS_MAX_COMMENT_MESSAGES),
  ),
  /**
   * When the user last opened the thread: replies after it are unread
   * (unread state is per thread). Absent: every reply by someone else is unread.
   */
  readAt: Schema.optional(Schema.String),
  /** The linked chat the user last asked about this thread, and when. */
  askedThreadId: Schema.optional(ThreadId),
  askedAt: Schema.optional(Schema.String),
});
export type CanvasCommentThread = typeof CanvasCommentThread.Type;

/** An export row: a format, a size ("2x", "512w", "512h", "1080p"), a file suffix. */
export const CanvasExportFormat = Schema.Literals([
  "png",
  "jpg",
  "webp",
  "avif",
  "pdf",
  "mp4",
  "webm",
]);
export type CanvasExportFormat = typeof CanvasExportFormat.Type;
/** Formats that export a frame's motion as video (MP4 is opaque, WebM keeps alpha). */
export const CANVAS_VIDEO_FORMATS = ["mp4", "webm"] as const;
export type CanvasVideoFormat = (typeof CANVAS_VIDEO_FORMATS)[number];
export const CanvasVideoFormat = Schema.Literals(CANVAS_VIDEO_FORMATS);
export const CANVAS_VIDEO_MIN_DURATION_MS = 100;
export const CANVAS_VIDEO_MAX_DURATION_MS = 60_000;
export const CANVAS_VIDEO_FPS = [24, 30, 60] as const;
export const CanvasVideoDuration = Schema.Int.check(
  Schema.isBetween({
    minimum: CANVAS_VIDEO_MIN_DURATION_MS,
    maximum: CANVAS_VIDEO_MAX_DURATION_MS,
  }),
);
export const CanvasVideoFps = Schema.Literals(CANVAS_VIDEO_FPS);
/** A moment of a frame's motion, in ms from its start, for screenshots and exports. */
export const CanvasMotionTime = Schema.Finite.check(
  Schema.isBetween({ minimum: 0, maximum: CANVAS_VIDEO_MAX_DURATION_MS }),
);
export const CanvasExportEntry = Schema.Struct({
  format: CanvasExportFormat,
  scale: Schema.String.check(Schema.isPattern(/^(?:\d+(?:\.\d+)?|\.\d+)(?:x|w|h|p)$/)),
  suffix: Schema.String.check(Schema.isMaxLength(60)),
  /** PDF only. */
  quality: Schema.optional(Schema.Literals(["high", "medium", "low"])),
  /** Video only: length in ms (default: the frame's motion, at least 1 s) and frame rate. */
  durationMs: Schema.optional(CanvasVideoDuration),
  fps: Schema.optional(CanvasVideoFps),
});
export type CanvasExportEntry = typeof CanvasExportEntry.Type;
/** "frame:<frameId>" or "layer:<frameId>:<layerId>". */
export const CanvasExportKey = Schema.String.check(
  Schema.isPattern(
    /^(?:frame:[a-zA-Z0-9][a-zA-Z0-9_-]{0,79}|layer:[a-zA-Z0-9][a-zA-Z0-9_-]{0,79}:[a-zA-Z0-9][a-zA-Z0-9_-]{0,79})$/,
  ),
);
const CanvasExportEntries = Schema.Array(CanvasExportEntry).check(Schema.isMaxLength(20));

/**
 * The icons a page can wear in the page list (drawn by the client's own icon set).
 * Writes must name one of these; a stored page keeps any key of the same shape, so a newer
 * client's icon never makes the work unreadable here (it shows the default icon instead).
 */
export const CANVAS_PAGE_ICONS = [
  "pen",
  "bezier",
  "image",
  "table",
  "slides",
  "plan",
  "swatch",
  "bar-chart",
  "line-chart",
  "pie-chart",
  "phone",
  "dashboard",
  "components",
  "sparkle",
  "archive",
] as const;
export const CanvasPageIcon = Schema.Literals(CANVAS_PAGE_ICONS);
export type CanvasPageIcon = typeof CanvasPageIcon.Type;
const StoredPageIcon = Schema.String.check(Schema.isPattern(/^[a-z][a-z0-9-]{0,39}$/));
/**
 * A page's canvas colour: `#rrggbb` or `#rrggbbaa`, lowercase. Absent, the
 * canvas shows the theme's own canvas colour.
 */
export const CanvasPageColor = Schema.String.check(
  Schema.isPattern(/^#[0-9a-f]{6}(?:[0-9a-f]{2})?$/),
);
export type CanvasPageColor = typeof CanvasPageColor.Type;

export const CanvasPage = Schema.Struct({
  id: CanvasId,
  title: Title,
  viewport: DesignViewport,
  frames: Schema.Array(DesignFrame).check(Schema.isMaxLength(48)),
  comments: Schema.Array(CanvasCommentThread).check(Schema.isMaxLength(CANVAS_MAX_COMMENT_THREADS)),
  /** Export rows saved on frames and layers, on each node. */
  exportSettings: Schema.optional(Schema.Record(CanvasExportKey, CanvasExportEntries)),
  /** The page list's icon for this page; absent shows the default page icon. */
  icon: Schema.optional(StoredPageIcon),
  /** The canvas colour behind this page's frames; absent uses the theme's canvas colour. */
  color: Schema.optional(CanvasPageColor),
  /** The token mode this page's frames render in; absent follows the work. */
  tokenMode: Schema.optional(CanvasTokenModeId),
});
export type CanvasPage = typeof CanvasPage.Type;
/** At most this many dividers in one work's page list (as many as pages). */
export const CANVAS_MAX_PAGE_DIVIDERS = 32;
/**
 * A separator line in the page list. It has no canvas, so nothing can
 * be drawn on it, and it is not a page: page lists, agents and exports never see it as one.
 * It sits right above `beforePageId`, or after the last page when that is null; dividers
 * naming the same page keep their array order.
 */
export const CanvasPageDivider = Schema.Struct({
  id: CanvasId,
  beforePageId: Schema.NullOr(CanvasId),
});
export type CanvasPageDivider = typeof CanvasPageDivider.Type;
/** The frame a work shows as its library thumbnail (its cover). */
export const CanvasWorkCover = Schema.Struct({ pageId: CanvasId, frameId: DesignFrameId });
export type CanvasWorkCover = typeof CanvasWorkCover.Type;
export const CanvasImageMimeType = Schema.Literals([
  "image/png",
  "image/jpeg",
  "image/webp",
  "image/gif",
]);
export const CANVAS_MAX_ASSET_BYTES = 2_097_152;
/** Base64 of at most one asset's bytes. */
const AssetData = Schema.String.check(
  Schema.isMaxLength(2_796_204),
  Schema.isPattern(/^[A-Za-z0-9+/]+={0,2}$/),
);
const AssetSha256 = Schema.String.check(Schema.isPattern(/^[a-f0-9]{64}$/));
/** An OpenType table tag: four printable ASCII characters ("liga", "wdth", "GRAD"). */
const FontTableTag = Schema.String.check(Schema.isPattern(/^[\x20-\x7e]{4}$/));
export const CANVAS_MAX_FONT_FEATURES = 256;
export const CANVAS_MAX_FONT_AXES = 64;
const AssetFields = {
  id: CanvasId,
  name: Title,
  mimeType: Schema.Literals(["image/png", "image/jpeg", "image/webp", "image/gif", "font/woff2"]),
  sizeBytes: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: CANVAS_MAX_ASSET_BYTES })),
  width: Schema.optional(Schema.Int),
  height: Schema.optional(Schema.Int),
  /** Present for catalog fonts: the family designs name, plus its @font-face descriptors. */
  font: Schema.optional(
    Schema.Struct({
      family: Title,
      weight: Schema.String.check(Schema.isPattern(/^\d{3}(?: \d{3})?$/)),
      style: Schema.Literals(["normal", "italic"]),
      unicodeRange: Schema.optional(Schema.String.check(Schema.isMaxLength(2000))),
      /** The file's OpenType feature tags (GSUB/GPOS), read when it was installed. */
      features: Schema.optional(
        Schema.Array(FontTableTag).check(Schema.isMaxLength(CANVAS_MAX_FONT_FEATURES)),
      ),
      /** The file's visible variation axes (`fvar`), read when it was installed. */
      axes: Schema.optional(
        Schema.Array(
          Schema.Struct({
            tag: FontTableTag,
            name: Schema.optional(Schema.String.check(Schema.isMaxLength(64))),
            min: Schema.Finite,
            default: Schema.Finite,
            max: Schema.Finite,
          }),
        ).check(Schema.isMaxLength(CANVAS_MAX_FONT_AXES)),
      ),
    }),
  ),
};
/**
 * An asset with its bytes, as an import, a paste or a font download hands it to the store.
 * Version 2 work documents kept assets inline in this shape.
 */
export const CanvasAssetUpload = Schema.Struct({ ...AssetFields, data: AssetData });
export type CanvasAssetUpload = typeof CanvasAssetUpload.Type;
/**
 * A work's asset: metadata and the SHA-256 of its bytes. The bytes live in a
 * content-addressed file beside the library and load with `canvas.getAsset`.
 */
export const CanvasAsset = Schema.Struct({ ...AssetFields, sha256: AssetSha256 });
export type CanvasAsset = typeof CanvasAsset.Type;
export const CanvasAssetInput = Schema.Struct({ workId: CanvasId, assetId: CanvasId });
export type CanvasAssetInput = typeof CanvasAssetInput.Type;
export const CanvasAssetData = Schema.Struct({
  assetId: CanvasId,
  sha256: AssetSha256,
  mimeType: AssetFields.mimeType,
  data: AssetData,
});
export type CanvasAssetData = typeof CanvasAssetData.Type;
/** A clipboard can only refer to the exact bytes originally copied from this work. */
export const CanvasClipboardAssetSource = Schema.Struct({
  workId: CanvasId,
  assets: Schema.Array(Schema.Struct({ id: CanvasId, sha256: AssetSha256 })).check(
    Schema.isMinLength(1),
    Schema.isMaxLength(192),
  ),
});
export type CanvasClipboardAssetSource = typeof CanvasClipboardAssetSource.Type;
export const CanvasCopyAssetsInput = Schema.Struct({
  source: CanvasClipboardAssetSource,
  workId: CanvasId,
});
export type CanvasCopyAssetsInput = typeof CanvasCopyAssetsInput.Type;
/** Design tokens a work holds at most; the store refuses a batch that would exceed it. */
export const CANVAS_MAX_TOKENS = 500;
export const CANVAS_TOKEN_KINDS = [
  "color",
  "font-family",
  "font-size",
  "spacing",
  "radius",
  "shadow",
  "other",
] as const;
export const CanvasTokenKind = Schema.Literals(CANVAS_TOKEN_KINDS);
export type CanvasTokenKind = typeof CanvasTokenKind.Type;
/** A token's CSS custom property name, `--` included. */
export const CanvasTokenName = Schema.String.check(
  Schema.isPattern(/^--[a-zA-Z_][a-zA-Z0-9_-]{0,79}$/),
);
const CanvasTokenValue = Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(1000));
const CanvasTokenDescription = Schema.String.check(Schema.isMaxLength(500));
/** The legacy two-theme switch; any `CanvasTokenModeId` now names a mode. */
export const CanvasTokenTheme = Schema.Literals(["light", "dark"]);
export type CanvasTokenTheme = typeof CanvasTokenTheme.Type;
export const CANVAS_MAX_TOKEN_MODES = 12;
export const CanvasTokenMode = Schema.Struct({
  id: CanvasTokenModeId,
  name: TrimmedNonEmptyString.check(Schema.isMaxLength(40)),
});
export type CanvasTokenMode = typeof CanvasTokenMode.Type;
/** The modes of a work that never set its own (every work made before modes existed). */
export const CANVAS_DEFAULT_TOKEN_MODES: readonly CanvasTokenMode[] = [
  { id: "light", name: "Light" },
  { id: "dark", name: "Dark" },
];
export const CanvasTokenModes = Schema.Array(CanvasTokenMode).check(
  Schema.isMinLength(1),
  Schema.isMaxLength(CANVAS_MAX_TOKEN_MODES),
);
const CanvasTokenFields = {
  name: CanvasTokenName,
  kind: CanvasTokenKind,
  /** The value in the work's default mode (its first mode). */
  value: CanvasTokenValue,
  /** Values in other modes; a mode it leaves out uses `value`. */
  modes: Schema.optional(Schema.Record(CanvasTokenModeId, CanvasTokenValue)),
  description: Schema.optional(CanvasTokenDescription),
};
/**
 * A design token: a CSS custom property every frame of the work declares at its root, so
 * `var(--name)` in layer styles resolves. A value may alias another token with `var(--other)`.
 * Tokens stored before modes existed carry `dark`; it decodes into `modes.dark`.
 */
export const CanvasToken = Schema.Struct({
  ...CanvasTokenFields,
  dark: Schema.optional(CanvasTokenValue),
}).pipe(
  Schema.decodeTo(
    Schema.Struct(CanvasTokenFields),
    SchemaTransformation.transform({
      decode: ({ dark, ...token }) =>
        dark === undefined ? token : { ...token, modes: { dark, ...token.modes } },
      encode: (token) => token,
    }),
  ),
);
export type CanvasToken = typeof CanvasToken.Type;
/** At most this many token libraries one work links. */
export const CANVAS_MAX_TOKEN_LIBRARIES = 8;
/**
 * Another work's tokens linked into this one, read-only: a snapshot taken when it was linked or
 * last updated. `hash` is the source's library hash then; the source's summary carries its
 * current one, so a client can offer the update. The work's own token of the same name wins.
 */
export const CanvasTokenLibrary = Schema.Struct({
  workId: CanvasId,
  title: Title,
  hash: Schema.String.check(Schema.isMaxLength(64)),
  linkedAt: Schema.String,
  modes: CanvasTokenModes,
  tokens: Schema.Array(CanvasToken).check(Schema.isMaxLength(CANVAS_MAX_TOKENS)),
});
export type CanvasTokenLibrary = typeof CanvasTokenLibrary.Type;
const CanvasTokenModeName = TrimmedNonEmptyString.check(Schema.isMaxLength(40));
/**
 * One change in a token batch. `set` creates or updates; null clears a mode's value or the
 * description (`dark` is `modes.dark`). `rename` rewrites `var()` references everywhere. The
 * default mode can't be deleted; `default_mode` moves values so every mode keeps its look.
 */
export const CanvasTokenOperation = Schema.Union([
  Schema.Struct({
    type: Schema.Literal("set"),
    name: CanvasTokenName,
    kind: Schema.optional(CanvasTokenKind),
    value: Schema.optional(CanvasTokenValue),
    modes: Schema.optional(Schema.Record(CanvasTokenModeId, Schema.NullOr(CanvasTokenValue))),
    dark: Schema.optional(Schema.NullOr(CanvasTokenValue)),
    description: Schema.optional(Schema.NullOr(CanvasTokenDescription)),
  }),
  Schema.Struct({ type: Schema.Literal("rename"), name: CanvasTokenName, to: CanvasTokenName }),
  Schema.Struct({ type: Schema.Literal("delete"), name: CanvasTokenName }),
  Schema.Struct({
    type: Schema.Literal("add_mode"),
    mode: CanvasTokenModeId,
    label: Schema.optional(CanvasTokenModeName),
  }),
  Schema.Struct({
    type: Schema.Literal("rename_mode"),
    mode: CanvasTokenModeId,
    label: CanvasTokenModeName,
  }),
  Schema.Struct({ type: Schema.Literal("delete_mode"), mode: CanvasTokenModeId }),
  Schema.Struct({ type: Schema.Literal("default_mode"), mode: CanvasTokenModeId }),
  Schema.Struct({ type: Schema.Literal("link_library"), workId: CanvasId }),
  Schema.Struct({ type: Schema.Literal("update_library"), workId: CanvasId }),
  Schema.Struct({ type: Schema.Literal("unlink_library"), workId: CanvasId }),
]);
export type CanvasTokenOperation = typeof CanvasTokenOperation.Type;

/** Components a work holds at most. */
export const CANVAS_MAX_COMPONENTS = 200;
/** A variant property or text property name: `size`, `state`, `label`. */
export const CanvasComponentPropName = Schema.String.check(
  Schema.isPattern(/^[a-zA-Z][a-zA-Z0-9_-]{0,39}$/),
);
const CanvasComponentPropValue = Schema.String.check(
  Schema.isPattern(/^[a-zA-Z0-9][a-zA-Z0-9_. -]{0,39}$/),
);
const CanvasComponentName = TrimmedNonEmptyString.check(Schema.isMaxLength(80));
/**
 * A component: its main is a layer of one of the work's frames, and its instances are layers
 * whose root names it in `data-instance-of` (see `designCanvasComponents.ts`). Components that
 * share a name and each carry a `variant` form a set (`size=sm`, `state=hover`).
 */
export const CanvasComponent = Schema.Struct({
  id: CanvasId,
  name: CanvasComponentName,
  pageId: CanvasId,
  frameId: DesignFrameId,
  layerId: DesignLayerId,
  variant: Schema.optional(Schema.Record(CanvasComponentPropName, CanvasComponentPropValue)),
  /** Text properties: the main's element whose text each one sets. */
  textProps: Schema.optional(Schema.Record(CanvasComponentPropName, DesignLayerId)),
  createdAt: Schema.String,
});
export type CanvasComponent = typeof CanvasComponent.Type;
const LayerTarget = { pageId: CanvasId, frameId: DesignFrameId, layerId: DesignLayerId };
/**
 * Component changes. `create` makes a layer a main; `delete` removes the component and turns its
 * instances into plain layers; `detach` does that for one top-level instance; `reset` drops an
 * instance's overrides (all, or those listed by `designInstanceOverrideId`); `swap` replaces a
 * nested instance with a fresh instance of another component, keeping its place.
 */
export const CanvasComponentChangeInput = Schema.Struct({
  workId: CanvasId,
  operation: Schema.Union([
    Schema.Struct({
      type: Schema.Literal("create"),
      id: CanvasId,
      name: CanvasComponentName,
      ...LayerTarget,
      variant: Schema.optional(Schema.Record(CanvasComponentPropName, CanvasComponentPropValue)),
      textProps: Schema.optional(Schema.Record(CanvasComponentPropName, DesignLayerId)),
    }),
    Schema.Struct({
      type: Schema.Literal("update"),
      id: CanvasId,
      name: Schema.optional(CanvasComponentName),
      variant: Schema.optional(
        Schema.NullOr(Schema.Record(CanvasComponentPropName, CanvasComponentPropValue)),
      ),
    }),
    Schema.Struct({ type: Schema.Literal("delete"), id: CanvasId }),
    Schema.Struct({ type: Schema.Literal("detach"), ...LayerTarget }),
    Schema.Struct({
      type: Schema.Literal("reset"),
      ...LayerTarget,
      overrides: Schema.optional(
        Schema.Array(Schema.String.check(Schema.isMaxLength(400))).check(Schema.isMaxLength(200)),
      ),
    }),
    Schema.Struct({ type: Schema.Literal("swap"), ...LayerTarget, componentId: CanvasId }),
  ]),
});
export type CanvasComponentChangeInput = typeof CanvasComponentChangeInput.Type;

const ResourceFields = {
  id: CanvasId,
  title: Title,
  folderId: Schema.NullOr(CanvasId),
  createdAt: Schema.String,
  updatedAt: Schema.String,
  archivedAt: Schema.NullOr(Schema.String),
};
/** Version 3 keeps asset bytes out of the document; version 2 documents are read and upgraded. */
export const CanvasWork = Schema.Struct({
  ...ResourceFields,
  version: Schema.Literal(3),
  kind: Schema.Literal("work"),
  projectId: Schema.NullOr(ProjectId),
  readOnly: Schema.optional(Schema.Boolean),
  assets: Schema.optional(Schema.Array(CanvasAsset).check(Schema.isMaxLength(192))),
  pages: Schema.Array(CanvasPage).check(
    Schema.isMinLength(1),
    Schema.isMaxLength(CANVAS_MAX_PAGES),
  ),
  chats: Schema.Array(
    Schema.Struct({ threadId: ThreadId, pageId: CanvasId, usedAt: Schema.String }),
  ).check(Schema.isMaxLength(200)),
  /** Separators in the page list; absent when there are none (older readers see nothing new). */
  dividers: Schema.optional(
    Schema.Array(CanvasPageDivider).check(Schema.isMaxLength(CANVAS_MAX_PAGE_DIVIDERS)),
  ),
  /**
   * The frame the library shows for this work. While it names no existing frame (its frame
   * was deleted) the library falls back to the first frame, as when it is absent.
   */
  cover: Schema.optional(CanvasWorkCover),
  /** The work's design tokens; absent when it has none. */
  tokens: Schema.optional(Schema.Array(CanvasToken).check(Schema.isMaxLength(CANVAS_MAX_TOKENS))),
  /** The token modes, default first; absent is `CANVAS_DEFAULT_TOKEN_MODES`. */
  tokenModes: Schema.optional(CanvasTokenModes),
  /** The mode frames render tokens in (a page or frame may pick its own); absent is the default. */
  tokenTheme: Schema.optional(CanvasTokenModeId),
  /** Other works' tokens linked in, read-only. */
  tokenLibraries: Schema.optional(
    Schema.Array(CanvasTokenLibrary).check(Schema.isMaxLength(CANVAS_MAX_TOKEN_LIBRARIES)),
  ),
  /** The work's components; absent when it has none. */
  components: Schema.optional(
    Schema.Array(CanvasComponent).check(Schema.isMaxLength(CANVAS_MAX_COMPONENTS)),
  ),
});
export type CanvasWork = typeof CanvasWork.Type;
export const CanvasCopyAssetsResult = Schema.Struct({
  work: CanvasWork,
  mapped: Schema.Array(Schema.Struct({ source: CanvasAsset, destination: CanvasAsset })),
});
export type CanvasCopyAssetsResult = typeof CanvasCopyAssetsResult.Type;
export const CanvasFolder = Schema.Struct({
  ...ResourceFields,
  version: Schema.Literal(2),
  kind: Schema.Literal("folder"),
});
export type CanvasFolder = typeof CanvasFolder.Type;
export const CanvasResource = Schema.Union([CanvasWork, CanvasFolder]);
export type CanvasResource = typeof CanvasResource.Type;
export const CanvasFramePreview = Schema.Struct({
  layers: DesignLayerTree,
  style: Schema.String,
  width: DesignFrameWidth,
  height: DesignFrameHeight,
});
export type CanvasFramePreview = typeof CanvasFramePreview.Type;
export const CanvasWorkSummary = Schema.Struct({
  ...ResourceFields,
  kind: Schema.Literal("work"),
  projectId: Schema.NullOr(ProjectId),
  pageCount: Schema.Int,
  frameCount: Schema.Int,
  preview: Schema.NullOr(CanvasFramePreview),
  /** The fonts and images the preview frame uses, so its thumbnail renders as on the canvas. */
  previewAssets: Schema.optional(Schema.Array(CanvasAsset).check(Schema.isMaxLength(192))),
  /** How many tokens it offers as a library, and their hash; absent when it has none. */
  tokenLibrary: Schema.optional(Schema.Struct({ count: Schema.Int, hash: Schema.String })),
});
export type CanvasWorkSummary = typeof CanvasWorkSummary.Type;
export const CanvasListInput = Schema.Struct({
  projectId: Schema.optional(ProjectId),
  threadId: Schema.optional(ThreadId),
  folderId: Schema.optional(Schema.NullOr(CanvasId)),
  archived: Schema.optional(Schema.Boolean),
  search: Schema.optional(Schema.String.check(Schema.isMaxLength(200))),
  offset: Schema.optional(Schema.Int.check(Schema.isGreaterThanOrEqualTo(0))),
  limit: Schema.optional(Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 100 }))),
});
export type CanvasListInput = typeof CanvasListInput.Type;
export const CanvasListResult = Schema.Struct({
  works: Schema.Array(CanvasWorkSummary),
  folders: Schema.Array(CanvasFolder),
  unavailableIds: Schema.Array(Schema.String),
  total: Schema.Int,
});
export type CanvasListResult = typeof CanvasListResult.Type;
export const CanvasWorkInput = Schema.Struct({ workId: CanvasId });
export type CanvasWorkInput = typeof CanvasWorkInput.Type;
export const CanvasPageInput = Schema.Struct({ workId: CanvasId, pageId: CanvasId });
export type CanvasPageInput = typeof CanvasPageInput.Type;
export const CanvasCreateInput = Schema.Struct({
  id: CanvasId,
  title: Title,
  folderId: Schema.optional(Schema.NullOr(CanvasId)),
  projectId: Schema.optional(Schema.NullOr(ProjectId)),
});
export type CanvasCreateInput = typeof CanvasCreateInput.Type;
export const CanvasResourceUpdateInput = Schema.Struct({
  id: CanvasId,
  title: Schema.optional(Title),
  folderId: Schema.optional(Schema.NullOr(CanvasId)),
  archived: Schema.optional(Schema.Boolean),
  projectId: Schema.optional(Schema.NullOr(ProjectId)),
  /** A work's library thumbnail frame; null goes back to the first frame. */
  cover: Schema.optional(Schema.NullOr(CanvasWorkCover)),
});
export type CanvasResourceUpdateInput = typeof CanvasResourceUpdateInput.Type;
export const CanvasDuplicateInput = Schema.Struct({ workId: CanvasId, id: CanvasId, title: Title });
export type CanvasDuplicateInput = typeof CanvasDuplicateInput.Type;
/**
 * Page list changes. `move` takes a page or a divider and puts it before another page or
 * divider (`beforeId: null` puts it last). Dividers are added before an item (null: last),
 * `set_icon` with null puts a page back on the default icon, `set_color` with null puts its
 * canvas back on the theme's colour, and `set_token_mode` with null follows the work's mode.
 */
export const CanvasPageChangeInput = Schema.Struct({
  workId: CanvasId,
  operation: Schema.Union([
    Schema.Struct({ type: Schema.Literal("create"), id: CanvasId, title: Title }),
    Schema.Struct({ type: Schema.Literal("rename"), id: CanvasId, title: Title }),
    Schema.Struct({ type: Schema.Literal("delete"), id: CanvasId }),
    Schema.Struct({
      type: Schema.Literal("move"),
      id: CanvasId,
      beforeId: Schema.NullOr(CanvasId),
    }),
    Schema.Struct({
      type: Schema.Literal("set_icon"),
      id: CanvasId,
      icon: Schema.NullOr(CanvasPageIcon),
    }),
    Schema.Struct({
      type: Schema.Literal("set_color"),
      id: CanvasId,
      color: Schema.NullOr(CanvasPageColor),
    }),
    Schema.Struct({
      type: Schema.Literal("add_divider"),
      id: CanvasId,
      beforeId: Schema.NullOr(CanvasId),
    }),
    Schema.Struct({ type: Schema.Literal("delete_divider"), id: CanvasId }),
    Schema.Struct({
      type: Schema.Literal("set_token_mode"),
      id: CanvasId,
      mode: Schema.NullOr(CanvasTokenModeId),
    }),
  ]),
});
export type CanvasPageChangeInput = typeof CanvasPageChangeInput.Type;
export const CanvasBindChatInput = Schema.Struct({
  workId: CanvasId,
  pageId: CanvasId,
  threadId: ThreadId,
});
export type CanvasBindChatInput = typeof CanvasBindChatInput.Type;
export const CanvasFrameLayoutPatch = Schema.Struct({
  id: DesignFrameId,
  x: Schema.optional(Coordinate),
  y: Schema.optional(Coordinate),
  width: Schema.optional(DesignFrameWidth),
  height: Schema.optional(DesignFrameHeight),
  /** Without it, a new height makes a hugging frame fixed. */
  heightMode: Schema.optional(DesignFrameHeightMode),
  title: Schema.optional(Title),
  remove: Schema.optional(Schema.Boolean),
  /** Hides or shows the frame on the canvas (layers panel eye). */
  hidden: Schema.optional(Schema.Boolean),
  /** Locks or unlocks the frame on the canvas (layers panel lock). */
  locked: Schema.optional(Schema.Boolean),
  /** Replaces the frame's layout grid; null removes it. */
  layoutGrid: Schema.optional(Schema.NullOr(DesignLayoutGrid)),
  /** The token mode the frame renders in; null follows its page again. */
  tokenMode: Schema.optional(Schema.NullOr(CanvasTokenModeId)),
  /** Marks or unmarks the frame as a prototype flow's start. */
  flowStart: Schema.optional(Schema.Boolean),
  /** Links the frame to its page in the running app; null clears the link. */
  liveUrl: Schema.optional(Schema.NullOr(DesignFrameLiveUrl)),
  /**
   * Replaces the frame's breakpoints (null or empty removes them all). An entry with
   * `previousWidth` is that existing breakpoint moved to `width`: its overrides move with it.
   * Overrides of a breakpoint left out are deleted.
   */
  breakpoints: Schema.optional(
    Schema.NullOr(
      Schema.Array(
        Schema.Struct({
          name: DesignFrameBreakpoint.fields.name,
          width: DesignFrameWidth,
          previousWidth: Schema.optional(DesignFrameWidth),
        }),
      ).check(Schema.isMaxLength(DESIGN_FRAME_MAX_BREAKPOINTS)),
    ),
  ),
});
export type CanvasFrameLayoutPatch = typeof CanvasFrameLayoutPatch.Type;
export const CanvasPageLayoutInput = Schema.Struct({
  workId: CanvasId,
  pageId: CanvasId,
  viewport: Schema.optional(DesignViewport),
  frames: Schema.optional(Schema.Array(CanvasFrameLayoutPatch).check(Schema.isMaxLength(48))),
  /**
   * The page's frames in their new paint order, back to front (a layers panel reorder).
   * Frames it leaves out keep their relative order after the listed ones.
   */
  order: Schema.optional(Schema.Array(DesignFrameId).check(Schema.isMaxLength(48))),
  /** Replaces the export rows of each listed node; null or [] removes them. */
  exportSettings: Schema.optional(
    Schema.Array(
      Schema.Struct({ key: CanvasExportKey, entries: Schema.NullOr(CanvasExportEntries) }),
    ).check(Schema.isMaxLength(200)),
  ),
});
export type CanvasPageLayoutInput = typeof CanvasPageLayoutInput.Type;
export const CanvasPutFrameInput = Schema.Struct({
  workId: CanvasId,
  pageId: CanvasId,
  frame: DesignFramePutInput,
});
export type CanvasPutFrameInput = typeof CanvasPutFrameInput.Type;
export const CanvasEditLayersInput = Schema.Struct({
  workId: CanvasId,
  pageId: CanvasId,
  edit: DesignLayersEditInput,
});
export type CanvasEditLayersInput = typeof CanvasEditLayersInput.Type;
/** Exact frame restore for undo: frames come back with their IDs, layers and placement. */
export const CanvasRestoreFramesInput = Schema.Struct({
  workId: CanvasId,
  pageId: CanvasId,
  frames: Schema.Array(DesignFrame).check(Schema.isMaxLength(48)),
  removeFrameIds: Schema.Array(DesignFrameId).check(Schema.isMaxLength(48)),
  /**
   * Comment threads that come back with restored frames (the undo of a frame delete, which
   * deleted them). Threads whose frame is not on the page, or whose ID is taken, are skipped.
   */
  comments: Schema.optional(
    Schema.Array(CanvasCommentThread).check(Schema.isMaxLength(CANVAS_MAX_COMMENT_THREADS)),
  ),
});
export type CanvasRestoreFramesInput = typeof CanvasRestoreFramesInput.Type;
export const CanvasEditResult = Schema.Struct({
  work: CanvasWork,
  createdNodeIds: Schema.Array(DesignLayerId),
  dropped: Schema.Array(Schema.String),
});
export type CanvasEditResult = typeof CanvasEditResult.Type;

/**
 * A token batch, all or nothing. `theme` switches the mode the work renders in (any mode ID,
 * not only light or dark); `frameModes` sets or clears (null) single frames' modes.
 */
export const CanvasSetTokensInput = Schema.Struct({
  workId: CanvasId,
  operations: Schema.Array(CanvasTokenOperation).check(Schema.isMaxLength(CANVAS_MAX_TOKENS)),
  theme: Schema.optional(CanvasTokenModeId),
  frameModes: Schema.optional(
    Schema.Array(
      Schema.Struct({ frameId: DesignFrameId, mode: Schema.NullOr(CanvasTokenModeId) }),
    ).check(Schema.isMaxLength(48)),
  ),
});
export type CanvasSetTokensInput = typeof CanvasSetTokensInput.Type;
export const CanvasImportProjectTokensInput = Schema.Struct({ workId: CanvasId });
export type CanvasImportProjectTokensInput = typeof CanvasImportProjectTokensInput.Type;
export const CanvasProjectTokenFormat = Schema.Literals([
  "css",
  "tailwind-v4",
  "tailwind-v3",
  "dtcg",
]);
export type CanvasProjectTokenFormat = typeof CanvasProjectTokenFormat.Type;
const ReportText = Schema.String.check(Schema.isMaxLength(500));
/** What a project token import read and changed. `found` 0 means no design system was found. */
export const CanvasProjectTokenReport = Schema.Struct({
  found: Schema.Int,
  created: Schema.Array(CanvasTokenName),
  updated: Schema.Array(CanvasTokenName),
  unchanged: Schema.Int,
  skipped: Schema.Array(Schema.Struct({ name: ReportText, reason: ReportText })).check(
    Schema.isMaxLength(50),
  ),
  /** Project-relative files that held tokens, with how many each gave. */
  sources: Schema.Array(
    Schema.Struct({ path: ReportText, format: CanvasProjectTokenFormat, tokens: Schema.Int }),
  ).check(Schema.isMaxLength(50)),
  message: ReportText,
});
export type CanvasProjectTokenReport = typeof CanvasProjectTokenReport.Type;
export const CanvasImportProjectTokensResult = Schema.Struct({
  work: CanvasWork,
  report: CanvasProjectTokenReport,
});
export type CanvasImportProjectTokensResult = typeof CanvasImportProjectTokensResult.Type;

export const CanvasCommentChangeInput = Schema.Struct({
  workId: CanvasId,
  pageId: CanvasId,
  operation: Schema.Union([
    Schema.Struct({
      type: Schema.Literal("create"),
      threadId: CanvasId,
      messageId: CanvasId,
      frameId: DesignFrameId,
      layerId: Schema.NullOr(DesignLayerId),
      x: Coordinate,
      y: Coordinate,
      text: CommentText,
      /** Also sends the comment to this chat, which the work is then linked to. */
      askChat: Schema.optional(ThreadId),
    }),
    Schema.Struct({
      type: Schema.Literal("reply"),
      threadId: CanvasId,
      messageId: CanvasId,
      text: CommentText,
      askChat: Schema.optional(ThreadId),
    }),
    /** Sends the thread as it stands to a chat, writing no message. */
    Schema.Struct({ type: Schema.Literal("ask_agent"), threadId: CanvasId, askChat: ThreadId }),
    Schema.Struct({
      type: Schema.Literal("set_status"),
      threadId: CanvasId,
      status: Schema.Literals(["open", "resolved"]),
    }),
    Schema.Struct({
      type: Schema.Literal("move"),
      threadId: CanvasId,
      x: Coordinate,
      y: Coordinate,
    }),
    Schema.Struct({ type: Schema.Literal("delete"), threadId: CanvasId }),
    /** Rewrites one of the caller's own messages. */
    Schema.Struct({
      type: Schema.Literal("edit_message"),
      threadId: CanvasId,
      messageId: CanvasId,
      text: CommentText,
    }),
    /** Deletes one of the caller's own replies (the first message is the thread: delete that). */
    Schema.Struct({
      type: Schema.Literal("delete_message"),
      threadId: CanvasId,
      messageId: CanvasId,
    }),
    /** The user has read the thread up to now. */
    Schema.Struct({ type: Schema.Literal("mark_read"), threadId: CanvasId }),
  ]),
});
export type CanvasCommentChangeInput = typeof CanvasCommentChangeInput.Type;

export const CanvasImportImageInput = Schema.Struct({
  workId: CanvasId,
  assetId: CanvasId,
  name: Title,
  mimeType: CanvasImageMimeType,
  data: AssetData,
});
export type CanvasImportImageInput = typeof CanvasImportImageInput.Type;

export const CanvasFontFamily = Schema.Struct({
  family: Schema.String,
  category: Schema.String,
  /** Weights available for upright text; variable families report their axis range. */
  weights: Schema.Array(Schema.Int),
  italic: Schema.Boolean,
  variable: Schema.Boolean,
});
export type CanvasFontFamily = typeof CanvasFontFamily.Type;
export const CanvasFontCatalog = Schema.Struct({
  families: Schema.Array(CanvasFontFamily),
  /** False when the catalog could not be fetched; installed work fonts still render. */
  available: Schema.Boolean,
});
export type CanvasFontCatalog = typeof CanvasFontCatalog.Type;
export const CanvasAddFontInput = Schema.Struct({
  workId: CanvasId,
  family: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(120)),
});
export type CanvasAddFontInput = typeof CanvasAddFontInput.Type;

export const CanvasTurnActivityPayload = Schema.Struct({
  workId: CanvasId,
  workTitle: Schema.String,
  pageId: CanvasId,
});
export type CanvasTurnActivityPayload = typeof CanvasTurnActivityPayload.Type;

/** What one agent turn changed on one work, shown as a chat card and restorable. */
export const CanvasTurnActivity = Schema.Struct({
  threadId: ThreadId,
  turnId: Schema.String,
  workId: CanvasId,
  workTitle: Title,
  pageId: CanvasId,
  pageTitle: Title,
  createdFrameIds: Schema.Array(DesignFrameId),
  updatedFrameIds: Schema.Array(DesignFrameId),
  firstFrameId: Schema.NullOr(DesignFrameId),
  createdAt: Schema.String,
  updatedAt: Schema.String,
  restorable: Schema.Boolean,
  restoredAt: Schema.NullOr(Schema.String),
});
export type CanvasTurnActivity = typeof CanvasTurnActivity.Type;
export const CanvasTurnActivityInput = Schema.Struct({ threadId: ThreadId });
export type CanvasTurnActivityInput = typeof CanvasTurnActivityInput.Type;
export const CanvasTurnActivityResult = Schema.Struct({
  activities: Schema.Array(CanvasTurnActivity),
});
export type CanvasTurnActivityResult = typeof CanvasTurnActivityResult.Type;
export const CanvasRestoreTurnInput = Schema.Struct({
  workId: CanvasId,
  threadId: ThreadId,
  turnId: Schema.String,
});
export type CanvasRestoreTurnInput = typeof CanvasRestoreTurnInput.Type;

/** A layer edit as the server applied it, for clients holding the frame's previous revision. */
export const CanvasFrameDelta = Schema.Struct({
  operations: Schema.Array(DesignLayerAppliedEdit).check(Schema.isMaxLength(100)),
  /** The frame's style after the edit; absent when it has none. */
  style: Schema.optional(DesignFrameStyle),
  lastLayerEdit: DesignLayerEditReceipt,
});
export type CanvasFrameDelta = typeof CanvasFrameDelta.Type;

/**
 * A committed change; no scope means anything may have changed. A `work` event's `updatedAt`
 * pair orders events, and its optional delta applies only when the client holds exactly the
 * previous state; otherwise the client refetches that one work.
 */
export const CanvasChangedEvent = Schema.Struct({
  type: Schema.Literal("changed"),
  scope: Schema.optional(Schema.Literals(["library", "work"])),
  workId: Schema.optional(CanvasId),
  updatedAt: Schema.optional(Schema.String),
  previousUpdatedAt: Schema.optional(Schema.String),
  pageId: Schema.optional(CanvasId),
  frameId: Schema.optional(DesignFrameId),
  revision: Schema.optional(Schema.Int.check(Schema.isGreaterThanOrEqualTo(1))),
  mutationId: Schema.optional(DesignFrameId),
  delta: Schema.optional(CanvasFrameDelta),
});
export type CanvasChangedEvent = typeof CanvasChangedEvent.Type;

/**
 * What an agent did to the layers an activity event names: read them, wrote new ones, edited
 * existing ones or deleted them.
 */
export const CanvasAgentActivityKind = Schema.Literals(["read", "write", "edit", "delete"]);
export type CanvasAgentActivityKind = typeof CanvasAgentActivityKind.Type;
/** Layer IDs an activity event lists per frame; more are left out. */
export const CANVAS_ACTIVITY_MAX_LAYERS = 200;
/** At most this many layers per measure request, and styles for at most this many. */
const CANVAS_MEASURE_MAX_LAYERS = 3000;
export const CANVAS_MEASURE_MAX_STYLED_LAYERS = 20;

/** What an agent export asks a window to render. */
export const CanvasAgentExportFormat = Schema.Literals(["png", "jpg", "webp", "svg", "pdf"]);
export type CanvasAgentExportFormat = typeof CanvasAgentExportFormat.Type;
/** An export file's base64 can be far larger than a screenshot's. */
const CANVAS_EXPORT_MAX_BASE64 = 48_000_000;

/** Invalidations, optionally with a delta: one notification also covers dropped predecessors. */
export const CanvasStreamEvent = Schema.Union([
  CanvasChangedEvent,
  /**
   * Frames (and layers) an agent is working on right now; the badge expires on its own.
   * Without `kind` the event is a write, as older servers sent it. An `ended` event says
   * the thread's turn ended: drop its activity on this page (with `scoped`, only on `frameIds`).
   */
  Schema.Struct({
    type: Schema.Literal("activity"),
    workId: CanvasId,
    pageId: CanvasId,
    frameIds: Schema.Array(DesignFrameId),
    threadId: ThreadId,
    expiresAt: Schema.String,
    kind: Schema.optional(CanvasAgentActivityKind),
    /** Per frame of `frameIds`, the layers involved; a frame left out means the whole frame. */
    layerIds: Schema.optional(
      Schema.Record(
        DesignFrameId,
        Schema.Array(DesignLayerId).check(Schema.isMaxLength(CANVAS_ACTIVITY_MAX_LAYERS)),
      ),
    ),
    ended: Schema.optional(Schema.Boolean),
    /** With `ended`: the agent finished only `frameIds`, and its turn goes on. */
    scoped: Schema.optional(Schema.Boolean),
  }),
  /**
   * An agent asked for a screenshot (or, with `measure`, for layer boxes); any connected
   * editor client may answer it. `maxSide` caps the image and is ignored when measuring.
   */
  Schema.Struct({
    type: Schema.Literal("render"),
    requestId: CanvasId,
    workId: CanvasId,
    pageId: CanvasId,
    frameId: Schema.NullOr(DesignFrameId),
    maxSide: Schema.Int.check(Schema.isBetween({ minimum: 64, maximum: 4096 })),
    /** Crop the frame to this layer's box (needs `frameId`). */
    layerId: Schema.optional(DesignLayerId),
    /** Image pixels per design pixel, still capped by `maxSide`. */
    scale: Schema.optional(Schema.Literals([1, 2])),
    /** Answer with a JPEG; windows that predate it answer with a PNG. */
    format: Schema.optional(Schema.Literal("jpeg")),
    /** Paint the frame's motion at this time (ms); without it, the still design. */
    time: Schema.optional(CanvasMotionTime),
    /**
     * Lay `frameId` out at this width, one of its breakpoints (screenshots, measures, exports
     * and video alike); without it, the frame's own width.
     */
    width: Schema.optional(DesignFrameWidth),
    /** Answer with a video of the frame's motion (needs `frameId`) instead of an image. */
    video: Schema.optional(
      Schema.Struct({
        format: CanvasVideoFormat,
        durationMs: Schema.optional(CanvasVideoDuration),
        fps: Schema.optional(CanvasVideoFps),
      }),
    ),
    /** Answer with the boxes of these layers of `frameId` instead of an image. */
    measure: Schema.optional(
      Schema.Struct({
        layerIds: Schema.Array(DesignLayerId).check(Schema.isMaxLength(CANVAS_MEASURE_MAX_LAYERS)),
        /** Also report computed styles (for at most CANVAS_MEASURE_MAX_STYLED_LAYERS). */
        styles: Schema.optional(Schema.Boolean),
        /** Also report the frame's content height, laid out with an automatic height. */
        contentHeight: Schema.optional(Schema.Boolean),
      }),
    ),
    /**
     * Answer with a full-size export file instead of a screenshot (`maxSide` is ignored). An
     * image or SVG renders `frameId`/`layerId`; a PDF has one page per target, in order.
     */
    export: Schema.optional(
      Schema.Struct({
        format: CanvasAgentExportFormat,
        scale: Schema.Literals([1, 2, 3]),
        targets: Schema.Array(
          Schema.Struct({ frameId: DesignFrameId, layerId: Schema.optional(DesignLayerId) }),
        ).check(Schema.isMinLength(1), Schema.isMaxLength(DESIGN_CANVAS_MAX_FRAMES)),
        title: Schema.optional(Title),
      }),
    ),
  }),
]);
export type CanvasStreamEvent = typeof CanvasStreamEvent.Type;

/** A layer's border box in frame pixels as an open window laid it out. */
export const CanvasMeasuredLayer = Schema.Struct({
  id: DesignLayerId,
  x: Schema.Finite,
  y: Schema.Finite,
  width: Schema.Finite,
  height: Schema.Finite,
  styles: Schema.optional(
    Schema.Record(Schema.String, Schema.String.check(Schema.isMaxLength(2000))),
  ),
});
export type CanvasMeasuredLayer = typeof CanvasMeasuredLayer.Type;

/** A video answer's base64 cap (about 36 MB of video). */
export const CANVAS_VIDEO_MAX_BASE64 = 48_000_000;
export const CanvasSubmitRenderInput = Schema.Struct({
  requestId: CanvasId,
  result: Schema.Union([
    Schema.Struct({
      png: Schema.String.check(
        Schema.isMaxLength(8_000_000),
        Schema.isPattern(/^[A-Za-z0-9+/]+={0,2}$/),
      ),
      width: Schema.Int,
      height: Schema.Int,
    }),
    Schema.Struct({
      jpeg: Schema.String.check(
        Schema.isMaxLength(8_000_000),
        Schema.isPattern(/^[A-Za-z0-9+/]+={0,2}$/),
      ),
      width: Schema.Int,
      height: Schema.Int,
    }),
    Schema.Struct({ error: Schema.String.check(Schema.isMaxLength(500)) }),
    /** The answer to an `export` request. */
    Schema.Struct({
      file: Schema.String.check(
        Schema.isMaxLength(CANVAS_EXPORT_MAX_BASE64),
        Schema.isPattern(/^[A-Za-z0-9+/]+={0,2}$/),
      ),
      mimeType: Schema.Literals([
        "image/png",
        "image/jpeg",
        "image/webp",
        "image/svg+xml",
        "application/pdf",
      ]),
      width: Schema.Int,
      height: Schema.Int,
      pages: Schema.optional(Schema.Int),
    }),
    /** The answer to a `video` request. */
    Schema.Struct({
      video: Schema.String.check(
        Schema.isMaxLength(CANVAS_VIDEO_MAX_BASE64),
        Schema.isPattern(/^[A-Za-z0-9+/]+={0,2}$/),
      ),
      mimeType: Schema.Literals(["video/mp4", "video/webm"]),
      width: Schema.Int,
      height: Schema.Int,
      durationMs: Schema.Finite,
      frames: Schema.Int,
    }),
    /** The answer to a `measure` request. */
    Schema.Struct({
      layers: Schema.Array(CanvasMeasuredLayer).check(
        Schema.isMaxLength(CANVAS_MEASURE_MAX_LAYERS),
      ),
      contentHeight: Schema.optional(Schema.Finite),
    }),
  ]),
});
export type CanvasSubmitRenderInput = typeof CanvasSubmitRenderInput.Type;
export const CanvasSubmitRenderResult = Schema.Struct({ accepted: Schema.Boolean });
export type CanvasSubmitRenderResult = typeof CanvasSubmitRenderResult.Type;

/** What the user has selected on the canvas shown beside a chat; sent with that chat's turns. */
export const CanvasChatSelectionInput = Schema.Struct({
  threadId: ThreadId,
  workId: CanvasId,
  pageId: CanvasId,
  items: Schema.Array(
    Schema.Struct({
      frameId: DesignFrameId,
      layerId: Schema.NullOr(DesignLayerId),
      /** The breakpoint view it was selected in; absent for the frame's own width. */
      breakpoint: Schema.optional(DesignFrameWidth),
    }),
  ).check(Schema.isMaxLength(50)),
});
export type CanvasChatSelectionInput = typeof CanvasChatSelectionInput.Type;
