import "~/index.css";
import "../../../../../matter/design.css";

import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { useState, useSyncExternalStore } from "react";
import { describe, expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

const shells = vi.hoisted(() => {
  let shell: unknown = null;
  const listeners = new Set<() => void>();
  return {
    get: () => shell,
    set(next: unknown) {
      shell = next;
      for (const listener of listeners) listener();
    },
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
});
vi.mock("../../state/entities", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../state/entities")>()),
  useQuietThreadShell: (ref: ScopedThreadRef | null) =>
    useSyncExternalStore(shells.subscribe, () => (ref ? shells.get() : null)),
}));

import { render } from "../../../test/render";
import { CanvasSidePanel, type CanvasSideTab } from "./CanvasSidePanel";
import { CanvasCacheProvider, createCanvasCache, storeCanvasWork } from "./canvasWorkCache";
import { frameOf, workOf } from "./designChatTestFixtures";
import { flushCanvasCameras } from "./editor/canvasCamera";
import { CanvasEditorProvider } from "./editor/CanvasEditorContext";
import { CanvasViewport } from "./editor/CanvasViewport";
import type { MatterDesignRpcApi } from "./rpc/matterDesignRpcApi";

const work = workOf([frameOf("f1", { x: 40, y: 40, width: 100, height: 60 })]);
const chat = scopeThreadRef(EnvironmentId.make("env-side-panel"), ThreadId.make("chat1"));

function setup() {
  localStorage.clear();
  shells.set(null);
  const cache = createCanvasCache({} as MatterDesignRpcApi, chat.environmentId);
  storeCanvasWork(cache, work);
  return {
    cache,
    [Symbol.dispose]() {
      flushCanvasCameras();
      localStorage.clear();
    },
  };
}

function Layout({ chatThreadRef = null }: { chatThreadRef?: ScopedThreadRef | null }) {
  const [tab, setTab] = useState<CanvasSideTab>("chat");
  return (
    <CanvasEditorProvider work={work} pageId="page1" readOnly={false}>
      <div className="flex h-[500px] w-[1000px]">
        <CanvasSidePanel
          tab={tab}
          onTab={setTab}
          chatThreadRef={chatThreadRef}
          commentCount={0}
          hidden={false}
          panels={{ chat: <p>Chat</p>, layers: <p>Layers</p>, comments: <p>Comments</p> }}
        />
        <div className="relative min-w-0 flex-1">
          <CanvasViewport />
        </div>
      </div>
    </CanvasEditorProvider>
  );
}

const frameLeft = () =>
  document.querySelector<HTMLElement>('[data-canvas-frame-id="f1"]')!.getBoundingClientRect().left;
const panel = () => document.querySelector<HTMLElement>("[data-canvas-side-panel]")!;
const shell = (patch: Partial<EnvironmentThreadShell>) =>
  shells.set({
    hasPendingApprovals: false,
    hasPendingUserInput: false,
    pendingSubagentRequest: null,
    runtime: null,
    ...patch,
  });

describe("design side panel", () => {
  it("keeps one width across tabs and the frames still on screen when it changes", async () => {
    using state = setup();
    await page.viewport(1200, 700);
    await using _screen = await render(
      <CanvasCacheProvider cache={state.cache}>
        <Layout />
      </CanvasCacheProvider>,
    );
    // Every tab takes the same 360 px, so switching moves no edge.
    expect(panel().getBoundingClientRect().width).toBe(360);
    await vi.waitFor(() =>
      expect(document.querySelector('[data-canvas-frame-id="f1"]')).toBeTruthy(),
    );
    const before = frameLeft();
    await page.getByRole("tab", { name: "Layers" }).click();
    expect(panel().getBoundingClientRect().width).toBe(360);
    expect(frameLeft()).toBeCloseTo(before, 0);

    // Dragging the edge resizes the panel for every tab, frames still in place; it is remembered.
    const edge = page.getByRole("separator", { name: "Resize the panel" }).element();
    const box = edge.getBoundingClientRect();
    const x = box.left + box.width / 2;
    const y = box.top + 100;
    const fire = (type: string, clientX: number) =>
      edge.dispatchEvent(
        new PointerEvent(type, {
          bubbles: true,
          button: 0,
          buttons: 1,
          pointerId: 1,
          clientX,
          clientY: y,
        }),
      );
    fire("pointerdown", x);
    for (const step of [20, 40, 60]) fire("pointermove", x + step);
    fire("pointerup", x + 60);
    await vi.waitFor(() => expect(panel().getBoundingClientRect().width).toBe(420));
    expect(frameLeft()).toBeCloseTo(before, 0);
    expect(localStorage.getItem("mattr:design:left-width:v1")).toBe("420");

    await page.getByRole("tab", { name: /^Chat/ }).click();
    expect(panel().getBoundingClientRect().width).toBe(420);
    expect(frameLeft()).toBeCloseTo(before, 0);
  });

  it("shows the chat's state on the Chat tab while another tab is open", async () => {
    using state = setup();
    shell({});
    await using _screen = await render(
      <CanvasCacheProvider cache={state.cache}>
        <Layout chatThreadRef={chat} />
      </CanvasCacheProvider>,
    );
    const chatTab = page.getByRole("tab", { name: /^Chat/ });
    await page.getByRole("tab", { name: "Layers" }).click();
    expect(chatTab.element().querySelector("[data-canvas-chat-status]")).toBeNull();
    shell({ runtime: { status: "running" } as EnvironmentThreadShell["runtime"] });
    await expect.element(chatTab.getByRole("status", { name: "Working" })).toBeVisible();
    shell({
      runtime: { status: "running" } as EnvironmentThreadShell["runtime"],
      hasPendingApprovals: true,
    });
    await expect.element(chatTab.getByRole("img", { name: "Needs approval" })).toBeVisible();
    // A reply arrived while Layers was open: the unread dot, until the chat is shown.
    shell({ runtime: { status: "idle" } as EnvironmentThreadShell["runtime"] });
    await expect.element(chatTab.getByRole("img", { name: "Unread reply" })).toBeVisible();
    await chatTab.click();
    await expect
      .element(chatTab.getByRole("img", { name: "Unread reply" }))
      .not.toBeInTheDocument();
  });
});
