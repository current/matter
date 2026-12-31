// oxlint-disable effecttsgo/node-builtin-import -- Decodes raw tool arguments as the MCP layer does.
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { ProjectId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type {
  CanvasChangedEvent,
  CanvasStreamEvent,
  CanvasSubmitRenderInput,
} from "@t3tools/contracts/matterDesign/canvasLibrary";
import * as Context from "effect/Context";
import * as Schema from "effect/Schema";
import * as Tool from "effect/ai/Tool";
import { afterEach, beforeEach, describe, expect, it } from "vite-plus/test";

import { setCanvasChatSelection } from "../../../matter/design/canvasChatSelection.ts";
import { makeCanvasFontService } from "../../../matter/design/canvasFonts.ts";
import { makeCanvasLibraryStore } from "../../../matter/design/canvasLibraryStore.ts";
import {
  registerCanvasRenderClient,
  submitCanvasRender,
} from "../../../matter/design/canvasRenderRequests.ts";
import { setDesignCanvasEnabled } from "../../../matter/design/designCanvasAccess.ts";
import { type DesignCall, makeDesignToolOperations } from "./canvasLibraryTools.ts";
import { GROUP_MAX_CHARS, GROUP_MAX_ELEMENTS } from "./designReview.ts";
import { DESIGN_SHADER_TYPES } from "@t3tools/shared/matterDesign/designCanvasShaders";
import {
  CANVAS_GUIDE_ROW_EXAMPLE,
  CANVAS_GUIDE_SHADER_EXAMPLE,
  CANVAS_GUIDE_SPAN_EXAMPLE,
  CANVAS_MOBILE_STATUS_BAR,
  CANVAS_MOBILE_STATUS_BAR_GUIDE,
  CANVAS_SCREENSHOT_REVIEW,
  CANVAS_SHADERS_GUIDE,
  CANVAS_VERDICT_MISSING,
  GUIDE_FIRST,
  MATTER_DESIGN_GUIDE_TOPICS,
  matterDesignGuide,
  matterDesignGuideTopic,
  matterDesignPrimer,
  rotateForSeed,
} from "./guide.ts";
import { TACTILE_REGISTER } from "./tactileRegister.ts";
import { advertisedJsonSchema } from "../../advertisedJsonSchema.ts";
import { MatterDesignImageToolkit, MatterDesignToolkit } from "./tools.ts";

const directories: string[] = [];
const closers: Array<() => void> = [];
beforeEach(() => {
  setDesignCanvasEnabled(true);
});
afterEach(async () => {
  setDesignCanvasEnabled(false);
  closers.splice(0).forEach((close) => close());
  await Promise.all(
    directories
      .splice(0)
      .map((directory) => NodeFSP.rm(directory, { recursive: true, force: true })),
  );
});

type RenderEvent = Extract<CanvasStreamEvent, { type: "render" }>;
type ActivityEvent = Extract<CanvasStreamEvent, { type: "activity" }>;

/** An open Matter window: answers every render request on the store's channel. */
function openWindow(
  store: ReturnType<typeof makeCanvasLibraryStore>,
  answer: (event: RenderEvent) => CanvasSubmitRenderInput["result"],
) {
  const requests: RenderEvent[] = [];
  const release = registerCanvasRenderClient();
  const unsubscribe = store.subscribe((event) => {
    if (event.type !== "render") return;
    requests.push(event);
    queueMicrotask(() => submitCanvasRender({ requestId: event.requestId, result: answer(event) }));
  });
  closers.push(() => {
    unsubscribe();
    release();
  });
  return requests;
}

function record(store: ReturnType<typeof makeCanvasLibraryStore>) {
  const events: CanvasStreamEvent[] = [];
  closers.push(store.subscribe((event) => events.push(event)));
  return {
    changed: () => events.filter((event): event is CanvasChangedEvent => event.type === "changed"),
    activity: () => events.filter((event): event is ActivityEvent => event.type === "activity"),
    clear: () => events.splice(0),
  };
}

/** Only the header matters: the server reads the size from IHDR. */
function pngBase64(width: number, height: number) {
  const bytes = Buffer.alloc(33);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(bytes, 0);
  bytes.writeUInt32BE(13, 8);
  bytes.write("IHDR", 12, "ascii");
  bytes.writeUInt32BE(width, 16);
  bytes.writeUInt32BE(height, 20);
  return bytes.toString("base64");
}

/** SOI then a baseline start-of-frame segment: the server reads the size from SOF0. */
function jpegBase64(width: number, height: number) {
  const bytes = Buffer.alloc(21);
  Buffer.from([0xff, 0xd8, 0xff, 0xc0, 0x00, 0x11, 0x08]).copy(bytes, 0);
  bytes.writeUInt16BE(height, 7);
  bytes.writeUInt16BE(width, 9);
  return bytes.toString("base64");
}

type TreeNode = { id: string; tag: string; parent: string | null; size: string | null };
/** The tree format's structure: every layer line's ID, tag, parent and size, in order. */
function parseTree(text: string): TreeNode[] {
  const nodes: TreeNode[] = [];
  const stack: string[] = [];
  for (const line of text.split("\n")) {
    const match =
      /^( *)(text|[a-z][a-z0-9]*)(?: "(?:[^"\\]|\\.)*")? ([A-Za-z0-9_-]+)(?: (\S+))?/.exec(line);
    if (!match) continue;
    const [, indent, tag, id, size] = match;
    const level = indent!.length / 2;
    stack.length = level;
    nodes.push({
      id: id!,
      tag: tag!,
      parent: stack[level - 1] ?? null,
      size: tag === "text" ? null : size!,
    });
    stack[level] = id!;
    const inline = / text ([A-Za-z0-9_-]+) "/.exec(line);
    if (tag !== "text" && inline)
      nodes.push({ id: inline[1]!, tag: "text", parent: id!, size: null });
  }
  return nodes;
}

const threadId = ThreadId.make("caller");
const MATTER_DESIGN_GUIDE = matterDesignGuide(threadId);
/** Every primer a session can get: the seed only changes which mood scenes it shows. */
const PRIMERS = Array.from({ length: 64 }, (_, index) => matterDesignPrimer(String(index)));
const tools: ReadonlyArray<Tool.Any> = [
  ...Object.values(MatterDesignToolkit.tools),
  ...Object.values(MatterDesignImageToolkit.tools),
];
const toolNamed = (name: string) => tools.find((tool) => tool.name === name)!;
const decoders = new Map(
  tools.map((tool) => [
    tool.name,
    Schema.decodeUnknownSync(tool.parametersSchema as Schema.Codec<unknown, unknown>),
  ]),
);
/** Each tool's JSON codec, which the MCP server decodes tool input with. */
const jsonDecoders = new Map(
  tools.map((tool) => [
    tool.name,
    Schema.decodeUnknownSync(
      Schema.toCodecJson(tool.parametersSchema as Schema.Codec<unknown, unknown>),
    ),
  ]),
);
const describeTool = (name: string) => Tool.getDescription(toolNamed(name)) ?? "";

type Operations = ReturnType<typeof makeDesignToolOperations>;
type ToolResult = {
  readonly isError?: boolean;
  readonly content: ReadonlyArray<
    | { readonly type: "text"; readonly text: string }
    | { readonly type: "image"; readonly data: string; readonly mimeType: string }
  >;
};
/** Each tool name to its operation, as handlers.ts routes it. */
const dispatch = (ops: Operations, name: string, args: never, call: DesignCall) => {
  const table: Record<string, (args: never, call: DesignCall) => unknown> = {
    design_guide: (a: { topic?: (typeof MATTER_DESIGN_GUIDE_TOPICS)[number] }, c) =>
      ops.guide(a.topic, c),
    design_list: (a) => ops.list(a),
    design_create_canvas: (a, c) => ops.createCanvas(a, c),
    design_open_canvas: (a, c) => ops.openCanvas(a, c),
    design_read_canvas: (a) => ops.readCanvas(a),
    design_create_folder: (a, c) => ops.createFolder(a, c),
    design_update_canvas: (a, c) => ops.updateCanvas(a, c),
    design_duplicate_canvas: (a, c) => ops.duplicateCanvas(a, c),
    design_update_pages: (a, c) => ops.updatePages(a, c),
    design_put_frame: (a, c) => ops.putFrame(a, c),
    design_read_layers: (a, c) => ops.readLayers(a, c),
    design_find_layers: (a, c) => ops.findLayers(a, c),
    design_read_code: (a, c) => ops.readCode(a, c),
    design_read_styles: (a, c) => ops.readStyles(a, c),
    design_read_selection: (_a, c) => ops.readSelection(c),
    design_edit_layers: (a, c) => ops.editLayers(a, c),
    design_update_layout: (a, c) => ops.updateLayout(a, c),
    design_screenshot: (a, c) => ops.screenshot(a, c),
    design_add_font: (a, c) => ops.addFont(a, c),
    design_import_asset: (a, c) => ops.importAsset(a, c),
    design_list_comments: (a) => ops.listComments(a),
    design_reply_comment: (a, c) => ops.replyComment(a, c),
    design_finish: (a, c) => ops.finish(a, c),
    design_get_tokens: (a) => ops.getTokens(a),
    design_set_tokens: (a, c) => ops.setTokens(a, c),
    design_import_project_tokens: (a, c) => ops.importProjectTokens(a, c),
    design_components: (a) => ops.listComponents(a),
    design_create_component: (a, c) => ops.createComponents(a, c),
    design_export: (a, c) => ops.exportFiles(a, c),
    design_font_info: (a) => ops.fontInfo(a),
    design_read_image: (a, c) => ops.readImage(a, c),
  };
  return table[name]!(args, call);
};

async function setup() {
  const directory = await NodeFSP.mkdtemp(
    NodePath.join(NodeOS.tmpdir(), "matter-design-canvas-tools-"),
  );
  directories.push(directory);
  const store = makeCanvasLibraryStore(directory);
  const ops = makeDesignToolOperations({
    store,
    fonts: makeCanvasFontService({ stateDir: directory }),
  });
  const callFor = (overrides: Partial<DesignCall> = {}): Omit<DesignCall, "signal"> => ({
    threadId,
    projectId: ProjectId.make("project"),
    runId: "turn-1",
    workspaceRoot: directory,
    authorize: async () => {},
    ...overrides,
  });
  /** Decodes the arguments with the tool's real schema, then runs it as handlers.ts does. */
  const invoke = async (
    name: string,
    args: Record<string, unknown>,
    call = callFor(),
    signal = new AbortController().signal,
  ): Promise<ToolResult> => {
    try {
      const decoded = decoders.get(name)!(args) as never;
      const result = (await dispatch(ops, name, decoded, {
        ...call,
        signal,
        authorize: () => {
          signal.throwIfAborted();
          return call.authorize();
        },
      })) as Record<string, unknown>;
      if (name === "design_screenshot") {
        const { screenshot, review, ...rest } = result as {
          screenshot: { data: string; mimeType: string };
          review: string;
        };
        return {
          content: [
            { type: "text", text: JSON.stringify(rest) },
            { type: "image", data: screenshot.data, mimeType: screenshot.mimeType },
            { type: "text", text: review },
          ],
        };
      }
      const text =
        typeof result.text === "string" && Object.keys(result).length === 1
          ? result.text
          : JSON.stringify(result);
      return { content: [{ type: "text", text }] };
    } catch (error) {
      return {
        isError: true,
        content: [{ type: "text", text: error instanceof Error ? error.message : String(error) }],
      };
    }
  };
  return { directory, store, ops, invoke, callFor };
}
const textOf = (result: ToolResult) =>
  result.content.map((item) => ("text" in item ? item.text : "")).join("");
const jsonOf = (result: ToolResult) => {
  expect(result.isError, textOf(result)).not.toBe(true);
  return JSON.parse(textOf(result));
};
const frame = {
  id: "home",
  title: "Home",
  html: "<main><h1>Hello</h1></main><style>h1{color:green} h1:focus{color:red}</style>",
  width: 390,
  height: 844,
  expectedRevision: 0,
};
it("reads a null optional argument as omitted, and keeps the nulls that mean something", async () => {
  const { store, ops, callFor } = await setup();
  const call = (name: string, args: Record<string, unknown>) =>
    dispatch(ops, name, jsonDecoders.get(name)!(args) as never, {
      ...callFor(),
      signal: new AbortController().signal,
    });
  const seen: unknown[] = [];
  const list = store.list;
  store.list = (input) => {
    seen.push(input);
    return list(input);
  };
  const layout = store.layout;
  store.layout = (input, ...rest) => {
    seen.push(input);
    return layout(input, ...rest);
  };
  await store.create({ id: "work", title: "Work" });
  await store.putFrame({ workId: "work", pageId: "page-main", frame });

  await call("design_list", { search: null, limit: null, folderId: null });
  await call("design_update_layout", {
    workId: "work",
    pageId: "page-main",
    viewport: null,
    frames: [{ id: "home", x: 40, title: null, hidden: null }],
    order: null,
  });
  expect(seen).toStrictEqual([
    { folderId: null },
    { workId: "work", pageId: "page-main", frames: [{ id: "home", x: 40 }] },
  ]);
  expect((await store.get("work")).pages[0]!.frames[0]).toMatchObject({ x: 40, title: "Home" });

  // parentId null is the frame root; the optional beforeId beside it reads as omitted.
  const edited = (await call("design_edit_layers", {
    workId: "work",
    pageId: "page-main",
    verdict: null,
    edit: {
      frameId: "home",
      mutationId: "nulls",
      operations: [{ type: "insert_html", parentId: null, beforeId: null, html: "<p>Root</p>" }],
    },
  })) as { createdNodeIds: string[] };
  const page = (await store.get("work")).pages[0]!;
  expect(page.frames[0]!.layers.roots.at(-1)).toBe(edited.createdNodeIds[0]);
});

it("lists page dividers apart from pages, so an agent never takes one for a page", async () => {
  const { invoke } = await setup();
  const change = (operation: Record<string, unknown>) =>
    invoke("design_update_pages", { workId: "work", operation });
  jsonOf(await invoke("design_create_canvas", { id: "work", title: "Work" }));
  jsonOf(await change({ type: "create", id: "two", title: "Two" }));
  const divided = jsonOf(await change({ type: "add_divider", id: "split", beforeId: "two" }));
  expect(divided.pages.map((page: { id: string }) => page.id)).toEqual(["page-main", "two"]);
  expect(divided.pageListDividers).toEqual([{ id: "split", beforePageId: "two" }]);
  jsonOf(await change({ type: "set_icon", id: "two", icon: "slides" }));
  const read = jsonOf(await invoke("design_read_canvas", { workId: "work", pageId: "two" }));
  expect(read.pages[1]).toEqual({
    id: "two",
    title: "Two",
    views: 0,
    openComments: 0,
    icon: "slides",
  });
  expect(read.pages[0]).not.toHaveProperty("icon");
  // A divider has no canvas: reading or drawing on it fails like any unknown page.
  for (const [name, args] of [
    ["design_read_canvas", {}],
    ["design_put_frame", { frame }],
  ] as const) {
    const refused = await invoke(name, { workId: "work", pageId: "split", ...args });
    expect(refused.isError, name).toBe(true);
    expect(textOf(refused)).toContain("page not found");
  }
  expect((await change({ type: "set_icon", id: "two", icon: "not-an-icon" })).isError).toBe(true);
  expect(jsonOf(await change({ type: "delete_divider", id: "split" }))).not.toHaveProperty(
    "pageListDividers",
  );
});

it("summarizes the fonts, colours, radii and spacing a work already uses", async () => {
  const { invoke } = await setup();
  jsonOf(await invoke("design_create_canvas", { id: "work", title: "Work" }));
  const html =
    "<div style=\"display:flex;gap:24px;padding:24px 32px;font-family:'Fraunces',serif;color:#1E1B16\">" +
    '<p style="margin:0;font-size:15px;border-radius:2px;background:#2F5D50;color:#F3EEE4">Save</p>' +
    '<p style="margin:0;font-size:15px;border-radius:2px;color:#1E1B16">Cancel</p>' +
    '<svg viewBox="0 0 24 24" width="16" height="16"><path d="M5 12h14" style="stroke:#FF0000"/></svg></div>';
  jsonOf(
    await invoke("design_put_frame", {
      workId: "work",
      pageId: "page-main",
      frame: {
        ...frame,
        html,
        style: "display:flex;background:#F3EEE4;font-family:'Work Sans',sans-serif",
      },
    }),
  );
  const read = jsonOf(await invoke("design_read_canvas", { workId: "work", pageId: "page-main" }));
  expect(read.styleSummary).toEqual({
    fonts: ["Work Sans ×1", "Fraunces ×1"],
    colors: ["#f3eee4 (fill 1, text 1)", "#1e1b16 (text 2)", "#2f5d50 (fill 1)"],
    fontSizes: ["15px ×2"],
    radii: ["2px ×2"],
    spacing: ["24px ×2", "32px ×1"],
  });
});

it("creates a frame, records the turn, publishes an activity badge and reports dropped rules", async () => {
  const { store, invoke } = await setup();
  jsonOf(await invoke("design_create_canvas", { id: "work", title: "Work" }));
  expect(await store.resolveChat(threadId)).toMatchObject({ workId: "work", pageId: "page-main" });
  const events: CanvasStreamEvent[] = [];
  const unsubscribe = store.subscribe((event) => events.push(event));
  const put = jsonOf(
    await invoke("design_put_frame", { workId: "work", pageId: "page-main", frame }),
  );
  unsubscribe();
  expect(put).toMatchObject({ workId: "work", frameId: "home", revision: 1, x: 0, y: 0 });
  expect(put.dropped).toContainEqual(expect.stringContaining("h1:focus"));
  expect(events).toContainEqual(
    expect.objectContaining({ type: "activity", workId: "work", frameIds: ["home"], threadId }),
  );
  expect(await store.turnActivity(threadId)).toMatchObject([
    { turnId: "turn-1", createdFrameIds: ["home"] },
  ]);

  const layers = jsonOf(
    await invoke("design_read_layers", {
      workId: "work",
      pageId: "page-main",
      frameId: "home",
      format: "html",
    }),
  );
  expect(layers.html).toContain("data-matter-layer-id");
  expect(layers.html).toContain('style="color:green"');
  expect(layers.textLayers).toEqual([
    { id: expect.any(String), parentId: expect.any(String), text: "Hello" },
  ]);
});

it("edits without a revision, still honours a stale one and refuses writes after the turn ends", async () => {
  const { store, invoke, callFor } = await setup();
  await store.create({ id: "work", title: "Work" });
  await store.putFrame({ workId: "work", pageId: "page-main", frame });
  const text = (await store.get("work")).pages[0]!.frames[0]!.layers.nodes.find(
    (node) => node.type === "text",
  )!;
  const edit = {
    frameId: "home",
    mutationId: "agent-edit",
    operations: [{ type: "set_text", nodeId: text.id, text: "Changed" }],
  };
  const ended = callFor({
    authorize: () => Promise.reject(new Error("Turn ended.")),
  });
  const refused = await invoke(
    "design_edit_layers",
    { workId: "work", pageId: "page-main", edit },
    ended,
  );
  expect(refused.isError).toBe(true);
  expect(textOf(refused)).toContain("Turn ended.");
  expect(
    jsonOf(await invoke("design_edit_layers", { workId: "work", pageId: "page-main", edit })),
  ).toMatchObject({ revision: 2, createdNodeIds: [], dropped: [] });
  // The same mutation ID is a retry: same answer, no new revision.
  expect(
    jsonOf(await invoke("design_edit_layers", { workId: "work", pageId: "page-main", edit })),
  ).toMatchObject({ revision: 2 });
  const stale = await invoke("design_edit_layers", {
    workId: "work",
    pageId: "page-main",
    edit: { ...edit, mutationId: "stale", expectedRevision: 1 },
  });
  expect(stale.isError).toBe(true);
  expect(textOf(stale)).toContain("revision conflict");
});

it("lists, answers and resolves comments as the calling agent", async () => {
  const { store, invoke } = await setup();
  await store.create({ id: "work", title: "Work" });
  await store.putFrame({ workId: "work", pageId: "page-main", frame });
  await store.changeComments(
    {
      workId: "work",
      pageId: "page-main",
      operation: {
        type: "create",
        threadId: "t1",
        messageId: "m1",
        frameId: "home",
        layerId: null,
        x: 4,
        y: 8,
        text: "Bigger title",
      },
    },
    { kind: "user" },
  );
  const listed = jsonOf(
    await invoke("design_list_comments", { workId: "work", pageId: "page-main" }),
  );
  expect(listed.threads).toMatchObject([{ id: "t1", frameTitle: "Home", status: "open" }]);
  const reply = {
    workId: "work",
    pageId: "page-main",
    threadId: "t1",
    messageId: "m2",
    text: "Done",
    resolve: true,
  };
  expect(jsonOf(await invoke("design_reply_comment", reply))).toEqual({
    threadId: "t1",
    status: "resolved",
  });
  jsonOf(await invoke("design_reply_comment", reply));
  const thread = (await store.get("work")).pages[0]!.comments[0]!;
  expect(thread.messages.map((message) => message.author)).toEqual([
    { kind: "user" },
    { kind: "agent", threadId },
  ]);
  expect(
    jsonOf(await invoke("design_list_comments", { workId: "work", pageId: "page-main" })).threads,
  ).toEqual([]);
});

it("explains why a screenshot cannot be taken", async () => {
  const { store, invoke } = await setup();
  await store.create({ id: "work", title: "Work" });
  const empty = await invoke("design_screenshot", { workId: "work", pageId: "page-main" });
  expect(textOf(empty)).toContain("no frames yet");
  await store.putFrame({ workId: "work", pageId: "page-main", frame });
  const noWindow = await invoke("design_screenshot", {
    workId: "work",
    pageId: "page-main",
    frameId: "home",
  });
  expect(noWindow.isError).toBe(true);
  expect(textOf(noWindow)).toContain("open Matter window");
});

it("refuses a queued mutation after its request is cancelled even while the turn stays active", async () => {
  const { store, invoke } = await setup();
  await store.create({ id: "work", title: "Work" });
  let release!: () => void;
  let entered!: () => void;
  const waiting = new Promise<void>((resolve) => {
    entered = resolve;
  });
  const blocked = store.layout(
    { workId: "work", pageId: "page-main", viewport: { x: 1, y: 1, zoom: 1 } },
    () => {
      entered();
      return new Promise<void>((resolve) => {
        release = resolve;
      });
    },
  );
  await waiting;
  const abort = new AbortController();
  const request = invoke(
    "design_update_layout",
    { workId: "work", pageId: "page-main", viewport: { x: 99, y: 99, zoom: 2 } },
    undefined,
    abort.signal,
  );
  abort.abort();
  release();
  await blocked;
  expect((await request).isError).toBe(true);
  // A final queued operation is a barrier for the abandoned request's promise.
  await store.layout({ workId: "work", pageId: "page-main", frames: [] });
  expect((await store.get("work")).pages[0]!.viewport).toEqual({ x: 1, y: 1, zoom: 1 });
});

const page = { workId: "work", pageId: "page-main" };
/** The golden-sequence card: Card → title, body, Actions → Primary and Secondary buttons. */
const CARD_HTML =
  '<div data-name="Card" style="display:flex;flex-direction:column;gap:12px;padding:16px;border-radius:12px;background:#f4f4f5">' +
  "<h2>Pro plan</h2><p>Everything in Basic, plus unlimited projects.</p>" +
  '<div data-name="Actions" style="display:flex;gap:8px">' +
  '<button data-name="Primary" style="padding:8px 16px"><span>Upgrade</span></button>' +
  '<button data-name="Secondary"><span>Later</span></button>' +
  "</div></div>";

async function cardFrame(invoke: Awaited<ReturnType<typeof setup>>["invoke"]) {
  jsonOf(await invoke("design_create_canvas", { id: "work", title: "Work" }));
  jsonOf(
    await invoke("design_put_frame", {
      ...page,
      frame: {
        id: "card",
        title: "Card",
        html: "",
        style: "background:#ffffff;padding:16px",
        width: 390,
        height: 320,
        expectedRevision: 0,
      },
    }),
  );
  return jsonOf(
    await invoke("design_edit_layers", {
      ...page,
      edit: {
        frameId: "card",
        mutationId: "card-html",
        operations: [{ type: "insert_html", parentId: null, html: CARD_HTML }],
      },
    }),
  );
}

it("passes the golden sequence: frame, card, tree, restyle without a revision, same tree", async () => {
  const { store, invoke } = await setup();
  const inserted = await cardFrame(invoke);
  expect(inserted).toMatchObject({ frameId: "card", revision: 2 });
  // 8 elements and 4 text layers (the labels).
  expect(inserted.createdNodeIds).toHaveLength(12);
  let primary = "";
  const measured = openWindow(store, (event) =>
    event.measure
      ? {
          layers: event.measure.layerIds.map((id) => ({
            id,
            x: 0,
            y: 0,
            width: id === primary ? 93 : 120,
            height: id === primary ? 40 : 24,
          })),
        }
      : { png: pngBase64(4, 4), width: 4, height: 4 },
  );

  const before = textOf(await invoke("design_read_layers", { ...page, frameId: "card" }));
  const tree = parseTree(before);
  expect(tree.map((node) => node.tag)).toEqual([
    "div",
    "h2",
    "text",
    "p",
    "text",
    "div",
    "button",
    "span",
    "text",
    "button",
    "span",
    "text",
  ]);
  expect(measured).toHaveLength(1);
  expect(measured[0]!.measure!.layerIds).toHaveLength(8);

  const found = jsonOf(await invoke("design_find_layers", { ...page, name: "Primary" }));
  expect(found).toMatchObject({ total: 1, matches: [{ frameId: "card", tag: "button" }] });
  primary = found.matches[0].layerId;

  // Two writes so far: the next one waits for a review.
  await invoke("design_screenshot", { ...page, frameId: "card" });
  // Atomic: an unknown layer refuses the batch and the error names it.
  const refused = await invoke("design_edit_layers", {
    ...page,
    edit: {
      frameId: "card",
      mutationId: "with-unknown",
      operations: [
        { type: "set_styles", nodeId: primary, styles: { "background-color": "#174039" } },
        { type: "set_styles", nodeId: "unknown", styles: { color: "red" } },
      ],
    },
  });
  expect(refused.isError).toBe(true);
  expect(textOf(refused)).toContain("operations[1] (set_styles on layer unknown) was refused");
  expect((await store.get("work")).pages[0]!.frames[0]!.revision).toBe(2);

  const events = record(store);
  const restyled = jsonOf(
    await invoke("design_edit_layers", {
      ...page,
      edit: {
        frameId: "card",
        mutationId: "restyle-primary",
        operations: [
          {
            type: "set_styles",
            nodeId: primary,
            styles: {
              "background-color": "#174039",
              "border-radius": "8px",
              cursor: "pointer",
              "background-image": "url(https://example.com/pattern.png)",
            },
          },
        ],
      },
    }),
  );
  expect(restyled).toMatchObject({ frameId: "card", revision: 3, createdNodeIds: [] });
  expect(restyled.dropped).toEqual([
    `Dropped background-image on layer ${primary} (operations[0]): background-image loads an external resource; import it with design_import_asset`,
  ]);
  const stored = (await store.get("work")).pages[0]!.frames[0]!.layers.nodes.find(
    (node) => node.id === primary,
  );
  expect(stored).toMatchObject({
    attributes: {
      style: "padding:8px 16px;background-color:#174039;border-radius:8px;cursor:pointer",
    },
  });
  // The event names the frame and carries the delta clients patch in place.
  expect(events.changed()).toEqual([
    expect.objectContaining({
      scope: "work",
      workId: "work",
      pageId: "page-main",
      frameId: "card",
      revision: 3,
      mutationId: "restyle-primary",
      delta: expect.objectContaining({
        operations: [
          {
            type: "set_attributes",
            nodeId: primary,
            attributes: {
              style: "padding:8px 16px;background-color:#174039;border-radius:8px;cursor:pointer",
            },
          },
        ],
      }),
    }),
  ]);
  expect(events.activity()).toContainEqual(
    expect.objectContaining({ kind: "edit", frameIds: ["card"], layerIds: { card: [primary] } }),
  );

  const after = textOf(await invoke("design_read_layers", { ...page, frameId: "card" }));
  expect(parseTree(after).map(({ id, tag, parent }) => ({ id, tag, parent }))).toEqual(
    tree.map(({ id, tag, parent }) => ({ id, tag, parent })),
  );
  expect(after).toContain(`button "Primary" ${primary} 93×40`);
});

it("reads a compact tree by subtree and depth, with ? sizes when no window is open", async () => {
  const { store, invoke } = await setup();
  await cardFrame(invoke);
  const full = textOf(await invoke("design_read_layers", { ...page, frameId: "card" }));
  expect(full.split("\n").slice(0, 3)).toEqual([
    'Frame card "Card" 390×320, revision 2, 12 layers, depth 6.',
    "Sizes show ? because no open Matter window measured this frame.",
    "Frame style: background:#ffffff;padding:16px",
  ]);
  const card = parseTree(full)[0]!;
  expect(full).toContain(`div "Card" ${card.id} ?`);
  expect(full).toMatch(/ {2}h2 \S+ \? text \S+ "Pro plan"/);

  const shallow = textOf(
    await invoke("design_read_layers", { ...page, frameId: "card", depth: 1 }),
  );
  expect(parseTree(shallow)).toHaveLength(1);
  expect(shallow).toContain(`div "Card" ${card.id} ? +3 children`);

  const actions = parseTree(full).find((node) => node.tag === "div" && node.parent === card.id)!;
  const subtree = textOf(
    await invoke("design_read_layers", { ...page, frameId: "card", layerId: actions.id }),
  );
  expect(subtree.split("\n")[0]).toBe(
    `Layer ${actions.id} (parent ${card.id}) in frame card "Card" 390×320, revision 2, 12 layers, depth 6.`,
  );
  expect(parseTree(subtree).map((node) => node.tag)).toEqual([
    "div",
    "button",
    "span",
    "text",
    "button",
    "span",
    "text",
  ]);
  const html = jsonOf(
    await invoke("design_read_layers", {
      ...page,
      frameId: "card",
      layerId: actions.id,
      format: "html",
    }),
  );
  expect(html).toMatchObject({ layerId: actions.id, parentId: card.id, revision: 2 });
  expect(html.html).toMatch(/^<div data-name="Actions"/);
  expect(html.html).not.toContain("Pro plan");
  expect(html.textLayers.map((layer: { text: string }) => layer.text)).toEqual([
    "Upgrade",
    "Later",
  ]);
  const missing = await invoke("design_read_layers", {
    ...page,
    frameId: "card",
    layerId: "missing",
  });
  expect(textOf(missing)).toContain("Layer not found: missing");

  // A window that cannot measure (an older one answers with an image) still leaves ?.
  openWindow(store, () => ({ png: pngBase64(4, 4), width: 4, height: 4 }));
  expect(textOf(await invoke("design_read_layers", { ...page, frameId: "card" }))).toContain(
    `div "Card" ${card.id} ?`,
  );
});

it("finds layers by text, name and tag, bounded and in document order", async () => {
  const { invoke } = await setup();
  await cardFrame(invoke);
  const find = async (args: Record<string, unknown>) =>
    jsonOf(await invoke("design_find_layers", { ...page, ...args }));
  const buttons = await find({ tag: "button" });
  expect(buttons.matches.map((match: { name: string }) => match.name)).toEqual([
    "Primary",
    "Secondary",
  ]);
  expect(buttons.matches[0]).toMatchObject({ path: 'div "Card" > div "Actions"' });
  expect(await find({ text: "upgrade" })).toMatchObject({
    total: 1,
    matches: [{ tag: "span", text: "Upgrade", textLayerId: expect.any(String) }],
  });
  expect((await find({ text: "Every*" })).matches).toMatchObject([{ tag: "p" }]);
  expect((await find({ text: "EVERY**plus*projects." })).matches).toMatchObject([{ tag: "p" }]);
  expect((await find({ text: "Every*in Basic*Basic*projects." })).total).toBe(0);
  expect((await find({ name: "Primar*ary" })).total).toBe(0);
  expect((await find({ text: "plus*" })).total).toBe(0);
  expect(await find({ tag: "span", limit: 1 })).toMatchObject({ total: 2, truncated: true });
  expect((await find({ tag: "span", text: "Later" })).matches).toHaveLength(1);
  const actions = (await find({ name: "Actions" })).matches[0].layerId;
  expect((await find({ frameId: "card", layerId: actions, tag: "div" })).total).toBe(1);
  expect(textOf(await invoke("design_find_layers", { ...page }))).toContain(
    "at least one of text, name, tag or value",
  );
  expect(
    textOf(await invoke("design_find_layers", { ...page, layerId: actions, tag: "div" })),
  ).toContain("needs the frameId");
});

it("duplicates a layer with an ID map and replaces another in its slot", async () => {
  const { store, invoke } = await setup();
  await cardFrame(invoke);
  const frameNow = async () => (await store.get("work")).pages[0]!.frames[0]!;
  const before = await frameNow();
  const named = (name: string) =>
    before.layers.nodes.find(
      (node) => node.type === "element" && node.attributes["data-name"] === name,
    )!;
  const result = jsonOf(
    await invoke("design_edit_layers", {
      ...page,
      edit: {
        frameId: "card",
        mutationId: "dup-and-replace",
        operations: [
          { type: "duplicate", nodeId: named("Primary").id },
          {
            type: "replace_html",
            nodeId: named("Secondary").id,
            html: '<a data-name="Link">Maybe later</a>',
          },
        ],
      },
    }),
  );
  const [copy] = result.duplicates;
  expect(copy.sourceId).toBe(named("Primary").id);
  expect(Object.keys(copy.idMap)).toHaveLength(3);
  expect(copy.idMap[named("Primary").id]).toBe(copy.newId);
  const after = await frameNow();
  const actions = after.layers.nodes.find((node) => node.id === named("Actions").id)!;
  expect(actions.type === "element" && actions.children).toEqual([
    named("Primary").id,
    copy.newId,
    expect.not.stringMatching(named("Secondary").id),
  ]);
  expect(after.layers.nodes.some((node) => node.id === named("Secondary").id)).toBe(false);
  expect(result.createdNodeIds).toHaveLength(5);
});

it("publishes read and write activity with layer IDs and clears it when the turn ends", async () => {
  const { store, invoke } = await setup();
  await cardFrame(invoke);
  const events = record(store);
  const card = (await store.get("work")).pages[0]!.frames[0]!;
  const actions = card.layers.nodes.find(
    (node) => node.type === "element" && node.attributes["data-name"] === "Actions",
  )!;
  const label = card.layers.nodes.find((node) => node.type === "text" && node.text === "Later")!;
  const title = card.layers.nodes.find((node) => node.type === "element" && node.tag === "h2")!;
  await invoke("design_read_layers", { ...page, frameId: "card", layerId: actions.id });
  await invoke("design_find_layers", { ...page, tag: "button" });
  await invoke("design_read_layers", { ...page, frameId: "card", layerId: label.id });
  const reads = events.activity();
  expect(reads.map((event) => event.kind)).toEqual(["read", "read", "read"]);
  expect(reads[0]).toMatchObject({ frameIds: ["card"], layerIds: { card: [actions.id] } });
  expect(reads[1]!.layerIds!.card).toHaveLength(2);
  // A text layer has no box: its element is named instead.
  expect(reads[2]!.layerIds!.card).not.toContain(label.id);
  events.clear();

  const edited = jsonOf(
    await invoke("design_edit_layers", {
      ...page,
      edit: {
        frameId: "card",
        mutationId: "mixed",
        operations: [
          { type: "insert_html", parentId: card.layers.roots[0]!, html: "<button>New</button>" },
          { type: "set_text", nodeId: label.id, text: "Not now" },
          { type: "delete", nodeId: title.id },
        ],
      },
    }),
  );
  expect(edited.revision).toBe(3);
  const labelSpan = card.layers.nodes.find(
    (node) => node.type === "element" && node.children.includes(label.id),
  )!;
  expect(events.activity().map((event) => [event.kind, event.layerIds?.card ?? []])).toEqual([
    ["write", [edited.createdNodeIds[0]]],
    ["edit", [labelSpan.id]],
    ["delete", [title.id]],
  ]);
  events.clear();

  expect(store.endAgentActivity(threadId)).toBe(1);
  expect(events.activity()).toEqual([
    expect.objectContaining({
      workId: "work",
      pageId: "page-main",
      frameIds: [],
      threadId,
      ended: true,
    }),
  ]);
  expect(store.endAgentActivity(threadId)).toBe(0);
});

it("screenshots one layer at a chosen scale through the open window", async () => {
  const { store, invoke } = await setup();
  await cardFrame(invoke);
  const requests = openWindow(store, () => ({ jpeg: jpegBase64(186, 80), width: 1, height: 1 }));
  const found = jsonOf(await invoke("design_find_layers", { ...page, name: "Primary" }));
  const primary = found.matches[0].layerId;
  const shot = await invoke("design_screenshot", {
    ...page,
    frameId: "card",
    layerId: primary,
    scale: 2,
  });
  expect(JSON.parse(textOf({ content: [shot.content[0]!] }))).toEqual({
    frameId: "card",
    layerId: primary,
  });
  expect(shot.content[1]).toMatchObject({ type: "image", mimeType: "image/jpeg" });
  expect(shot.content.some((item) => item.type === "image")).toBe(true);
  // The result ends with the review duty, after the image.
  expect(shot.content.at(-1)).toEqual({ type: "text", text: CANVAS_SCREENSHOT_REVIEW });
  expect(CANVAS_SCREENSHOT_REVIEW).toContain('"Verdict: <what passes>; fixing <what fails>"');
  expect(CANVAS_SCREENSHOT_REVIEW).toContain("before your next write");
  expect(requests.at(-1)).toMatchObject({
    frameId: "card",
    layerId: primary,
    scale: 2,
    maxSide: 1600,
    format: "jpeg",
  });
  expect(textOf(await invoke("design_screenshot", { ...page, layerId: primary }))).toContain(
    "needs the frameId",
  );
  const label = found.matches[0].path;
  expect(label).toBe('div "Card" > div "Actions"');
  const text = (await store.get("work")).pages[0]!.frames[0]!.layers.nodes.find(
    (node) => node.type === "text",
  )!;
  expect(
    textOf(await invoke("design_screenshot", { ...page, frameId: "card", layerId: text.id })),
  ).toContain("element layer");
});

it("reads the chat's selection as IDs and tags, only on a canvas linked to the chat", async () => {
  const { store, invoke } = await setup();
  await cardFrame(invoke);
  const frame = (await store.get("work")).pages[0]!.frames[0]!;
  const button = frame.layers.nodes.find(
    (node) => node.type === "element" && node.tag === "button",
  )!;
  const text = frame.layers.nodes.find((node) => node.type === "text")!;
  const read = async () =>
    jsonOf(await invoke("design_read_selection", {})) as { selection: unknown };
  expect((await read()).selection).toBeNull();
  setCanvasChatSelection({
    threadId,
    ...page,
    items: [
      { frameId: "card", layerId: null },
      { frameId: "card", layerId: button.id },
      { frameId: "card", layerId: text.id },
      { frameId: "gone", layerId: null },
    ],
  });
  const selected = await read();
  expect(selected.selection).toEqual({
    ...page,
    items: [
      { kind: "frame", frameId: "card" },
      { kind: "layer", frameId: "card", layerId: button.id, tag: "button" },
    ],
  });
  expect(JSON.stringify(selected)).not.toMatch(/Upgrade|Primary|Pro plan/);

  // A layer picked in a breakpoint view carries that width; an unknown width is dropped.
  await invoke("design_update_layout", {
    ...page,
    frames: [{ id: "card", breakpoints: [{ name: "Narrow", width: 200 }] }],
  });
  setCanvasChatSelection({
    threadId,
    ...page,
    items: [
      { frameId: "card", layerId: button.id, breakpoint: 200 },
      { frameId: "card", layerId: null, breakpoint: 150 },
    ],
  });
  expect((await read()).selection).toEqual({
    ...page,
    items: [
      { kind: "layer", frameId: "card", layerId: button.id, tag: "button", breakpoint: 200 },
      { kind: "frame", frameId: "card" },
    ],
  });

  // A canvas the chat is not linked to stays out of reach, whatever the window shows.
  await store.create({ id: "other", title: "Other" });
  setCanvasChatSelection({
    threadId,
    workId: "other",
    pageId: "page-main",
    items: [{ frameId: "card", layerId: null }],
  });
  expect(await read()).toMatchObject({
    selection: null,
    reason: expect.stringContaining("not linked"),
  });
  setCanvasChatSelection({ threadId, ...page, items: [] });
  expect((await read()).selection).toBeNull();
});

it("returns a frame or a layer as React code and reads computed styles from the window", async () => {
  const { store, invoke } = await setup();
  await cardFrame(invoke);
  const frame = (await store.get("work")).pages[0]!.frames[0]!;
  const primary = frame.layers.nodes.find(
    (node) => node.type === "element" && node.attributes["data-name"] === "Primary",
  )!;
  const inline = textOf(
    await invoke("design_read_code", { ...page, frameId: "card", layerId: primary.id }),
  );
  expect(inline).toContain("From Matter Design: Work / Primary");
  expect(inline).toContain("export default function () {");
  expect(inline).toContain("padding: '8px 16px'");
  const tailwind = textOf(
    await invoke("design_read_code", { ...page, frameId: "card", format: "tailwind" }),
  );
  expect(tailwind).toContain("className=");
  expect(tailwind).toContain("px-[16px]");

  const text = frame.layers.nodes.find((node) => node.type === "text")!;
  expect(
    textOf(await invoke("design_read_styles", { ...page, frameId: "card", layerIds: [text.id] })),
  ).toContain("text layer");
  expect(
    textOf(
      await invoke("design_read_styles", {
        ...page,
        frameId: "card",
        layerIds: [primary.id],
      }),
    ),
  ).toContain("open Matter window");
  const requests = openWindow(store, (event) => ({
    layers: event.measure!.layerIds.map((id) => ({
      id,
      x: 16,
      y: 120,
      width: 93,
      height: 40,
      styles: { "background-color": "rgb(23, 64, 57)" },
    })),
  }));
  expect(
    jsonOf(
      await invoke("design_read_styles", {
        ...page,
        frameId: "card",
        layerIds: [primary.id],
      }),
    ).layers,
  ).toEqual([
    {
      id: primary.id,
      x: 16,
      y: 120,
      width: 93,
      height: 40,
      styles: { "background-color": "rgb(23, 64, 57)" },
    },
  ]);
  expect(requests.at(-1)!.measure).toEqual({ layerIds: [primary.id], styles: true });
});
it("imports the guide's own markup through the agent path with nothing dropped", async () => {
  const { store, invoke } = await setup();
  jsonOf(await invoke("design_create_canvas", { id: "work", title: "Work" }));
  jsonOf(
    await invoke("design_put_frame", {
      ...page,
      frame: {
        id: "phone",
        title: "Home - Mobile",
        html: "",
        style: "display:flex;flex-direction:column;background:#FFFFFF;color:#141414",
        width: 390,
        height: 844,
        expectedRevision: 0,
      },
    }),
  );
  const write = async (mutationId: string, html: string) =>
    jsonOf(
      await invoke("design_edit_layers", {
        ...page,
        edit: {
          frameId: "phone",
          mutationId,
          operations: [{ type: "insert_html", parentId: null, html }],
        },
      }),
    );
  for (const [mutationId, html] of [
    ["status-bar", CANVAS_MOBILE_STATUS_BAR],
    ["row", CANVAS_GUIDE_ROW_EXAMPLE],
    ["span", CANVAS_GUIDE_SPAN_EXAMPLE],
  ] as const)
    expect((await write(mutationId, html)).dropped, mutationId).toEqual([]);
  // Each example is quoted in the guide exactly as tested here.
  expect(MATTER_DESIGN_GUIDE).toContain(CANVAS_GUIDE_ROW_EXAMPLE);
  expect(MATTER_DESIGN_GUIDE).toContain(CANVAS_GUIDE_SPAN_EXAMPLE);

  const frame = (await store.get("work")).pages[0]!.frames[0]!;
  const nodes = frame.layers.nodes;
  const named = (name: string) =>
    nodes.find((node) => node.type === "element" && node.attributes["data-name"] === name)!;
  // The status bar comes back as written: first root, three icons, every attribute kept.
  expect(frame.layers.roots[0]).toBe(named("Status bar").id);
  expect(frame.layers.roots).toHaveLength(3);
  for (const icon of ["Signal", "Wi-Fi", "Battery"])
    expect(named(icon)).toMatchObject({ tag: "svg" });
  expect(nodes.some((node) => node.type === "text" && !node.text.trim())).toBe(false);
  const html = jsonOf(
    await invoke("design_read_layers", {
      ...page,
      frameId: "phone",
      layerId: named("Status bar").id,
      format: "html",
    }),
  ).html as string;
  // Serialized with explicit end tags; otherwise every tag, attribute and value as written.
  expect(html.replace(/ data-matter-layer-id="[^"]*"/g, "")).toBe(
    CANVAS_MOBILE_STATUS_BAR.replace(/<(\w+)([^<>]*)\/>/g, "<$1$2></$1>"),
  );
  // The row keeps its fixed lanes; the span stays one rich text block.
  expect(named("File row")).toMatchObject({ tag: "div" });
  const tree = textOf(await invoke("design_read_layers", { ...page, frameId: "phone" }));
  expect(tree).toContain('rich text "Ship twice as fast today" (1 styled span)');
  expect(tree).toContain('svg "Wi-Fi"');
});

it("accepts inline SVG icons through the tools: insert, read, find, code and activity", async () => {
  const { store, invoke } = await setup();
  await cardFrame(invoke);
  const events = record(store);
  const icon =
    '<svg data-name="Star" viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round">' +
    '<defs><linearGradient id="g"><stop offset="0" stop-color="#ff0"/></linearGradient></defs>' +
    '<path d="M12 2l3 7h7l-6 4 2 7-6-4-6 4 2-7-6-4h7z" fill="url(#g)" onclick="steal()"/>' +
    "<script>steal()</script></svg>";
  const inserted = jsonOf(
    await invoke("design_edit_layers", {
      ...page,
      edit: {
        frameId: "card",
        mutationId: "icon",
        operations: [{ type: "insert_html", parentId: null, html: icon }],
      },
    }),
  );
  expect(inserted.dropped).toEqual([
    "Dropped onclick on <path> in an SVG: event handlers never run on the canvas",
    "Dropped <script> in an SVG: scripts never run on the canvas",
  ]);
  const frame = (await store.get("work")).pages[0]!.frames[0]!;
  const svg = frame.layers.nodes.find((node) => node.type === "element" && node.tag === "svg")!;
  const path = frame.layers.nodes.find((node) => node.type === "element" && node.tag === "path")!;
  expect(inserted.createdNodeIds[0]).toBe(svg.id);
  // Activity names the SVG, the one layer the user sees, not its shapes.
  expect(events.activity().map((event) => [event.kind, event.layerIds?.card])).toEqual([
    ["write", [svg.id]],
  ]);

  // The tree shows the SVG as one line; read by its ID, it lists its inside.
  const tree = textOf(await invoke("design_read_layers", { ...page, frameId: "card" }));
  const line = tree.split("\n").find((item) => item.includes(svg.id))!;
  expect(line).toContain('svg "Star"');
  expect(line).toContain('inline SVG viewBox "0 0 24 24", 4 layers inside');
  expect(tree).not.toContain(path.id);
  const inside = textOf(
    await invoke("design_read_layers", { ...page, frameId: "card", layerId: svg.id }),
  );
  expect(inside).toContain(`path ${path.id}`);
  expect(inside).toContain("linearGradient");
  const html = jsonOf(
    await invoke("design_read_layers", {
      ...page,
      frameId: "card",
      layerId: svg.id,
      format: "html",
    }),
  ).html as string;
  expect(html).toContain('viewBox="0 0 24 24"');
  expect(html).toContain('fill="url(#g)"');
  expect(html).not.toContain("steal");

  // Find matches the SVG, never a shape inside it on its own.
  const found = jsonOf(await invoke("design_find_layers", { ...page, tag: "svg" }));
  expect(found.matches.map((match: { layerId: string }) => match.layerId)).toEqual([svg.id]);
  expect(jsonOf(await invoke("design_find_layers", { ...page, tag: "path" })).total).toBe(0);

  // Code export: React's SVG names, IDs scoped to this SVG.
  const code = textOf(
    await invoke("design_read_code", { ...page, frameId: "card", layerId: svg.id }),
  );
  expect(code).toContain('viewBox="0 0 24 24"');
  expect(code).toContain('strokeWidth="2"');
  expect(code).toContain('strokeLinecap="round"');
  expect(code).toContain('stopColor="#ff0"');
  const scoped = /<linearGradient id="(s[a-z0-9]+-g)"/.exec(code)?.[1];
  expect(scoped).toBeDefined();
  expect(code).toContain(`fill="url(#${scoped})"`);
  expect(code).not.toContain("stroke-width");

  // Editing a shape by its layer ID: SVG attributes are checked; the activity names the SVG.
  events.clear();
  const recolor = (fill: string, mutationId: string) =>
    invoke("design_edit_layers", {
      ...page,
      edit: {
        frameId: "card",
        mutationId,
        operations: [{ type: "set_attributes", nodeId: path.id, attributes: { fill } }],
      },
    });
  jsonOf(await recolor("currentColor", "recolor"));
  expect(events.activity().map((event) => [event.kind, event.layerIds?.card])).toEqual([
    ["edit", [svg.id]],
  ]);
  const refused = await recolor("url(https://tracker.example/#g)", "recolor-external");
  expect(refused.isError).toBe(true);
  expect(textOf(refused)).toMatch(
    /operations\[0\] \(set_attributes on layer .*\) was refused: Unsupported SVG attribute fill/,
  );
});

it("stores a shader layer through the tools and reports what it dropped", async () => {
  const { store, invoke } = await setup();
  await cardFrame(invoke);
  const shader =
    '<matter-shader data-name="Glow" type="mesh-gradient" speed="0.3" ' +
    `params='{"colors":["#FF5500","hsl(220, 80%, 20%)"],"distortion":4,"glow":1}' ` +
    'onload="steal()" style="width:100%;height:160px;border-radius:12px"></matter-shader>';
  const inserted = jsonOf(
    await invoke("design_edit_layers", {
      ...page,
      edit: {
        frameId: "card",
        mutationId: "shader",
        operations: [{ type: "insert_html", parentId: null, html: shader }],
      },
    }),
  );
  expect(inserted.dropped).toEqual([
    "Dropped event handlers (scripts never run on the canvas): onload on <matter-shader>",
    "Dropped shader param glow: Mesh gradient has no such param",
    "Clamped shader param distortion to 1 (0 to 1)",
  ]);
  const frame = (await store.get("work")).pages[0]!.frames[0]!;
  const layer = frame.layers.nodes.find(
    (node) => node.type === "element" && node.tag === "matter-shader",
  )!;
  expect(inserted.createdNodeIds).toEqual([layer.id]);
  expect(layer).toMatchObject({
    children: [],
    attributes: {
      "data-name": "Glow",
      type: "mesh-gradient",
      speed: "0.3",
      params: '{"colors":["#ff5500","#0a255c"],"distortion":1}',
      style: "width:100%;height:160px;border-radius:12px",
    },
  });
  expect(JSON.stringify(frame.layers)).not.toContain("steal");

  // The tree names the shader; a colour search finds its params; the code is the component.
  const tree = textOf(await invoke("design_read_layers", { ...page, frameId: "card" }));
  expect(tree.split("\n").find((line) => line.includes(layer.id))).toContain(
    'matter-shader "Glow"',
  );
  expect(tree).toContain(`${layer.id} ? shader "mesh-gradient"`);
  const found = jsonOf(await invoke("design_find_layers", { ...page, value: "#FF5500" }));
  expect(found.matches).toMatchObject([{ layerId: layer.id, style: { property: "params" } }]);
  const code = textOf(
    await invoke("design_read_code", { ...page, frameId: "card", layerId: layer.id }),
  );
  expect(code).toContain('import { MeshGradient } from "@paper-design/shaders-react";');
  expect(code).toContain(
    "<MeshGradient colors={['#ff5500', '#0a255c']} distortion={1} speed={0.3} style={{",
  );
  const read = jsonOf(await invoke("design_read_canvas", page));
  expect(read.styleSummary.colors).toEqual(
    expect.arrayContaining(["#ff5500 (shader 1)", "#0a255c (shader 1)"]),
  );
});

it("writes, reads, finds, exports and retexts styled spans as one text block", async () => {
  const { store, invoke } = await setup();
  await cardFrame(invoke);
  const events = record(store);
  const inserted = jsonOf(
    await invoke("design_edit_layers", {
      ...page,
      edit: {
        frameId: "card",
        mutationId: "rich",
        operations: [
          {
            type: "insert_html",
            parentId: null,
            html: '<p data-name="Pitch">Ship <span style="font-weight:700;color:#2f6f4e;background-image:url(https://tracker.example/x.png)">twice as fast</span> today</p>',
          },
        ],
      },
    }),
  );
  // The span is stored as an ordinary inline layer, through the same sanitizer as any style.
  expect(inserted.dropped).toContainEqual(expect.stringContaining("background-image"));
  const frame = (await store.get("work")).pages[0]!.frames[0]!;
  const nodes = new Map(frame.layers.nodes.map((node) => [node.id, node]));
  const block = nodes.get(inserted.createdNodeIds[0])!;
  expect(block).toMatchObject({ type: "element", tag: "p" });
  const span = (block.type === "element" ? block.children : [])
    .map((id) => nodes.get(id)!)
    .find((node) => node.type === "element")!;
  expect(span).toMatchObject({ attributes: { style: "font-weight:700;color:#2f6f4e" } });
  const spanText = span.type === "element" ? span.children[0]! : "";
  // Activity names the block, the one layer the user sees.
  expect(events.activity().map((event) => [event.kind, event.layerIds?.card])).toEqual([
    ["write", [block.id]],
  ]);

  // The tree shows one line with all of the text; read by its ID, it lists the span.
  const tree = textOf(await invoke("design_read_layers", { ...page, frameId: "card" }));
  const line = tree.split("\n").find((item) => item.includes(block.id))!;
  expect(line).toContain('rich text "Ship twice as fast today" (1 styled span)');
  expect(tree).not.toContain(span.id);
  const inside = textOf(
    await invoke("design_read_layers", { ...page, frameId: "card", layerId: block.id }),
  );
  expect(inside).toContain(`span ${span.id} ? text ${spanText} "twice as fast"`);
  const html = jsonOf(
    await invoke("design_read_layers", {
      ...page,
      frameId: "card",
      layerId: block.id,
      format: "html",
    }),
  ).html as string;
  expect(html).toContain('<span style="font-weight:700;color:#2f6f4e"');
  // Find matches the block by any of its text, never the span on its own.
  const found = jsonOf(await invoke("design_find_layers", { ...page, text: "twice" }));
  expect(found.matches).toEqual([
    expect.objectContaining({ layerId: block.id, textLayerId: block.id, styledSpans: 1 }),
  ]);
  expect(
    jsonOf(await invoke("design_find_layers", { ...page, tag: "span" })).matches,
  ).not.toContainEqual(expect.objectContaining({ layerId: span.id }));
  // Code export emits the span inside the sentence, on one line.
  const code = textOf(
    await invoke("design_read_code", { ...page, frameId: "card", layerId: block.id }),
  );
  expect(code).toContain(
    "Ship <span style={{ boxSizing: 'border-box', color: '#2f6f4e', fontWeight: 700 }}>twice as fast</span> today",
  );

  // Editing one range's text keeps the block and its span; the activity names the block.
  events.clear();
  jsonOf(
    await invoke("design_edit_layers", {
      ...page,
      edit: {
        frameId: "card",
        mutationId: "range-text",
        operations: [{ type: "set_text", nodeId: spanText, text: "3x as fast" }],
      },
    }),
  );
  expect(events.activity().map((event) => [event.kind, event.layerIds?.card])).toEqual([
    ["edit", [block.id]],
  ]);
  // set_text on the block makes all of it plain text, and says so.
  const plain = jsonOf(
    await invoke("design_edit_layers", {
      ...page,
      edit: {
        frameId: "card",
        mutationId: "block-text",
        operations: [{ type: "set_text", nodeId: block.id, text: "Ship today" }],
      },
    }),
  );
  expect(plain.dropped).toEqual([
    `set_text on text block ${block.id} (operations[0]) removed 1 styled span; the block is plain text now`,
  ]);
  const after = (await store.get("work")).pages[0]!.frames[0]!.layers.nodes;
  const retexted = after.find((node) => node.id === block.id);
  expect(retexted?.type === "element" ? retexted.children : null).toHaveLength(1);
  expect(after.some((node) => node.id === span.id)).toBe(false);
  // An element that holds other layers (the card) is not a text block.
  const card = frame.layers.roots[0]!;
  expect(card).not.toBe(block.id);
  const refused = await invoke("design_edit_layers", {
    ...page,
    edit: {
      frameId: "card",
      mutationId: "not-text",
      operations: [{ type: "set_text", nodeId: card, text: "x" }],
    },
  });
  expect(refused.isError).toBe(true);
  expect(textOf(refused)).toContain("set_text requires a text-layer ID, or the ID of an element");
});

// Elements as counted for the rule: inline SVG shapes are part of their SVG.
const elements = (html: string) =>
  (html.replace(/<svg[\s\S]*?<\/svg>/g, "<svg>").match(/<[a-z][a-z0-9-]*/g) ?? []).length;

it("keeps the guide's own examples within one visual group", () => {
  for (const example of [CANVAS_GUIDE_ROW_EXAMPLE, CANVAS_GUIDE_SPAN_EXAMPLE]) {
    expect(elements(example)).toBeLessThanOrEqual(GROUP_MAX_ELEMENTS);
    expect(example.length).toBeLessThanOrEqual(GROUP_MAX_CHARS);
  }
});

it("keeps text-wrap balance and pretty through the import and style edits", async () => {
  const { store, invoke } = await setup();
  await cardFrame(invoke);
  const inserted = jsonOf(
    await invoke("design_edit_layers", {
      ...page,
      edit: {
        frameId: "card",
        mutationId: "wrap",
        operations: [
          {
            type: "insert_html",
            parentId: null,
            html: '<h2 style="margin:0;text-wrap:balance">Tuned bikes, fixed the same week</h2><p style="margin:0;text-wrap:pretty">Bring it in by noon.</p>',
          },
        ],
      },
    }),
  );
  expect(inserted.dropped).toEqual([]);
  // Created in document order: h2, its text, p, its text.
  const [heading, , paragraph] = inserted.createdNodeIds as string[];
  const styles = async () =>
    new Map(
      (await store.get("work")).pages[0]!.frames[0]!.layers.nodes.flatMap((node) =>
        node.type === "element" ? [[node.id, node.attributes.style]] : [],
      ),
    );
  expect((await styles()).get(heading!)).toBe("margin:0;text-wrap:balance");
  expect((await styles()).get(paragraph!)).toBe("margin:0;text-wrap:pretty");
  const restyled = jsonOf(
    await invoke("design_edit_layers", {
      ...page,
      edit: {
        frameId: "card",
        mutationId: "wrap-style",
        operations: [{ type: "set_styles", nodeId: heading, styles: { "text-wrap": "pretty" } }],
      },
    }),
  );
  expect(restyled.dropped).toEqual([]);
  expect((await styles()).get(heading!)).toBe("margin:0;text-wrap:pretty");
});

it("refuses two HTML writes in one batch and asks for a review every few writes", async () => {
  const { store, invoke } = await setup();
  jsonOf(await invoke("design_create_canvas", { id: "work", title: "Work" }));
  jsonOf(await invoke("design_put_frame", { ...page, frame: { ...frame, html: "" } }));
  const insert = { type: "insert_html", parentId: null, html: "<p>Row</p>" };
  const edit = (mutationId: string, operations: unknown[]) =>
    invoke("design_edit_layers", { ...page, edit: { frameId: "home", mutationId, operations } });
  const before = JSON.stringify(await store.get("work"));
  const refused = await edit("two", [insert, insert]);
  expect(refused.isError).toBe(true);
  expect(textOf(refused)).toContain("one visual group per call");
  expect(JSON.stringify(await store.get("work"))).toBe(before);
  // Calls count, refused ones too: with a window open, the fourth write waits for a screenshot.
  openWindow(store, () => ({ png: pngBase64(4, 4), width: 4, height: 4 }));
  expect(jsonOf(await edit("third", [insert])).next).toContain("design_screenshot next");
  const fourth = await edit("one", [insert]);
  expect(fourth.isError).toBe(true);
  expect(textOf(fourth)).toContain("review due");
  expect((await invoke("design_screenshot", { ...page, frameId: "home" })).isError).not.toBe(true);
  const landed = jsonOf(await edit("one", [insert]));
  expect(Object.keys(landed).at(-1)).toBe("next");
  expect(landed.next).toContain("design_screenshot after at most 2 more writes");
});

it("leads a write's result with a notice when the chat's last screenshot got no verdict", async () => {
  // Two chats on one server: each owes its own verdict.
  const { store, invoke: invokeAs, callFor } = await setup();
  const invoke = (name: string, args: Record<string, unknown>, chat = "caller") =>
    invokeAs(name, args, callFor({ threadId: ThreadId.make(chat) }));
  jsonOf(await invoke("design_create_canvas", { id: "work", title: "Work" }));
  jsonOf(await invoke("design_put_frame", { ...page, frame: { ...frame, html: "" } }));
  openWindow(store, () => ({ png: pngBase64(4, 4), width: 4, height: 4 }));
  let next = 0;
  const write = (args: Record<string, unknown> = {}, chat = "caller") =>
    invoke(
      "design_edit_layers",
      {
        ...page,
        edit: {
          frameId: "home",
          mutationId: `w${next++}`,
          operations: [{ type: "insert_html", parentId: null, html: "<p>Row</p>" }],
        },
        ...args,
      },
      chat,
    );
  const shoot = async (chat = "caller") =>
    expect(
      (await invoke("design_screenshot", { ...page, frameId: "home" }, chat)).isError,
    ).not.toBe(true);
  const noticeOf = (result: ToolResult) =>
    String(jsonOf(result).notice ?? "").includes(CANVAS_VERDICT_MISSING);

  // No screenshot since the last write: no notice.
  expect(noticeOf(await write())).toBe(false);
  // A screenshot, then a write without a verdict: the notice leads, once.
  await shoot();
  const owed = jsonOf(await write());
  expect(Object.keys(owed)[0]).toBe("notice");
  expect(owed.notice).toBe(CANVAS_VERDICT_MISSING);
  expect(owed.revision).toBeGreaterThan(1);
  expect(noticeOf(await write())).toBe(false);
  // With a verdict, nothing to say, and the verdict is not stored anywhere in the work.
  await shoot();
  const verdict = "Verdict: spacing, type pass; fixing the hero's last line";
  expect(noticeOf(await write({ verdict }))).toBe(false);
  expect(JSON.stringify(await store.get("work"))).not.toContain("hero's last line");
  // A put owes the same; a blank verdict counts as none.
  await shoot();
  const put = jsonOf(
    await invoke("design_put_frame", {
      ...page,
      frame: { ...frame, id: "second", html: "" },
      verdict: "  ",
    }),
  );
  expect(put.notice).toBe(CANVAS_VERDICT_MISSING);
  // A refused write settles nothing: the next successful one still carries the notice.
  await shoot();
  const refused = await invoke("design_edit_layers", {
    ...page,
    edit: {
      frameId: "home",
      mutationId: "bad",
      operations: [{ type: "set_styles", nodeId: "missing", styles: {} }],
    },
  });
  expect(refused.isError).toBe(true);
  expect(noticeOf(await write())).toBe(true);
  // Another chat's screenshot is that chat's review (this one reviews first: two writes since).
  await shoot();
  await write({ verdict });
  await shoot("other");
  expect(noticeOf(await write())).toBe(false);
  expect(noticeOf(await write({}, "other"))).toBe(true);

  // The field and the duty are described where agents read them.
  for (const name of ["design_edit_layers", "design_put_frame"]) {
    expect(describeTool(name), name).toContain("verdict");
    expect(
      Object.keys(
        Schema.toJsonSchemaDocument(toolNamed(name).parametersSchema).schema.properties ?? {},
      ),
      name,
    ).toContain("verdict");
  }
  expect(describeTool("design_screenshot")).toContain(
    "send the one-line verdict with your next write",
  );
  expect(CANVAS_SCREENSHOT_REVIEW).toContain("as verdict on that write");
  expect(MATTER_DESIGN_GUIDE).toContain(
    '"Verdict: <what passes>; fixing <what fails>", sent as verdict on your next write',
  );
});

describe("tool surface and guide", () => {
  const writes = new Set([
    "design_create_canvas",
    "design_open_canvas",
    "design_create_folder",
    "design_update_canvas",
    "design_duplicate_canvas",
    "design_update_pages",
    "design_put_frame",
    "design_edit_layers",
    "design_update_layout",
    "design_add_font",
    "design_import_asset",
    "design_reply_comment",
    "design_create_component",
    "design_finish",
    "design_set_tokens",
    "design_import_project_tokens",
    "design_export",
    // Navigates and resizes the agent's preview tab.
    "design_compare",
    "design_handoff",
    "design_import_preview",
  ]);
  // Token batches delete and rename; an import overwrites existing token values.
  const destructive = new Set([
    "design_update_pages",
    "design_put_frame",
    "design_edit_layers",
    "design_update_layout",
    "design_set_tokens",
    "design_import_project_tokens",
    // overwrite: true replaces files in the workspace.
    "design_export",
  ]);

  it("advertises an object input schema for every tool", () => {
    for (const tool of tools) {
      expect(advertisedJsonSchema(tool), tool.name).toMatchObject({ type: "object" });
    }
  });

  it("marks read-only and destructive tools honestly", () => {
    for (const tool of tools) {
      expect(Context.get(tool.annotations, Tool.Readonly), tool.name).toBe(!writes.has(tool.name));
      expect(Context.get(tool.annotations, Tool.Destructive), tool.name).toBe(
        destructive.has(tool.name),
      );
    }
  });

  it("reminds every tool but the guide to read the guide first", () => {
    // design_compare serves coding agents checking a build, who need no design method.
    for (const tool of tools)
      if (tool.name !== "design_guide" && tool.name !== "design_compare")
        expect(describeTool(tool.name), tool.name).toContain(GUIDE_FIRST);
    expect(describeTool("design_guide")).toContain("Call this first");
  });

  it("puts the one-visual-group cadence in the write tools' own descriptions", () => {
    expect(describeTool("design_edit_layers")).toContain("ONE visual group per call");
    expect(describeTool("design_put_frame")).toContain(
      "one visual group per design_edit_layers call",
    );
    expect(describeTool("design_finish")).toContain("MUST call this when you are done");
  });

  it("keeps the primer under 2.5k characters and leads with the guide", () => {
    for (const primer of PRIMERS) {
      expect(primer.length).toBeLessThanOrEqual(2500);
      const first = primer.split("\n- ")[1]!;
      expect(first).toContain("You MUST call design_guide before any other design tool");
      expect(primer).toContain("you MUST call design_finish");
    }
  });

  it("names only tools that exist", () => {
    const names = new Set(tools.map((tool) => tool.name));
    const texts = [
      MATTER_DESIGN_GUIDE,
      PRIMERS[0]!,
      CANVAS_MOBILE_STATUS_BAR_GUIDE,
      TACTILE_REGISTER,
      ...tools.map((tool) => describeTool(tool.name)),
    ];
    for (const text of texts)
      for (const [name] of text.matchAll(/\bdesign_[a-z_]+\b/g))
        expect(names.has(name), name).toBe(true);
    expect(MATTER_DESIGN_GUIDE).not.toMatch(/synara|figma|gen:/i);
  });

  it("carries the spec's review checkpoints, brief, palette doctrine and lanes", () => {
    for (const phrase of [
      "## Review checkpoints (MANDATORY)",
      "- Spacing:",
      "- Typography:",
      "- Contrast:",
      "- Alignment:",
      "- Frame fit:",
      "- Repetition:",
      "do not delete the whole piece of work and start over",
      "commit to a mood word",
      "warm off-white × red, orange, terracotta or burnt sienna",
      "Pure white #FFFFFF is the everyday ground",
      "- Duplicates and states:",
      "- Signs of generated design:",
      "### Vertical lane alignment",
      "Mood candidates:",
      "Mood chosen:",
      "Palette:",
      "MANDATORY: when done, call design_finish",
    ])
      expect(MATTER_DESIGN_GUIDE, phrase).toContain(phrase);
  });

  it("serves the guide by default and the mobile status bar as a topic", async () => {
    const { invoke } = await setup();
    expect(textOf(await invoke("design_guide", {}))).toBe(MATTER_DESIGN_GUIDE);
    expect(textOf(await invoke("design_guide", { topic: "mobile-status-bar" }))).toBe(
      CANVAS_MOBILE_STATUS_BAR_GUIDE,
    );
    expect(CANVAS_MOBILE_STATUS_BAR_GUIDE).toContain(CANVAS_MOBILE_STATUS_BAR);
  });

  it("serves shaders only as a topic that lists every type and its example imports cleanly", async () => {
    const { invoke } = await setup();
    expect(textOf(await invoke("design_guide", { topic: "shaders" }))).toBe(CANVAS_SHADERS_GUIDE);
    for (const type of DESIGN_SHADER_TYPES) {
      expect(CANVAS_SHADERS_GUIDE, type).toContain(`- ${type}: `);
      expect(CANVAS_SHADERS_GUIDE.split("## When")[0]!.split(type).length, type).toBeGreaterThan(2);
    }
    expect(MATTER_DESIGN_GUIDE).toContain('design_guide topic "shaders"');
    expect(describeTool("design_guide")).toContain('topic "shaders"');
    for (const primer of PRIMERS) expect(primer).not.toContain("shader");
    await cardFrame(invoke);
    const inserted = jsonOf(
      await invoke("design_edit_layers", {
        ...page,
        edit: {
          frameId: "card",
          mutationId: "guide-shader",
          operations: [{ type: "insert_html", parentId: null, html: CANVAS_GUIDE_SHADER_EXAMPLE }],
        },
      }),
    );
    expect(inserted.dropped).toEqual([]);
  });

  it("puts the user's direction, references and the canvas above the guide's defaults", () => {
    const ladders: ReadonlyArray<readonly [string, ReadonlyArray<string>]> = [
      [
        PRIMERS[0]!,
        [
          "1 the user's words",
          "2 references",
          "3 the canvas's frames",
          "4 the project's",
          "5 the guide's",
        ],
      ],
      [
        MATTER_DESIGN_GUIDE,
        [
          "1. The user's words",
          "2. What the user attached, named or installed",
          "3. The linked canvas",
          "4. The project's own design system",
          "5. This guide's taste defaults",
        ],
      ],
    ];
    for (const [text, ladder] of ladders) {
      const at = ladder.map((phrase) => text.indexOf(phrase));
      expect(
        at.every((index) => index >= 0),
        ladder.join(" > "),
      ).toBe(true);
      expect(at).toEqual(at.toSorted((x, y) => x - y));
    }
    expect(PRIMERS[0]).toContain("5 the guide's defaults, only when nothing above decides");
    expect(MATTER_DESIGN_GUIDE).toContain("4. The project's own design system");
    expect(MATTER_DESIGN_GUIDE).toContain("**Source:**");
    expect(MATTER_DESIGN_GUIDE).toContain("drop the mood candidates");
    expect(MATTER_DESIGN_GUIDE).toContain(
      '"Matching the canvas: <ground, ink, accent, fonts, radius>"',
    );
    // Defaults are conditional: no white or blue rule that overrides a brand.
    expect(MATTER_DESIGN_GUIDE).not.toContain("whatever the mood");
    expect(MATTER_DESIGN_GUIDE).toContain("unless the user's direction or brand is blue");
    expect(MATTER_DESIGN_GUIDE).toContain("## Craft (always on, whatever the style)");
    expect(MATTER_DESIGN_GUIDE).toContain("## Taste (defaults when nothing above decides)");
    expect(MATTER_DESIGN_GUIDE).toContain("### Signs of generated design");
    // The earthy, soft-serif look is named as a cliché, in the primer and the guide.
    expect(PRIMERS[0]).toContain('Clichés unless asked: "AI calm"');
    expect(MATTER_DESIGN_GUIDE).toContain(
      '"AI calm": warm cream or off-white × sage, olive, terracotta',
    );
    expect(MATTER_DESIGN_GUIDE).toContain('The current "tasteful AI" look');
  });

  it("orders the example scenes and pairings per chat, keeping every one", () => {
    const pairings = (guide: string) =>
      guide.split("\n").filter((line) => /^ {2}- [a-z /]+: .+ × .+/.test(line));
    const first = pairings(matterDesignGuide("chat-a"));
    const second = pairings(matterDesignGuide("chat-b"));
    expect(first).toHaveLength(14);
    expect(first.toSorted()).toEqual(second.toSorted());
    expect(
      new Set(PRIMERS.map((primer) => /this chat's set \(([^;]+)/.exec(primer)?.[1])).size,
    ).toBeGreaterThan(5);
    expect(matterDesignGuide("chat-a")).toBe(matterDesignGuide("chat-a"));
    expect(rotateForSeed([1, 2, 3], "x").toSorted()).toEqual([1, 2, 3]);
  });

  it("serves the tactile register only as a topic, credited", async () => {
    const { invoke } = await setup();
    expect(textOf(await invoke("design_guide", { topic: "tactile" }))).toBe(TACTILE_REGISTER);
    expect(TACTILE_REGISTER).toContain("github.com/kosta4a/tactile-design");
    expect(TACTILE_REGISTER).toContain("MIT");
    expect(matterDesignGuideTopic("guide", "x")).not.toContain("## Surfaces and layering");
    expect(PRIMERS[0]).toContain("Registers (tactile) only on request");
  });

  it("ends a run's activity even after its badges expired", async () => {
    const { store } = await setup();
    store.recordAgentActivity({
      workId: "work",
      pageId: "page-main",
      frameIds: ["home"],
      threadId,
      expiresAt: "1970-01-01T00:00:00.000Z",
      kind: "write",
    });
    const events = record(store);
    expect(store.endAgentActivity(threadId)).toBe(1);
    expect(events.activity()).toEqual([
      expect.objectContaining({ pageId: "page-main", ended: true }),
    ]);
  });

  it("finish clears the caller's activity on every canvas", async () => {
    const { store, invoke } = await setup();
    jsonOf(await invoke("design_create_canvas", { id: "work", title: "Work" }));
    jsonOf(await invoke("design_put_frame", { workId: "work", pageId: "page-main", frame }));
    const events = record(store);
    expect(jsonOf(await invoke("design_finish", {}))).toEqual({ finished: true, clearedPages: 1 });
    expect(events.activity()).toEqual([
      expect.objectContaining({ workId: "work", threadId, ended: true }),
    ]);
  });
});

describe("frames that hug their content", () => {
  const hugFrame = { id: "home", title: "Home", html: "", width: 1440, expectedRevision: 0 };
  const measuringWindow = (
    store: ReturnType<typeof makeCanvasLibraryStore>,
    contentHeight: () => number,
  ) =>
    openWindow(store, (event) =>
      event.measure?.contentHeight
        ? { layers: [], contentHeight: contentHeight() }
        : { png: pngBase64(4, 4), width: 4, height: 4 },
    );

  it("a frame put without a height hugs, and its height is the measured content", async () => {
    const { store, invoke } = await setup();
    jsonOf(await invoke("design_create_canvas", { id: "work", title: "Work" }));
    const requests = measuringWindow(store, () => 1234.4);
    const put = jsonOf(await invoke("design_put_frame", { ...page, frame: hugFrame }));
    expect(put).toMatchObject({ frameId: "home", height: 1235, heightMode: "hug", revision: 2 });
    expect(requests[0]!.measure).toEqual({ layerIds: [], contentHeight: true });
    const stored = (await store.get("work")).pages[0]!.frames[0]!;
    expect(stored).toMatchObject({ height: 1235, heightMode: "hug" });
  });

  it("each write refits a hugging frame; a given height makes it fixed until hug is asked for", async () => {
    const { store, invoke, callFor } = await setup();
    jsonOf(await invoke("design_create_canvas", { id: "work", title: "Work" }));
    let content = 300;
    const requests = measuringWindow(store, () => content);
    jsonOf(await invoke("design_put_frame", { ...page, frame: hugFrame }));
    content = 640;
    const edited = jsonOf(
      await invoke("design_edit_layers", {
        ...page,
        edit: {
          frameId: "home",
          mutationId: "row",
          operations: [{ type: "insert_html", parentId: null, html: "<p>Row</p>" }],
        },
      }),
    );
    expect(edited).toMatchObject({ height: 640, heightMode: "hug" });

    const fixedCall = callFor({ threadId: ThreadId.make("layout") });
    await invoke(
      "design_update_layout",
      { ...page, frames: [{ id: "home", height: 900 }] },
      fixedCall,
    );
    let stored = (await store.get("work")).pages[0]!.frames[0]!;
    expect(stored.height).toBe(900);
    expect(stored.heightMode).toBeUndefined();
    const before = requests.length;
    jsonOf(
      await invoke(
        "design_edit_layers",
        {
          ...page,
          edit: {
            frameId: "home",
            mutationId: "row-2",
            operations: [{ type: "insert_html", parentId: null, html: "<p>Row 2</p>" }],
          },
        },
        fixedCall,
      ),
    );
    expect(requests).toHaveLength(before);

    content = 720;
    await invoke(
      "design_update_layout",
      { ...page, frames: [{ id: "home", heightMode: "hug" }] },
      fixedCall,
    );
    stored = (await store.get("work")).pages[0]!.frames[0]!;
    expect(stored).toMatchObject({ height: 720, heightMode: "hug" });
  });

  it("a frame put with a height stays fixed, and without a window a hugging frame keeps a provisional height", async () => {
    const { store, invoke } = await setup();
    jsonOf(await invoke("design_create_canvas", { id: "work", title: "Work" }));
    const fixed = jsonOf(
      await invoke("design_put_frame", { ...page, frame: { ...hugFrame, height: 900 } }),
    );
    expect(fixed).toMatchObject({ height: 900, heightMode: "fixed" });
    const unmeasured = jsonOf(
      await invoke("design_put_frame", { ...page, frame: { ...hugFrame, id: "second" } }),
    );
    expect(unmeasured).toMatchObject({ heightMode: "hug", revision: 1 });
    expect((await store.get("work")).pages[0]!.frames).toHaveLength(2);
  });
});

describe("x-clone in insert_html", () => {
  async function cardWithTitle(invoke: Awaited<ReturnType<typeof setup>>["invoke"]) {
    jsonOf(await invoke("design_create_canvas", { id: "work", title: "Work" }));
    jsonOf(
      await invoke("design_put_frame", {
        ...page,
        frame: {
          id: "home",
          title: "Home",
          html: "",
          width: 390,
          height: 844,
          expectedRevision: 0,
        },
      }),
    );
    return jsonOf(
      await invoke("design_edit_layers", {
        ...page,
        edit: {
          frameId: "home",
          mutationId: "card",
          operations: [
            {
              type: "insert_html",
              parentId: null,
              html: '<div data-name="Card" style="padding:12px;color:#111"><p style="margin:0">Plan</p></div>',
            },
          ],
        },
      }),
    );
  }

  it("copies a layer with new IDs, patches its style and returns the ID map", async () => {
    const { store, invoke } = await setup();
    const card = await cardWithTitle(invoke);
    const cardId = card.createdNodeIds[0] as string;
    const result = jsonOf(
      await invoke("design_edit_layers", {
        ...page,
        edit: {
          frameId: "home",
          mutationId: "row",
          operations: [
            {
              type: "insert_html",
              parentId: null,
              html: `<section style="display:flex;gap:8px"><x-clone layer-id="${cardId}" style="color:#B00020;padding:16px"></x-clone></section>`,
            },
          ],
        },
      }),
    );
    expect(result.duplicates).toHaveLength(1);
    const [copy] = result.duplicates;
    expect(copy.sourceId).toBe(cardId);
    expect(Object.keys(copy.idMap)).toHaveLength(3);
    expect(copy.textLayers).toEqual([{ id: expect.any(String), text: "Plan" }]);
    const frame = (await store.get("work")).pages[0]!.frames[0]!;
    const clone = frame.layers.nodes.find((node) => node.id === copy.newId)!;
    expect(clone).toMatchObject({ type: "element", tag: "div" });
    const style = clone.type === "element" ? clone.attributes.style : "";
    expect(style).toContain("color:#B00020");
    expect(style).toContain("padding:16px");
    expect(style).not.toContain("#111");
    expect(clone.type === "element" && clone.attributes["data-name"]).toBe("Card");
    // The original is untouched.
    const original = frame.layers.nodes.find((node) => node.id === cardId)!;
    expect(original.type === "element" && original.attributes.style).toContain("color:#111");
  });

  it("refuses an unknown layer, and drops unsafe overrides like any style", async () => {
    const { invoke } = await setup();
    const card = await cardWithTitle(invoke);
    const refused = await invoke("design_edit_layers", {
      ...page,
      edit: {
        frameId: "home",
        mutationId: "missing",
        operations: [
          { type: "insert_html", parentId: null, html: '<x-clone layer-id="nope"></x-clone>' },
        ],
      },
    });
    expect(refused.isError).toBe(true);
    expect(textOf(refused)).toContain("Layer not found: nope");
    await invoke("design_screenshot", { ...page, frameId: "home" }).catch(() => {});
    const unsafe = jsonOf(
      await invoke("design_edit_layers", {
        ...page,
        verdict: "Verdict: fine",
        edit: {
          frameId: "home",
          mutationId: "unsafe",
          operations: [
            {
              type: "insert_html",
              parentId: null,
              html: `<x-clone layer-id="${card.createdNodeIds[0]}" style="background:url(https://example.com/x.png)"></x-clone>`,
            },
          ],
        },
      }),
    );
    expect(unsafe.dropped.join("\n")).toContain("Dropped background on <x-clone");
  });
});

describe("copying frames and layers across frames", () => {
  it("duplicates a frame with design_put_frame fromFrameId, ready to retext", async () => {
    const { store, invoke } = await setup();
    jsonOf(await invoke("design_create_canvas", { id: "work", title: "Work" }));
    const { height: _height, ...hugging } = frame;
    jsonOf(await invoke("design_put_frame", { ...page, frame: { ...hugging, html: "" } }));
    jsonOf(
      await invoke("design_edit_layers", {
        ...page,
        edit: {
          frameId: "home",
          mutationId: "hero",
          operations: [
            {
              type: "insert_html",
              parentId: null,
              html: '<div data-name="Art" style="display:flex"><svg viewBox="0 0 2 2"><rect width="2" height="2"/></svg></div><h1 style="margin:0">Welcome</h1>',
            },
          ],
        },
      }),
    );
    const source = (await store.get("work")).pages[0]!.frames[0]!;
    const [art, heading] = source.layers.roots;
    const copied = jsonOf(
      await invoke("design_put_frame", {
        ...page,
        fromFrameId: "home",
        frame: { id: "step-2", title: "Step 2", expectedRevision: 0 },
      }),
    );
    expect(copied).toMatchObject({
      frameId: "step-2",
      copiedFrom: "home",
      revision: 1,
      x: source.x + source.width + 80,
      y: source.y,
      width: source.width,
      heightMode: "hug",
      textLayers: [{ id: expect.any(String), text: "Welcome" }],
    });
    // Elements map to their copies; an SVG maps as one layer, its shapes left out.
    expect(Object.keys(copied.elementIds)).toEqual([art, expect.any(String), heading]);
    const stored = (await store.get("work")).pages[0]!.frames[1]!;
    expect(stored.layers.roots).toEqual([copied.elementIds[art!], copied.elementIds[heading!]]);
    expect(copied.next).toContain("design_screenshot");
    const retexted = jsonOf(
      await invoke("design_edit_layers", {
        ...page,
        edit: {
          frameId: "step-2",
          mutationId: "retext",
          operations: [{ type: "set_text", nodeId: copied.textLayers[0].id, text: "Step two" }],
        },
      }),
    );
    expect(retexted.revision).toBe(2);
    const refused = await invoke("design_put_frame", {
      ...page,
      fromFrameId: "home",
      frame: { id: "step-3", title: "Step 3", html: "<p>x</p>", width: 390, expectedRevision: 0 },
    });
    expect(refused.isError).toBe(true);
    expect(textOf(refused)).toContain("not html, width");
    const noWidth = await invoke("design_put_frame", {
      ...page,
      frame: { id: "bare", title: "Bare", expectedRevision: 0 },
    });
    expect(textOf(noWidth)).toContain("frame.width is required");
  });

  it("clones a layer of another frame and styles a lone text layer's element", async () => {
    const { store, invoke } = await setup();
    jsonOf(await invoke("design_create_canvas", { id: "work", title: "Work" }));
    jsonOf(await invoke("design_put_frame", { ...page, frame: { ...frame, html: "" } }));
    jsonOf(
      await invoke("design_put_frame", {
        ...page,
        frame: { ...frame, id: "other", title: "Other", html: "" },
      }),
    );
    const card = jsonOf(
      await invoke("design_edit_layers", {
        ...page,
        edit: {
          frameId: "home",
          mutationId: "card",
          operations: [
            {
              type: "insert_html",
              parentId: null,
              html: '<div data-name="Card" style="padding:12px"><p style="margin:0">Plan</p></div>',
            },
          ],
        },
      }),
    );
    await invoke("design_screenshot", { ...page, frameId: "home" }).catch(() => {});
    const cloned = jsonOf(
      await invoke("design_edit_layers", {
        ...page,
        verdict: "Verdict: fine",
        edit: {
          frameId: "other",
          mutationId: "clone",
          operations: [
            {
              type: "insert_html",
              parentId: null,
              html: `<x-clone layer-id="${card.createdNodeIds[0]}"></x-clone>`,
            },
          ],
        },
      }),
    );
    const [copy] = cloned.duplicates;
    expect(copy.textLayers).toEqual([{ id: expect.any(String), text: "Plan" }]);
    const styled = jsonOf(
      await invoke("design_edit_layers", {
        ...page,
        edit: {
          frameId: "other",
          mutationId: "text-style",
          operations: [
            { type: "set_styles", nodeId: copy.textLayers[0].id, styles: { color: "#B00020" } },
          ],
        },
      }),
    );
    expect(styled.dropped).toEqual([]);
    const other = (await store.get("work")).pages[0]!.frames.find((item) => item.id === "other")!;
    const paragraph = other.layers.nodes.find(
      (node) => node.type === "element" && node.children.includes(copy.textLayers[0].id),
    );
    expect(paragraph?.type === "element" && paragraph.attributes.style).toContain("color:#B00020");
  });
});

it("reports styles that do nothing where they sit", async () => {
  const { invoke } = await setup();
  jsonOf(await invoke("design_create_canvas", { id: "work", title: "Work" }));
  jsonOf(
    await invoke("design_put_frame", {
      ...page,
      frame: { id: "home", title: "Home", html: "", width: 390, height: 844, expectedRevision: 0 },
    }),
  );
  const result = jsonOf(
    await invoke("design_edit_layers", {
      ...page,
      edit: {
        frameId: "home",
        mutationId: "block",
        operations: [
          {
            type: "insert_html",
            parentId: null,
            html: '<div style="gap:8px;align-items:center"><p style="flex:1;margin:0">A</p><span style="width:40px;top:4px">B</span></div><div style="display:flex;gap:8px"><p style="flex:1;margin:0">C</p></div>',
          },
        ],
      },
    }),
  );
  const lines: string[] = result.ignoredStyles.layers;
  expect(lines).toHaveLength(3);
  expect(lines[0]).toMatch(/<div>\): align-items \(it is not display:flex\); gap \(gap spaces/);
  expect(lines[1]).toMatch(/<p>\): flex \(its parent is not display:flex\)/);
  expect(lines[2]).toMatch(
    /<span>\): top \(it is position:static\); width \(it is display:inline\)/,
  );
});

it("finish with frameIds clears only those frames", async () => {
  const { store, invoke } = await setup();
  jsonOf(await invoke("design_create_canvas", { id: "work", title: "Work" }));
  jsonOf(await invoke("design_put_frame", { workId: "work", pageId: "page-main", frame }));
  const events = record(store);
  expect(jsonOf(await invoke("design_finish", { frameIds: ["home"] }))).toEqual({
    finished: true,
    frameIds: ["home"],
    clearedPages: 1,
  });
  expect(events.activity()).toEqual([
    expect.objectContaining({ workId: "work", frameIds: ["home"], ended: true, scoped: true }),
  ]);
  // The session goes on: a full finish still finds the page.
  expect(jsonOf(await invoke("design_finish", {}))).toEqual({ finished: true, clearedPages: 1 });
});

describe("exports, font info and stored images", () => {
  const exported = async () => {
    const context = await setup();
    jsonOf(await context.invoke("design_create_canvas", { id: "work", title: "Launch kit" }));
    jsonOf(
      await context.invoke("design_put_frame", {
        ...page,
        frame: { ...frame, html: "<main><h1>Hello</h1></main>" },
      }),
    );
    return context;
  };
  const fileAnswer = (event: RenderEvent): CanvasSubmitRenderInput["result"] =>
    event.export?.format === "pdf"
      ? {
          file: Buffer.from("%PDF-1.7").toString("base64"),
          mimeType: "application/pdf",
          width: 390,
          height: 844,
          pages: event.export.targets.length,
        }
      : { file: pngBase64(780, 1688), mimeType: "image/png", width: 780, height: 1688 };

  it("writes a frame's code into the workspace and never overwrites unasked", async () => {
    const { directory, invoke } = await exported();
    const args = { ...page, targets: [{ frameId: "home" }], format: "code" };
    const result = jsonOf(await invoke("design_export", args));
    const target = NodePath.join(await NodeFSP.realpath(directory), "design-exports", "home.tsx");
    expect(result.files).toEqual([
      expect.objectContaining({ path: target, relativePath: "design-exports/home.tsx" }),
    ]);
    expect(await NodeFSP.readFile(target, "utf8")).toContain("Hello");
    const again = await invoke("design_export", args);
    expect(again.isError).toBe(true);
    expect(textOf(again)).toContain("overwrite: true");
    expect(jsonOf(await invoke("design_export", { ...args, overwrite: true })).files).toHaveLength(
      1,
    );
    const named = jsonOf(await invoke("design_export", { ...args, fileName: "Hero" }));
    expect(named.files[0].relativePath).toBe("design-exports/Hero.tsx");
  });

  it("keeps every file inside the workspace", async () => {
    const { directory, invoke } = await exported();
    const outside = await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "matter-design-outside-"));
    directories.push(outside);
    await NodeFSP.symlink(outside, NodePath.join(directory, "link"));
    const args = { ...page, targets: [{ frameId: "home" }], format: "code" };
    for (const directoryArg of ["../escape", outside, "link", "link/nested"]) {
      const refused = await invoke("design_export", { ...args, directory: directoryArg });
      expect(refused.isError, directoryArg).toBe(true);
      expect(textOf(refused), directoryArg).toMatch(/workspace/);
    }
    expect(await NodeFSP.readdir(outside)).toEqual([]);
    const badName = await invoke("design_export", { ...args, fileName: "../x.tsx" });
    expect(textOf(badName)).toContain("plain file name");
    // An absolute path inside the workspace is fine.
    const inside = jsonOf(
      await invoke("design_export", { ...args, directory: NodePath.join(directory, "out") }),
    );
    expect(inside.files[0].relativePath).toBe("out/home.tsx");
  });

  it("renders images and a combined PDF through an open window, at full size", async () => {
    const { directory, invoke, store } = await exported();
    const missing = await invoke("design_export", {
      ...page,
      targets: [{ frameId: "home" }],
      format: "png",
    });
    expect(textOf(missing)).toContain("open Matter");
    jsonOf(
      await invoke("design_put_frame", {
        ...page,
        frame: { ...frame, id: "about", title: "About", html: "<p>About</p>" },
      }),
    );
    const requests = openWindow(store, fileAnswer);
    const png = jsonOf(
      await invoke("design_export", {
        ...page,
        targets: [{ frameId: "home" }, { frameId: "about" }],
        format: "png",
        scale: 2,
      }),
    );
    expect(png.files.map((file: { relativePath: string }) => file.relativePath)).toEqual([
      "design-exports/home@2x.png",
      "design-exports/about@2x.png",
    ]);
    expect(png.files[0]).toMatchObject({ width: 780, height: 1688, mimeType: "image/png" });
    const pdf = jsonOf(
      await invoke("design_export", {
        ...page,
        targets: [{ frameId: "about" }, { frameId: "home" }],
        format: "pdf",
        fileName: "deck",
      }),
    );
    expect(pdf.files).toEqual([
      expect.objectContaining({ relativePath: "design-exports/deck.pdf", pages: 2, bytes: 8 }),
    ]);
    expect(requests.map((event) => event.export)).toEqual([
      { format: "png", scale: 2, targets: [{ frameId: "home" }], title: "Launch kit" },
      { format: "png", scale: 2, targets: [{ frameId: "about" }], title: "Launch kit" },
      {
        format: "pdf",
        scale: 1,
        targets: [{ frameId: "about" }, { frameId: "home" }],
        title: "Launch kit",
      },
    ]);
    expect(
      await NodeFSP.readFile(NodePath.join(directory, "design-exports", "deck.pdf"), "utf8"),
    ).toBe("%PDF-1.7");
  });

  it("exports a frame's motion as a video file", async () => {
    const { directory, invoke, store } = await exported();
    const requests = openWindow(store, (event) =>
      event.video
        ? {
            video: Buffer.from("mp4!").toString("base64"),
            mimeType: "video/mp4",
            width: 390,
            height: 844,
            durationMs: 2000,
            frames: 60,
          }
        : { error: "unexpected" },
    );
    const result = jsonOf(
      await invoke("design_export", {
        ...page,
        targets: [{ frameId: "home" }],
        format: "mp4",
        durationMs: 2000,
        fps: 30,
      }),
    );
    expect(result.files).toEqual([
      expect.objectContaining({ relativePath: "design-exports/home.mp4", frames: 60 }),
    ]);
    expect(requests[0]).toMatchObject({
      frameId: "home",
      video: { format: "mp4", durationMs: 2000, fps: 30 },
    });
    expect(
      await NodeFSP.readFile(NodePath.join(directory, "design-exports", "home.mp4"), "utf8"),
    ).toBe("mp4!");
  });

  it("refuses an old window's screenshot as an export", async () => {
    const { invoke, store } = await exported();
    openWindow(store, () => ({ png: pngBase64(4, 4), width: 4, height: 4 }));
    const result = await invoke("design_export", {
      ...page,
      targets: [{ frameId: "home" }],
      format: "png",
    });
    expect(textOf(result)).toContain("reload Matter");
  });

  it("does not count exports toward the writes between screenshots", async () => {
    const { invoke, store } = await exported();
    openWindow(store, fileAnswer);
    const insert = { type: "insert_html", parentId: null, html: "<p>Row</p>" };
    // The frame was the first write; two more make the third, and the fourth is refused.
    for (const mutationId of ["a", "b"])
      jsonOf(
        await invoke("design_edit_layers", {
          ...page,
          edit: { frameId: "home", mutationId, operations: [insert] },
        }),
      );
    for (let index = 0; index < 3; index++)
      jsonOf(
        await invoke("design_export", {
          ...page,
          targets: [{ frameId: "home" }],
          format: "png",
          overwrite: true,
        }),
      );
    const fourth = await invoke("design_edit_layers", {
      ...page,
      edit: { frameId: "home", mutationId: "c", operations: [insert] },
    });
    expect(textOf(fourth)).toContain("3 writes since your last design_screenshot");
  });

  it("reports a font family's catalog entry, close names, and whether the work has it", async () => {
    const { directory, store } = await setup();
    const catalog = {
      available: true,
      families: [
        {
          family: "Inter",
          category: "Sans Serif",
          weights: [100, 900],
          italic: true,
          variable: true,
        },
        {
          family: "Inter Tight",
          category: "Sans Serif",
          weights: [400],
          italic: false,
          variable: false,
        },
      ],
    };
    let online = true;
    const ops = makeDesignToolOperations({
      store,
      fonts: {
        ...makeCanvasFontService({ stateDir: directory }),
        catalog: async () => (online ? catalog : { families: [], available: false }),
      },
    });
    await store.create({ id: "work", title: "Work" });
    await store.putAssets("work", [
      {
        id: "font_inter_400_normal_latin",
        name: "Inter",
        mimeType: "font/woff2",
        sizeBytes: 4,
        data: Buffer.from("wOF2").toString("base64"),
        font: { family: "Inter", weight: "400", style: "normal" },
      },
    ]);
    expect(await ops.fontInfo({ family: "inter", workId: "work" })).toEqual({
      family: "Inter",
      available: true,
      catalog: "listed on Google Fonts",
      category: "Sans Serif",
      weights: [100, 900],
      styles: ["normal", "italic"],
      variable: true,
      inWork: true,
      workFaces: ["400 normal"],
    });
    expect(await ops.fontInfo({ family: "Inter Display" })).toMatchObject({
      available: false,
      catalog: "not on Google Fonts",
      suggestions: ["Inter", "Inter Tight"],
    });
    online = false;
    const offline = await ops.fontInfo({ family: "Inter", workId: "work" });
    expect(offline).toMatchObject({ available: true, inWork: true });
    expect(offline.catalog).toContain("unavailable");
  });

  it("returns the image a layer paints, from its img or its background", async () => {
    const { invoke, store } = await exported();
    const data = pngBase64(640, 480);
    await store.putAssets("work", [
      {
        id: "photo",
        name: "photo.png",
        mimeType: "image/png",
        sizeBytes: Buffer.from(data, "base64").length,
        data,
        width: 640,
        height: 480,
      },
    ]);
    jsonOf(
      await invoke("design_put_frame", {
        ...page,
        frame: {
          ...frame,
          id: "gallery",
          title: "Gallery",
          html: '<img src="matter-asset:photo" alt=""><div style="background-image:url(matter-asset:photo)"></div><p>None</p>',
        },
      }),
    );
    const nodes = (await store.get("work")).pages[0]!.frames.find((item) => item.id === "gallery")!
      .layers.nodes;
    const idOf = (tag: string) =>
      nodes.find((node) => node.type === "element" && node.tag === tag)!.id;
    for (const [tag, source] of [
      ["img", "img"],
      ["div", "background"],
    ] as const) {
      const result = jsonOf(
        await invoke("design_read_image", { ...page, frameId: "gallery", layerId: idOf(tag) }),
      );
      expect(result).toMatchObject({
        assetId: "photo",
        source,
        image: { mimeType: "image/png", data, width: 640, height: 480 },
      });
    }
    const none = await invoke("design_read_image", {
      ...page,
      frameId: "gallery",
      layerId: idOf("p"),
    });
    expect(textOf(none)).toContain("paints no image");
  });
});

it("keeps motion, reports what cannot play and screenshots it at a chosen time", async () => {
  const { store, invoke } = await setup();
  jsonOf(await invoke("design_create_canvas", { id: "work", title: "Work" }));
  const put = jsonOf(
    await invoke("design_put_frame", {
      ...page,
      frame: {
        id: "home",
        title: "Home",
        html: '<div class="hero">Hi</div><div class="ghost">Boo</div><a class="cta">Go</a>',
        css: ".hero{animation:rise .3s ease-out both} .ghost{animation:float 2s infinite} .cta{transition:background .16s} @keyframes rise{from{opacity:0}} @keyframes spare{to{opacity:1}}",
        width: 390,
        expectedRevision: 0,
      },
    }),
  );
  const lines: string[] = put.ignoredStyles.layers;
  expect(lines).toEqual(
    expect.arrayContaining([
      expect.stringMatching(/<div>\): animation runs keyframes "float"/),
      expect.stringMatching(/<a>\): transition has nothing to move to/),
      expect.stringMatching(/^keyframes spare: no layer runs them/),
    ]),
  );
  const stored = (await store.get("work")).pages[0]!.frames[0]!;
  expect(stored.keyframes?.map((rule) => rule.name)).toEqual(["rise", "spare"]);
  const read = jsonOf(await invoke("design_read_canvas", page));
  expect(read.page.frames[0].keyframes).toContain("@keyframes rise {");
  const requests = openWindow(store, () => ({ png: pngBase64(390, 200), width: 390, height: 200 }));
  const shot = await invoke("design_screenshot", { ...page, frameId: "home", time: 150 });
  expect(shot.isError, textOf(shot)).not.toBe(true);
  expect(requests[0]).toMatchObject({ frameId: "home", time: 150 });
  expect(JSON.parse((shot.content[0] as { text: string }).text)).toMatchObject({ time: 150 });
  const pageShot = await invoke("design_screenshot", { ...page, time: 150 });
  expect(textOf(pageShot)).toContain("time needs the frameId");
});

it("brings the keyframes a layer cloned from another frame runs", async () => {
  const { store, invoke } = await setup();
  jsonOf(await invoke("design_create_canvas", { id: "work", title: "Work" }));
  jsonOf(
    await invoke("design_put_frame", {
      ...page,
      frame: {
        id: "home",
        title: "Home",
        html: '<div class="hero">Hi</div>',
        css: ".hero{animation:rise .3s ease-out both} @keyframes rise{from{opacity:0}} @keyframes spare{to{opacity:1}}",
        width: 390,
        expectedRevision: 0,
      },
    }),
  );
  jsonOf(
    await invoke("design_put_frame", {
      ...page,
      frame: { id: "other", title: "Other", html: "", width: 390, expectedRevision: 0 },
    }),
  );
  const heroId = (await store.get("work")).pages[0]!.frames[0]!.layers.roots[0]!;
  const cloned = jsonOf(
    await invoke("design_edit_layers", {
      ...page,
      edit: {
        frameId: "other",
        mutationId: "clone",
        operations: [
          { type: "insert_html", parentId: null, html: `<x-clone layer-id="${heroId}"></x-clone>` },
        ],
      },
    }),
  );
  expect(JSON.stringify(cloned.ignoredStyles ?? {})).not.toContain("rise");
  const other = (await store.get("work")).pages[0]!.frames.find((item) => item.id === "other")!;
  expect(other.keyframes?.map((rule) => rule.name)).toEqual(["rise"]);
});

describe("components and prototype links", () => {
  async function buttonComponent(invoke: Awaited<ReturnType<typeof setup>>["invoke"]) {
    jsonOf(await invoke("design_create_canvas", { id: "work", title: "Work" }));
    for (const id of ["kit", "home", "next"])
      jsonOf(
        await invoke("design_put_frame", {
          ...page,
          frame: { id, title: id, html: "", width: 390, height: 300, expectedRevision: 0 },
        }),
      );
    const made = jsonOf(
      await invoke("design_edit_layers", {
        ...page,
        edit: {
          frameId: "kit",
          mutationId: "button",
          operations: [
            {
              type: "insert_html",
              parentId: null,
              html: '<button style="padding:8px 16px;background:#111;color:#fff"><span>Save</span></button>',
            },
          ],
        },
      }),
    );
    return made.createdNodeIds[0] as string;
  }

  it("creates a component, lists it, places instances and reports them", async () => {
    const { invoke } = await setup();
    const mainId = await buttonComponent(invoke);
    const created = jsonOf(
      await invoke("design_create_component", {
        ...page,
        components: [{ frameId: "kit", layerId: mainId, name: "Button" }],
      }),
    );
    expect(created.created).toEqual([
      { id: expect.any(String), label: "Button", textProps: ["label"] },
    ]);
    const listed = jsonOf(await invoke("design_components", { workId: "work" }));
    expect(listed.components[0]).toMatchObject({
      name: "Button",
      textProps: { label: { text: "Save" } },
      instances: 0,
    });
    const placed = jsonOf(
      await invoke("design_edit_layers", {
        ...page,
        edit: {
          frameId: "home",
          mutationId: "place",
          operations: [
            {
              type: "insert_html",
              parentId: null,
              html: `<x-instance component="button" props='{"label":"Publish"}'></x-instance>`,
            },
          ],
        },
      }),
    );
    expect(placed.instances).toEqual([{ layerId: expect.any(String), component: "Button" }]);
    const canvas = jsonOf(await invoke("design_read_canvas", page));
    expect(canvas.components).toMatchObject({
      count: 1,
      components: [{ name: "Button", textProps: ["label"], instances: 1 }],
    });
    const code = textOf(await invoke("design_read_code", { ...page, frameId: "home" }));
    expect(code).toContain('function Button({ label = "Save", style })');
    expect(code).toContain('<Button label="Publish" />');
  });

  it("names unknown components and their variants in the refusal", async () => {
    const { invoke } = await setup();
    await buttonComponent(invoke);
    const refused = await invoke("design_edit_layers", {
      ...page,
      edit: {
        frameId: "home",
        mutationId: "unknown",
        operations: [
          {
            type: "insert_html",
            parentId: null,
            html: `<x-instance component="Card"></x-instance>`,
          },
        ],
      },
    });
    expect(refused.isError).toBe(true);
    expect(textOf(refused)).toContain('No component named "Card"');
  });

  it("wires links with data-link-to and reports flow starts and broken links", async () => {
    const { invoke } = await setup();
    const mainId = await buttonComponent(invoke);
    jsonOf(
      await invoke("design_edit_layers", {
        ...page,
        edit: {
          frameId: "kit",
          mutationId: "link",
          operations: [
            {
              type: "set_attributes",
              nodeId: mainId,
              attributes: { "data-link-to": "next", "data-link-transition": "slide left 300ms" },
            },
          ],
        },
      }),
    );
    jsonOf(
      await invoke("design_update_layout", { ...page, frames: [{ id: "kit", flowStart: true }] }),
    );
    let canvas = jsonOf(await invoke("design_read_canvas", page));
    expect(canvas.prototype).toEqual({ flowStarts: ["kit"], links: 1 });
    jsonOf(
      await invoke("design_update_layout", { ...page, frames: [{ id: "next", remove: true }] }),
    );
    canvas = jsonOf(await invoke("design_read_canvas", page));
    expect(canvas.prototype.brokenLinks).toEqual([`kit/${mainId} → next`]);
  });
});

it("links a frame to its live page through design_update_layout, and null clears it", async () => {
  const { store, ops, callFor } = await setup();
  const call = (name: string, args: Record<string, unknown>) =>
    dispatch(ops, name, jsonDecoders.get(name)!(args) as never, {
      ...callFor(),
      signal: new AbortController().signal,
    });
  const page = { workId: "work", pageId: "page-main" };
  await store.create({ id: "work", title: "Work" });
  await store.putFrame({ ...page, frame });
  const readHome = async () =>
    ((await call("design_read_canvas", page)) as { page: { frames: Record<string, unknown>[] } })
      .page.frames[0]!;

  await call("design_update_layout", { ...page, frames: [{ id: "home", liveUrl: "/settings" }] });
  expect(await readHome()).toMatchObject({ id: "home", liveUrl: "/settings" });
  expect(() =>
    jsonDecoders.get("design_update_layout")!({
      ...page,
      frames: [{ id: "home", liveUrl: "javascript:alert(1)" }],
    }),
  ).toThrow();

  await call("design_update_layout", { ...page, frames: [{ id: "home", liveUrl: null }] });
  expect(await readHome()).not.toHaveProperty("liveUrl");
});

it("adapts a frame at its breakpoints and screenshots each width", async () => {
  const { store, invoke } = await setup();
  jsonOf(await invoke("design_create_canvas", { id: "work", title: "Work" }));
  const put = jsonOf(
    await invoke("design_put_frame", {
      ...page,
      frame: {
        id: "home",
        title: "Home",
        html: '<section class="hero">Hi</section>',
        css: ".hero{display:flex;padding:96px} @media (max-width: 600px){.hero{padding:16px}}",
        width: 1440,
        height: 900,
        expectedRevision: 0,
      },
    }),
  );
  // Overrides at a width that is not a breakpoint are kept, and the notice says to add it.
  expect(put.notice).toContain("Overrides at 600px are not breakpoints of this frame (none)");
  jsonOf(
    await invoke("design_update_layout", {
      ...page,
      frames: [
        {
          id: "home",
          breakpoints: [
            { name: "Tablet", width: 768 },
            { name: "Phone", width: 390 },
          ],
        },
      ],
    }),
  );
  const read = jsonOf(await invoke("design_read_canvas", page));
  expect(read.page.frames[0].breakpoints).toEqual([
    { name: "Tablet", width: 768 },
    { name: "Phone", width: 390 },
  ]);
  const requests = openWindow(store, () => ({ png: pngBase64(390, 200), width: 390, height: 200 }));
  const shot = await invoke("design_screenshot", { ...page, frameId: "home", breakpoint: 390 });
  expect(shot.isError, textOf(shot)).not.toBe(true);
  expect(requests[0]).toMatchObject({ frameId: "home", width: 390 });
  expect(JSON.parse((shot.content[0] as { text: string }).text)).toMatchObject({
    breakpoint: 390,
  });
  const missing = await invoke("design_screenshot", { ...page, frameId: "home", breakpoint: 600 });
  expect(textOf(missing)).toContain("no 600px breakpoint; its breakpoints: 768px (Tablet)");
});
