import {
  groupLimitError,
  makeDesignReviewTracker,
} from "../../apps/server/src/mcp/toolkits/matterDesign/designReview.ts";
import {
  type DesignIconSets,
  type DesignIconsInput,
  searchDesignIcons,
} from "../../apps/server/src/mcp/toolkits/matterDesign/designIcons.ts";
import { CANVAS_SCREENSHOT_REVIEW } from "../../apps/server/src/mcp/toolkits/matterDesign/guide.ts";
import { attribute, htmlTags } from "./grade.ts";

/** A tool result as the Messages API takes it. */
export type ToolResult = {
  readonly content: ReadonlyArray<
    | { readonly type: "text"; readonly text: string }
    | {
        readonly type: "image";
        readonly source: {
          readonly type: "base64";
          readonly media_type: "image/png";
          readonly data: string;
        };
      }
  >;
  readonly isError: boolean;
};

type Layer = {
  readonly id: string;
  readonly parentId: string | null;
  readonly tag: string;
  readonly name: string | undefined;
};
type Frame = {
  readonly id: string;
  title: string;
  width: number;
  height: number;
  revision: number;
  layers: Array<Layer>;
};

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const text = (value: unknown, isError = false): ToolResult => ({
  content: [
    { type: "text", text: typeof value === "string" ? value : JSON.stringify(value, null, 1) },
  ],
  isError,
});
const numberOr = (value: unknown, fallback: number) =>
  typeof value === "number" && Number.isFinite(value) ? value : fallback;

/**
 * A fresh canvas that answers every `design_*` tool deterministically. It tracks canvases, pages,
 * frames and the layers HTML writes create, so ids the agent reads back are real; other edits
 * are acknowledged without changing state. Nothing renders: screenshots are a placeholder. Review
 * notices, the screenshot's review line and the one-group refusal come from the server's code.
 */
export const makeFakeCanvas = (options: {
  readonly guideTopics: Readonly<Record<string, string>>;
  readonly placeholderPng: string;
  /** The real bundled icon sets, so design_icons answers as the server does. */
  readonly iconSets?: DesignIconSets;
}) => {
  const workId = "work_1";
  const pageId = "page_1";
  let created = false;
  let title = "Untitled";
  const tokens = new Map<string, Record<string, unknown>>();
  const frames: Array<Frame> = [];
  let nextLayer = 1;
  let nextFrame = 1;
  let nextMutation = 1;
  const review = makeDesignReviewTracker();
  const chat = "eval";
  /** Wraps a write's result as the server does: the notice first, the next step last. */
  const reviewed = (verdict: unknown, htmls: ReadonlyArray<string>, body: object) => {
    const { notice, next } = review.writeLanded(
      chat,
      typeof verdict === "string" ? verdict : undefined,
      htmls,
    );
    return text({ ...(notice === undefined ? {} : { notice }), ...body, next });
  };

  const frameById = (id: unknown) => frames.find((frame) => frame.id === id);

  /** Each element in the HTML becomes a layer; an `<svg>` is one layer. */
  const addLayers = (frame: Frame, html: string, parentId: string | null) => {
    const stack: Array<string | null> = [parentId];
    const roots: Array<string> = [];
    let svgDepth = 0;
    for (const tag of htmlTags(html)) {
      if (svgDepth > 0) {
        if (tag.name === "svg" && !tag.empty) svgDepth += tag.closing ? -1 : 1;
        continue;
      }
      if (tag.closing) {
        if (stack.length > 1) stack.pop();
        continue;
      }
      if (tag.name === "style") continue;
      const id = `n${nextLayer++}`;
      const parent = stack.at(-1) ?? null;
      frame.layers.push({
        id,
        parentId: parent,
        tag: tag.name,
        name: attribute(tag.attributes, "layer-name"),
      });
      if (parent === parentId) roots.push(id);
      if (tag.name === "svg" && !tag.empty) svgDepth = 1;
      else if (!tag.empty) stack.push(id);
    }
    return roots;
  };

  const removeLayer = (frame: Frame, id: string) => {
    const doomed = new Set([id]);
    for (const layer of frame.layers)
      if (layer.parentId !== null && doomed.has(layer.parentId)) doomed.add(layer.id);
    frame.layers = frame.layers.filter((layer) => !doomed.has(layer.id));
  };

  const frameSummary = (frame: Frame) => ({
    id: frame.id,
    title: frame.title,
    width: frame.width,
    height: frame.height,
    revision: frame.revision,
    layerCount: frame.layers.length,
  });
  const canvasState = () => ({
    workId,
    title,
    pages: [{ id: pageId, name: "Page 1", frames: frames.map(frameSummary) }],
  });
  const layerTree = (frame: Frame) => ({
    frameId: frame.id,
    revision: frame.revision,
    layers: frame.layers.map((layer) => ({
      id: layer.id,
      parentId: layer.parentId,
      tag: layer.tag,
      ...(layer.name === undefined ? {} : { name: layer.name }),
    })),
  });
  const targetFrame = (input: Readonly<Record<string, unknown>>) =>
    frameById(input.frameId) ??
    frameById(isRecord(input.edit) ? input.edit.frameId : undefined) ??
    frames[0];

  const putFrame = (input: Readonly<Record<string, unknown>>): ToolResult => {
    const due = review.writeCalled(chat, true);
    if (due !== undefined) return text(due, true);
    const spec = isRecord(input.frame) ? input.frame : {};
    const html = typeof spec.html === "string" ? spec.html : "";
    const existing = frameById(spec.id);
    // Matter Design takes the frame id from the agent; expectedRevision 0 creates it.
    if (existing === undefined && spec.expectedRevision !== 0)
      return text(
        `No frame ${String(spec.id)} on this page. Create it with expectedRevision 0.`,
        true,
      );
    const revision = existing?.revision ?? 0;
    if (spec.expectedRevision !== revision)
      return text(
        `Revision conflict: frame is at revision ${revision}, expectedRevision was ${String(spec.expectedRevision)}.`,
        true,
      );
    const frame: Frame = existing ?? {
      id: typeof spec.id === "string" ? spec.id : `frame_${nextFrame++}`,
      title: "",
      width: 0,
      height: 0,
      revision: 0,
      layers: [],
    };
    frame.title = typeof spec.title === "string" ? spec.title : frame.title;
    frame.width = numberOr(spec.width, frame.width);
    frame.height = numberOr(spec.height, frame.height);
    frame.layers = [];
    frame.revision += 1;
    const rootNodeIds = addLayers(frame, html, null);
    if (existing === undefined) frames.push(frame);
    return reviewed(input.verdict, [html], {
      frameId: frame.id,
      revision: frame.revision,
      rootNodeIds,
    });
  };

  const editLayers = (input: Readonly<Record<string, unknown>>): ToolResult => {
    const due = review.writeCalled(chat, true);
    if (due !== undefined) return text(due, true);
    const edit = isRecord(input.edit) ? input.edit : {};
    const frame = frameById(edit.frameId);
    if (frame === undefined)
      return text(`No frame ${String(edit.frameId)}. Read the canvas for frame ids.`, true);
    const operations = Array.isArray(edit.operations) ? edit.operations : [];
    const refusal = groupLimitError(
      operations.filter(isRecord).map((op) => ({ type: String(op.type) })),
    );
    if (refusal !== undefined) return text(refusal, true);
    const known = (id: unknown) => frame.layers.some((layer) => layer.id === id);
    for (const [index, operation] of operations.entries()) {
      if (!isRecord(operation)) continue;
      for (const key of ["parentId", "beforeId", "nodeId"]) {
        const id = operation[key];
        if (id !== undefined && id !== null && !known(id))
          return text(
            `operations[${index}].${key}: no layer ${String(id)} in ${frame.id}. Read the layers for ids.`,
            true,
          );
      }
    }
    const createdNodeIds: Array<string> = [];
    for (const operation of operations) {
      if (!isRecord(operation) || typeof operation.html !== "string") {
        if (
          isRecord(operation) &&
          operation.type === "delete" &&
          typeof operation.nodeId === "string"
        )
          removeLayer(frame, operation.nodeId);
        continue;
      }
      if (operation.type === "insert_html") {
        const parentId = typeof operation.parentId === "string" ? operation.parentId : null;
        createdNodeIds.push(...addLayers(frame, operation.html, parentId));
      } else if (operation.type === "replace_html" && typeof operation.nodeId === "string") {
        const parentId =
          frame.layers.find((layer) => layer.id === operation.nodeId)?.parentId ?? null;
        removeLayer(frame, operation.nodeId);
        createdNodeIds.push(...addLayers(frame, operation.html, parentId));
      }
    }
    frame.revision += 1;
    return reviewed(
      input.verdict,
      operations.flatMap((operation) =>
        isRecord(operation) && typeof operation.html === "string" ? [operation.html] : [],
      ),
      {
        frameId: frame.id,
        mutationId: typeof edit.mutationId === "string" ? edit.mutationId : `m${nextMutation++}`,
        revision: frame.revision,
        createdNodeIds,
        dropped: [],
      },
    );
  };

  return (tool: string, raw: unknown): ToolResult => {
    const input = isRecord(raw) ? raw : {};
    switch (tool) {
      case "design_guide": {
        const topic = typeof input.topic === "string" ? input.topic : "guide";
        const body = options.guideTopics[topic];
        return body === undefined
          ? text(
              `Unknown topic ${topic}. Topics: ${Object.keys(options.guideTopics).join(", ")}.`,
              true,
            )
          : text(body);
      }
      case "design_list":
        return text({ folders: [], canvases: created ? [{ workId, title }] : [] });
      case "design_create_canvas":
      case "design_open_canvas":
      case "design_duplicate_canvas":
        created = true;
        if (typeof input.title === "string") title = input.title;
        return text(canvasState());
      case "design_read_canvas":
      case "design_update_canvas":
      case "design_update_pages":
      case "design_update_layout":
        if (typeof input.title === "string") title = input.title;
        return text(canvasState());
      case "design_put_frame":
        return putFrame(input);
      case "design_edit_layers":
        return editLayers(input);
      case "design_read_layers":
      case "design_read_code":
      case "design_read_styles":
      case "design_read_selection": {
        const frame = targetFrame(input);
        if (tool === "design_read_selection") return text({ selection: [] });
        return frame === undefined ? text("No frames on this page yet.") : text(layerTree(frame));
      }
      case "design_find_layers": {
        const query = String(input.query ?? input.name ?? "").toLowerCase();
        return text({
          layers: frames.flatMap((frame) =>
            frame.layers
              .filter(
                (layer) => query !== "" && (layer.name ?? layer.tag).toLowerCase().includes(query),
              )
              .map((layer) => ({
                frameId: frame.id,
                id: layer.id,
                name: layer.name,
                tag: layer.tag,
              })),
          ),
        });
      }
      case "design_screenshot": {
        const frame = targetFrame(input);
        if (frame === undefined) return text("No frames on this page yet.", true);
        review.screenshotTaken(chat);
        // As the server sends it: the ids, the image, then the review line.
        return {
          content: [
            {
              type: "text",
              text: JSON.stringify({
                frameId: frame.id,
                layerId: typeof input.layerId === "string" ? input.layerId : null,
              }),
            },
            {
              type: "image",
              source: { type: "base64", media_type: "image/png", data: options.placeholderPng },
            },
            {
              type: "text",
              text: `Rendering is unavailable in this environment, so the image of "${frame.title}" is blank: review the HTML you wrote instead. ${CANVAS_SCREENSHOT_REVIEW}`,
            },
          ],
          isError: false,
        };
      }
      case "design_list_comments":
        return text({ comments: [] });
      // The eval has no project folder, so an import finds nothing, as on a bare chat.
      case "design_get_tokens":
        return text({ workId, hash: String(tokens.size), tokens: [...tokens.values()] });
      case "design_set_tokens": {
        const operations = Array.isArray(input.operations) ? input.operations : [];
        for (const operation of operations as Array<Record<string, unknown>>) {
          const name = String(operation.name);
          if (operation.type === "delete") tokens.delete(name);
          else if (operation.type === "set")
            tokens.set(name, { ...tokens.get(name), ...operation });
        }
        return text({ workId, hash: String(tokens.size), count: tokens.size });
      }
      case "design_import_project_tokens":
        return text({
          found: 0,
          message: "No design system found in this project. Nothing was imported.",
        });
      case "design_icons":
        return options.iconSets === undefined
          ? text("Icon sets are not loaded.", true)
          : // The MCP server checked the input against the tool's schema first.
            text(searchDesignIcons(options.iconSets, input as unknown as DesignIconsInput));
      case "design_finish":
        review.sessionEnded(chat);
        return text({ finished: true });
      default:
        return text({ ok: true });
    }
  };
};
