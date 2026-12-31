import { ThreadId, TrimmedNonEmptyString } from "@t3tools/contracts/baseSchemas";
import {
  CANVAS_MEASURE_MAX_STYLED_LAYERS,
  CanvasCreateInput,
  CanvasDuplicateInput,
  CanvasEditLayersInput,
  CanvasFrameLayoutPatch,
  CanvasId,
  CanvasListInput,
  CanvasMotionTime,
  CanvasPageChangeInput,
  CanvasPageInput,
  CanvasPageLayoutInput,
  CanvasPutFrameInput,
  CanvasResourceUpdateInput,
} from "@t3tools/contracts/matterDesign/canvasLibrary";
import {
  DESIGN_CANVAS_MAX_FRAMES,
  DesignFrameHeight,
  DesignFrameId,
  DesignFrameWidth,
  DesignFramePutInput,
  DesignLayerId,
  DesignLayersEditInput,
} from "@t3tools/contracts/matterDesign/designCanvas";
import { DesignFrameLiveUrl } from "@t3tools/contracts/matterDesign/designLiveUrl";
import { OrchestratorMcpFailure } from "@t3tools/contracts/orchestratorMcp";
import { PreviewTabId } from "@t3tools/contracts/preview";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as McpSchema from "effect/ai/McpSchema";
import * as Prompt from "effect/ai/Prompt";
import * as Tool from "effect/ai/Tool";
import * as Toolkit from "effect/ai/Toolkit";

import * as MatterDesignService from "../../../matter/design/MatterDesignService.ts";
import * as ProjectService from "../../../project/ProjectService.ts";
import * as ThreadManagementService from "../../../orchestration-v2/ThreadManagementService.ts";
import * as ServerConfig from "../../../config.ts";
import * as ThreadLaunchService from "../../../orchestration-v2/ThreadLaunchService.ts";
import * as DocumentText from "../../../provider/DocumentText.ts";
import * as ProviderRegistry from "../../../provider/ProviderRegistry.ts";
import * as ServerSettings from "../../../serverSettings.ts";
import * as GitVcsDriver from "../../../vcs/GitVcsDriver.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";
import * as PreviewAutomationBroker from "../../PreviewAutomationBroker.ts";
import { DESIGN_TREE_MAX_DEPTH } from "../../../matter/design/designCanvasRead.ts";
import { DEVICE_SIZES_TEXT, GUIDE_FIRST, MATTER_DESIGN_GUIDE_TOPICS } from "./guide.ts";
import { GetTokensTool, ImportProjectTokensTool, SetTokensTool } from "./tokenTools.ts";
import { ComponentsTool, CreateComponentTool } from "./componentTools.ts";

// Matter fork: listed only while the matter-design add-on is on (see McpHttpServer).

const shared = {
  failure: OrchestratorMcpFailure,
  failureMode: "return" as const,
  dependencies: [
    McpInvocationContext.McpInvocationContext,
    ThreadManagementService.ThreadManagementService,
    MatterDesignService.MatterDesignService,
    ProjectService.ProjectService,
  ],
};

/** JSON results; MCP requires an object output schema. */
const Result = Schema.Record(Schema.String, Schema.Unknown);
/** Text results reach the model as plain text rather than an escaped JSON string. */
const TextResult = Schema.Struct({ text: Schema.String });
const asText = (result: { readonly text: string }) => [
  Prompt.makePart("text", { text: result.text }),
];

/** The review verdict an agent sends with a write after a screenshot; never stored. */
const Verdict = Schema.optional(
  Schema.String.check(Schema.isMaxLength(1000)).annotate({
    description:
      'One line reviewing your last screenshot: "Verdict: <what passes>; fixing <what fails>".',
  }),
);
const SearchText = Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(200));
const FrameInput = Schema.Struct({ ...CanvasPageInput.fields, frameId: DesignFrameId });
/** A width the frame has a breakpoint at, for reading or rendering it there. */
const AtBreakpoint = (description: string) =>
  Schema.optional(DesignFrameWidth.annotate({ description }));

const GuideTool = Tool.make("design_guide", {
  ...shared,
  description:
    'Call this first, once per chat, before any other design tool (again if a long chat may have lost it): Matter Design\'s method, from where the look comes from and the brief before the first write to the mandatory screenshot review, craft, taste defaults and the HTML the canvas accepts. On a new design on an empty canvas, write the brief (source, palette hexes with roles, type, direction) as chat text in the same response, before this call. topic "mobile-status-bar" returns the status bar to paste at the top of a mobile frame; topic "motion" covers animation, hover states and reviewing motion, read before writing any; topic "shaders" covers animated <matter-shader> layers (types, params, when one fits). Optional style registers, loaded only when the user\'s direction or the brief calls for one, never by default: topic "tactile" (layered, quiet, hardware-like product UI).',
  parameters: Schema.Struct({
    topic: Schema.optional(Schema.Literals(MATTER_DESIGN_GUIDE_TOPICS)),
  }),
  success: TextResult,
  toModelOutput: asText,
})
  .annotate(Tool.Readonly, true)
  .annotate(Tool.Destructive, false);

const ListTool = Tool.make("design_list", {
  ...shared,
  description: `Find design works and folders on this computer, to reuse one before creating another; archived:true reads the archive. ${GUIDE_FIRST}`,
  parameters: CanvasListInput,
  success: Result,
})
  .annotate(Tool.Readonly, true)
  .annotate(Tool.Destructive, false);

const CreateInput = Schema.Struct({
  id: CanvasId,
  title: CanvasCreateInput.fields.title,
  folderId: CanvasCreateInput.fields.folderId,
  linkToCurrentProject: Schema.optional(Schema.Boolean),
});

const CreateCanvasTool = Tool.make("design_create_canvas", {
  ...shared,
  description: `Create a design work (a file) with one page and link this chat to it; use a fresh UUID as id and a real title. For a new design, call it only after the brief (moods, palette hexes, type, direction) is posted as a text block in your response; a brief decided only in your thinking was never sent. ${GUIDE_FIRST}`,
  parameters: CreateInput,
  success: Result,
})
  .annotate(Tool.Readonly, false)
  .annotate(Tool.Destructive, false)
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenFromOutsideClients);

const OpenCanvasTool = Tool.make("design_open_canvas", {
  ...shared,
  description: `Link this chat to an existing work and page to continue it; it does not move the user's view. ${GUIDE_FIRST}`,
  parameters: CanvasPageInput,
  success: Result,
})
  .annotate(Tool.Readonly, false)
  .annotate(Tool.Destructive, false)
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenFromOutsideClients);

const ReadCanvasTool = Tool.make("design_read_canvas", {
  ...shared,
  description: `Read one page: its frames (IDs, titles, positions, sizes, revisions, styles, root layer IDs), comment count, the work's pages and assets with font weights, its tokens (count, theme, hash; read them with design_get_tokens), its components (names, variants, text props, instance counts), the page's prototype flow starts and links, and styleSummary: the fonts, colours, type sizes, radii and spacing the work's frames use, most used first, to match when adding to it. Frames list their breakpoints (narrower widths they also design for). ${GUIDE_FIRST}`,
  parameters: CanvasPageInput,
  success: Result,
})
  .annotate(Tool.Readonly, true)
  .annotate(Tool.Destructive, false);

const CreateFolderTool = Tool.make("design_create_folder", {
  ...shared,
  description: `Create a folder for design works, optionally inside folderId. ${GUIDE_FIRST}`,
  parameters: CreateInput,
  success: Result,
})
  .annotate(Tool.Readonly, false)
  .annotate(Tool.Destructive, false)
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenFromOutsideClients);

const UpdateCanvasTool = Tool.make("design_update_canvas", {
  ...shared,
  description: `Rename, move, archive or restore a work or folder; give a work still titled "Untitled…" a real title. linkToCurrentProject ties a work to this chat's project. ${GUIDE_FIRST}`,
  parameters: Schema.Struct({
    id: CanvasId,
    title: CanvasResourceUpdateInput.fields.title,
    folderId: CanvasResourceUpdateInput.fields.folderId,
    archived: CanvasResourceUpdateInput.fields.archived,
    linkToCurrentProject: Schema.optional(Schema.Boolean),
  }),
  success: Result,
})
  .annotate(Tool.Readonly, false)
  .annotate(Tool.Destructive, false)
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenFromOutsideClients);

const DuplicateCanvasTool = Tool.make("design_duplicate_canvas", {
  ...shared,
  description: `Copy a whole work with every page and frame under a fresh id and title (comments stay behind); to copy one layer use design_edit_layers' duplicate. ${GUIDE_FIRST}`,
  parameters: CanvasDuplicateInput,
  success: Result,
})
  .annotate(Tool.Readonly, false)
  .annotate(Tool.Destructive, false)
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenFromOutsideClients);

const UpdatePagesTool = Tool.make("design_update_pages", {
  ...shared,
  description: `Create, rename, reorder, re-icon or delete pages and page-list dividers in a work; deleting a page deletes its frames, and a divider id is never a pageId. ${GUIDE_FIRST}`,
  parameters: CanvasPageChangeInput,
  success: Result,
})
  .annotate(Tool.Readonly, false)
  .annotate(Tool.Destructive, true)
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenFromOutsideClients);

const PutFrameTool = Tool.make("design_put_frame", {
  ...shared,
  description: `Create a frame (expectedRevision 0) with its width, a clear title, empty html and a frame.style holding layout and text defaults (background: the brief's ground, #FFFFFF by default for product UI); then add content one visual group per design_edit_layers call, never a whole screen here. Widths unless the user gives one: ${DEVICE_SIZES_TEXT}. Leave height out and the frame hugs its content, growing with each write; give a height only for a fixed screen (a phone viewport, a slide). To make the next screen of a flow, or a variant, pass fromFrameId: the new frame (only frame.id, title, expectedRevision 0 and optional x, y) copies that frame's size, style and layers with new IDs, beside it on the right; the result lists its textLayers and elementIds (source → copy), so retext and swap what differs with design_edit_layers. Replacing an existing frame (its current revision) gives every layer a new ID, so fix frames with design_edit_layers instead. Pass verdict after a screenshot. ${GUIDE_FIRST}`,
  parameters: Schema.Struct({
    ...CanvasPutFrameInput.fields,
    frame: Schema.Struct({
      ...DesignFramePutInput.fields,
      html: Schema.optional(DesignFramePutInput.fields.html),
      width: Schema.optional(DesignFramePutInput.fields.width),
      height: Schema.optional(DesignFrameHeight),
    }),
    fromFrameId: Schema.optional(
      DesignFrameId.annotate({
        description:
          "Copy this frame (all layers, new IDs) into the new frame instead of starting empty.",
      }),
    ),
    fromPageId: Schema.optional(
      CanvasId.annotate({ description: "The page fromFrameId is on, when not pageId." }),
    ),
    verdict: Verdict,
  }),
  success: Result,
})
  .annotate(Tool.Readonly, false)
  .annotate(Tool.Destructive, true)
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenFromOutsideClients);

const ReadLayersTool = Tool.make("design_read_layers", {
  ...shared,
  description: `Explore one frame's layers as a compact tree (tag, name, layer ID, size, text previews with their text layer IDs), narrowed by layerId and depth; format "html" only for the subtree you will rework. ${GUIDE_FIRST}`,
  parameters: Schema.Struct({
    ...FrameInput.fields,
    layerId: Schema.optional(DesignLayerId),
    depth: Schema.optional(
      Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: DESIGN_TREE_MAX_DEPTH })),
    ),
    format: Schema.optional(Schema.Literals(["tree", "html"])),
  }),
  success: TextResult,
  toModelOutput: asText,
})
  .annotate(Tool.Readonly, true)
  .annotate(Tool.Destructive, false);

const FindLayersTool = Tool.make("design_find_layers", {
  ...shared,
  description: `Find element layers on a page by text, layer name or tag (case-insensitive substring; * anchors to the whole value), or by a style value: value "#1a1a1a" finds every layer whose declared styles or SVG paint use that colour in any notation, a token set to it included; value "var(--brand)" finds the layers bound to that token; property narrows it ("color", "background", "border"). Optionally inside one frame or subtree. ${GUIDE_FIRST}`,
  parameters: Schema.Struct({
    ...CanvasPageInput.fields,
    frameId: Schema.optional(DesignFrameId),
    layerId: Schema.optional(DesignLayerId),
    text: Schema.optional(SearchText),
    name: Schema.optional(SearchText),
    tag: Schema.optional(Schema.String.check(Schema.isPattern(/^[a-zA-Z][a-zA-Z0-9]{0,15}$/))),
    value: Schema.optional(SearchText),
    property: Schema.optional(
      Schema.String.check(Schema.isPattern(/^-{0,2}[a-zA-Z][a-zA-Z0-9-]{0,79}$/)),
    ),
    limit: Schema.optional(Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 100 }))),
  }),
  success: Result,
})
  .annotate(Tool.Readonly, true)
  .annotate(Tool.Destructive, false);

const ReadCodeTool = Tool.make("design_read_code", {
  ...shared,
  description: `Export a frame or one layer's subtree as a React component (inline styles or Tailwind) to bring a design into a codebase; each component it uses becomes its own React component, used at every instance with its text props. ${GUIDE_FIRST}`,
  parameters: Schema.Struct({
    ...FrameInput.fields,
    layerId: Schema.optional(DesignLayerId),
    format: Schema.optional(Schema.Literals(["inline", "tailwind"])),
  }),
  success: TextResult,
  toModelOutput: asText,
})
  .annotate(Tool.Readonly, true)
  .annotate(Tool.Destructive, false);

const ExportTool = Tool.make("design_export", {
  ...shared,
  description: `Save frames or layers as files in this chat's workspace (directory, default "design-exports"; never outside the workspace), when the user wants files to ship or share: png, jpg or webp at scale 1, 2 or 3, svg (the HTML inside a foreignObject, fonts and images embedded), pdf (one page per target, in the order given, in one file), mp4 or webm (a video of the frame's motion, durationMs and fps optional; scale 1 or 2) or code (design_read_code's React component as .tsx). Files are named after each frame or layer unless fileName names the one file; an existing file is replaced only with overwrite: true. Returns each file's path and size. Images, svg, pdf and video need an open Matter window. ${GUIDE_FIRST}`,
  parameters: Schema.Struct({
    ...CanvasPageInput.fields,
    targets: Schema.Array(
      Schema.Struct({ frameId: DesignFrameId, layerId: Schema.optional(DesignLayerId) }),
    ).check(Schema.isMinLength(1), Schema.isMaxLength(DESIGN_CANVAS_MAX_FRAMES)),
    format: Schema.Literals(["png", "jpg", "webp", "svg", "pdf", "mp4", "webm", "code"]),
    breakpoint: AtBreakpoint(
      "Render every target at this breakpoint width (each target's frame must have it; not for code).",
    ),
    durationMs: Schema.optional(
      Schema.Int.check(Schema.isBetween({ minimum: 100, maximum: 60_000 })),
    ),
    fps: Schema.optional(Schema.Literals([24, 30, 60])),
    scale: Schema.optional(Schema.Literals([1, 2, 3])),
    codeFormat: Schema.optional(Schema.Literals(["inline", "tailwind"])),
    directory: Schema.optional(
      Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(1024)),
    ),
    fileName: Schema.optional(Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(200))),
    overwrite: Schema.optional(Schema.Boolean),
  }),
  success: Result,
})
  .annotate(Tool.Readonly, false)
  .annotate(Tool.Destructive, true)
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenFromOutsideClients);

const FontInfoTool = Tool.make("design_font_info", {
  ...shared,
  description: `Look up a font family before using it: whether it is on Google Fonts (its category, weights and styles), close names when it is not, and with workId whether the work already has it and which faces. Read-only; offline it says the catalog is unavailable. ${GUIDE_FIRST}`,
  parameters: Schema.Struct({
    family: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(120)),
    workId: Schema.optional(CanvasId),
  }),
  success: Result,
})
  .annotate(Tool.Readonly, true)
  .annotate(Tool.Destructive, false);

const ReadStylesTool = Tool.make("design_read_styles", {
  ...shared,
  description: `Get exact computed CSS and boxes (frame pixels) of up to ${CANVAS_MEASURE_MAX_STYLED_LAYERS} element layers, as an open Matter window lays them out: for code export and exact measurements. ${GUIDE_FIRST}`,
  parameters: Schema.Struct({
    ...FrameInput.fields,
    layerIds: Schema.Array(DesignLayerId).check(
      Schema.isMinLength(1),
      Schema.isMaxLength(CANVAS_MEASURE_MAX_STYLED_LAYERS),
    ),
    breakpoint: AtBreakpoint("Measure with the frame laid out at this breakpoint width."),
  }),
  success: Result,
})
  .annotate(Tool.Readonly, true)
  .annotate(Tool.Destructive, false);

// An empty Struct advertises `{"not":{"type":"null"}}`, which MCP clients and the Anthropic API reject.
const NoInput = Schema.Record(Schema.String, Schema.Never);

const ReadSelectionTool = Tool.make("design_read_selection", {
  ...shared,
  description: `Read what the user selected on the canvas beside this chat (frame and layer IDs and tags, and the breakpoint width when they selected in a breakpoint view), when that canvas is linked to this chat. ${GUIDE_FIRST}`,
  parameters: NoInput,
  success: Result,
})
  .annotate(Tool.Readonly, true)
  .annotate(Tool.Destructive, false)
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenFromOutsideClients);

/** The agent's batch: its operations' description is read while the batch is composed. */
const AgentLayersEdit = Schema.Struct({
  ...DesignLayersEditInput.fields,
  operations: DesignLayersEditInput.fields.operations.annotate({
    description:
      "At most ONE insert_html or replace_html per call (a second is refused and nothing applies): two groups are two calls. set_text, set_styles, duplicate, move and delete batch freely.",
  }),
});

const EditLayersTool = Tool.make("design_edit_layers", {
  ...shared,
  description: `Edit one frame's layers by ID, all or nothing. IMPORTANT: ONE visual group per call, with at most one insert_html or replace_html (a second is refused) of at most 20 elements (an inline SVG counts as one) or 2,000 characters, about 15 lines of HTML: a nav bar, a headline block, a list row or two, a button row, a card. Never a whole screen or section in one call: a new section is its container with the heading, then its rows in following calls (parentId the container). Take design_screenshot after each section and at least every 3 writes (a fourth write without one is refused); the user watches each write land. For repeats, duplicate the first item, or reuse a layer of any frame in this work inside insert_html as <x-clone layer-id="ID" style="overrides"></x-clone> (a copy with new IDs; the element count stays one), then retext copies with set_text on duplicates[].textLayers IDs. A piece used on several screens is a component: <x-instance component="Button" props='{"label":"Save"}'></x-instance> places one (design_components lists them). Wire a flow: set_attributes data-link-to (target frame ID) and data-link-transition ("instant", "dissolve 200ms", "slide left 300ms", "push up") on the layer a user clicks. A whole next screen is design_put_frame with fromFrameId. Every margin is 0, on h1–h6, p and lists too: space text from its neighbours with the parent's gap and inset with padding, never margin-bottom; no grid, no tables; inline SVG icons, never emoji. Fix with targeted operations, never by rewriting the frame. Operations: set_text, set_styles, set_frame_styles, set_attributes (data-name names a layer), insert_html (parentId null = frame root), duplicate, replace_html, move (keeps IDs), delete. On a frame with breakpoints, set_styles and set_frame_styles with breakpoint (a breakpoint width) restyle that width and narrower; css @media (max-width: Npx) rules do the same. Give each batch a fresh mutationId. Pass verdict after a screenshot. ${GUIDE_FIRST}`,
  parameters: Schema.Struct({
    ...CanvasEditLayersInput.fields,
    edit: AgentLayersEdit,
    verdict: Verdict,
  }),
  success: Result,
})
  .annotate(Tool.Readonly, false)
  .annotate(Tool.Destructive, true)
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenFromOutsideClients);

// Layout grids are the user's editor guides; agents never set them.
const { layoutGrid: _layoutGrid, ...agentFramePatchFields } = CanvasFrameLayoutPatch.fields;
const AgentPageLayoutInput = Schema.Struct({
  ...CanvasPageLayoutInput.fields,
  frames: Schema.optional(
    Schema.Array(Schema.Struct(agentFramePatchFields)).check(Schema.isMaxLength(48)),
  ),
});

const UpdateLayoutTool = Tool.make("design_update_layout", {
  ...shared,
  description: `Move, resize, rename, hide, lock or remove frames on a page, set the token mode a frame renders in (tokenMode; null follows its page), mark a prototype flow's first screen (flowStart: true), or set export rows. A frame with heightMode "hug" follows its content; a new height makes it fixed, heightMode "hug" makes it hug again. liveUrl links a frame to the page of the running app it is built as (a URL, or a route like "/settings" on the preview tab's site; null clears it), for design_compare. breakpoints replaces a frame's list of narrower widths it also designs for ([{name:"Tablet",width:768},{name:"Phone",width:390}]); previousWidth moves one with its overrides, and one left out loses them. ${GUIDE_FIRST}`,
  parameters: AgentPageLayoutInput,
  success: Result,
})
  .annotate(Tool.Readonly, false)
  .annotate(Tool.Destructive, true)
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenFromOutsideClients);

const AddFontTool = Tool.make("design_add_font", {
  ...shared,
  description: `Add a Google Fonts family (exact name, e.g. "Inter") to a work; returns the weights the work now has, and an error means it is not on Google Fonts. Optional: a Google Fonts family named in font-family is added on its first write (listed under fonts in the result); call this to see a family's weights first. ${GUIDE_FIRST}`,
  parameters: Schema.Struct({
    workId: CanvasId,
    family: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(120)),
  }),
  success: Result,
})
  .annotate(Tool.Readonly, false)
  .annotate(Tool.Destructive, false)
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenFromOutsideClients);

const ImportAssetTool = Tool.make("design_import_asset", {
  ...shared,
  description: `Import a PNG, JPEG, WebP, GIF or WOFF2 file from this chat's workspace into a work (2 MiB each), then use <img src="matter-asset:ASSET_ID"> or font-family 'Canvas-ASSET_ID'. Product photos, portraits and brand art: download them into the workspace with your own tools first; Matter fetches nothing. ${GUIDE_FIRST}`,
  parameters: Schema.Struct({
    workId: CanvasId,
    assetId: CanvasId,
    path: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(4096)),
  }),
  success: Result,
})
  .annotate(Tool.Readonly, false)
  .annotate(Tool.Destructive, false)
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenFromOutsideClients);

const IconsTool = Tool.make("design_icons", {
  ...shared,
  description: `Search the icon sets bundled with Matter (nothing is fetched) for paste-ready inline SVGs, several queries per call. kind "icon" (default) matches UI icons by name words ("credit card", "bell", "gear"): Tabler outlines, or Phosphor with style "filled" or "duotone"; keep one set and style per design. kind "brand" finds real company marks by name (Simple Icons: banks, card networks, payments, stores, social, software): use the real mark wherever a real company appears (account rows, payment methods, integrations, logo rows); a brand with no mark gets a designed mark, never initials in a tile. Photos are not here: download one with your own tools into this chat's workspace, then design_import_asset. ${GUIDE_FIRST}`,
  parameters: Schema.Struct({
    queries: Schema.Array(Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(80))).check(
      Schema.isMinLength(1),
      Schema.isMaxLength(12),
    ),
    kind: Schema.optional(Schema.Literals(["icon", "brand"])),
    style: Schema.optional(Schema.Literals(["outline", "filled", "duotone"])),
    set: Schema.optional(Schema.Literals(["tabler", "phosphor"])),
    size: Schema.optional(Schema.Int.check(Schema.isBetween({ minimum: 12, maximum: 96 }))),
    limit: Schema.optional(Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 6 }))),
  }),
  success: TextResult,
  toModelOutput: asText,
})
  .annotate(Tool.Readonly, true)
  .annotate(Tool.Destructive, false);

const ListCommentsTool = Tool.make("design_list_comments", {
  ...shared,
  description: `Read the comment threads the user pinned on a page (open by default); make the change, then answer with design_reply_comment. ${GUIDE_FIRST}`,
  parameters: Schema.Struct({
    ...CanvasPageInput.fields,
    status: Schema.optional(Schema.Literals(["open", "resolved", "all"])),
  }),
  success: Result,
})
  .annotate(Tool.Readonly, true)
  .annotate(Tool.Destructive, false);

const ReplyCommentTool = Tool.make("design_reply_comment", {
  ...shared,
  description: `Reply to a comment thread to say what you changed, with resolve:true when it is done; use a fresh messageId. ${GUIDE_FIRST}`,
  parameters: Schema.Struct({
    ...CanvasPageInput.fields,
    threadId: CanvasId,
    messageId: CanvasId,
    text: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(4000)),
    resolve: Schema.optional(Schema.Boolean),
  }),
  success: Result,
})
  .annotate(Tool.Readonly, false)
  .annotate(Tool.Destructive, false)
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenFromOutsideClients);

const FinishTool = Tool.make("design_finish", {
  ...shared,
  description: `MUST call this when you are done creating or editing: it ends your design session and clears the working indicator on the canvas. frameIds clears only those frames (one finished while you keep working on others). ${GUIDE_FIRST}`,
  parameters: Schema.Struct({
    frameIds: Schema.optional(Schema.Array(DesignFrameId).check(Schema.isMaxLength(48))),
  }),
  success: Result,
})
  .annotate(Tool.Readonly, false)
  .annotate(Tool.Destructive, false)
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenFromOutsideClients);

const ImportPreviewTool = Tool.make("design_import_preview", {
  ...shared,
  dependencies: [...shared.dependencies, PreviewAutomationBroker.PreviewAutomationBroker],
  description: `Snapshot the page in your preview tab (preview_open it first, or name an unclaimed tab) into a new frame on a work's page: what the viewport shows, as editable layers at the viewport's size, its images stored in the work and the Google Fonts it names added. The page is read where it runs; Matter fetches nothing. The result lists what was left out (unreadable images, iframes, CSS the canvas does not keep). Use it to start from a built screen or set a design beside it. ${GUIDE_FIRST}`,
  parameters: Schema.Struct({
    ...CanvasPageInput.fields,
    tabId: Schema.optional(PreviewTabId),
    frameId: Schema.optional(DesignFrameId),
    title: Schema.optional(TrimmedNonEmptyString.check(Schema.isMaxLength(120))),
  }),
  success: Result,
})
  .annotate(Tool.Readonly, false)
  .annotate(Tool.Destructive, false)
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenFromOutsideClients);

export const MatterDesignScreenshotTool = Tool.make("design_screenshot", {
  failure: shared.failure,
  dependencies: shared.dependencies,
  description: `See a frame (or a section with layerId, or the whole page) as an image rendered as the user sees it. MANDATORY after each section and at least every 3 writes: judge it against the guide's review checkpoints, send the one-line verdict with your next write and fix what fails; scale 2 only for small text. Needs an open Matter window. ${GUIDE_FIRST}`,
  parameters: Schema.Struct({
    ...CanvasPageInput.fields,
    frameId: Schema.optional(DesignFrameId),
    layerId: Schema.optional(DesignLayerId),
    scale: Schema.optional(Schema.Literals([1, 2])),
    maxSide: Schema.optional(Schema.Int.check(Schema.isBetween({ minimum: 256, maximum: 2048 }))),
    breakpoint: AtBreakpoint(
      "Show the frame laid out at this breakpoint width (needs frameId); review each breakpoint after adapting it.",
    ),
    time: Schema.optional(
      CanvasMotionTime.annotate({
        description:
          "Show the frame's motion paused at this many ms from its start (needs frameId); without it, the still design with no animation applied. Review motion at its key times: the start, mid-way and the end.",
      }),
    ),
  }),
  success: Schema.Struct({
    frameId: Schema.NullOr(Schema.String),
    layerId: Schema.NullOr(Schema.String),
    time: Schema.optional(Schema.Finite),
    breakpoint: Schema.optional(Schema.Int),
    review: Schema.String,
    screenshot: Schema.Struct({
      mimeType: Schema.Literals(["image/png", "image/jpeg"]),
      data: Schema.String,
      width: Schema.Int,
      height: Schema.Int,
    }),
  }),
})
  .annotate(Tool.Readonly, true)
  .annotate(Tool.Destructive, false);

export const MatterDesignReadImageTool = Tool.make("design_read_image", {
  failure: shared.failure,
  dependencies: shared.dependencies,
  description: `See the image an element layer paints (an <img> or a background url()) as stored, with its asset id, MIME type and pixel size: to check an imported photo or reuse its asset id. ${GUIDE_FIRST}`,
  parameters: Schema.Struct({ ...FrameInput.fields, layerId: DesignLayerId }),
  success: Schema.Struct({
    workId: Schema.String,
    pageId: Schema.String,
    frameId: Schema.String,
    layerId: Schema.String,
    assetId: Schema.NullOr(Schema.String),
    source: Schema.String,
    image: Schema.Struct({
      mimeType: Schema.Literals(["image/png", "image/jpeg", "image/webp", "image/gif"]),
      data: Schema.String,
      width: Schema.Int,
      height: Schema.Int,
    }),
  }),
})
  .annotate(Tool.Readonly, true)
  .annotate(Tool.Destructive, false);

const CompareImage = Schema.Struct({
  mimeType: Schema.Literals(["image/png", "image/jpeg"]),
  data: Schema.String,
  width: Schema.Int,
  height: Schema.Int,
});

/** Matter fork: a coding agent checks its build against the design; it needs no design guide. */
export const MatterDesignCompareTool = Tool.make("design_compare", {
  failure: shared.failure,
  dependencies: [...shared.dependencies, PreviewAutomationBroker.PreviewAutomationBroker],
  description:
    "Check the page you built against its design: returns two images, the design frame as Matter renders it and the live page in your preview tab, sized to the frame's width. Uses the frame's liveUrl (set with design_update_layout) unless url gives one; a route like /settings opens on the preview tab's site. Call it after building or changing a screen from a design, fix what differs, and compare again. Needs an open Matter window and the preview browser.",
  parameters: Schema.Struct({
    ...FrameInput.fields,
    url: Schema.optional(DesignFrameLiveUrl),
    tabId: Schema.optional(PreviewTabId),
  }),
  success: Schema.Struct({
    workId: Schema.String,
    pageId: Schema.String,
    frameId: Schema.String,
    title: Schema.String,
    frameSize: Schema.Struct({ width: Schema.Int, height: Schema.Int }),
    url: Schema.String,
    tabId: Schema.String,
    viewport: Schema.NullOr(Schema.Struct({ width: Schema.Int, height: Schema.Int })),
    review: Schema.String,
    design: CompareImage,
    live: CompareImage,
  }),
})
  .annotate(Tool.Readonly, false)
  .annotate(Tool.Destructive, false)
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenFromOutsideClients);

const HandoffTool = Tool.make("design_handoff", {
  ...shared,
  description: `Hand a finished frame (or one element layer) to a coding agent to build in the codebase, when the user asks to build, implement or ship a design. The agent gets the design's link, the tokens it reads, its reference code and its screenshot, and is told to use the project's own components and tokens. target "new_thread" starts a thread in a new worktree of the work's project with your model and modes; "linked_chat" queues it in a chat linked to the work (threadId, default the most recent). Returns the thread and its link. ${GUIDE_FIRST}`,
  parameters: Schema.Struct({
    ...FrameInput.fields,
    layerId: Schema.optional(DesignLayerId),
    target: Schema.Literals(["new_thread", "linked_chat"]),
    threadId: Schema.optional(ThreadId),
  }),
  success: Result,
  dependencies: [
    ...shared.dependencies,
    ThreadLaunchService.ThreadLaunchService,
    GitVcsDriver.GitVcsDriver,
    FileSystem.FileSystem,
    Path.Path,
    ServerConfig.ServerConfig,
    ServerSettings.ServerSettingsService,
    ProviderRegistry.ProviderRegistry,
    DocumentText.DocumentText,
    SecureRandom.SecureRandom,
  ],
})
  .annotate(Tool.Readonly, false)
  .annotate(Tool.Destructive, false)
  .annotate(Tool.OpenWorld, true)
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenFromOutsideClients);

/** Tools whose results carry an image, registered so it reaches the model as image content. */
export const MatterDesignImageToolkit = Toolkit.make(
  MatterDesignScreenshotTool,
  MatterDesignReadImageTool,
  MatterDesignCompareTool,
);

export const MatterDesignToolkit = Toolkit.make(
  GuideTool,
  ListTool,
  CreateCanvasTool,
  OpenCanvasTool,
  ReadCanvasTool,
  GetTokensTool,
  SetTokensTool,
  ImportProjectTokensTool,
  ComponentsTool,
  CreateComponentTool,
  CreateFolderTool,
  UpdateCanvasTool,
  DuplicateCanvasTool,
  UpdatePagesTool,
  PutFrameTool,
  ReadLayersTool,
  FindLayersTool,
  ReadCodeTool,
  ReadStylesTool,
  ExportTool,
  FontInfoTool,
  ReadSelectionTool,
  EditLayersTool,
  UpdateLayoutTool,
  AddFontTool,
  ImportAssetTool,
  IconsTool,
  ListCommentsTool,
  ReplyCommentTool,
  FinishTool,
  HandoffTool,
  ImportPreviewTool,
);
