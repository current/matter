import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import type { CanvasStreamEvent } from "@t3tools/contracts/matterDesign/canvasLibrary";
import { describe, expect, it, vi } from "vite-plus/test";

import { render } from "../../../test/render";
import { selectThreadRightPanelState, useRightPanelStore } from "../../rightPanelStore";
import { openCanvasPaneForAgent, useCanvasPaneOpenRequests } from "./canvasPaneOpen";
import { useCanvasPaneRequestStore } from "./canvasStores";

type ActivityEvent = Extract<CanvasStreamEvent, { type: "activity" }>;
const environmentId = EnvironmentId.make("env-auto-open");
const chat = scopeThreadRef(environmentId, ThreadId.make("chat-on-screen"));
const background = scopeThreadRef(environmentId, ThreadId.make("chat-in-background"));
const activity = (overrides: Partial<ActivityEvent> = {}): ActivityEvent => ({
  type: "activity",
  workId: "work1",
  pageId: "page1",
  frameIds: ["f1"],
  threadId: chat.threadId,
  expiresAt: "2099-01-01T00:00:00.000Z",
  kind: "write",
  ...overrides,
});
/** What the event bridge does with every activity event from the server. */
const receive = (event: ActivityEvent) =>
  useCanvasPaneRequestStore.getState().noteActivity(event, environmentId);
const panel = (ref: ScopedThreadRef) =>
  selectThreadRightPanelState(useRightPanelStore.getState().byThreadKey, ref);
const designTab = (ref: ScopedThreadRef) =>
  panel(ref).surfaces.find((surface) => surface.kind === "design");

function setup() {
  useCanvasPaneRequestStore.setState({ surfaced: {}, pending: [] });
  useRightPanelStore.getState().removeThread(chat);
  useRightPanelStore.getState().removeThread(background);
  return {
    [Symbol.dispose]() {
      useRightPanelStore.getState().removeThread(chat);
      useRightPanelStore.getState().removeThread(background);
    },
  };
}

/** A chat surface as ChatView wires it: the composer has focus. */
function ChatSurface() {
  useCanvasPaneOpenRequests({ onOpenPaneRequested: openCanvasPaneForAgent });
  return <textarea data-testid="composer" aria-label="Composer" />;
}

describe("design pane beside the chat on agent design work", () => {
  it("opens the agent's work and page beside its chat without taking the composer's focus", async () => {
    using _state = setup();
    await using screen = await render(<ChatSurface />);
    const composer = screen.getByRole("textbox", { name: "Composer" }).element() as HTMLElement;
    composer.focus();
    // A read asks for nothing.
    receive(activity({ kind: "read" }));
    expect(useCanvasPaneRequestStore.getState().pending).toEqual([]);

    receive(activity({ pageId: "page2" }));
    await vi.waitFor(() => expect(designTab(chat)).toBeTruthy());
    expect(designTab(chat)).toMatchObject({
      id: "design:work1",
      environmentId,
      workId: "work1",
      pageId: "page2",
    });
    expect(panel(chat).isOpen).toBe(true);
    expect(panel(chat).activeSurfaceId).toBe("design:work1");
    expect(document.activeElement).toBe(composer);
  });

  it("leaves a pane the user closed closed for the rest of that turn", async () => {
    using _state = setup();
    await using _screen = await render(<ChatSurface />);
    receive(activity());
    await vi.waitFor(() => expect(designTab(chat)).toBeTruthy());
    useRightPanelStore.getState().closeSurface(chat, "design:work1");
    receive(activity({ kind: "edit" }));
    receive(activity({ kind: "write", frameIds: ["f2"] }));
    expect(useCanvasPaneRequestStore.getState().pending).toEqual([]);
    expect(designTab(chat)).toBeUndefined();

    // The next turn's first write brings it back.
    receive(activity({ ended: true }));
    receive(activity({ kind: "edit" }));
    await vi.waitFor(() => expect(designTab(chat)).toBeTruthy());
  });

  it("puts a background chat's pane on that chat, once, when a surface can show it", async () => {
    using _state = setup();
    // Work that arrives while no chat is on screen waits for one.
    receive(activity({ threadId: background.threadId, workId: "work2", pageId: "p9" }));
    expect(designTab(background)).toBeUndefined();
    await using screen = await render(<ChatSurface />);
    await vi.waitFor(() => expect(designTab(background)).toBeTruthy());
    expect(designTab(background)).toMatchObject({ workId: "work2", pageId: "p9" });
    // The chat on screen keeps its own panel.
    expect(designTab(chat)).toBeUndefined();
    // Taken once: remounting a surface does not replay it.
    useRightPanelStore.getState().closeSurface(background, "design:work2");
    await screen.unmount();
    await using _again = await render(<ChatSurface />);
    expect(useCanvasPaneRequestStore.getState().pending).toEqual([]);
    expect(designTab(background)).toBeUndefined();
  });
});
