import "~/index.css";
import "../../../../../matter/design.css";
import "../../../../../matter/design-chat.css";

import { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { CanvasAsset } from "@t3tools/contracts/matterDesign/canvasLibrary";
import type { DesignFrame } from "@t3tools/contracts/matterDesign/designCanvas";
import { describe, expect, it, vi } from "vite-plus/test";

import { render } from "../../../test/render";
import { useCanvasPreviewContext } from "./canvasAssets";
import { CanvasFrameStrip } from "./CanvasFrameStrip";
import { CanvasSelectionCard, useCanvasSelectionCard } from "./CanvasSelectionChip";
import { useCanvasEditorStore } from "./canvasStores";
import { CanvasCacheProvider, createCanvasCache, storeCanvasWork } from "./canvasWorkCache";
import { workOf } from "./designChatTestFixtures";
import type { MatterDesignRpcApi } from "./rpc/matterDesignRpcApi";

// A 1×1 PNG.
const PNG =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";
const sha = (char: string) => char.repeat(64);
const assets: CanvasAsset[] = [
  {
    id: "inter",
    name: "Inter",
    mimeType: "font/woff2",
    sizeBytes: 4,
    sha256: sha("a"),
    font: { family: "Inter", weight: "400", style: "normal" },
  },
  { id: "hero", name: "Hero", mimeType: "image/png", sizeBytes: 68, sha256: sha("b") },
];
const frame: DesignFrame = {
  id: "f1",
  title: "Pricing card",
  x: 0,
  y: 0,
  width: 300,
  height: 200,
  revision: 1,
  style: "background:#fff",
  layers: {
    roots: ["title", "image"],
    nodes: [
      // Only the work's own family, as agents write it: without the font it falls to serif.
      {
        id: "title",
        type: "element",
        tag: "h2",
        attributes: { style: "font-family:Inter" },
        children: ["text"],
      },
      { id: "text", type: "text", text: "Pro plan" },
      {
        id: "image",
        type: "element",
        tag: "img",
        attributes: { src: "matter-asset:hero", style: "width:40px;height:40px" },
        children: [],
      },
    ],
  },
};
const work = { ...workOf([frame]), assets };

function setup() {
  const api = {
    getAsset: vi.fn(async ({ assetId }: { workId: string; assetId: string }) => {
      const asset = assets.find((item) => item.id === assetId)!;
      return {
        assetId,
        sha256: asset.sha256,
        mimeType: asset.mimeType,
        data: assetId === "hero" ? PNG : "d09GMg==",
      };
    }),
    setChatSelection: vi.fn(async () => undefined),
  };
  const cache = createCanvasCache(
    api as unknown as MatterDesignRpcApi,
    EnvironmentId.make("env-strip"),
  );
  return { api, cache };
}

function TurnCardStrip() {
  const context = useCanvasPreviewContext("work1", assets);
  return <CanvasFrameStrip frames={[frame]} context={context} />;
}

function ComposerChip({ threadId }: { threadId: ThreadId }) {
  const card = useCanvasSelectionCard(threadId);
  return card ? <CanvasSelectionCard card={card} /> : null;
}

const preview = (root: ParentNode = document) =>
  root.querySelector<HTMLElement>("[inert]")!.shadowRoot!;

describe("design frame strip", () => {
  it("shows three frames and a +N tile in the strip's style past four frames", async () => {
    const many = Array.from({ length: 6 }, (_, index) => ({
      ...frame,
      id: `f${index}`,
      title: `Longer localized frame title ${index}`,
      x: index * 400,
    }));
    const opened = vi.fn();
    await using screen = await render(
      <div className="w-[300px]">
        <CanvasFrameStrip frames={many} onOpenFrame={opened} />
      </div>,
    );
    const strip = screen.container.querySelector<HTMLElement>("[data-canvas-frame-strip]")!;
    const more = strip.querySelector<HTMLButtonElement>("[data-canvas-strip-more]")!;
    expect(strip.querySelectorAll("button:not([data-canvas-strip-more])")).toHaveLength(3);
    expect(more.querySelector("span.rounded-sm")!.textContent).toBe("+3");
    expect(more.getAttribute("aria-label")).toBe("3 more frames");
    // The tile is the frames' height and stays inside the strip.
    const thumb = strip.querySelector("button span.rounded-sm")!.getBoundingClientRect();
    const tile = more.querySelector("span.rounded-sm")!.getBoundingClientRect();
    expect(strip.querySelector("button")!.getAttribute("aria-label")).toBe(many[0]!.title);
    // The frames carry no inner labels: the card's title names the canvas.
    expect(strip.textContent).not.toContain("Longer localized");
    expect(Math.round(tile.height)).toBe(Math.round(thumb.height));
    expect(tile.top).toBeCloseTo(thumb.top, 0);
    expect(tile.right).toBeLessThanOrEqual(strip.getBoundingClientRect().right);
    more.click();
    expect(opened).toHaveBeenCalledWith(many[3]);

    // Four frames still fit, with no tile.
    await screen.rerender(
      <CanvasFrameStrip
        frames={Array.from({ length: 4 }, (_, index) => ({ ...frame, id: `g${index}` }))}
      />,
    );
    expect(screen.container.querySelector("[data-canvas-strip-more]")).toBeNull();
  });

  it("fills the strip's width and crops a desktop frame from the top", async () => {
    const tall = { ...frame, width: 1440, height: 1178 };
    await using screen = await render(
      <div className="w-[300px]">
        <CanvasFrameStrip frames={[tall]} />
      </div>,
    );
    const strip = screen.container.querySelector<HTMLElement>("[data-canvas-frame-strip]")!;
    const box = strip.getBoundingClientRect();
    const thumb = strip.querySelector("span.rounded-sm")!.getBoundingClientRect();
    expect(thumb.top - box.top).toBeCloseTo(12, 0);
    expect(thumb.width).toBeCloseTo(268, 0);
    expect(thumb.bottom).toBeGreaterThan(box.bottom);
  });

  it("keeps equal side insets in a card narrower than 300px, as in a slim design rail", async () => {
    const tall = { ...frame, width: 1440, height: 1178 };
    await using screen = await render(
      <div className="w-[252px]">
        <CanvasFrameStrip frames={[tall]} />
      </div>,
    );
    const strip = screen.container.querySelector<HTMLElement>("[data-canvas-frame-strip]")!;
    await vi.waitFor(() => {
      const box = strip.getBoundingClientRect();
      const thumb = strip.querySelector("span.rounded-sm")!.getBoundingClientRect();
      expect(thumb.left - box.left).toBeCloseTo(16, 0);
      expect(box.right - thumb.right).toBeCloseTo(16, 0);
    });
  });

  it("fades its bottom edge out with a mask, never a film of another colour", async () => {
    await using screen = await render(
      <div className="w-[300px]">
        <CanvasFrameStrip frames={[{ ...frame, width: 1440, height: 1178 }]} />
      </div>,
    );
    const strip = screen.container.querySelector<HTMLElement>("[data-canvas-frame-strip]")!;
    const style = getComputedStyle(strip);
    expect(style.maskImage).toMatch(/^linear-gradient\(.*rgba\(0, 0, 0, 0\)\)$/);
    // Nothing is painted over the frames: they fade into whatever surface the card has.
    expect(getComputedStyle(strip, "::after").content).toBe("none");
  });

  it("draws a turn card's thumbnails with the work's fonts and images", async () => {
    const { api, cache } = setup();
    await using screen = await render(
      <CanvasCacheProvider cache={cache}>
        <TurnCardStrip />
      </CanvasCacheProvider>,
    );
    // The face is fetched and the design's "Inter" maps to it, as on the canvas.
    await vi.waitFor(() =>
      expect(api.getAsset).toHaveBeenCalledWith({ workId: "work1", assetId: "inter" }),
    );
    const root = preview(screen.container);
    await vi.waitFor(() =>
      expect(getComputedStyle(root.querySelector("h2")!).fontFamily).toMatch(/MatterCanvas \d+/),
    );
    await vi.waitFor(() =>
      expect(root.querySelector("img")!.getAttribute("src")).toMatch(/^blob:/),
    );
  });

  it("without the work's context the thumbnail still renders, its families as written", async () => {
    await using screen = await render(<CanvasFrameStrip frames={[frame]} />);
    const root = preview(screen.container);
    const title = root.querySelector("h2")!;
    expect(title.textContent).toBe("Pro plan");
    expect(getComputedStyle(title).fontFamily).not.toContain("MatterCanvas");
    expect(root.querySelector("img")!.hasAttribute("src")).toBe(false);
  });
});

describe("design selection chip", () => {
  it("shows the selection on one line and keeps the server's copy until the last composer goes", async () => {
    const { api, cache } = setup();
    storeCanvasWork(cache, work);
    const threadId = ThreadId.make("chat1");
    const release = useCanvasEditorStore.getState().showBeside(threadId, "work1");
    useCanvasEditorStore
      .getState()
      .setSelection("work1", "page1", [{ kind: "frame", frameId: "f1" }]);
    using _cleanup = {
      [Symbol.dispose]() {
        release();
        useCanvasEditorStore.getState().setSelection("work1", "page1", []);
      },
    };
    const chip = () => (
      <CanvasCacheProvider cache={cache}>
        <ComposerChip threadId={threadId} />
      </CanvasCacheProvider>
    );
    await using screen = await render(chip());
    await expect.element(screen.getByText("Pricing card", { exact: true })).toBeVisible();
    const chipBox = screen.container
      .querySelector("[data-matter-design-selection-chip]")!
      .getBoundingClientRect();
    expect(chipBox.height).toBe(28);
    // No thumbnail: nothing letterboxes a frame inside the composer.
    expect(
      screen.container.querySelector("[data-matter-design-selection-chip] [inert]"),
    ).toBeNull();
    const clear = { threadId, workId: "work1", pageId: "page1", items: [] };
    await vi.waitFor(() =>
      expect(api.setChatSelection).toHaveBeenCalledWith({
        ...clear,
        items: [{ frameId: "f1", layerId: null }],
      }),
    );
    // The main and embedded composers can both show the chat: only the last one clears it.
    await using other = await render(chip());
    await screen.unmount();
    expect(api.setChatSelection).not.toHaveBeenCalledWith(clear);
    await other.unmount();
    await vi.waitFor(() => expect(api.setChatSelection).toHaveBeenCalledWith(clear));
  });

  it("cuts a long name before its last segment, never on a dangling separator", async () => {
    const card = {
      kind: "layer" as const,
      label: "Main · Analytics Overview - Desktop",
      remove: () => {},
    };
    await using screen = await render(
      <div className="w-[200px]">
        <CanvasSelectionCard card={card} />
      </div>,
    );
    const chip = screen.container.querySelector<HTMLElement>(
      "[data-matter-design-selection-chip]",
    )!;
    const head = chip.querySelector<HTMLElement>("[data-matter-design-selection-chip-head]")!;
    expect(head.textContent).toBe("Main · Analytics Overview");
    expect(head.scrollWidth).toBeGreaterThan(head.clientWidth);
    // The last segment stays whole after the cut.
    await expect.element(screen.getByText("- Desktop")).toBeVisible();
    expect(chip.getBoundingClientRect().right).toBeLessThanOrEqual(
      200 + chip.parentElement!.getBoundingClientRect().left,
    );
  });

  it("drops the chip, and the selection the agent gets, when the user removes it", async () => {
    const { api, cache } = setup();
    storeCanvasWork(cache, work);
    const threadId = ThreadId.make("chat2");
    const release = useCanvasEditorStore.getState().showBeside(threadId, "work1");
    useCanvasEditorStore
      .getState()
      .setSelection("work1", "page1", [{ kind: "frame", frameId: "f1" }]);
    using _cleanup = {
      [Symbol.dispose]() {
        release();
        useCanvasEditorStore.getState().setSelection("work1", "page1", []);
      },
    };
    await using screen = await render(
      <CanvasCacheProvider cache={cache}>
        <ComposerChip threadId={threadId} />
      </CanvasCacheProvider>,
    );
    await screen.getByRole("button", { name: "Don't send this selection" }).click();
    await expect.element(screen.getByText("Pricing card")).not.toBeInTheDocument();
    await vi.waitFor(() =>
      expect(api.setChatSelection).toHaveBeenLastCalledWith({
        threadId,
        workId: "work1",
        pageId: "page1",
        items: [],
      }),
    );
  });
});
