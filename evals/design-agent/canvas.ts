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
import type { Seed } from "./direction.ts";
import { attribute, htmlTags, parseDeclarations } from "./grade.ts";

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
  readonly style: string | undefined;
  /** The text right inside the element, for tree previews. */
  readonly text: string | undefined;
};
type Frame = {
  readonly id: string;
  title: string;
  width: number;
  height: number;
  revision: number;
  style: string;
  layers: Array<Layer>;
  /** Every HTML written into it, in order (the seed's source first). */
  sources: Array<string>;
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
  /** A frame already on the canvas, which this chat is linked to. */
  readonly seed?: Seed;
  /** What design_read_canvas adds about the styles in use, as the server summarizes them. */
  readonly styleSummary?: (
    frames: ReadonlyArray<{ readonly style: string; readonly html: ReadonlyArray<string> }>,
  ) => unknown;
}) => {
  const workId = "work_1";
  const components = new Set<string>();
  const pageId = "page_1";
  let created = options.seed !== undefined;
  let title = options.seed === undefined ? "Untitled" : "Household settings";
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
      const next = html.slice(tag.end).split("<")[0]!.trim();
      frame.layers.push({
        id,
        parentId: parent,
        tag: tag.name,
        name: attribute(tag.attributes, "layer-name") ?? attribute(tag.attributes, "data-name"),
        style: attribute(tag.attributes, "style"),
        text: tag.empty || next === "" ? undefined : next.slice(0, 40),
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

  if (options.seed !== undefined) {
    const seed: Frame = {
      id: "frame_account",
      title: options.seed.title,
      width: options.seed.width,
      height: options.seed.height,
      revision: 1,
      style: options.seed.style,
      layers: [],
      sources: [options.seed.html],
    };
    addLayers(seed, options.seed.html, null);
    frames.push(seed);
  }

  const frameSummary = (frame: Frame) => ({
    id: frame.id,
    title: frame.title,
    width: frame.width,
    height: frame.height,
    revision: frame.revision,
    style: frame.style,
    layers: frame.layers.length,
    rootNodeIds: frame.layers.filter((layer) => layer.parentId === null).map((layer) => layer.id),
  });
  const assets = () =>
    (options.seed?.fonts ?? []).flatMap((font) =>
      font.weights.map((weight, index) => ({
        id: `font_${font.family.replace(/\W/g, "")}_${index}`,
        fontFamily: font.family,
        weight,
        style: "normal",
      })),
    );
  const canvasState = () => ({
    workId,
    title,
    pages: [{ id: pageId, name: "Page 1", frames: frames.map(frameSummary) }],
    assets: assets(),
    ...(options.styleSummary === undefined
      ? {}
      : {
          styleSummary: options.styleSummary(
            frames.map((frame) => ({ style: frame.style, html: frame.sources })),
          ),
        }),
  });
  const layerTree = (frame: Frame) => ({
    frameId: frame.id,
    revision: frame.revision,
    layers: frame.layers.map((layer) => ({
      id: layer.id,
      parentId: layer.parentId,
      tag: layer.tag,
      ...(layer.name === undefined ? {} : { name: layer.name }),
      ...(layer.text === undefined ? {} : { text: layer.text }),
    })),
  });
  const targetFrame = (input: Readonly<Record<string, unknown>>) =>
    frameById(input.frameId) ??
    frameById(isRecord(input.edit) ? input.edit.frameId : undefined) ??
    frames[0];

  /** design_put_frame with fromFrameId: the source's layers under new ids, as the server copies. */
  const copyFrame = (input: Readonly<Record<string, unknown>>, spec: Record<string, unknown>) => {
    const source = frameById(input.fromFrameId);
    if (source === undefined)
      return text(`No frame ${String(input.fromFrameId)}. Read the canvas for frame ids.`, true);
    if (
      typeof spec.id !== "string" ||
      frameById(spec.id) !== undefined ||
      spec.expectedRevision !== 0
    )
      return text(
        "fromFrameId copies a frame into a new one: give an unused frame.id and expectedRevision 0.",
        true,
      );
    const ids = new Map<string, string>();
    const layers = source.layers.map((layer) => {
      const id = `n${nextLayer++}`;
      ids.set(layer.id, id);
      return { ...layer, id, parentId: layer.parentId === null ? null : ids.get(layer.parentId)! };
    });
    const frame: Frame = {
      ...source,
      id: spec.id,
      title: typeof spec.title === "string" ? spec.title : source.title,
      revision: 1,
      layers,
      sources: [...source.sources],
    };
    frames.push(frame);
    return reviewed(input.verdict, [], {
      frameId: frame.id,
      copiedFrom: source.id,
      revision: 1,
      rootNodeIds: layers.filter((layer) => layer.parentId === null).map((layer) => layer.id),
      textLayers: layers.flatMap((layer) =>
        layer.text === undefined ? [] : [{ id: layer.id, text: layer.text }],
      ),
      elementIds: Object.fromEntries(ids),
    });
  };

  const putFrame = (input: Readonly<Record<string, unknown>>): ToolResult => {
    const due = review.writeCalled(chat, true);
    if (due !== undefined) return text(due, true);
    const spec = isRecord(input.frame) ? input.frame : {};
    if (input.fromFrameId !== undefined) return copyFrame(input, spec);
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
      style: "",
      layers: [],
      sources: [],
    };
    frame.title = typeof spec.title === "string" ? spec.title : frame.title;
    frame.style = typeof spec.style === "string" ? spec.style : frame.style;
    frame.sources = [html];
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
      if (isRecord(operation) && typeof operation.html === "string")
        frame.sources.push(operation.html);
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
        if (frame === undefined) return text("No frames on this page yet.");
        // The real tools return computed styles and code; the source HTML carries the same values.
        if (tool === "design_read_code" || input.format === "html")
          return text({ text: `<div style="${frame.style}">${frame.sources.join("")}</div>` });
        if (tool === "design_read_styles") {
          const ids = Array.isArray(input.layerIds) ? input.layerIds : [];
          return text({
            frameId: frame.id,
            layers: frame.layers
              .filter((layer) => ids.includes(layer.id))
              .map((layer) => ({
                id: layer.id,
                tag: layer.tag,
                styles: Object.fromEntries(
                  parseDeclarations(layer.style ?? "").map((entry) => [
                    entry.property,
                    entry.value,
                  ]),
                ),
              })),
          });
        }
        return text(layerTree(frame));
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
      // Components are acknowledged by name; <x-instance> stays an unknown element here.
      case "design_create_component": {
        const made = Array.isArray(input.components) ? input.components : [];
        for (const item of made as Array<Record<string, unknown>>)
          if (typeof item.name === "string") components.add(item.name);
        return text({
          workId,
          created: [...made].map((item, index) => ({
            id: `component_${index + 1}`,
            label: String((item as Record<string, unknown>).name),
          })),
        });
      }
      case "design_components":
        return text({
          workId,
          components: [...components].map((name) => ({ name, instances: 0 })),
        });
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
      // Nothing renders or reaches the network here, so these answer as the server does offline.
      case "design_export":
        return text(
          "Exports render in an open Matter window and none is open. Ask the user to open Matter with the design canvas, then retry.",
          true,
        );
      case "design_font_info":
        return text({
          family: String(input.family ?? ""),
          available: false,
          catalog:
            "unavailable: the Google Fonts catalog could not be loaded (offline?); fonts already in the work still render",
        });
      case "design_compare":
        return text(
          "No preview browser is connected, so the live page cannot be captured. Open Matter (or its server browser), then retry.",
          true,
        );
      case "design_read_image":
        return text(
          `Layer ${String(input.layerId)} paints no image: it has no img src or background url() naming an asset.`,
          true,
        );
      case "design_import_preview":
        return text(
          "No preview tab is open in this chat. Open the page with preview_open, then retry.",
          true,
        );
      case "design_finish":
        review.sessionEnded(chat);
        return text({ finished: true });
      default:
        return text({ ok: true });
    }
  };
};
