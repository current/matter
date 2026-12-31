// oxlint-disable effecttsgo/node-builtin-import -- Frame hashing, ported from Synara Design.
import * as NodeCrypto from "node:crypto";
import {
  DESIGN_CANVAS_MAX_FRAMES,
  DESIGN_CANVAS_MAX_SOURCE_BYTES,
  type DesignFrame,
  type DesignFramePutInput,
  type DesignLayerAppliedEdit,
  type DesignLayerDuplicate,
  type DesignLayersEditInput,
} from "@t3tools/contracts/matterDesign/designCanvas";
import { stableStringify as stableJsonStringify } from "@t3tools/shared/relaySigning";
import {
  serializeDesignLayers,
  validateDesignLayers,
} from "@t3tools/shared/matterDesign/designCanvasLayers";
import { inlineDesignStyles, parseDeclarations } from "./designCanvasInline.ts";
import {
  copyDesignLayers,
  DESIGN_MAPPED_TAG_CSS,
  editDesignLayers,
  importDesignLayers,
  patchStyles,
  reportSvgPart,
  reportTo,
  type DesignLayerEditOptions,
} from "./designCanvasLayers.ts";
import { assertDesignBreakpoints, withDesignBreakpoints } from "./canvasBreakpoints.ts";

const FRAME_GAP = 80;

function assertSourceSize(
  frame: Pick<DesignFrame, "layers" | "style" | "keyframes" | "breakpoints">,
) {
  const bytes =
    Buffer.byteLength(serializeDesignLayers(frame.layers, false)) +
    Buffer.byteLength(frame.style ?? "") +
    Buffer.byteLength((frame.breakpoints ?? []).map((item) => item.style ?? "").join("")) +
    Buffer.byteLength(frame.keyframes ? JSON.stringify(frame.keyframes) : "");
  if (bytes > DESIGN_CANVAS_MAX_SOURCE_BYTES)
    throw new Error(
      `View exceeds ${DESIGN_CANVAS_MAX_SOURCE_BYTES / 1024} KiB of inline-styled HTML. Split it into smaller views.`,
    );
}

/** Explicit frame declarations win over html/body/:root rules found in the stylesheet. */
function mergeFrameStyle(fromRules: string, explicit: string | undefined): string {
  return patchStyles("", {
    ...Object.fromEntries(declarations(fromRules)),
    ...Object.fromEntries(declarations(explicit ?? "")),
  });
}

function declarations(source: string): [string, string][] {
  return parseDeclarations(source).map((declaration) => [
    declaration.prop,
    `${declaration.value}${declaration.important ? " !important" : ""}`,
  ]);
}

export function validateDesignFrame(frame: DesignFrame): DesignFrame {
  validateDesignLayers(frame.layers);
  return frame;
}

/** HTML is parsed once; its stylesheets are resolved into inline element styles. */
function importDesignFrameSource(input: {
  html: string;
  css?: string | undefined;
  style?: string | undefined;
  width: number;
  height: number;
  breakpoints: readonly number[];
}) {
  const sheets = input.css ? [input.css] : [];
  // Frames are put by agents only, so SVG parts outside the subset are reported, not refused,
  // and every change the import makes to the HTML is reported too.
  const svgDropped: string[] = [];
  const sourceTags = new Map<string, string>();
  const parsed = importDesignLayers(
    input.html,
    undefined,
    undefined,
    sheets,
    reportSvgPart(svgDropped),
    {
      note: reportTo(svgDropped),
      sourceTags,
      ancestors: [{ tag: "div", style: input.style ?? "" }],
    },
  );
  const inlined = inlineDesignStyles({
    layers: parsed,
    css: [...(sourceTags.size > 0 ? [DESIGN_MAPPED_TAG_CSS] : []), ...sheets].join("\n"),
    width: input.width,
    height: input.height,
    sourceTags,
    breakpoints: input.breakpoints,
  });
  return {
    layers: inlined.layers,
    style: mergeFrameStyle(inlined.frameDeclarations, input.style),
    breakpointStyles: inlined.frameBreakpointDeclarations,
    keyframes: inlined.keyframes,
    dropped: [...new Set([...svgDropped, ...inlined.dropped])],
  };
}

export function putDesignFrame(
  frames: readonly DesignFrame[],
  input: DesignFramePutInput,
): { frame: DesignFrame; dropped: string[] } {
  const previous = frames.find((frame) => frame.id === input.id);
  const { expectedRevision, ...source } = input;
  const fingerprint = NodeCrypto.createHash("sha256")
    .update(stableJsonStringify(source))
    .digest("hex");
  if (
    previous &&
    previous.revision === expectedRevision + 1 &&
    previous.lastLayerEdit?.mutationId === `put_${previous.revision}` &&
    previous.lastLayerEdit.fingerprint === fingerprint
  )
    return { frame: previous, dropped: [] };
  if ((previous?.revision ?? 0) !== expectedRevision)
    throw new Error(
      "View revision conflict. Read the canvas and retry against the current revision.",
    );
  if (!previous && frames.length >= DESIGN_CANVAS_MAX_FRAMES)
    throw new Error(`Canvas page has reached its ${DESIGN_CANVAS_MAX_FRAMES}-view limit.`);
  // A replaced frame keeps its breakpoints; html/body rules under a max-width query restyle them.
  assertDesignBreakpoints(source.width, previous?.breakpoints);
  const imported = importDesignFrameSource({
    ...source,
    breakpoints: (previous?.breakpoints ?? []).map((item) => item.width),
  });
  const breakpointDropped: string[] = [];
  const breakpoints = (previous?.breakpoints ?? []).map((breakpoint) => {
    const fromRules = imported.breakpointStyles.find((item) => item.width === breakpoint.width);
    if (!fromRules) return breakpoint;
    const style = mergeFrameStyle(breakpoint.style ?? "", fromRules.style);
    const { style: _previous, ...rest } = breakpoint;
    return style ? { ...rest, style } : rest;
  });
  for (const item of imported.breakpointStyles)
    if (!breakpoints.some((breakpoint) => breakpoint.width === item.width))
      breakpointDropped.push(
        `Dropped html/body/:root rules under a ${item.width}px max-width query: this frame has no ${item.width}px breakpoint; add it with design_update_layout`,
      );
  const revision = expectedRevision + 1;
  const hug = (source.heightMode ?? previous?.heightMode) === "hug";
  const frame: DesignFrame = {
    id: source.id,
    title: source.title,
    width: source.width,
    height: source.height,
    ...(hug ? { heightMode: "hug" as const } : {}),
    revision,
    x:
      previous?.x ??
      source.x ??
      frames.reduce((right, item) => Math.max(right, item.x + item.width + FRAME_GAP), 0),
    y: previous?.y ?? source.y ?? 0,
    ...(previous?.hidden ? { hidden: true } : {}),
    ...(previous?.locked ? { locked: true } : {}),
    ...(previous?.layoutGrid ? { layoutGrid: previous.layoutGrid } : {}),
    ...(previous?.liveUrl ? { liveUrl: previous.liveUrl } : {}),
    ...(imported.style ? { style: imported.style } : {}),
    ...(imported.keyframes.length > 0 ? { keyframes: imported.keyframes } : {}),
    layers: imported.layers,
    lastLayerEdit: { mutationId: `put_${revision}`, fingerprint, createdNodeIds: [] },
  };
  const withBreakpoints = withDesignBreakpoints(frame, breakpoints);
  assertSourceSize(withBreakpoints);
  return { frame: withBreakpoints, dropped: [...imported.dropped, ...breakpointDropped] };
}

/**
 * A new frame copied from `source` (on this page or another of the work): its size, height mode,
 * layout grid, style and layers, every layer under a new ID. Without x and y it goes at the right
 * end of the source's row. Retrying the same copy returns the frame it made.
 */
export function copyDesignFrame(
  frames: readonly DesignFrame[],
  source: DesignFrame,
  input: { id: string; title: string; x?: number | undefined; y?: number | undefined },
): DesignFrame {
  const fingerprint = NodeCrypto.createHash("sha256")
    .update(stableJsonStringify({ ...input, from: source.id }))
    .digest("hex");
  const previous = frames.find((frame) => frame.id === input.id);
  if (
    previous?.lastLayerEdit?.mutationId === "copy_1" &&
    previous.lastLayerEdit.fingerprint === fingerprint
  )
    return previous;
  if (previous)
    throw new Error(`Frame ${input.id} already exists; a copy needs an unused frame ID.`);
  if (frames.length >= DESIGN_CANVAS_MAX_FRAMES)
    throw new Error(`Canvas page has reached its ${DESIGN_CANVAS_MAX_FRAMES}-view limit.`);
  const row = frames.filter(
    (frame) => frame.y < source.y + source.height && frame.y + frame.height > source.y,
  );
  const frame: DesignFrame = {
    id: input.id,
    title: input.title,
    x: input.x ?? Math.max(source.x, ...row.map((item) => item.x + item.width + FRAME_GAP)),
    y: input.y ?? source.y,
    width: source.width,
    height: source.height,
    ...(source.heightMode ? { heightMode: source.heightMode } : {}),
    revision: 1,
    ...(source.layoutGrid ? { layoutGrid: source.layoutGrid } : {}),
    ...(source.style ? { style: source.style } : {}),
    ...(source.keyframes?.length ? { keyframes: source.keyframes } : {}),
    ...(source.breakpoints?.length ? { breakpoints: source.breakpoints } : {}),
    layers: copyDesignLayers(
      new Map(source.layers.nodes.map((node) => [node.id, node])),
      source.layers.roots,
    ).layers,
    lastLayerEdit: { mutationId: "copy_1", fingerprint, createdNodeIds: [] },
  };
  assertSourceSize(frame);
  return frame;
}

/** `applied` is null for a retried mutation ID, which returns the stored result unchanged. */
export function editDesignFrame(
  frame: DesignFrame,
  input: DesignLayersEditInput,
  options: DesignLayerEditOptions = {},
): {
  frame: DesignFrame;
  createdNodeIds: string[];
  dropped: string[];
  duplicates: DesignLayerDuplicate[];
  /** Null for a retry, and when keyframes or breakpoint styles changed (a delta carries neither). */
  applied: DesignLayerAppliedEdit[] | null;
} {
  const fingerprint = NodeCrypto.createHash("sha256")
    .update(stableJsonStringify(input))
    .digest("hex");
  if (frame.lastLayerEdit?.mutationId === input.mutationId) {
    if (frame.lastLayerEdit.fingerprint !== fingerprint)
      throw new Error("Mutation ID was already used for a different edit.");
    return {
      frame,
      createdNodeIds: [...frame.lastLayerEdit.createdNodeIds],
      dropped: [...(frame.lastLayerEdit.dropped ?? [])],
      duplicates: [...(frame.lastLayerEdit.duplicates ?? [])],
      applied: null,
    };
  }
  if (input.expectedRevision !== undefined && frame.revision !== input.expectedRevision)
    throw new Error(
      "View revision conflict. Read the canvas and retry against the current revision, or omit expectedRevision to apply the edit to the latest revision.",
    );
  const edited = editDesignLayers(
    frame.layers,
    input.operations,
    {
      style: frame.style ?? "",
      width: frame.width,
      height: frame.height,
      keyframes: frame.keyframes,
      breakpoints: frame.breakpoints,
    },
    options,
  );
  const { style: _style, keyframes: _keyframes, breakpoints: _breakpoints, ...rest } = frame;
  // A delta carries neither keyframes nor breakpoint styles: clients refetch instead.
  const refetch =
    stableJsonStringify(edited.keyframes) !== stableJsonStringify(frame.keyframes ?? []) ||
    stableJsonStringify(edited.breakpoints) !== stableJsonStringify(frame.breakpoints ?? []);
  const next: DesignFrame = {
    ...rest,
    ...(edited.breakpoints.length > 0 ? { breakpoints: edited.breakpoints } : {}),
    ...(edited.frameStyle ? { style: edited.frameStyle } : {}),
    ...(edited.keyframes.length > 0 ? { keyframes: edited.keyframes } : {}),
    layers: edited.layers,
    revision: frame.revision + 1,
    lastLayerEdit: {
      mutationId: input.mutationId,
      fingerprint,
      createdNodeIds: edited.createdNodeIds,
      ...(edited.duplicates.length > 0 ? { duplicates: edited.duplicates } : {}),
      ...(edited.dropped.length > 0 ? { dropped: edited.dropped.slice(0, 100) } : {}),
    },
  };
  assertSourceSize(next);
  return {
    frame: next,
    createdNodeIds: edited.createdNodeIds,
    dropped: edited.dropped,
    duplicates: edited.duplicates,
    applied: refetch ? null : edited.applied,
  };
}
