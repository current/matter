import "~/index.css";
import "../../../../../matter/design.css";
import "../../../../../matter/design-chat.css";

import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { CanvasTurnActivity, CanvasWork } from "@t3tools/contracts/matterDesign/canvasLibrary";
import { describe, expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import { render } from "../../../test/render";

vi.mock("./useCanvasLibrary", () => ({
  useCanvasLibrary: () => ({
    supported: true,
    negotiating: false,
    locked: false,
    disconnected: false,
  }),
}));

import { selectThreadRightPanelState, useRightPanelStore } from "../../rightPanelStore";
import { useCanvasActivityStore } from "./canvasStores";
import { CanvasCacheProvider, createCanvasCache } from "./canvasWorkCache";
import { CanvasTurnCard } from "./CanvasTurnCard";
import { at, frameOf, workOf } from "./designChatTestFixtures";
import type { MatterDesignRpcApi } from "./rpc/matterDesignRpcApi";

const environmentId = EnvironmentId.make("env-turn-card");
const threadRef = scopeThreadRef(environmentId, ThreadId.make("chat1"));
const work = workOf([frameOf("f1", { title: "Pricing" })]);
const activity = (restoredAt: string | null): CanvasTurnActivity => ({
  threadId: threadRef.threadId,
  turnId: "turn1",
  workId: "work1",
  workTitle: "Work",
  pageId: "page1",
  pageTitle: "Page 1",
  createdFrameIds: [],
  updatedFrameIds: ["f1"],
  firstFrameId: "f1",
  createdAt: at(1),
  updatedAt: at(2),
  restorable: restoredAt === null,
  restoredAt,
});

function setup(api: Partial<MatterDesignRpcApi>) {
  useCanvasActivityStore.setState({ frames: {}, layers: {} });
  const cache = createCanvasCache(
    { get: async () => work, getAsset: vi.fn(), ...api } as unknown as MatterDesignRpcApi,
    environmentId,
  );
  return (live: boolean) => (
    <CanvasCacheProvider cache={cache}>
      <CanvasTurnCard
        threadRef={threadRef}
        turnId="turn1"
        workId="work1"
        workTitle="Work"
        pageId="page1"
        live={live}
      />
    </CanvasCacheProvider>
  );
}

const indicator = () => document.querySelector('[data-canvas-page-activity="work"]');
const agentWrites = (ended = false) =>
  useCanvasActivityStore.getState().record({
    type: "activity",
    workId: "work1",
    pageId: "page1",
    frameIds: ended ? [] : ["f1"],
    threadId: threadRef.threadId,
    expiresAt: ended ? "2000-01-01T00:00:00.000Z" : "2099-01-01T00:00:00.000Z",
    ...(ended ? { ended: true } : {}),
  });

describe("design turn card", () => {
  it("shows the agent indicator while its live run works on the work, until the run ends", async () => {
    const card = setup({ turnActivity: async () => ({ activities: [activity(null)] }) });
    await using screen = await render(card(true));
    await expect.element(screen.getByText("Updated 1 frame · Page 1")).toBeVisible();
    expect(indicator()).toBeNull();
    agentWrites();
    await vi.waitFor(() => expect(indicator()).toBeTruthy());
    expect(indicator()!.getAttribute("aria-label")).toBe("An agent is working on this canvas");
    // The server's `ended` event (run settled, or the agent finished) clears it.
    agentWrites(true);
    await vi.waitFor(() => expect(indicator()).toBeNull());
    // A finished run's card never lights up, even while the agent writes in a later run.
    agentWrites();
    await screen.rerender(card(false));
    expect(indicator()).toBeNull();
  });

  it("confirms a restore, shows the spinner while it runs and then says it is done", async () => {
    let restored = false;
    let finish: ((value: CanvasWork) => void) | undefined;
    const restoreTurn = vi.fn(
      () =>
        new Promise<CanvasWork>((resolve) => {
          finish = (value) => {
            restored = true;
            resolve(value);
          };
        }),
    );
    const card = setup({
      turnActivity: async () => ({ activities: [activity(restored ? at(3) : null)] }),
      restoreTurn,
    });
    await using screen = await render(card(false));
    const restoreButton = screen.getByRole("button", { name: "Restore previous version" });
    await restoreButton.click();
    await expect
      .element(page.getByText("Pricing goes back to before this turn.", { exact: false }))
      .toBeVisible();
    await page.getByRole("button", { name: "Restore", exact: true }).click();
    await vi.waitFor(() =>
      expect(restoreButton.element().querySelector('[role="status"]')).toBeTruthy(),
    );
    expect((restoreButton.element() as HTMLButtonElement).disabled).toBe(true);
    expect(restoreTurn).toHaveBeenCalledWith({
      workId: "work1",
      threadId: threadRef.threadId,
      turnId: "turn1",
    });
    finish!({ ...work, updatedAt: at(9) });
    await expect.element(screen.getByText("Restored to the previous version")).toBeVisible();
    expect(
      screen.container.querySelector('button[aria-label="Restore previous version"]'),
    ).toBeNull();
  });

  it("opens the work beside the chat from a frame or Open", async () => {
    const card = setup({ turnActivity: async () => ({ activities: [activity(null)] }) });
    await using screen = await render(card(false));
    await screen.getByRole("button", { name: "Open", exact: true }).click();
    const panel = selectThreadRightPanelState(useRightPanelStore.getState().byThreadKey, threadRef);
    expect(panel.isOpen).toBe(true);
    expect(panel.surfaces).toContainEqual(
      expect.objectContaining({ id: "design:work1", kind: "design", pageId: "page1" }),
    );
    useRightPanelStore.getState().removeThread(threadRef);
  });

  it("centres the actions on the title and summary, in the chat and in a slim rail alike", async () => {
    const card = setup({ turnActivity: async () => ({ activities: [activity(null)] }) });
    const box = (selector: string) =>
      document.querySelector(`[data-matter-design-turn-card-${selector}]`)!.getBoundingClientRect();
    const centred = () => {
      const text = (box("title").top + box("summary").bottom) / 2;
      const actions = (box("actions").top + box("actions").bottom) / 2;
      expect(Math.abs(text - actions)).toBeLessThanOrEqual(1);
      expect(box("summary").right).toBeLessThanOrEqual(box("actions").left);
    };
    await using screen = await render(<div style={{ width: 300 }}>{card(false)}</div>);
    await expect.element(screen.getByText("Updated 1 frame · Page 1")).toBeVisible();
    centred();

    await screen.rerender(<div style={{ width: 230 }}>{card(false)}</div>);
    await vi.waitFor(centred);
    // The title keeps room for more than a few letters.
    expect(box("title").width).toBeGreaterThan(100);
  });
});
