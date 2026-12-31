import type {
  CanvasCommentThread,
  CanvasWork,
} from "@t3tools/contracts/matterDesign/canvasLibrary";
import type { DesignFrame } from "@t3tools/contracts/matterDesign/designCanvas";
import { describe, expect, it } from "vite-plus/test";

import { designAskChat, designFramePins, isDesignCommentUnread } from "./canvasPresentation";
import {
  DESIGN_FRAME_CSP,
  designFrameAssetIds,
  designFrameDocument,
  designFrameMode,
  designStyleForWebView,
  isDarkDesignMode,
  type LoadedDesignAsset,
} from "./designFrameHtml";

const frame = (nodes: DesignFrame["layers"]["nodes"], style = ""): DesignFrame =>
  ({
    id: "f1",
    title: "Frame",
    width: 390,
    height: 844,
    style,
    layers: { roots: [nodes[0]!.id], nodes },
  }) as unknown as DesignFrame;

const work = (overrides: Partial<CanvasWork> = {}) =>
  ({
    id: "w1",
    assets: [],
    tokens: [],
    tokenLibraries: [],
    chats: [],
    pages: [],
    ...overrides,
  }) as unknown as CanvasWork;

const render = (target: DesignFrame, assets = new Map<string, LoadedDesignAsset>()) =>
  designFrameDocument({
    work: work(),
    frame: target,
    mode: "light",
    dark: false,
    assets,
    layout: { kind: "fit", width: 195, height: 422 },
    appDark: false,
  });

describe("designStyleForWebView", () => {
  it("drops remote urls, blocked properties and functions, keeps the rest", () => {
    const none = () => null;
    expect(designStyleForWebView("color:red;background:url(https://x.test/a.png)", none)).toBe(
      "color:red",
    );
    expect(designStyleForWebView("pointer-events:auto;cursor:pointer;margin:4px", none)).toBe(
      "margin:4px",
    );
    expect(designStyleForWebView("width:attr(data-w)", none)).toBe("");
  });

  it("inlines work assets and reads viewport units as the frame", () => {
    const asset = (id: string) => (id === "a1" ? "data:image/png;base64,AAAA" : null);
    expect(designStyleForWebView("background:url(matter-asset:a1)", asset)).toBe(
      'background:url("data:image/png;base64,AAAA")',
    );
    expect(designStyleForWebView("height:100vh;width:50dvw", asset)).toBe(
      "height:100cqh;width:50cqw",
    );
  });
});

describe("designFrameDocument", () => {
  it("allows nothing but inline styles and data images and fonts", () => {
    const html = render(
      frame([
        { id: "l1", type: "element", tag: "div", attributes: {}, children: ["t1"] },
        { id: "t1", type: "text", text: "<script>alert(1)</script>" },
      ]),
    );
    expect(html).toContain(`content="${DESIGN_FRAME_CSP}"`);
    expect(html).not.toContain("<script>");
    expect(html).toContain("&lt;script&gt;");
  });

  it("drops tags outside the canvas's set, handlers and hidden layers' content", () => {
    const html = render(
      frame([
        {
          id: "l1",
          type: "element",
          tag: "div",
          attributes: { onclick: "steal()" },
          children: ["l2", "l3"],
        },
        {
          id: "l2",
          type: "element",
          tag: "iframe",
          attributes: { src: "https://x" },
          children: [],
        },
        {
          id: "l3",
          type: "element",
          tag: "p",
          attributes: { "data-hidden": "true" },
          children: [],
        },
      ]),
    );
    expect(html).not.toContain("onclick");
    expect(html).not.toContain("iframe");
    expect(html).toContain("display:none!important");
  });

  it("inlines a referenced image asset and leaves an unknown one out", () => {
    const target = frame([
      {
        id: "l1",
        type: "element",
        tag: "img",
        attributes: { src: "matter-asset:a1" },
        children: [],
      },
    ]);
    const assets = new Map<string, LoadedDesignAsset>([
      [
        "a1",
        {
          id: "a1",
          name: "a.png",
          mimeType: "image/png",
          sizeBytes: 4,
          sha256: "x",
          data: "AAAA",
        } as LoadedDesignAsset,
      ],
    ]);
    expect(render(target, assets)).toContain('src="data:image/png;base64,AAAA"');
    expect(render(target)).not.toContain("src=");
  });
});

describe("designFrameAssetIds", () => {
  it("names images the frame uses and fonts its styles name", () => {
    const target = frame([
      {
        id: "l1",
        type: "element",
        tag: "div",
        attributes: { style: "font-family:Orbit Sans;background:url(matter-asset:img)" },
        children: [],
      },
    ]);
    const assets = [
      { id: "img", mimeType: "image/png" },
      { id: "font", mimeType: "font/woff2", font: { family: "Orbit Sans" } },
      { id: "other", mimeType: "font/woff2", font: { family: "Unused" } },
    ];
    expect([...designFrameAssetIds(work({ assets } as never), target)].sort()).toEqual([
      "font",
      "img",
    ]);
  });
});

describe("modes", () => {
  it("follows frame, then page, then work, then the first mode", () => {
    const w = work({ tokenTheme: "dark" } as never);
    expect(designFrameMode(w, undefined, undefined)).toBe("dark");
    expect(designFrameMode(w, { tokenMode: "light" } as never, undefined)).toBe("light");
    expect(designFrameMode(work(), undefined, { tokenMode: "dark" } as never)).toBe("dark");
    expect(isDarkDesignMode(work(), "dark")).toBe(true);
    expect(isDarkDesignMode(work(), "light")).toBe(false);
  });
});

const thread = (overrides: Partial<CanvasCommentThread>): CanvasCommentThread =>
  ({
    id: "c1",
    frameId: "f1",
    layerId: null,
    x: 10,
    y: 20,
    status: "open",
    createdAt: "2026-12-01T10:00:00.000Z",
    updatedAt: "2026-12-01T10:00:00.000Z",
    messages: [
      { id: "m1", author: { kind: "user" }, text: "Hi", createdAt: "2026-12-01T10:00:00.000Z" },
    ],
    ...overrides,
  }) as CanvasCommentThread;

describe("comments", () => {
  it("counts an agent reply after the last read as unread", () => {
    const reply = {
      id: "m2",
      author: { kind: "agent", threadId: "t1" },
      text: "Done",
      createdAt: "2026-12-01T11:00:00.000Z",
    } as const;
    const replied = thread({ messages: [...thread({}).messages, reply as never] });
    expect(isDesignCommentUnread(thread({}))).toBe(false);
    expect(isDesignCommentUnread(replied)).toBe(true);
    expect(isDesignCommentUnread({ ...replied, readAt: "2026-12-01T12:00:00.000Z" })).toBe(false);
  });

  it("asks the page's newest chat, else the work's", () => {
    const chats = [
      { threadId: "a", pageId: "p1", usedAt: "2026-12-01T10:00:00.000Z" },
      { threadId: "b", pageId: "p2", usedAt: "2026-12-02T10:00:00.000Z" },
      { threadId: "c", pageId: "p1", usedAt: "2026-12-01T12:00:00.000Z" },
    ];
    const w = work({ chats } as never);
    expect(designAskChat(w, "p1")).toBe("c");
    expect(designAskChat(w, "p3")).toBe("b");
    expect(designAskChat(work(), "p1")).toBeNull();
  });

  it("numbers a frame's open pins oldest first", () => {
    const page = {
      comments: [
        thread({ id: "late", createdAt: "2026-12-02T00:00:00.000Z" }),
        thread({ id: "early" }),
        thread({ id: "done", status: "resolved" }),
        thread({ id: "elsewhere", frameId: "f2" }),
      ],
    };
    expect(designFramePins(page, "f1").map((pin) => [pin.id, pin.label])).toEqual([
      ["early", "1"],
      ["late", "2"],
    ]);
  });
});
