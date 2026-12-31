import "~/index.css";
import "../../../../../matter/design.css";

import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { describe, expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

const scope = vi.hoisted(() => ({ cache: null as unknown }));
vi.mock("./useCanvasLibrary", () => ({
  useCanvasLibrary: () => ({
    supported: true,
    negotiating: false,
    locked: false,
    disconnected: false,
  }),
}));
vi.mock("./canvasWorkCache", async (original) => ({
  ...(await original<typeof import("./canvasWorkCache")>()),
  matterDesignCacheFor: () => scope.cache,
}));

import { render } from "../../../test/render";
import { selectThreadRightPanelState, useRightPanelStore } from "../../rightPanelStore";
import CanvasDockPane, { CANVAS_DOCK_INSPECTOR_KEY } from "./CanvasDockPane";
import { MatterDesignTabIcon, openCanvasPane } from "./canvasPaneOpen";
import { useCanvasActivityStore } from "./canvasStores";
import { createCanvasCache, storeCanvasWork, type CanvasCache } from "./canvasWorkCache";
import { at, frameOf, workOf } from "./designChatTestFixtures";
import { flushCanvasCameras } from "./editor/canvasCamera";
import { matterDesignSurface } from "./matterDesignSurface";
import type { MatterDesignRpcApi } from "./rpc/matterDesignRpcApi";

const environmentId = EnvironmentId.make("env-dock-pane");
const host = scopeThreadRef(environmentId, ThreadId.make("t1"));
const work = workOf([
  frameOf("desktop", { title: "Desktop", width: 1440, height: 1024 }),
  frameOf("mobile", { title: "Mobile", x: 1600, width: 390, height: 844 }),
]);

function setup() {
  localStorage.clear();
  useCanvasActivityStore.setState({ frames: {}, layers: {} });
  const cache: CanvasCache = createCanvasCache(
    { get: vi.fn(async () => work), getAsset: vi.fn() } as unknown as MatterDesignRpcApi,
    environmentId,
  );
  storeCanvasWork(cache, work);
  scope.cache = cache;
  openCanvasPane(host, "work1", "page1", { automatic: true });
  return {
    cache,
    [Symbol.dispose]() {
      flushCanvasCameras();
      localStorage.clear();
      useRightPanelStore.getState().removeThread(host);
      useCanvasActivityStore.setState({ frames: {}, layers: {} });
    },
  };
}

const pane = (width: number) => (
  <div className="flex h-[520px] flex-col" style={{ width }} data-testid="pane">
    <CanvasDockPane
      hostThreadRef={host}
      environmentId={environmentId}
      workId="work1"
      pageId="page1"
    />
  </div>
);
const inspector = () => document.querySelector('[role="region"][aria-label="Inspector"]');
const toggle = () =>
  document.querySelector<HTMLButtonElement>("[data-canvas-dock-inspector-toggle]");
const frameIds = () =>
  [...document.querySelectorAll("[data-canvas-frame-id]")].map((node) =>
    node.getAttribute("data-canvas-frame-id"),
  );
const designTab = () =>
  selectThreadRightPanelState(useRightPanelStore.getState().byThreadKey, host).surfaces.find(
    (surface) => surface.kind === "design",
  );

describe("design side pane", () => {
  it("shows the work beside the chat, names its tab, and offers the inspector only when it fits", async () => {
    using _state = setup();
    await page.viewport(1400, 800);
    await using screen = await render(pane(480));
    await vi.waitFor(() => expect(frameIds()).toEqual(["desktop", "mobile"]));
    // The tab takes the work's title once it loads; the header below it shows only the page.
    await vi.waitFor(() => expect(designTab()).toMatchObject({ title: "Work", pageId: "page1" }));
    const header = document.querySelector("[data-matter-design-pane-header]")!;
    expect(header.textContent).not.toContain("Work");
    // The zoom is the same menu as the full editor's, chevron included.
    const zoom = screen.getByRole("button", { name: /%/ });
    await expect.element(zoom).toBeVisible();
    expect(zoom.element().querySelector("svg")).toBeTruthy();
    expect(toggle()).toBeNull();

    await screen.rerender(pane(720));
    await vi.waitFor(() => expect(toggle()).toBeTruthy());
    expect(inspector()).toBeNull();
    toggle()!.click();
    await vi.waitFor(() => expect(inspector()).toBeTruthy());
    expect(toggle()!.getAttribute("aria-pressed")).toBe("true");
    expect(localStorage.getItem(CANVAS_DOCK_INSPECTOR_KEY)).toBe("open");
  });

  it("draws an agent's writes as they land in the cache", async () => {
    using state = setup();
    await using _screen = await render(pane(480));
    await vi.waitFor(() => expect(frameIds()).toEqual(["desktop", "mobile"]));
    const page1 = work.pages[0]!;
    storeCanvasWork(state.cache, {
      ...work,
      updatedAt: at(5),
      pages: [{ ...page1, frames: [...page1.frames, frameOf("tablet", { x: 2200 })] }],
    });
    await vi.waitFor(() => expect(frameIds()).toEqual(["desktop", "mobile", "tablet"]));
  });

  it("hands the tab's glyph to the agent indicator while an agent works, until its run ends", async () => {
    using _state = setup();
    const surface = matterDesignSurface({ environmentId, workId: "work1", pageId: "page1" });
    await using screen = await render(<MatterDesignTabIcon surface={surface} />);
    const indicator = () => screen.container.querySelector('[data-canvas-page-activity="work"]');
    expect(indicator()).toBeNull();
    const agent = (ended: boolean) =>
      useCanvasActivityStore.getState().record({
        type: "activity",
        workId: "work1",
        pageId: "page2",
        frameIds: ended ? [] : ["mobile"],
        threadId: ThreadId.make("agent"),
        expiresAt: ended ? "2000-01-01T00:00:00.000Z" : "2099-01-01T00:00:00.000Z",
        ...(ended ? { ended: true } : {}),
      });
    agent(false);
    await vi.waitFor(() => expect(indicator()).toBeTruthy());
    agent(true);
    await vi.waitFor(() => expect(indicator()).toBeNull());
  });
});
