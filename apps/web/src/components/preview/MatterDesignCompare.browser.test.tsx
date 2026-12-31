import "~/index.css";

import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { describe, expect, it, vi } from "vite-plus/test";

import { render } from "../../../test/render";
import { useBrowserSurfaceStore } from "~/browser/browserSurfaceStore";
import type { ServerBrowserHandle } from "~/browser/ServerBrowserSurface";
import {
  designCompareKey,
  showDesignComparison,
  useDesignCompareStore,
} from "../matterDesign/compare/designCompareStore";
import { MatterDesignCompareBody } from "./MatterDesignCompare.matter";

const threadRef = scopeThreadRef(EnvironmentId.make("env-compare"), ThreadId.make("chat1"));
const runtimeTabId = "runtime-tab";
const key = designCompareKey(threadRef, "tab1");

function presentPage(content: { x: number; y: number; width: number; height: number }) {
  useBrowserSurfaceStore.setState({
    byTabId: {
      [runtimeTabId]: {
        rect: { x: 0, y: 0, width: 800, height: 600 },
        visible: true,
        zIndex: 30,
        content: { ...content, scale: 0.5, scrollLeft: 0, scrollTop: 0 },
        fittedSourceContent: null,
        fitSourceContent: false,
        cornerRadius: 0,
        updatedAt: 0,
        owner: null,
      },
    },
  });
}

const body = (
  <MatterDesignCompareBody
    bodyRef={null}
    threadRef={threadRef}
    tabId="tab1"
    runtimeTabId={runtimeTabId}
    zoomFactor={1}
    serverSurface={null}
  >
    <p>Live page</p>
  </MatterDesignCompareBody>
);

const overlay = () =>
  document.querySelector<HTMLElement>("[data-design-compare-overlay]") ?? undefined;

/** Both module stores back to empty when the test ends. */
const resetStores = () => ({
  [Symbol.dispose]: () => {
    useDesignCompareStore.setState({ byTab: {}, candidate: null });
    useBrowserSurfaceStore.setState({ byTabId: {} });
  },
});

describe("Compare with build in the preview", () => {
  it("renders only the body while the tab compares nothing", async () => {
    using _stores = resetStores();
    await using screen = await render(<div className="flex h-[600px] w-[800px]">{body}</div>);
    await expect.element(screen.getByText("Live page")).toBeVisible();
    expect(document.querySelector("[data-design-compare-toolbar]")).toBeNull();
  });

  it("lays the frame over the page's viewport at page pixels, fades it and switches modes", async () => {
    using _stores = resetStores();
    presentPage({ x: 100, y: 40, width: 640, height: 400 });
    showDesignComparison(key, {
      title: "Settings",
      imageUrl: URL.createObjectURL(new Blob(["png"], { type: "image/png" })),
      width: 1280,
      height: 1600,
    });
    await using screen = await render(<div className="flex h-[600px] w-[800px]">{body}</div>);

    await vi.waitFor(() => expect(overlay()).toBeTruthy());
    const box = overlay()!;
    expect(getComputedStyle(box).pointerEvents).toBe("none");
    expect(box.style.left).toBe("100px");
    expect(box.style.top).toBe("40px");
    expect(box.style.width).toBe("640px");
    // The page is drawn at half size, so a 1280px frame is 640 screen pixels wide.
    const image = box.querySelector("img")!;
    expect(image.style.width).toBe("640px");
    expect(image.style.height).toBe("800px");
    expect(image.style.opacity).toBe("0.5");

    const slider = screen.getByRole("slider", { name: "Design opacity" });
    await slider.fill("80");
    await vi.waitFor(() => expect(overlay()!.querySelector("img")!.style.opacity).toBe("0.8"));

    // The controls are a header row above the page, not a bar over it.
    const toolbar = document.querySelector<HTMLElement>("[data-design-compare-toolbar]")!;
    expect(toolbar.getBoundingClientRect().bottom).toBeLessThanOrEqual(
      box.getBoundingClientRect().top,
    );
    const toggleLeft = () =>
      screen.getByRole("button", { name: "Side by side" }).element().getBoundingClientRect().left;
    const overlayToggleLeft = toggleLeft();

    await screen.getByRole("button", { name: "Side by side" }).click();
    await vi.waitFor(() => expect(overlay()).toBeUndefined());
    expect(document.querySelector("[data-design-compare-toolbar]")).toBe(toolbar);
    expect(toggleLeft()).toBe(overlayToggleLeft);
    await expect.element(screen.getByRole("img", { name: "Settings" })).toBeVisible();
    expect(document.querySelector('[role="slider"], input[type="range"]')).toBeNull();
    // Beside the page, the frame sits at the page's top, keeps its inset on both sides and its
    // aspect, and is never wider than the page draws it.
    await vi.waitFor(() =>
      expect(document.querySelector("[data-design-compare-side] img[style*='left']")).toBeTruthy(),
    );
    const sideImage = document.querySelector<HTMLImageElement>("[data-design-compare-side] img")!;
    const column = sideImage.parentElement!.clientWidth;
    const left = Number.parseFloat(sideImage.style.left);
    const width = Number.parseFloat(sideImage.style.width);
    expect(sideImage.style.top).toBe("40px");
    expect(left).toBeGreaterThanOrEqual(100);
    expect(column - left - width).toBeCloseTo(left, 1);
    expect(width).toBeLessThanOrEqual(640);
    expect(Number.parseFloat(sideImage.style.height)).toBeCloseTo((width * 1600) / 1280, 1);

    await screen.getByRole("button", { name: "Overlay on the page" }).click();
    await vi.waitFor(() => expect(overlay()).toBeTruthy());
    expect(overlay()!.querySelector("img")!.style.opacity).toBe("0.8");

    await screen.getByRole("button", { name: "Close comparison" }).click();
    await vi.waitFor(() =>
      expect(document.querySelector("[data-design-compare-toolbar]")).toBeNull(),
    );
    expect(overlay()).toBeUndefined();
    expect(useDesignCompareStore.getState().byTab[key]).toBeUndefined();
  });

  it("lays the frame over a streamed page once the stream paints its first frame", async () => {
    using _stores = resetStores();
    showDesignComparison(key, {
      title: "Settings",
      imageUrl: URL.createObjectURL(new Blob(["png"], { type: "image/png" })),
      width: 1280,
      height: 1600,
    });
    // Like the streamed surface, the canvas is offered only after a frame has been painted.
    let painted = false;
    const streamCanvas = () => document.querySelector<HTMLCanvasElement>("canvas[data-stream]");
    const surface: { current: ServerBrowserHandle | null } = {
      current: {
        navigate: () => undefined,
        history: () => undefined,
        reload: () => undefined,
        stopLoading: () => undefined,
        viewport: () => undefined,
        canvas: () => (painted ? streamCanvas() : null),
      },
    };
    await using screen = await render(
      <div className="flex h-[600px] w-[800px]">
        <MatterDesignCompareBody
          bodyRef={null}
          threadRef={threadRef}
          tabId="tab1"
          runtimeTabId={null}
          zoomFactor={1}
          serverSurface={surface}
        >
          <canvas data-stream="" className="block size-full" />
        </MatterDesignCompareBody>
      </div>,
    );
    await expect.element(screen.getByRole("button", { name: "Close comparison" })).toBeVisible();
    expect(overlay()).toBeUndefined();

    painted = true;
    streamCanvas()!.width = 1280;
    await vi.waitFor(() => expect(overlay()).toBeTruthy());
    expect(overlay()!.style.width).toBe("800px");
  });

  it("starts a streamed page at the top of its column side by side, not letterboxed to the middle", async () => {
    using _stores = resetStores();
    showDesignComparison(key, {
      title: "Settings",
      imageUrl: URL.createObjectURL(new Blob(["png"], { type: "image/png" })),
      width: 1440,
      height: 900,
    });
    await using screen = await render(
      <div className="flex h-[600px] w-[800px]">
        <MatterDesignCompareBody
          bodyRef={null}
          threadRef={threadRef}
          tabId="tab1"
          runtimeTabId={null}
          zoomFactor={1}
          serverSurface={null}
        >
          <canvas
            data-stream=""
            width={1440}
            height={900}
            className="block size-full object-contain"
          />
        </MatterDesignCompareBody>
      </div>,
    );
    const canvas = document.querySelector<HTMLCanvasElement>("canvas[data-stream]")!;
    const column = canvas.parentElement!.getBoundingClientRect();
    // Overlaid, the canvas fills the column and draws the page letterboxed to its middle.
    expect(canvas.getBoundingClientRect().height).toBe(column.height);

    await screen.getByRole("button", { name: "Side by side" }).click();
    await vi.waitFor(() => {
      const rect = canvas.getBoundingClientRect();
      expect(rect.top).toBe(canvas.parentElement!.getBoundingClientRect().top);
      expect(rect.height).toBeCloseTo((rect.width * 900) / 1440, 0);
    });
  });
});
