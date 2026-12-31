import type { CanvasWork } from "@t3tools/contracts/matterDesign/canvasLibrary";
import type { DesignLayerEdit } from "@t3tools/contracts/matterDesign/designCanvas";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import { figmaClipboardHtml, figmaHtml } from "../lib/figmaClipboardFixtures";
import { toastManager } from "../../ui/toast";
import type { CanvasCache } from "../canvasWorkCache";
import { pasteIntoCanvas, readPaste } from "./canvasClipboard";
import type { CanvasCommands } from "./canvasCommands";
import type { CanvasEditorApi } from "./CanvasEditorContext";
import { addCanvasFonts } from "./figmaPaste";

const guid = (localID: number) => ({ sessionID: 1, localID });
const at = (x: number, y: number) => ({ m00: 1, m01: 0, m02: x, m10: 0, m11: 1, m12: y });
const under = (parent: number, position: string) => ({ guid: guid(parent), position });
const PAGE = [
  { guid: guid(0), type: "DOCUMENT", name: "Document" },
  { guid: guid(1), type: "CANVAS", name: "Page 1", parentIndex: under(0, "!") },
];
const frame = (localID: number, name: string, x: number, fields: Record<string, unknown> = {}) => ({
  guid: guid(localID),
  parentIndex: under(1, String.fromCharCode(96 + localID)),
  type: "FRAME",
  name,
  size: { x: 200, y: 100 },
  transform: at(x, 0),
  ...fields,
});
const text = {
  guid: guid(9),
  parentIndex: under(2, "a"),
  type: "TEXT",
  name: "Hello",
  size: { x: 50, y: 20 },
  transform: at(10, 10),
  fontName: { family: "Inter", style: "Regular", postscript: "" },
  fontSize: 14,
  textData: { characters: "Hello" },
};
const transfer = (flavours: Record<string, string>, files: File[] = []) => ({
  files: files as unknown as FileList,
  getData: (type: string) => flavours[type] ?? "",
});

type Run = Parameters<CanvasEditorApi["run"]>[0];
function fakeEditor(selection: CanvasEditorApi["selection"] = []) {
  const runs: Run[] = [];
  const selected: unknown[] = [];
  const editor = {
    readOnly: false,
    selection,
    work: { id: "work_1", assets: [] },
    page: { id: "page_1", frames: [] },
    batch: <A>(task: () => Promise<A>) => task(),
    run: async (change: Run) => {
      runs.push(change);
      return { createdNodeIds: ["layer_1"], work: {} };
    },
    select: (items: unknown) => selected.push(items),
  } as unknown as CanvasEditorApi;
  const created: { rect: unknown; html: string }[] = [];
  const addFonts = vi.fn(async (_families: readonly string[]) => ["Proxima Nova"]);
  const commands = {
    addFonts,
    createFrame: async (rect: unknown, html = "") => {
      created.push({ rect, html });
      return null;
    },
  } as unknown as CanvasCommands;
  return { editor, commands, runs, selected, created, addFonts };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("pasting from Figma", () => {
  it("reads Figma's HTML before an image Figma may put beside it", () => {
    const html = figmaClipboardHtml({ nodeChanges: [...PAGE, frame(2, "Card", 0)] as never });
    const image = new File([new Uint8Array(4)], "figma.png", { type: "image/png" });
    const content = readPaste(transfer({ "text/html": html, "text/plain": "Card" }, [image]));
    expect(content?.kind).toBe("figma");
    expect(
      content?.kind === "figma" && content.paste !== "unreadable" && content.paste.roots[0]?.name,
    ).toBe("Card");
    expect(readPaste(transfer({ "text/html": figmaHtml(Uint8Array.of(1, 2, 3)) }))).toEqual({
      kind: "figma",
      paste: "unreadable",
    });
  });

  it("makes copied frames into frames at their size, keeping their layout, in one undo step", async () => {
    const html = figmaClipboardHtml({
      nodeChanges: [
        ...PAGE,
        frame(2, "Home", 0, {
          fillPaints: [
            { type: "SOLID", color: { r: 1, g: 0, b: 0, a: 1 }, opacity: 1, visible: true },
          ],
        }),
        frame(3, "Settings", 300),
        text,
      ] as never,
    });
    const content = readPaste(transfer({ "text/html": html }))!;
    const { editor, commands, runs, selected, addFonts } = fakeEditor();
    const toast = vi.spyOn(toastManager, "add");
    await pasteIntoCanvas(editor, commands, content, { x: 1000, y: 500 });
    const [restore, ...edits] = runs;
    expect(restore).toMatchObject({
      kind: "restore",
      frames: [
        { title: "Home", x: 750, y: 450, width: 200, height: 100 },
        { title: "Settings", x: 1050, y: 450, width: 200, height: 100 },
      ],
    });
    const operations = edits.map((run) => (run.kind === "edit" ? run.operations : []));
    expect(operations[0]).toEqual([
      { type: "set_frame_styles", styles: { background: "#ff0000", overflow: "hidden" } },
      { type: "insert_html", parentId: null, html: expect.stringContaining(">Hello</p>") },
    ] satisfies DesignLayerEdit[]);
    expect(operations[1]).toEqual([
      { type: "set_frame_styles", styles: { background: "transparent", overflow: "hidden" } },
    ]);
    expect(selected).toHaveLength(1);
    expect(addFonts).toHaveBeenCalledWith(["Inter"]);
    expect(toast).toHaveBeenCalledWith(
      expect.objectContaining({
        type: "warning",
        description: "Text in these fonts uses a fallback: Proxima Nova",
      }),
    );
  });

  it("pastes into the selection as layers, and says what it left out", async () => {
    const html = figmaClipboardHtml({
      nodeChanges: [
        ...PAGE,
        {
          guid: guid(5),
          parentIndex: under(1, "a"),
          type: "RECTANGLE",
          name: "Photo",
          size: { x: 40, y: 40 },
          transform: at(0, 0),
          fillPaints: [{ type: "IMAGE", opacity: 1, visible: true }],
        },
      ] as never,
    });
    const { editor, commands, runs, addFonts } = fakeEditor([
      { kind: "frame", frameId: "frame_a" },
    ]);
    addFonts.mockResolvedValue([]);
    (editor as { layers: unknown }).layers = () => ({ parent: new Map(), nodes: new Map() });
    (editor as { frame: unknown }).frame = () => ({ id: "frame_a" });
    const inserted: string[] = [];
    (commands as { insertIntoFrame: unknown }).insertIntoFrame = async (
      _id: string,
      html: string,
    ) => inserted.push(html);
    const toast = vi.spyOn(toastManager, "add");
    await pasteIntoCanvas(editor, commands, readPaste(transfer({ "text/html": html }))!, {
      x: 0,
      y: 0,
    });
    expect(runs).toEqual([]);
    expect(inserted).toEqual([
      '<div data-name="Photo" style="position:absolute;left:0;top:0;width:40px;height:40px;background:#e5e5e5"></div>',
    ]);
    expect(toast).toHaveBeenCalledWith(
      expect.objectContaining({
        description: "An image fill became a gray placeholder: Figma does not copy image files",
      }),
    );
  });

  it("puts copied layers that are not frames in a frame of their size", async () => {
    const html = figmaClipboardHtml({
      nodeChanges: [
        ...PAGE,
        { ...text, parentIndex: under(1, "a"), transform: at(500, 300) },
      ] as never,
    });
    const { editor, commands, created } = fakeEditor();
    vi.spyOn(toastManager, "add");
    await pasteIntoCanvas(editor, commands, readPaste(transfer({ "text/html": html }))!, {
      x: 100,
      y: 100,
    });
    expect(created).toEqual([
      {
        rect: { x: 75, y: 90, width: 50, height: 20 },
        html: expect.stringMatching(
          /^<p data-name="Hello" style="position:absolute;left:0;top:0;width:50px;height:20px;/,
        ),
      },
    ]);
  });

  it("reports a copy it cannot read instead of pasting nothing", async () => {
    const { editor, commands, runs } = fakeEditor();
    const toast = vi.spyOn(toastManager, "add");
    await pasteIntoCanvas(editor, commands, { kind: "figma", paste: "unreadable" }, { x: 0, y: 0 });
    expect(runs).toEqual([]);
    expect(toast).toHaveBeenCalledWith(
      expect.objectContaining({ type: "error", title: "Could not read this copy from Figma" }),
    );
  });

  it("adds Google Fonts families the work lacks and reports the rest", async () => {
    const addFont = vi.fn(async () => ({}) as CanvasWork);
    const cache = {
      environmentId: null,
      api: {
        fontCatalog: async () => ({
          available: true,
          families: [
            {
              family: "Space Grotesk",
              category: "sans-serif",
              weights: [400],
              italic: false,
              variable: false,
            },
          ],
        }),
        addFont,
      },
    } as unknown as CanvasCache;
    const work = {
      id: "work_1",
      assets: [{ id: "a", mimeType: "font/woff2", font: { family: "Inter" } }],
    } as unknown as CanvasWork;
    const missing = await addCanvasFonts(cache, work, [
      "Inter",
      "space grotesk",
      "SF Pro Display",
      "Helvetica",
    ]);
    expect(addFont).toHaveBeenCalledWith({ workId: "work_1", family: "Space Grotesk" });
    expect(missing).toEqual(["SF Pro Display"]);
  });
});
