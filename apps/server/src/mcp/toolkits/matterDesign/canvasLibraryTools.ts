// oxlint-disable effecttsgo/global-date -- Promise-based tool logic; activity expiry and export dates use wall time.
import type { ThreadId, ProjectId } from "@t3tools/contracts/baseSchemas";
import {
  CANVAS_ACTIVITY_MAX_LAYERS,
  type CanvasAgentActivityKind,
  type CanvasEditLayersInput,
  type CanvasListInput,
  type CanvasPageChangeInput,
  type CanvasPageInput,
  type CanvasPageLayoutInput,
  type CanvasPutFrameInput,
  type CanvasDuplicateInput,
  type CanvasWork,
} from "@t3tools/contracts/matterDesign/canvasLibrary";
import type { DesignFrame, DesignLayerEdit } from "@t3tools/contracts/matterDesign/designCanvas";
import type { PreviewSnapshot } from "@t3tools/contracts/matterDesign/previewSnapshot";
import { canvasNodeToReact } from "@t3tools/shared/matterDesign/designCanvasCode";
import {
  designLayerSubtree,
  isDesignSvgLayer,
  serializeDesignLayers,
} from "@t3tools/shared/matterDesign/designCanvasLayers";
import { designTextBlockKind } from "@t3tools/shared/matterDesign/designCanvasText";
import {
  designFrameTokenMode,
  designTokenModes,
  designWorkTokens,
} from "@t3tools/shared/matterDesign/designCanvasTokens";

import { canvasImageDimensions, importCanvasAsset } from "../../../matter/design/canvasAssets.ts";
import {
  exportFileNameProblem,
  exportFileStem,
  uniqueFileNames,
  writeExportFiles,
} from "../../../matter/design/canvasExportFiles.ts";
import {
  canvasSelectedItems,
  readCanvasChatSelection,
} from "../../../matter/design/canvasChatSelection.ts";
import type { makeCanvasFontService } from "../../../matter/design/canvasFonts.ts";
import {
  addDeclaredFonts,
  frameStyles,
  type FontAutoAddResult,
} from "../../../matter/design/canvasFontAutoAdd.ts";
import { fitHugFrames } from "../../../matter/design/canvasFrameHug.ts";
import { designKeyframesCss } from "@t3tools/shared/matterDesign/designCanvasMotion";
import {
  ignoredDesignStyles,
  ineffectiveDesignMotion,
} from "../../../matter/design/designCanvasStyleEffects.ts";
import { importPreviewSnapshot } from "../../../matter/design/previewSnapshotImport.ts";
import type { makeCanvasLibraryStore } from "../../../matter/design/canvasLibraryStore.ts";
import {
  hasCanvasRenderClient,
  requestCanvasExport,
  requestCanvasMeasure,
  requestCanvasRender,
  requestCanvasVideo,
} from "../../../matter/design/canvasRenderRequests.ts";
import type { CanvasTurnCaller } from "../../../matter/design/canvasTurnHistory.ts";
import {
  describeDesignBreakpoints,
  requireDesignBreakpoint,
} from "../../../matter/design/canvasBreakpoints.ts";
import { designBreakpointWidthOfAttribute } from "@t3tools/shared/matterDesign/designCanvasBreakpoints";
import {
  findDesignLayers,
  formatDesignLayerTree,
  planDesignLayerTree,
} from "../../../matter/design/designCanvasRead.ts";
import { groupLimitError, makeDesignReviewTracker } from "./designReview.ts";
import { designFrameStyles, summarizeDesignStyles } from "./canvasStyleSummary.ts";
import {
  CANVAS_SCREENSHOT_REVIEW,
  matterDesignGuideTopic,
  type MatterDesignGuideTopic,
} from "./guide.ts";
import { makeDesignTokenOperations, tokenSummary } from "./designTokens.ts";
import {
  componentSummary,
  createdInstances,
  makeDesignComponentOperations,
  prototypeSummary,
} from "./designComponents.ts";

/** How long a frame shows "agent working" after the agent's latest read or write. */
const ACTIVITY_TTL_MS = 40_000;
const FIND_DEFAULT_LIMIT = 30;
/** A new hugging frame's height until a window measures its content. */
const HUG_PROVISIONAL_HEIGHT = 800;
/** A copy's text layers with their text, so the agent can retext the copy straight away. */
const TEXT_LAYERS_PER_COPY = 20;
/** A copied frame's text layers, and source → copy element IDs, listed in its result. */
const TEXT_LAYERS_PER_FRAME_COPY = 60;
const ELEMENTS_PER_FRAME_COPY = 80;
const EXPORT_DEFAULT_DIRECTORY = "design-exports";
const EXPORT_EXTENSIONS = {
  png: ".png",
  jpg: ".jpg",
  webp: ".webp",
  svg: ".svg",
  pdf: ".pdf",
  mp4: ".mp4",
  webm: ".webm",
  code: ".tsx",
} as const;
type AgentExportFormat = keyof typeof EXPORT_EXTENSIONS;
const IMAGE_URL = /url\(\s*(["']?)(.*?)\1\s*\)/gi;
const DATA_IMAGE = /^data:(image\/(?:png|jpeg|gif|webp));base64,([a-zA-Z0-9+/=\s]+)$/;
const FONT_SUGGESTIONS = 5;

const receipt = (work: CanvasWork) => ({
  workId: work.id,
  title: work.title,
  projectId: work.projectId,
  pages: work.pages.map((page) => ({
    id: page.id,
    title: page.title,
    views: page.frames.length,
    openComments: page.comments.filter((thread) => thread.status === "open").length,
    ...(page.icon ? { icon: page.icon } : {}),
  })),
  // Separator lines in the user's page list: not pages, nothing can be drawn on them.
  ...(work.dividers?.length ? { pageListDividers: work.dividers } : {}),
  assets: (work.assets ?? []).map((asset) =>
    asset.font
      ? {
          id: asset.id,
          fontFamily: asset.font.family,
          weight: asset.font.weight,
          style: asset.font.style,
        }
      : asset.mimeType === "font/woff2"
        ? { id: asset.id, name: asset.name, fontFamily: `Canvas-${asset.id}` }
        : {
            id: asset.id,
            name: asset.name,
            src: `matter-asset:${asset.id}`,
            width: asset.width,
            height: asset.height,
          },
  ),
  updatedAt: work.updatedAt,
});

const frameSummary = (frame: DesignFrame) => ({
  id: frame.id,
  title: frame.title,
  x: frame.x,
  y: frame.y,
  width: frame.width,
  height: frame.height,
  heightMode: frame.heightMode ?? "fixed",
  revision: frame.revision,
  style: frame.style ?? "",
  ...(frame.keyframes?.length ? { keyframes: designKeyframesCss(frame.keyframes) } : {}),
  layers: frame.layers.nodes.length,
  rootNodeIds: frame.layers.roots,
  ...(frame.liveUrl ? { liveUrl: frame.liveUrl } : {}),
  ...(frame.breakpoints?.length ? { breakpoints: frame.breakpoints } : {}),
});

/**
 * Overrides these layers hold at widths that are not breakpoints of the frame: they render by
 * width all the same, but the editor and screenshots only reach a frame's breakpoints.
 */
function strayBreakpointNotice(frame: DesignFrame, ids: Iterable<string> | "all"): string | null {
  const wanted = ids === "all" ? null : new Set(ids);
  const known = new Set((frame.breakpoints ?? []).map((breakpoint) => breakpoint.width));
  const stray = new Set<number>();
  for (const node of frame.layers.nodes)
    if (node.type === "element" && (wanted === null || wanted.has(node.id)))
      for (const name of Object.keys(node.attributes)) {
        const width = designBreakpointWidthOfAttribute(name);
        if (width !== null && !known.has(width)) stray.add(width);
      }
  if (stray.size === 0) return null;
  const widths = [...stray].toSorted((a, b) => b - a).map((width) => `${width}px`);
  return `Overrides at ${widths.join(", ")} are not breakpoints of this frame (${describeDesignBreakpoints(frame.breakpoints)}): add ${stray.size === 1 ? "it" : "them"} with design_update_layout breakpoints so they can be screenshotted and edited, or write @media (max-width) for an existing breakpoint.`;
}

/** The review notice and any breakpoint notice, as the one notice a write result leads with. */
const joinNotices = (...notices: ReadonlyArray<string | null | undefined>) => {
  const text = notices.filter(Boolean).join(" ");
  return text ? { notice: text } : {};
};

/** What a write result says about the frame's height: hugging frames report the measured one. */
const frameSize = (frame: DesignFrame) => ({
  width: frame.width,
  height: frame.height,
  heightMode: frame.heightMode ?? "fixed",
});

/** The page's flow starts and links, only when it has some. */
const withPrototype = (frames: readonly DesignFrame[]) => {
  const prototype = prototypeSummary(frames);
  return prototype ? { prototype } : {};
};
/** Instances an edit placed, only when it placed some. */
const withInstances = (instances: readonly { layerId: string; component: string }[]) =>
  instances.length > 0 ? { instances } : {};

/** Styles that do nothing where they sit, listed only when there are some. */
const withIgnored = (lines: readonly string[]) =>
  lines.length > 0 ? { ignoredStyles: { note: IGNORED_STYLES_NOTE, layers: lines } } : {};
const IGNORED_STYLES_NOTE =
  "These declarations have no effect where they sit; move them to the right layer, add the display they need, or give motion what it needs to play.";

/**
 * The agent's frame: height may be left out, and the frame then hugs its content. With
 * `fromFrameId` the frame is a copy of that one, and only its id, title and place are read.
 */
export type AgentPutFrameInput = Omit<CanvasPutFrameInput, "frame"> & {
  frame: Omit<CanvasPutFrameInput["frame"], "height" | "html" | "width"> & {
    height?: number | undefined;
    html?: string | undefined;
    width?: number | undefined;
  };
  fromFrameId?: string | undefined;
  fromPageId?: string | undefined;
};

/** A frame copy's IDs for the agent: each element's copy (SVG insides left out), in document order. */
function copiedElementIds(source: DesignFrame, copy: DesignFrame) {
  const sources = new Map(source.layers.nodes.map((node) => [node.id, node]));
  const copies = new Map(copy.layers.nodes.map((node) => [node.id, node]));
  const pairs: Array<[string, string]> = [];
  const walk = (ids: readonly string[], copyIds: readonly string[]) =>
    ids.forEach((id, index) => {
      const node = sources.get(id);
      const twin = copies.get(copyIds[index] ?? "");
      if (node?.type !== "element" || twin?.type !== "element") return;
      pairs.push([id, twin.id]);
      if (!isDesignSvgLayer(node)) walk(node.children, twin.children);
    });
  walk(source.layers.roots, copy.layers.roots);
  return pairs;
}

/** Layers an edit wrote, restyled or moved (and children of restyled ones), and the frame. */
function touchedByEdit(
  frame: DesignFrame,
  operations: readonly DesignLayerEdit[],
  createdNodeIds: readonly string[],
) {
  const nodes = new Map(frame.layers.nodes.map((node) => [node.id, node]));
  const parents = parentMap(frame);
  const ids = new Set(createdNodeIds);
  let frameStyled = false;
  for (const operation of operations) {
    if (operation.type === "set_frame_styles") {
      frameStyled = true;
      for (const id of frame.layers.roots) ids.add(id);
    } else if (operation.type === "set_styles" || operation.type === "set_attributes") {
      // set_styles on a text layer alone in its element restyled that element.
      const target =
        nodes.get(operation.nodeId)?.type === "text"
          ? (parents.get(operation.nodeId) ?? operation.nodeId)
          : operation.nodeId;
      ids.add(target);
      const node = nodes.get(target);
      if (node?.type === "element") for (const child of node.children) ids.add(child);
    } else if (operation.type === "move") ids.add(operation.nodeId);
  }
  return { ids, frame: frameStyled };
}

/** Fonts a write added on its own, listed only when something happened. */
const withFonts = (fonts: FontAutoAddResult) =>
  fonts.added.length > 0 || fonts.missing.length > 0
    ? {
        fonts: {
          ...(fonts.added.length > 0 ? { added: fonts.added } : {}),
          ...(fonts.missing.length > 0 ? { fallback: fonts.missing } : {}),
        },
      }
    : {};

const parentMap = (frame: Pick<DesignFrame, "layers">) => {
  const parents = new Map<string, string>();
  for (const node of frame.layers.nodes)
    if (node.type === "element") for (const child of node.children) parents.set(child, node.id);
  return parents;
};

/** Readable for agents: HTML with element layer IDs, plus the text layers set_text targets. */
const frameDetail = (frame: DesignFrame, layerId: string | undefined) => {
  const parents = parentMap(frame);
  const layers = layerId === undefined ? frame.layers : designLayerSubtree(frame.layers, layerId);
  return {
    ...frameSummary(frame),
    ...(layerId === undefined ? {} : { layerId, parentId: parents.get(layerId) ?? null }),
    html: serializeDesignLayers(layers),
    textLayers: layers.nodes
      .filter((node) => node.type === "text" && node.text.trim())
      .map((node) => ({
        id: node.id,
        parentId: parents.get(node.id) ?? null,
        text: node.type === "text" ? node.text.slice(0, 300) : "",
      })),
  };
};

/** The image sources an element layer paints: its img src, then its style's url()s. */
const imageSources = (
  layer: Extract<DesignFrame["layers"]["nodes"][number], { type: "element" }>,
) => [
  ...(layer.tag === "img" && layer.attributes.src
    ? [{ from: "img", url: layer.attributes.src }]
    : []),
  ...[...(layer.attributes.style ?? "").matchAll(IMAGE_URL)].map((match) => ({
    from: "background",
    url: (match[2] ?? "").trim(),
  })),
];

const requireLayer = (frame: DesignFrame, layerId: string) => {
  const layer = frame.layers.nodes.find((node) => node.id === layerId);
  if (!layer)
    throw new Error(`Layer not found: ${layerId}. Read the frame's tree for current IDs.`);
  return layer;
};

/** Layer IDs per frame of one activity event; an empty list stands for the whole frame. */
type ActivityFrames = Readonly<Record<string, readonly string[]>>;
type Activity = {
  workId: string;
  pageId: string;
  kind: CanvasAgentActivityKind;
  frames: ActivityFrames;
};

/**
 * Text layers have no box of their own: activity names the element that holds them. Layers
 * inside an inline SVG name the SVG, and a styled span its text block: the one layer the user
 * sees and selects.
 */
const outlined = (frame: Pick<DesignFrame, "layers">, ids: Iterable<string>) => {
  const parents = parentMap(frame);
  const nodes = new Map(frame.layers.nodes.map((node) => [node.id, node]));
  const result = new Set<string>();
  for (const id of ids) {
    const node = nodes.get(id);
    let element = node?.type === "text" ? parents.get(id) : node ? id : undefined;
    const block = element ? parents.get(element) : undefined;
    if (block && designTextBlockKind(nodes, block) === "rich") element = block;
    for (let parent = element ? parents.get(element) : undefined; parent;) {
      if (isDesignSvgLayer(nodes.get(parent))) element = parent;
      parent = parents.get(parent);
    }
    if (element) result.add(element);
  }
  return [...result];
};

/** What one layer batch did, by kind: new layers, changed ones, removed ones. */
function editActivity(
  frame: DesignFrame,
  operations: readonly DesignLayerEdit[],
  createdNodeIds: readonly string[],
): Omit<Activity, "workId" | "pageId">[] {
  const created = new Set(createdNodeIds);
  const parents = parentMap(frame);
  const written = createdNodeIds.filter((id) => !created.has(parents.get(id) ?? ""));
  const edited: string[] = [];
  const deleted: string[] = [];
  let frameEdited = false;
  for (const operation of operations) {
    if (operation.type === "set_frame_styles") frameEdited = true;
    else if (operation.type === "delete" || operation.type === "replace_html")
      deleted.push(operation.nodeId);
    else if ("nodeId" in operation && operation.type !== "duplicate") edited.push(operation.nodeId);
  }
  const editedIds = outlined(
    frame,
    edited.filter((id) => !created.has(id)),
  );
  const entry = (kind: CanvasAgentActivityKind, ids: readonly string[]) => ({
    kind,
    frames: { [frame.id]: ids },
  });
  return [
    ...(written.length > 0 ? [entry("write", outlined(frame, written))] : []),
    ...(editedIds.length > 0 || frameEdited ? [entry("edit", frameEdited ? [] : editedIds)] : []),
    // Deleted layers are already gone from the frame clients hold when this arrives.
    ...(deleted.length > 0 ? [entry("delete", deleted)] : []),
  ];
}

const pageOf = (work: CanvasWork, pageId: string) => {
  const page = work.pages.find((candidate) => candidate.id === pageId);
  if (!page) throw new Error("Canvas page not found.");
  return page;
};
const frameOf = (work: CanvasWork, pageId: string, frameId: string) => {
  const frame = pageOf(work, pageId).frames.find((item) => item.id === frameId);
  if (!frame) throw new Error("Canvas view not found.");
  return frame;
};

/** Who calls a design tool: the thread (absent for outside MCP clients) and its live run. */
export interface DesignCall {
  readonly threadId: ThreadId | undefined;
  readonly projectId: ProjectId | null;
  /** The orchestration run the write belongs to; it keys turn history and turn cards. */
  readonly runId: string | null;
  /** The caller's checkout, for workspace imports. */
  readonly workspaceRoot: string | null;
  /** Rechecks that the caller still owns a live run, right before a write commits. */
  readonly authorize: () => Promise<void>;
  readonly signal: AbortSignal;
}

type Verdict = { readonly verdict?: string | undefined };

const requireThread = (call: DesignCall) => {
  if (call.threadId === undefined) throw new Error("This design tool runs only inside a thread.");
  return call.threadId;
};

/**
 * The design tools' logic over one library store. Kept free of the MCP layer so it is tested
 * directly; handlers.ts adapts each operation to its tool.
 */
/** A copy of decoded tool input without `undefined` fields, in plain objects and arrays. */
function withoutUndefinedFields(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(withoutUndefinedFields);
  if (
    value === null ||
    typeof value !== "object" ||
    Object.getPrototypeOf(value) !== Object.prototype
  )
    return value;
  return Object.fromEntries(
    Object.entries(value).flatMap(([key, field]) =>
      field === undefined ? [] : [[key, withoutUndefinedFields(field)]],
    ),
  );
}

/**
 * MCP's JSON codec decodes `null` in an optional field to a present `undefined`; each operation
 * reads it as an omitted field instead, as the store's presence checks and spreads expect.
 */
function withNullFieldsAbsent<Operations extends Record<string, (...args: never[]) => unknown>>(
  operations: Operations,
): Operations {
  return Object.fromEntries(
    Object.entries(operations).map(([name, operation]) => [
      name,
      (first: never, ...rest: never[]) =>
        operation(withoutUndefinedFields(first) as never, ...rest),
    ]),
  ) as Operations;
}

/** The mode a frame renders in when it is not the work's default, for its code's `data-mode`. */
function nonDefaultMode(work: CanvasWork, pageId: string, frame: DesignFrame): string | undefined {
  const mode = designFrameTokenMode(
    work,
    work.pages.find((page) => page.id === pageId),
    frame,
  );
  return mode === designTokenModes(work)[0]!.id ? undefined : mode;
}

export function makeDesignToolOperations(input: {
  readonly store: ReturnType<typeof makeCanvasLibraryStore>;
  readonly fonts: ReturnType<typeof makeCanvasFontService>;
}) {
  const { store, fonts } = input;
  const review = makeDesignReviewTracker();
  /** Counts a write call; throws its refusal while a screenshot is due. */
  const writeCalled = (call: DesignCall) => {
    const refusal =
      call.threadId === undefined
        ? undefined
        : review.writeCalled(call.threadId, hasCanvasRenderClient());
    if (refusal !== undefined) throw new Error(refusal);
  };
  /** A successful write settles the review: what its result says first and last. */
  const reviewOf = (
    call: DesignCall,
    verdict: string | undefined,
    htmls: string[],
  ): { notice?: string; next?: string } =>
    call.threadId === undefined ? {} : review.writeLanded(call.threadId, verdict, htmls);
  const caller = (call: DesignCall): CanvasTurnCaller | undefined =>
    call.threadId !== undefined && call.runId !== null
      ? { threadId: call.threadId, turnId: call.runId }
      : undefined;
  /** Shows what the agent read or wrote on the canvas; it expires on its own. */
  const record = (call: DesignCall, entries: readonly Activity[]) => {
    if (call.threadId === undefined) return;
    for (const entry of entries) {
      const frameIds = Object.keys(entry.frames);
      if (frameIds.length === 0) continue;
      const layerIds = Object.fromEntries(
        Object.entries(entry.frames)
          .filter(([, ids]) => ids.length > 0)
          .map(([frameId, ids]) => [frameId, ids.slice(0, CANVAS_ACTIVITY_MAX_LAYERS)]),
      );
      store.recordAgentActivity({
        workId: entry.workId,
        pageId: entry.pageId,
        frameIds,
        threadId: call.threadId,
        expiresAt: new Date(Date.now() + ACTIVITY_TTL_MS).toISOString(),
        kind: entry.kind,
        ...(Object.keys(layerIds).length > 0 ? { layerIds } : {}),
      });
    }
  };
  const readActivity = (call: DesignCall, workId: string, pageId: string, frames: ActivityFrames) =>
    record(call, [{ workId, pageId, kind: "read", frames }]);
  /** The frame as stored after a fit, which may have changed its height and revision. */
  const currentFrame = async (
    workId: string,
    pageId: string,
    frameId: string,
    fitted: ReadonlyMap<string, number>,
    written?: DesignFrame,
  ) =>
    written &&
    !(fitted.has(frameId) && written.breakpoints?.length) &&
    (!fitted.has(frameId) || written.height === fitted.get(frameId))
      ? written
      : frameOf(await store.get(workId), pageId, frameId);

  /** design_put_frame with fromFrameId: a new frame copied from another, ready to retext. */
  const copyFrame = async (
    input: Omit<AgentPutFrameInput, "fromFrameId"> & { fromFrameId: string },
    verdict: string | undefined,
    call: DesignCall,
  ) => {
    const { id, title, x, y, expectedRevision, ...rest } = input.frame;
    const extra = Object.entries(rest).flatMap(([key, value]) =>
      value === undefined || value === "" ? [] : [key],
    );
    if (expectedRevision !== 0 || extra.length > 0)
      throw new Error(
        `fromFrameId copies a frame into a new one: give frame.id (an unused ID), title, expectedRevision 0 and optionally x and y${extra.length > 0 ? `, not ${extra.join(", ")}` : ""}. Resize the copy with design_update_layout and change it with design_edit_layers.`,
      );
    const copied = await store.copyFrame(
      {
        workId: input.workId,
        pageId: input.pageId,
        fromPageId: input.fromPageId,
        fromFrameId: input.fromFrameId,
        frame: { id, title, x, y },
      },
      call.authorize,
      caller(call),
    );
    const fitted = await fitHugFrames(
      store,
      { workId: input.workId, pageId: input.pageId, frameIds: [copied.frame.id] },
      { signal: call.signal, caller: caller(call) },
    );
    const frame = await currentFrame(input.workId, input.pageId, id, fitted, copied.frame);
    const source = frameOf(copied.work, input.fromPageId ?? input.pageId, input.fromFrameId);
    record(call, [
      { workId: input.workId, pageId: input.pageId, kind: "write", frames: { [frame.id]: [] } },
    ]);
    const { notice, next } = reviewOf(call, verdict, []);
    const elements = copiedElementIds(source, frame);
    return {
      ...(notice === undefined ? {} : { notice }),
      workId: input.workId,
      pageId: input.pageId,
      frameId: frame.id,
      copiedFrom: source.id,
      revision: frame.revision,
      x: frame.x,
      y: frame.y,
      ...frameSize(frame),
      rootNodeIds: frame.layers.roots,
      // The copy's nodes are in document order; blank text between elements is left out.
      textLayers: frame.layers.nodes
        .flatMap((node) =>
          node.type === "text" && node.text.trim()
            ? [{ id: node.id, text: node.text.slice(0, 80) }]
            : [],
        )
        .slice(0, TEXT_LAYERS_PER_FRAME_COPY),
      elementIds: Object.fromEntries(elements.slice(0, ELEMENTS_PER_FRAME_COPY)),
      ...(elements.length > ELEMENTS_PER_FRAME_COPY
        ? { elementIdsLeftOut: elements.length - ELEMENTS_PER_FRAME_COPY }
        : {}),
      ...(next === undefined ? {} : { next }),
    };
  };
  return withNullFieldsAbsent({
    // The thread id reorders the guide's examples, so chats don't all start from the same one.
    guide: (topic: MatterDesignGuideTopic | undefined, call: Pick<DesignCall, "threadId">) => ({
      text: matterDesignGuideTopic(topic ?? "guide", call.threadId ?? ""),
    }),

    list: (args: CanvasListInput) => store.list(args),

    async createCanvas(
      args: {
        id: string;
        title: string;
        folderId?: string | null | undefined;
        linkToCurrentProject?: boolean | undefined;
      },
      call: DesignCall,
    ) {
      return receipt(
        await store.create(
          {
            id: args.id,
            title: args.title,
            folderId: args.folderId ?? null,
            projectId: args.linkToCurrentProject ? call.projectId : null,
          },
          call.authorize,
          requireThread(call),
        ),
      );
    },

    async openCanvas(args: CanvasPageInput, call: DesignCall) {
      return receipt(
        await store.bindChat({ ...args, threadId: requireThread(call) }, call.authorize),
      );
    },

    async readCanvas(args: CanvasPageInput) {
      const work = await store.get(args.workId);
      const page = pageOf(work, args.pageId);
      return {
        ...receipt(work),
        page: {
          id: page.id,
          title: page.title,
          viewport: page.viewport,
          frames: page.frames.map(frameSummary),
          openComments: page.comments.filter((thread) => thread.status === "open").length,
        },
        // What the work's frames already use, so a new frame can match them.
        styleSummary: summarizeDesignStyles(
          work.pages.flatMap((entry) => entry.frames.flatMap(designFrameStyles)),
        ),
        tokens: tokenSummary(work),
        components: componentSummary(work),
        ...withPrototype(page.frames),
      };
    },

    async createFolder(
      args: { id: string; title: string; folderId?: string | null | undefined },
      call: DesignCall,
    ) {
      const folder = await store.createFolder(
        { id: args.id, title: args.title, folderId: args.folderId ?? null },
        call.authorize,
      );
      return { ...folder };
    },

    async updateCanvas(
      args: {
        id: string;
        title?: string | undefined;
        folderId?: string | null | undefined;
        archived?: boolean | undefined;
        linkToCurrentProject?: boolean | undefined;
      },
      call: DesignCall,
    ) {
      const { linkToCurrentProject, ...fields } = args;
      const resource = await store.update(
        {
          ...fields,
          ...(linkToCurrentProject !== undefined
            ? { projectId: linkToCurrentProject ? call.projectId : null }
            : {}),
        },
        call.authorize,
      );
      return resource.kind === "work" ? receipt(resource) : { ...resource };
    },

    async duplicateCanvas(args: CanvasDuplicateInput, call: DesignCall) {
      return receipt(await store.duplicate(args, call.authorize));
    },

    async updatePages(args: CanvasPageChangeInput, call: DesignCall) {
      return receipt(await store.changePages(args, call.authorize));
    },

    async putFrame(
      { verdict, fromFrameId, fromPageId, ...input }: AgentPutFrameInput & Verdict,
      call: DesignCall,
    ) {
      writeCalled(call);
      if (fromFrameId !== undefined)
        return copyFrame({ ...input, fromFrameId, fromPageId }, verdict, call);
      const { height, heightMode, html = "", width, ...frameInput } = input.frame;
      if (width === undefined)
        throw new Error(
          "frame.width is required to create or replace a frame; to copy a frame, pass fromFrameId.",
        );
      const previous =
        frameInput.expectedRevision > 0
          ? pageOf(await store.get(input.workId), input.pageId).frames.find(
              (frame) => frame.id === frameInput.id,
            )
          : undefined;
      const args: CanvasPutFrameInput = {
        ...input,
        frame: {
          ...frameInput,
          html,
          width,
          height: height ?? previous?.height ?? HUG_PROVISIONAL_HEIGHT,
          heightMode: heightMode ?? (height === undefined ? "hug" : "fixed"),
        },
      };
      const put = await store.putFrame(args, call.authorize, caller(call));
      const addedFonts = await addDeclaredFonts({
        store,
        fonts,
        work: put.work,
        styles: frameStyles(put.frame, "all", true),
        authorize: call.authorize,
      });
      const fitted = await fitHugFrames(
        store,
        { workId: put.work.id, pageId: args.pageId, frameIds: [put.frame.id] },
        { signal: call.signal, caller: caller(call) },
      );
      const result = {
        ...put,
        frame: await currentFrame(put.work.id, args.pageId, put.frame.id, fitted, put.frame),
      };
      record(call, [
        {
          workId: result.work.id,
          pageId: args.pageId,
          kind: "write",
          frames: { [result.frame.id]: [] },
        },
      ]);
      const { notice, next } = reviewOf(call, verdict, [args.frame.html]);
      // The notice leads and the next step closes: the two places an agent reads most closely.
      return {
        ...joinNotices(notice, strayBreakpointNotice(result.frame, "all")),
        workId: result.work.id,
        pageId: args.pageId,
        frameId: result.frame.id,
        revision: result.frame.revision,
        x: result.frame.x,
        y: result.frame.y,
        ...frameSize(result.frame),
        rootNodeIds: result.frame.layers.roots,
        ...withFonts(addedFonts),
        ...withIgnored([
          ...ignoredDesignStyles(
            result.frame,
            result.frame.layers.nodes.map((node) => node.id),
            { frame: true },
          ),
          ...ineffectiveDesignMotion(result.frame, [], { keyframes: true }),
        ]),
        dropped: result.dropped,
        ...(next === undefined ? {} : { next }),
      };
    },

    async readLayers(
      args: CanvasPageInput & {
        frameId: string;
        layerId?: string | undefined;
        depth?: number | undefined;
        format?: "tree" | "html" | undefined;
      },
      call: DesignCall,
    ) {
      const work = await store.get(args.workId);
      const frame = frameOf(work, args.pageId, args.frameId);
      if (args.layerId !== undefined) requireLayer(frame, args.layerId);
      readActivity(call, args.workId, args.pageId, {
        [frame.id]: args.layerId === undefined ? [] : outlined(frame, [args.layerId]),
      });
      if (args.format === "html")
        return {
          text: JSON.stringify(
            { workId: args.workId, pageId: args.pageId, ...frameDetail(frame, args.layerId) },
            null,
            1,
          ),
        };
      const plan = planDesignLayerTree(frame, { layerId: args.layerId, depth: args.depth });
      const sizes =
        plan.elementIds.length > 0 && hasCanvasRenderClient()
          ? await requestCanvasMeasure(
              store.publish,
              {
                workId: args.workId,
                pageId: args.pageId,
                frameId: frame.id,
                layerIds: plan.elementIds,
              },
              call.signal,
            ).catch(() => null)
          : null;
      return { text: formatDesignLayerTree(plan, sizes) };
    },

    async findLayers(
      args: CanvasPageInput & {
        frameId?: string | undefined;
        layerId?: string | undefined;
        text?: string | undefined;
        name?: string | undefined;
        tag?: string | undefined;
        value?: string | undefined;
        property?: string | undefined;
        limit?: number | undefined;
      },
      call: DesignCall,
    ) {
      if (
        args.text === undefined &&
        args.name === undefined &&
        args.tag === undefined &&
        args.value === undefined
      )
        throw new Error("Give at least one of text, name, tag or value.");
      if (args.property !== undefined && args.value === undefined)
        throw new Error("property narrows a value search: give value too.");
      if (args.layerId !== undefined && args.frameId === undefined)
        throw new Error("layerId needs the frameId of the frame that holds it.");
      const work = await store.get(args.workId);
      const page = pageOf(work, args.pageId);
      if (args.frameId !== undefined) frameOf(work, args.pageId, args.frameId);
      const found = findDesignLayers(
        page.frames,
        {
          text: args.text,
          name: args.name,
          tag: args.tag,
          value: args.value,
          property: args.property,
          tokens: designWorkTokens(work),
          theme: page.tokenMode ?? work.tokenTheme,
        },
        { frameId: args.frameId, layerId: args.layerId, limit: args.limit ?? FIND_DEFAULT_LIMIT },
      );
      const frames: Record<string, string[]> = {};
      for (const match of found.matches) (frames[match.frameId] ??= []).push(match.layerId);
      readActivity(call, args.workId, args.pageId, frames);
      return {
        workId: args.workId,
        pageId: args.pageId,
        total: found.total,
        truncated: found.total > found.matches.length,
        matches: found.matches,
      };
    },

    async editLayers({ verdict, ...args }: CanvasEditLayersInput & Verdict, call: DesignCall) {
      writeCalled(call);
      const refusal = groupLimitError(args.edit.operations);
      if (refusal !== undefined) throw new Error(refusal);
      const edited = await store.editLayers(args, call.authorize, caller(call), {
        agent: true,
      });
      const touched = touchedByEdit(edited.frame, args.edit.operations, edited.createdNodeIds);
      const addedFonts = await addDeclaredFonts({
        store,
        fonts,
        work: edited.work,
        styles: frameStyles(edited.frame, touched.ids, touched.frame),
        authorize: call.authorize,
      });
      const fitted = await fitHugFrames(
        store,
        { workId: args.workId, pageId: args.pageId, frameIds: [edited.frame.id] },
        { signal: call.signal, caller: caller(call) },
      );
      const result = {
        ...edited,
        frame: await currentFrame(args.workId, args.pageId, edited.frame.id, fitted, edited.frame),
      };
      record(
        call,
        editActivity(result.frame, args.edit.operations, result.createdNodeIds).map((entry) => ({
          ...entry,
          workId: result.work.id,
          pageId: args.pageId,
        })),
      );
      const layers = new Map(result.frame.layers.nodes.map((node) => [node.id, node]));
      const { notice, next } = reviewOf(
        call,
        verdict,
        args.edit.operations.flatMap((operation) => ("html" in operation ? [operation.html] : [])),
      );
      return {
        ...joinNotices(notice, strayBreakpointNotice(result.frame, result.createdNodeIds)),
        workId: result.work.id,
        pageId: args.pageId,
        frameId: result.frame.id,
        revision: result.frame.revision,
        ...frameSize(result.frame),
        createdNodeIds: result.createdNodeIds,
        ...withInstances(createdInstances(result.work, result.frame, result.createdNodeIds)),
        ...(result.duplicates.length > 0
          ? {
              duplicates: result.duplicates.map((copy) => ({
                ...copy,
                // In document order, the idMap's; blank text between elements is left out.
                textLayers: Object.values(copy.idMap)
                  .flatMap((id) => {
                    const node = layers.get(id);
                    return node?.type === "text" && node.text.trim()
                      ? [{ id, text: node.text.slice(0, 80) }]
                      : [];
                  })
                  .slice(0, TEXT_LAYERS_PER_COPY),
              })),
            }
          : {}),
        ...withFonts(addedFonts),
        ...withIgnored([
          ...ignoredDesignStyles(result.frame, touched.ids, { frame: touched.frame }),
          ...ineffectiveDesignMotion(result.frame, touched.ids, {
            frame: touched.frame,
            keyframes: args.edit.operations.some(
              (operation) =>
                operation.type === "set_keyframes" ||
                ("css" in operation && /@(?:-[a-z]+-)?keyframes/i.test(operation.css ?? "")),
            ),
          }),
        ]),
        dropped: result.dropped,
        ...(next === undefined ? {} : { next }),
      };
    },

    async updateLayout(args: CanvasPageLayoutInput, call: DesignCall) {
      const laidOut = await store.layout(args, call.authorize, caller(call));
      const patches = args.frames ?? [];
      const reflowed = patches.filter(
        (patch) =>
          !patch.remove &&
          (patch.width !== undefined ||
            patch.heightMode === "hug" ||
            patch.breakpoints !== undefined),
      );
      const fitted =
        reflowed.length === 0
          ? new Map<string, number>()
          : await fitHugFrames(
              store,
              { workId: args.workId, pageId: args.pageId, frameIds: reflowed.map((p) => p.id) },
              { signal: call.signal, caller: caller(call) },
            );
      const work = fitted.size === 0 ? laidOut : await store.get(args.workId);
      const frames = (removed: boolean) =>
        Object.fromEntries(
          patches
            .filter((frame) => Boolean(frame.remove) === removed)
            .map((frame) => [frame.id, []]),
        );
      record(call, [
        { workId: work.id, pageId: args.pageId, kind: "edit", frames: frames(false) },
        { workId: work.id, pageId: args.pageId, kind: "delete", frames: frames(true) },
      ]);
      return receipt(work);
    },

    async screenshot(
      args: CanvasPageInput & {
        frameId?: string | undefined;
        layerId?: string | undefined;
        scale?: 1 | 2 | undefined;
        maxSide?: number | undefined;
        time?: number | undefined;
        breakpoint?: number | undefined;
      },
      call: DesignCall,
    ) {
      const work = await store.get(args.workId);
      const page = pageOf(work, args.pageId);
      if (args.layerId !== undefined && args.frameId === undefined)
        throw new Error("layerId needs the frameId of the frame that holds it.");
      if (args.breakpoint !== undefined && args.frameId === undefined)
        throw new Error("breakpoint needs the frameId of the frame to show at that width.");
      if (args.time !== undefined && args.frameId === undefined)
        throw new Error("time needs the frameId of the frame whose motion to show.");
      const frame =
        args.frameId === undefined ? undefined : frameOf(work, args.pageId, args.frameId);
      if (page.frames.length === 0) throw new Error("This page has no frames yet.");
      if (frame && args.breakpoint !== undefined)
        requireDesignBreakpoint(frame.breakpoints, args.breakpoint);
      if (frame && args.layerId !== undefined) {
        const layer = requireLayer(frame, args.layerId);
        if (layer.type !== "element")
          throw new Error(
            "layerId must name an element layer; a text layer has no box of its own.",
          );
      }
      readActivity(
        call,
        args.workId,
        args.pageId,
        frame
          ? { [frame.id]: args.layerId === undefined ? [] : [args.layerId] }
          : Object.fromEntries(page.frames.map((item) => [item.id, []])),
      );
      const image = await requestCanvasRender(
        store.publish,
        {
          workId: args.workId,
          pageId: args.pageId,
          frameId: args.frameId ?? null,
          maxSide: args.maxSide ?? 1600,
          ...(args.layerId !== undefined ? { layerId: args.layerId } : {}),
          ...(args.scale !== undefined ? { scale: args.scale } : {}),
          ...(args.time !== undefined ? { time: args.time } : {}),
          ...(args.breakpoint !== undefined ? { width: args.breakpoint } : {}),
          format: "jpeg",
        },
        call.signal,
      );
      if (call.threadId !== undefined) review.screenshotTaken(call.threadId);
      return {
        frameId: args.frameId ?? null,
        layerId: args.layerId ?? null,
        ...(args.time !== undefined ? { time: args.time } : {}),
        ...(args.breakpoint !== undefined ? { breakpoint: args.breakpoint } : {}),
        review: CANVAS_SCREENSHOT_REVIEW,
        screenshot: {
          mimeType: image.mimeType,
          data: image.data,
          width: image.width,
          height: image.height,
        },
      };
    },

    async readSelection(call: DesignCall) {
      const threadId = requireThread(call);
      const selection = readCanvasChatSelection(threadId);
      if (!selection)
        return { selection: null, reason: "Nothing is selected on a canvas beside this chat." };
      const work = await store.get(selection.workId).catch(() => null);
      // Never wider than the chat's linked works, whatever canvas the window shows.
      if (!work?.chats.some((chat) => chat.threadId === threadId))
        return {
          selection: null,
          reason: "The selection is on a canvas this chat is not linked to.",
        };
      const items = canvasSelectedItems(work, selection);
      if (items.length === 0)
        return { selection: null, reason: "The selected layers no longer exist." };
      return {
        selection: {
          workId: selection.workId,
          pageId: selection.pageId,
          items: items.map(({ breakpoint, ...item }) => ({
            ...(item.layerId === null
              ? { kind: "frame", frameId: item.frameId }
              : { kind: "layer", frameId: item.frameId, layerId: item.layerId, tag: item.tag }),
            ...(breakpoint === null ? {} : { breakpoint }),
          })),
        },
      };
    },

    async readCode(
      args: CanvasPageInput & {
        frameId: string;
        layerId?: string | undefined;
        format?: "inline" | "tailwind" | undefined;
      },
      call: DesignCall,
    ) {
      const work = await store.get(args.workId);
      const frame = frameOf(work, args.pageId, args.frameId);
      const layer = args.layerId === undefined ? null : requireLayer(frame, args.layerId);
      readActivity(call, args.workId, args.pageId, {
        [frame.id]: layer ? outlined(frame, [layer.id]) : [],
      });
      const name = layer?.type === "element" ? layer.attributes["data-name"]?.trim() : undefined;
      return {
        text: canvasNodeToReact({
          frame,
          layerId: layer?.id ?? null,
          flavor: args.format === "tailwind" ? "tailwind" : "css",
          title: `${work.title} / ${name || frame.title}`,
          date: new Date(),
          tokens: designWorkTokens(work),
          tokenModes: designTokenModes(work),
          tokenMode: nonDefaultMode(work, args.pageId, frame),
          work,
        }),
      };
    },

    async readStyles(
      args: CanvasPageInput & {
        frameId: string;
        layerIds: readonly string[];
        breakpoint?: number | undefined;
      },
      call: DesignCall,
    ) {
      const work = await store.get(args.workId);
      const frame = frameOf(work, args.pageId, args.frameId);
      if (args.breakpoint !== undefined)
        requireDesignBreakpoint(frame.breakpoints, args.breakpoint);
      for (const id of args.layerIds)
        if (requireLayer(frame, id).type !== "element")
          throw new Error(`Layer ${id} is a text layer; ask for the element that holds it.`);
      readActivity(call, args.workId, args.pageId, { [frame.id]: [...args.layerIds] });
      const measured = await requestCanvasMeasure(
        store.publish,
        {
          workId: args.workId,
          pageId: args.pageId,
          frameId: frame.id,
          layerIds: args.layerIds,
          styles: true,
          ...(args.breakpoint === undefined ? {} : { width: args.breakpoint }),
        },
        call.signal,
      );
      return {
        workId: args.workId,
        pageId: args.pageId,
        frameId: frame.id,
        ...(args.breakpoint === undefined ? {} : { breakpoint: args.breakpoint }),
        layers: args.layerIds.map(
          (id) => measured.get(id) ?? { id, notRendered: "hidden, or inside a hidden layer" },
        ),
      };
    },

    async addFont(args: { workId: string; family: string }, call: DesignCall) {
      const assets = await fonts.download(args.family);
      const work = await store.putAssets(args.workId, assets, call.authorize);
      const family = assets[0]?.font?.family ?? args.family;
      const weights = [
        ...new Set(
          (work.assets ?? []).flatMap((asset) =>
            asset.font?.family === family ? [`${asset.font.weight} ${asset.font.style}`] : [],
          ),
        ),
      ];
      return { workId: work.id, family, files: assets.length, weights };
    },

    async importAsset(args: { workId: string; assetId: string; path: string }, call: DesignCall) {
      if (!call.workspaceRoot) throw new Error("This chat has no workspace to import from.");
      const asset = await importCanvasAsset(call.workspaceRoot, args.path, args.assetId);
      const work = await store.putAssets(args.workId, [asset], call.authorize);
      return { ...receipt(work).assets.find((item) => item.id === asset.id) };
    },

    async listComments(
      args: CanvasPageInput & { status?: "open" | "resolved" | "all" | undefined },
    ) {
      const work = await store.get(args.workId);
      const page = pageOf(work, args.pageId);
      const status = args.status ?? "open";
      const titles = new Map(page.frames.map((frame) => [frame.id, frame.title]));
      return {
        workId: work.id,
        pageId: page.id,
        threads: page.comments
          .filter((thread) => status === "all" || thread.status === status)
          .map((thread) => ({ ...thread, frameTitle: titles.get(thread.frameId) ?? null })),
      };
    },

    async replyComment(
      args: CanvasPageInput & {
        threadId: string;
        messageId: string;
        text: string;
        resolve?: boolean | undefined;
      },
      call: DesignCall,
    ) {
      const author = { kind: "agent" as const, threadId: requireThread(call) };
      const base = { workId: args.workId, pageId: args.pageId };
      await store.changeComments(
        {
          ...base,
          operation: {
            type: "reply",
            threadId: args.threadId,
            messageId: args.messageId,
            text: args.text,
          },
        },
        author,
        call.authorize,
      );
      const work = args.resolve
        ? await store.changeComments(
            {
              ...base,
              operation: { type: "set_status", threadId: args.threadId, status: "resolved" },
            },
            author,
            call.authorize,
          )
        : await store.get(args.workId);
      const updated = pageOf(work, args.pageId).comments.find((item) => item.id === args.threadId);
      return { threadId: args.threadId, status: updated?.status ?? null };
    },

    /** Frames or layers rendered to files in the chat's workspace (code is written directly). */
    async exportFiles(
      args: CanvasPageInput & {
        targets: ReadonlyArray<{ frameId: string; layerId?: string | undefined }>;
        format: AgentExportFormat;
        scale?: 1 | 2 | 3 | undefined;
        codeFormat?: "inline" | "tailwind" | undefined;
        directory?: string | undefined;
        fileName?: string | undefined;
        overwrite?: boolean | undefined;
        durationMs?: number | undefined;
        fps?: 24 | 30 | 60 | undefined;
        breakpoint?: number | undefined;
      },
      call: DesignCall,
    ) {
      if (!call.workspaceRoot) throw new Error("This chat has no workspace to export into.");
      const { breakpoint } = args;
      if (breakpoint !== undefined && args.format === "code")
        throw new Error(
          "breakpoint applies to images, svg, pdf and video; code exports the frame.",
        );
      if (breakpoint !== undefined && args.format === "pdf" && args.targets.length > 1)
        throw new Error("A pdf at a breakpoint takes one target; export the others separately.");
      const extension = EXPORT_EXTENSIONS[args.format];
      const singleFile = args.format === "pdf" || args.targets.length === 1;
      if (args.fileName !== undefined) {
        if (!singleFile)
          throw new Error(
            "fileName names one file: export one target, or pdf; several targets are named after their frames.",
          );
        const problem = exportFileNameProblem(args.fileName);
        if (problem) throw new Error(problem);
      }
      const work = await store.get(args.workId);
      const targets = args.targets.map(({ frameId, layerId }) => {
        const frame = frameOf(work, args.pageId, frameId);
        const layer = layerId === undefined ? undefined : requireLayer(frame, layerId);
        if (layer && layer.type !== "element")
          throw new Error(`Layer ${layer.id} is a text layer; export the element that holds it.`);
        const name = layer?.type === "element" ? layer.attributes["data-name"]?.trim() : undefined;
        if (breakpoint === undefined) return { frame, layerId, label: name || frame.title };
        requireDesignBreakpoint(frame.breakpoints, breakpoint);
        return { frame, layerId, label: `${name || frame.title} ${breakpoint}` };
      });
      const atWidth = breakpoint === undefined ? {} : { width: breakpoint };
      readActivity(
        call,
        args.workId,
        args.pageId,
        Object.fromEntries(
          targets.map((target) => [
            target.frame.id,
            target.layerId === undefined ? [] : outlined(target.frame, [target.layerId]),
          ]),
        ),
      );
      const scale = args.scale ?? 1;
      const suffix =
        scale > 1 && (args.format === "png" || args.format === "jpg" || args.format === "webp")
          ? `@${scale}x`
          : "";
      const named = (label: string) =>
        args.fileName === undefined
          ? `${exportFileStem(label)}${suffix}${extension}`
          : args.fileName.toLowerCase().endsWith(extension)
            ? args.fileName
            : `${args.fileName}${extension}`;
      type Rendered = { name: string; bytes: Uint8Array; details: Record<string, unknown> };
      let rendered: Rendered[];
      if (args.format === "code") {
        rendered = targets.map((target) => ({
          name: named(target.label),
          bytes: Buffer.from(
            canvasNodeToReact({
              frame: target.frame,
              layerId: target.layerId ?? null,
              flavor: args.codeFormat === "tailwind" ? "tailwind" : "css",
              title: `${work.title} / ${target.label}`,
              date: new Date(),
              tokens: designWorkTokens(work),
              tokenModes: designTokenModes(work),
              tokenMode: nonDefaultMode(work, args.pageId, target.frame),
              work,
            }),
          ),
          details: { frameId: target.frame.id, layerId: target.layerId ?? null },
        }));
      } else {
        if (!hasCanvasRenderClient())
          throw new Error(
            "Exports render in an open Matter window and none is open. Ask the user to open Matter with the design canvas, then retry.",
          );
        const render = (
          format: Exclude<AgentExportFormat, "code" | "mp4" | "webm">,
          group: ReadonlyArray<(typeof targets)[number]>,
        ) =>
          requestCanvasExport(
            store.publish,
            {
              workId: args.workId,
              pageId: args.pageId,
              ...atWidth,
              format,
              scale,
              targets: group.map((target) => ({
                frameId: target.frame.id,
                ...(target.layerId === undefined ? {} : { layerId: target.layerId }),
              })),
              title: work.title,
            },
            call.signal,
          );
        const describe = (file: Awaited<ReturnType<typeof render>>) => ({
          mimeType: file.mimeType,
          width: file.width,
          height: file.height,
          ...(file.pages === undefined ? {} : { pages: file.pages }),
        });
        if (args.format === "mp4" || args.format === "webm") {
          rendered = [];
          for (const target of targets) {
            const video = await requestCanvasVideo(
              store.publish,
              {
                workId: args.workId,
                pageId: args.pageId,
                frameId: target.frame.id,
                ...(target.layerId === undefined ? {} : { layerId: target.layerId }),
                ...atWidth,
                maxSide: 3840,
                scale: scale === 1 ? 1 : 2,
                video: {
                  format: args.format,
                  ...(args.durationMs === undefined ? {} : { durationMs: args.durationMs }),
                  ...(args.fps === undefined ? {} : { fps: args.fps }),
                },
              },
              call.signal,
            );
            rendered.push({
              name: named(target.label),
              bytes: Buffer.from(video.data, "base64"),
              details: {
                frameId: target.frame.id,
                layerId: target.layerId ?? null,
                mimeType: video.mimeType,
                width: video.width,
                height: video.height,
                durationMs: video.durationMs,
                frames: video.frames,
              },
            });
          }
        } else if (args.format === "pdf") {
          const file = await render("pdf", targets);
          rendered = [
            {
              name: named(targets.length === 1 ? targets[0]!.label : work.title),
              bytes: Buffer.from(file.file, "base64"),
              details: { frameIds: targets.map((target) => target.frame.id), ...describe(file) },
            },
          ];
        } else {
          rendered = [];
          for (const target of targets) {
            const file = await render(args.format, [target]);
            rendered.push({
              name: named(target.label),
              bytes: Buffer.from(file.file, "base64"),
              details: {
                frameId: target.frame.id,
                layerId: target.layerId ?? null,
                ...describe(file),
              },
            });
          }
        }
      }
      const names = uniqueFileNames(rendered.map((file) => file.name));
      const written = await writeExportFiles({
        workspaceRoot: call.workspaceRoot,
        directory: args.directory ?? EXPORT_DEFAULT_DIRECTORY,
        files: rendered.map((file, index) => ({ name: names[index]!, bytes: file.bytes })),
        overwrite: args.overwrite ?? false,
        beforeWrite: call.authorize,
      });
      return {
        workId: args.workId,
        pageId: args.pageId,
        format: args.format,
        ...(args.format === "code" || args.format === "svg" || args.format === "pdf"
          ? {}
          : { scale }),
        files: written.map((file, index) => ({ ...file, ...rendered[index]!.details })),
      };
    },

    /** Whether a font family can be used: the Google Fonts catalog, and the work's own fonts. */
    async fontInfo(args: { family: string; workId?: string | undefined }) {
      const wanted = args.family.trim().toLowerCase();
      const catalog = await fonts.catalog();
      const entry = catalog.families.find((family) => family.family.toLowerCase() === wanted);
      const work = args.workId === undefined ? undefined : await store.get(args.workId);
      const faces = (work?.assets ?? []).flatMap((asset) =>
        asset.font?.family.toLowerCase() === wanted
          ? [{ family: asset.font.family, face: `${asset.font.weight} ${asset.font.style}` }]
          : [],
      );
      const suggestions =
        entry || !catalog.available
          ? []
          : catalog.families
              .filter((family) =>
                family.family.toLowerCase().includes(wanted.split(/\s+/)[0] ?? wanted),
              )
              .slice(0, FONT_SUGGESTIONS)
              .map((family) => family.family);
      return {
        family: entry?.family ?? faces[0]?.family ?? args.family.trim(),
        available: entry !== undefined || faces.length > 0,
        catalog: catalog.available
          ? entry
            ? "listed on Google Fonts"
            : "not on Google Fonts"
          : "unavailable: the Google Fonts catalog could not be loaded (offline?); fonts already in the work still render",
        ...(entry
          ? {
              category: entry.category,
              weights: entry.weights,
              styles: entry.italic ? ["normal", "italic"] : ["normal"],
              variable: entry.variable,
            }
          : {}),
        ...(work === undefined
          ? {}
          : {
              inWork: faces.length > 0,
              ...(faces.length > 0
                ? { workFaces: [...new Set(faces.map((face) => face.face))] }
                : {}),
            }),
        ...(suggestions.length > 0 ? { suggestions } : {}),
      };
    },

    /** The image an element layer paints (its img or background), with its asset id and size. */
    async readImage(
      args: CanvasPageInput & { frameId: string; layerId: string },
      call: DesignCall,
    ) {
      const work = await store.get(args.workId);
      const frame = frameOf(work, args.pageId, args.frameId);
      const layer = requireLayer(frame, args.layerId);
      if (layer.type !== "element")
        throw new Error("layerId must name an element layer; a text layer has no image.");
      const source = imageSources(layer).find(
        (item) => item.url.startsWith("matter-asset:") || DATA_IMAGE.test(item.url),
      );
      if (!source)
        throw new Error(
          `Layer ${layer.id} (${layer.tag}) paints no image: it has no img src or background url() naming an asset. Find image layers with design_find_layers tag "img".`,
        );
      readActivity(call, args.workId, args.pageId, { [frame.id]: outlined(frame, [layer.id]) });
      const assetId = source.url.startsWith("matter-asset:")
        ? source.url.slice("matter-asset:".length)
        : null;
      const image = assetId === null ? DATA_IMAGE.exec(source.url) : null;
      const loaded = assetId === null ? null : await store.getAsset(args.workId, assetId);
      if (loaded?.mimeType === "font/woff2")
        throw new Error(`Asset ${assetId} is a font, not an image.`);
      const mimeType = (loaded?.mimeType ?? image![1]) as
        | "image/png"
        | "image/jpeg"
        | "image/webp"
        | "image/gif";
      const data = loaded?.data ?? image![2]!.replace(/\s+/g, "");
      const size = canvasImageDimensions(mimeType, Buffer.from(data, "base64"));
      if (!size)
        throw new Error(
          `The ${source.from} image of layer ${layer.id} is not a valid ${mimeType}.`,
        );
      return {
        workId: args.workId,
        pageId: args.pageId,
        frameId: frame.id,
        layerId: layer.id,
        assetId,
        source: source.from,
        image: { mimeType, data, width: size.width, height: size.height },
      };
    },

    ...makeDesignTokenOperations(store),
    ...makeDesignComponentOperations(store),

    /** design_import_preview: a captured preview page as a new frame (see previewSnapshotImport). */
    async importPreview(
      args: {
        workId: string;
        pageId: string;
        frameId?: string | undefined;
        title?: string | undefined;
      },
      snapshot: PreviewSnapshot,
      call: DesignCall,
    ) {
      const result = await importPreviewSnapshot({
        store,
        fonts,
        request: { ...args, snapshot },
        authorize: call.authorize,
        caller: caller(call),
      });
      const frame = frameOf(result.work, args.pageId, result.frameId);
      record(call, [
        { workId: args.workId, pageId: args.pageId, kind: "write", frames: { [frame.id]: [] } },
      ]);
      return {
        workId: args.workId,
        pageId: args.pageId,
        frameId: frame.id,
        title: frame.title,
        x: frame.x,
        y: frame.y,
        ...frameSize(frame),
        layers: frame.layers.nodes.length,
        images: result.images,
        fonts: result.fonts,
        dropped: result.dropped,
        ...(result.truncated ? { truncated: true } : {}),
        next: "design_screenshot the frame to see the import, then change it with design_edit_layers.",
      };
    },

    /** Ends the caller's design session (or only its work on some frames): indicators clear. */
    finish(args: { frameIds?: readonly string[] | undefined }, call: DesignCall) {
      const scoped = args.frameIds !== undefined && args.frameIds.length > 0;
      if (call.threadId !== undefined && !scoped) review.sessionEnded(call.threadId);
      const cleared =
        call.threadId === undefined ? 0 : store.endAgentActivity(call.threadId, args.frameIds);
      return {
        finished: true,
        ...(scoped ? { frameIds: args.frameIds } : {}),
        clearedPages: cleared,
      };
    },
  });
}

export type DesignToolOperations = ReturnType<typeof makeDesignToolOperations>;
