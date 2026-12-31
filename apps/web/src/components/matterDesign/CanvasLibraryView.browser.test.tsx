import "../../index.css";
import "../../../../../matter/design.css";

import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type {
  CanvasFolder,
  CanvasListInput,
  CanvasResourceUpdateInput,
  CanvasWorkSummary,
} from "@t3tools/contracts/matterDesign/canvasLibrary";
import type { ReactNode } from "react";
import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import { render } from "../../../test/render";
import { toastManager } from "../ui/toast";
import CanvasLibraryView from "./CanvasLibraryView";
import { useCanvasActivityStore } from "./canvasStores";
import { CanvasCacheProvider, createCanvasCache } from "./canvasWorkCache";
import type { MatterDesignRpcApi } from "./rpc/matterDesignRpcApi";

const mocks = vi.hoisted(() => ({
  navigate: vi.fn(),
  api: {
    list: vi.fn(),
    update: vi.fn(),
    duplicate: vi.fn(),
    create: vi.fn(),
    createFolder: vi.fn(),
  },
}));

vi.mock(import("@tanstack/react-router"), async (original) => ({
  ...(await original()),
  useNavigate: () => mocks.navigate as never,
}));
vi.mock(import("./useCanvasLibrary"), async (original) => ({
  ...(await original()),
  useCanvasLibrary: () => ({
    supported: true,
    negotiating: false,
    locked: false,
    disconnected: false,
  }),
}));
// The environment picker reads the connection catalog; one environment hides it.
vi.mock(import("~/state/environments"), async (original) => ({
  ...(await original()),
  useConnectedEnvironmentIds: () => [],
  useEnvironments: () => ({
    isReady: true,
    networkStatus: "online" as never,
    environments: [],
    presentationById: new Map(),
  }),
}));
// The real page header, so its title's gutter is what the library aligns to.
vi.mock(import("../MatterInsetPage"), async () => {
  const { WorkspacePageHeader } = await import("../WorkspacePageHeader");
  return {
    MatterInsetPage: ({
      breadcrumb,
      actions,
      children,
    }: {
      breadcrumb: ReactNode;
      actions?: ReactNode;
      children: ReactNode | ((header: ReactNode) => ReactNode);
    }) => {
      const header = (
        <WorkspacePageHeader className="border-b">
          {breadcrumb}
          <div className="ms-auto">{actions}</div>
        </WorkspacePageHeader>
      );
      return (
        <div className="flex h-[720px] w-full flex-col bg-background">
          {typeof children === "function" ? (
            children(header)
          ) : (
            <>
              {header}
              {children}
            </>
          )}
        </div>
      );
    },
  };
});

const ENV = "env-1" as EnvironmentId;
const time = (day: number) => new Date(Date.UTC(2026, 10, day)).toISOString();
const work = (
  id: string,
  folderId: string | null,
  updated: number,
  archivedAt: string | null = null,
): CanvasWorkSummary => ({
  kind: "work",
  id,
  title: id.toUpperCase(),
  folderId,
  projectId: null,
  createdAt: time(1),
  updatedAt: time(updated),
  archivedAt,
  pageCount: 1,
  frameCount: 0,
  preview: null,
});
const folder = (id: string, folderId: string | null): CanvasFolder => ({
  version: 2,
  kind: "folder",
  id,
  title: `Folder ${id}`,
  folderId,
  createdAt: time(1),
  updatedAt: time(1),
  archivedAt: null,
});

/** Fresh mocks and an in-memory library with the store's listing rules. */
function setup() {
  localStorage.clear();
  mocks.navigate.mockReset();
  for (const mock of Object.values(mocks.api)) mock.mockReset();
  const state = {
    works: [
      work("loose", null, 5),
      work("filed", "outer", 9),
      work("deep", "inner", 3),
      work("old", null, 2, time(4)),
    ],
    folders: [folder("outer", null), folder("inner", "outer")],
  };
  mocks.api.list.mockImplementation(async (input: CanvasListInput) => {
    const archived = input.archived ?? false;
    const matches = state.works
      .filter(
        (item) =>
          (item.archivedAt !== null) === archived &&
          (input.folderId === undefined || item.folderId === input.folderId) &&
          (!input.search || item.title.toLowerCase().includes(input.search.toLowerCase())),
      )
      .toSorted((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    return {
      works: matches,
      folders: state.folders.filter((item) => (item.archivedAt !== null) === archived),
      unavailableIds: [],
      total: matches.length,
    };
  });
  mocks.api.update.mockImplementation(async (input: CanvasResourceUpdateInput) => {
    state.works = state.works.map((item) =>
      item.id === input.id
        ? {
            ...item,
            ...(input.title ? { title: input.title } : {}),
            ...(input.folderId !== undefined ? { folderId: input.folderId } : {}),
            ...(input.archived !== undefined
              ? { archivedAt: input.archived ? time(20) : null }
              : {}),
          }
        : item,
    );
    return state.works.find((item) => item.id === input.id);
  });
  return {
    [Symbol.dispose]: () => useCanvasActivityStore.setState({ frames: {}, layers: {} }),
  };
}

const mountLibrary = async () => {
  await page.viewport(1000, 800);
  return render(
    <CanvasCacheProvider cache={createCanvasCache(mocks.api as unknown as MatterDesignRpcApi, ENV)}>
      <CanvasLibraryView />
    </CanvasCacheProvider>,
    { router: false },
  );
};

const shownWorks = () =>
  [...document.querySelectorAll<HTMLElement>("[data-canvas-work]")].map(
    (item) => item.dataset.canvasWork,
  );
const shownFolders = () =>
  [...document.querySelectorAll<HTMLElement>("[data-canvas-folder]")].map(
    (item) => item.dataset.canvasFolder,
  );
const lastInput = () => mocks.api.list.mock.calls.at(-1)![0] as CanvasListInput;
const workMarker = (id: string) =>
  document.querySelector(`[data-canvas-work="${id}"] [data-canvas-page-activity="work"]`);
const agentOn = (workId: string, ended: boolean) =>
  useCanvasActivityStore.getState().record({
    type: "activity",
    workId,
    pageId: "any-page",
    frameIds: ended ? [] : ["f1"],
    threadId: "chat1" as never,
    expiresAt: ended ? "2000-01-01T00:00:00.000Z" : "2999-01-01T00:00:00.000Z",
    ...(ended ? { ended: true } : {}),
  });
const inset = (row: Element) =>
  (row.querySelector("svg")?.getBoundingClientRect().left ?? 0) - row.getBoundingClientRect().left;
const rightClick = (target: Element) => {
  const box = target.getBoundingClientRect();
  target.dispatchEvent(
    new MouseEvent("contextmenu", {
      bubbles: true,
      cancelable: true,
      button: 2,
      clientX: box.left + 20,
      clientY: box.top + 20,
    }),
  );
};
const openWork = (workId: string) => ({
  to: "/design/$workId",
  params: { workId },
  search: { env: ENV },
});

describe("canvas library", () => {
  it("shows Recent across folders, Folders one folder at a time and Archive apart", async () => {
    using _state = setup();
    await using _screen = await mountLibrary();
    await vi.waitFor(() => expect(shownWorks()).toEqual(["filed", "loose", "deep"]));
    expect(shownFolders()).toEqual([]);
    expect(lastInput()).not.toHaveProperty("folderId");

    await page.getByRole("radio", { name: "Folders" }).click();
    await vi.waitFor(() => expect(shownWorks()).toEqual(["loose"]));
    expect(lastInput()).toMatchObject({ folderId: null, archived: false });
    expect(shownFolders()).toEqual(["outer"]);

    await page.getByRole("button", { name: "Folder outer", exact: true }).click();
    await vi.waitFor(() => expect(shownWorks()).toEqual(["filed"]));
    expect(shownFolders()).toEqual(["inner"]);
    await page.getByRole("button", { name: "Folder inner", exact: true }).click();
    await vi.waitFor(() => expect(shownWorks()).toEqual(["deep"]));
    const trail = page.getByRole("navigation", { name: "Folder" });
    await expect
      .element(trail.getByRole("button", { name: "Folder inner", exact: true }))
      .toHaveAttribute("aria-current", "page");
    await trail.getByRole("button", { name: "Folder outer", exact: true }).click();
    await vi.waitFor(() => expect(shownWorks()).toEqual(["filed"]));

    await page.getByRole("radio", { name: "Archive" }).click();
    await vi.waitFor(() => expect(shownWorks()).toEqual(["old"]));
    expect(lastInput()).toMatchObject({ archived: true });
    expect(lastInput()).not.toHaveProperty("folderId");
  });

  it("searches every folder and says when nothing matches", async () => {
    using _state = setup();
    await using _screen = await mountLibrary();
    await page.getByRole("radio", { name: "Folders" }).click();
    await vi.waitFor(() => expect(shownWorks()).toEqual(["loose"]));
    await userEvent.fill(page.getByRole("searchbox", { name: "Search canvases" }), "dee");
    await vi.waitFor(() => expect(shownWorks()).toEqual(["deep"]));
    expect(lastInput()).toMatchObject({ search: "dee" });
    expect(lastInput()).not.toHaveProperty("folderId");
    await userEvent.fill(page.getByRole("searchbox", { name: "Search canvases" }), "zzz");
    await expect.element(page.getByText("Nothing matches “zzz”")).toBeVisible();
  });

  it("keeps the section tabs compact, on one row with search and layout", async () => {
    using _state = setup();
    await using _screen = await mountLibrary();
    const tabs = page.getByRole("radiogroup", { name: "Library sections" }).element();
    const search = page.getByRole("searchbox", { name: "Search canvases" }).element();
    const row = tabs.parentElement!.getBoundingClientRect();
    expect(tabs.getBoundingClientRect().width).toBeLessThan(row.width / 2);
    expect(search.getBoundingClientRect().top).toBeLessThan(tabs.getBoundingClientRect().bottom);
    expect(search.getAttribute("placeholder")).toBe("Search");
    // Trackless pills, as the editor rail's and Settings' tabs: no track behind them.
    expect(getComputedStyle(tabs).backgroundColor).toBe("rgba(0, 0, 0, 0)");
    // The title, tabs and grid start on one left edge.
    const title = document.querySelector('[data-slot="workspace-breadcrumb-text"]')!;
    const firstTab = tabs.querySelector("button")!.getBoundingClientRect();
    expect(Math.abs(firstTab.left - title.getBoundingClientRect().left)).toBeLessThanOrEqual(1);
  });

  it("switches between grid and list and remembers the choice", async () => {
    using _state = setup();
    {
      await using _first = await mountLibrary();
      await vi.waitFor(() => expect(shownWorks()).toHaveLength(3));
      expect(document.querySelector("article[data-canvas-work]")).toBeTruthy();
      await page.getByRole("radio", { name: "List" }).click();
      await vi.waitFor(() => expect(document.querySelector("li[data-canvas-work]")).toBeTruthy());
      await expect
        .element(page.getByRole("radio", { name: "List" }))
        .toHaveAttribute("aria-checked", "true");
      await expect
        .element(page.getByRole("radio", { name: "Grid" }))
        .toHaveAttribute("aria-checked", "false");
    }
    await using _second = await mountLibrary();
    await vi.waitFor(() => expect(document.querySelector("li[data-canvas-work]")).toBeTruthy());
    expect(document.querySelector("article[data-canvas-work]")).toBeNull();
    expect(localStorage.getItem("mattr:design:library-view:v1")).toBe("list");
  });

  it("moves a work with Move to and renames it in the rename dialog", async () => {
    using _state = setup();
    await using _screen = await mountLibrary();
    await vi.waitFor(() => expect(shownWorks()).toHaveLength(3));
    await page.getByRole("button", { name: "Actions for LOOSE" }).click();
    await page.getByRole("menuitem", { name: "Move to" }).click();
    await expect
      .element(page.getByRole("menuitem", { name: "No folder" }))
      .toHaveAttribute("aria-disabled", "true");
    const outerRow = page.getByRole("menuitem", { name: "Folder outer" }).element();
    const innerRow = page.getByRole("menuitem", { name: "Folder inner" }).element();
    expect(outerRow.compareDocumentPosition(innerRow) & Node.DOCUMENT_POSITION_FOLLOWING).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING,
    );
    expect(inset(innerRow) - inset(outerRow)).toBeGreaterThanOrEqual(12);
    await page.getByRole("menuitem", { name: "Folder inner" }).click();
    await vi.waitFor(() =>
      expect(mocks.api.update).toHaveBeenCalledWith({ id: "loose", folderId: "inner" }),
    );

    await page.getByRole("button", { name: "Actions for LOOSE" }).click();
    await page.getByRole("menuitem", { name: "Rename" }).click();
    await userEvent.fill(page.getByRole("textbox", { name: "Rename canvas" }), "Landing");
    await page.getByRole("button", { name: "Save" }).click();
    await vi.waitFor(() =>
      expect(mocks.api.update).toHaveBeenLastCalledWith({ id: "loose", title: "Landing" }),
    );
    await vi.waitFor(() =>
      expect(document.querySelector('[data-canvas-work="loose"]')?.textContent).toContain(
        "Landing",
      ),
    );

    // A folder cannot move into itself or anything inside it.
    await page.getByRole("radio", { name: "Folders" }).click();
    await page.getByRole("button", { name: "Actions for Folder outer" }).first().click();
    await page.getByRole("menuitem", { name: "Move to" }).click();
    await expect.element(page.getByRole("menuitem", { name: "No folder" })).toBeVisible();
    expect(
      [...document.querySelectorAll('[role="menuitem"]')].some((item) =>
        item.textContent?.includes("Folder inner"),
      ),
    ).toBe(false);
  });

  it("lists the new canvas dialog's folders as their tree", async () => {
    using _state = setup();
    await using _screen = await mountLibrary();
    await vi.waitFor(() => expect(shownWorks()).toHaveLength(3));
    await page.getByRole("button", { name: "New canvas" }).click();
    await page.getByRole("combobox", { name: "Folder" }).click();
    const outerRow = page.getByRole("option", { name: "Folder outer" }).element();
    const innerRow = page.getByRole("option", { name: "Folder inner" }).element();
    expect(outerRow.compareDocumentPosition(innerRow) & Node.DOCUMENT_POSITION_FOLLOWING).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING,
    );
    expect(innerRow.getAttribute("data-folder-depth")).toBe("1");
    await page.getByRole("option", { name: "Folder inner" }).click();
    await expect
      .element(page.getByRole("combobox", { name: "Folder" }))
      .toHaveTextContent("Folder inner");
  });

  it("reports a failed action in the error toast, naming it; a failed rename stays open", async () => {
    using _state = setup();
    const add = vi.spyOn(toastManager, "add");
    const errors = () =>
      add.mock.calls
        .map(([options]) => options as { type?: string; title?: string; description?: string })
        .filter((options) => options.type === "error");
    await using _screen = await mountLibrary();
    await vi.waitFor(() => expect(shownWorks()).toHaveLength(3));
    mocks.api.update.mockRejectedValueOnce(new Error("The folder is gone."));
    await page.getByRole("button", { name: "Actions for LOOSE" }).click();
    await page.getByRole("menuitem", { name: "Move to" }).click();
    await page.getByRole("menuitem", { name: "Folder outer" }).click();
    await vi.waitFor(() =>
      expect(errors().at(-1)).toMatchObject({
        title: "Could not move LOOSE",
        description: "The folder is gone.",
      }),
    );
    mocks.api.duplicate.mockRejectedValueOnce(new Error("Disk full."));
    await page.getByRole("button", { name: "Actions for LOOSE" }).click();
    await page.getByRole("menuitem", { name: "Duplicate" }).click();
    await vi.waitFor(() =>
      expect(errors().at(-1)).toMatchObject({ title: "Could not duplicate LOOSE" }),
    );
    mocks.api.update.mockRejectedValueOnce(new Error("Name taken."));
    await page.getByRole("button", { name: "Actions for LOOSE" }).click();
    await page.getByRole("menuitem", { name: "Rename" }).click();
    await userEvent.fill(page.getByRole("textbox", { name: "Rename canvas" }), "Landing");
    await page.getByRole("button", { name: "Save" }).click();
    await vi.waitFor(() =>
      expect(errors().at(-1)).toMatchObject({
        title: "Could not rename LOOSE",
        description: "Name taken.",
      }),
    );
    await expect.element(page.getByRole("textbox", { name: "Rename canvas" })).toBeVisible();
    await page.getByRole("button", { name: "Cancel" }).click();
    expect(document.querySelector('[role="alert"]')).toBeNull();
    add.mockRestore();
  });

  it("keeps the list's failure line, whose Retry reloads the list", async () => {
    using _state = setup();
    mocks.api.list.mockRejectedValueOnce(new Error("offline"));
    await using _screen = await mountLibrary();
    await vi.waitFor(() =>
      expect(document.querySelectorAll('[role="alert"]').length).toBeGreaterThan(0),
    );
    expect(document.querySelector('[role="alert"]')?.textContent).toContain(
      "Could not load this canvas.",
    );
    await page.getByRole("button", { name: "Retry" }).click();
    await vi.waitFor(() => expect(shownWorks()).toHaveLength(3));
    await expect.element(page.getByRole("alert")).not.toBeInTheDocument();
  });

  it("marks a work an agent is working on, in the grid and in the list", async () => {
    using _state = setup();
    await using _screen = await mountLibrary();
    await vi.waitFor(() => expect(shownWorks()).toHaveLength(3));
    expect(document.querySelector("[data-canvas-page-activity]")).toBeNull();
    agentOn("loose", false);
    await vi.waitFor(() => expect(workMarker("loose")).toBeTruthy());
    expect(workMarker("loose")!.getAttribute("aria-label")).toBe(
      "An agent is working on this canvas",
    );
    expect(workMarker("loose")!.previousElementSibling?.textContent).toBe("LOOSE");
    expect(workMarker("filed")).toBeNull();

    await page.getByRole("radio", { name: "List" }).click();
    await vi.waitFor(() => expect(document.querySelector("li[data-canvas-work]")).toBeTruthy());
    await vi.waitFor(() => expect(workMarker("loose")).toBeTruthy());
    expect(workMarker("filed")).toBeNull();
    agentOn("loose", true);
    await vi.waitFor(() => expect(workMarker("loose")).toBeNull());
  });

  it("shows placeholders on the first load and keeps the works shown while a search loads", async () => {
    using _state = setup();
    const serve = mocks.api.list.getMockImplementation()!;
    const gate = { release: () => {} };
    mocks.api.list.mockImplementationOnce(
      (input: CanvasListInput) =>
        new Promise((resolve) => (gate.release = () => resolve(serve(input)))),
    );
    await using _screen = await mountLibrary();
    await vi.waitFor(() =>
      expect(document.querySelector("[data-canvas-library-loading]")).toBeTruthy(),
    );
    expect(shownWorks()).toEqual([]);
    expect(document.querySelector('[role="status"] h2')).toBeNull();
    gate.release();
    await vi.waitFor(() => expect(shownWorks()).toEqual(["filed", "loose", "deep"]));
    expect(document.querySelector("[data-canvas-library-loading]")).toBeNull();
    mocks.api.list.mockImplementationOnce(
      (input: CanvasListInput) =>
        new Promise((resolve) => (gate.release = () => resolve(serve(input)))),
    );
    await userEvent.fill(page.getByRole("searchbox", { name: "Search canvases" }), "dee");
    await vi.waitFor(() => expect(lastInput()).toMatchObject({ search: "dee" }));
    expect(shownWorks()).toEqual(["filed", "loose", "deep"]);
    gate.release();
    await vi.waitFor(() => expect(shownWorks()).toEqual(["deep"]));
  });

  it("archives a work with an Undo toast, and Undo restores it", async () => {
    using _state = setup();
    const add = vi.spyOn(toastManager, "add");
    await using _screen = await mountLibrary();
    await vi.waitFor(() => expect(shownWorks()).toHaveLength(3));
    await page.getByRole("button", { name: "Actions for LOOSE" }).click();
    await page.getByRole("menuitem", { name: "Archive" }).click();
    await vi.waitFor(() =>
      expect(mocks.api.update).toHaveBeenCalledWith({ id: "loose", archived: true }),
    );
    await vi.waitFor(() => expect(shownWorks()).toEqual(["filed", "deep"]));
    const toast = add.mock.calls
      .map(([options]) => options as { title?: string; actionProps?: { onClick?: () => void } })
      .find((options) => options.actionProps?.onClick)!;
    expect(toast.title).toBe("Canvas archived");
    toast.actionProps!.onClick!();
    await vi.waitFor(() =>
      expect(mocks.api.update).toHaveBeenLastCalledWith({ id: "loose", archived: false }),
    );
    await vi.waitFor(() => expect(shownWorks()).toEqual(["filed", "loose", "deep"]));
    // Restoring from the archive offers no Undo.
    add.mockClear();
    await page.getByRole("radio", { name: "Archive" }).click();
    await vi.waitFor(() => expect(shownWorks()).toEqual(["old"]));
    await page.getByRole("button", { name: "Actions for OLD" }).click();
    await page.getByRole("menuitem", { name: "Restore" }).click();
    await vi.waitFor(() =>
      expect(mocks.api.update).toHaveBeenLastCalledWith({ id: "old", archived: false }),
    );
    expect(add.mock.calls.some(([options]) => "actionProps" in (options as object))).toBe(false);
    add.mockRestore();
  });

  it("opens a work from anywhere on its card, its menu staying a menu", async () => {
    using _state = setup();
    await using _screen = await mountLibrary();
    await vi.waitFor(() => expect(shownWorks()).toHaveLength(3));
    const title = page.getByRole("heading", { name: "LOOSE" });
    const box = title.element().getBoundingClientRect();
    expect(
      document
        .elementFromPoint(box.left + box.width / 2, box.top + box.height / 2)
        ?.closest("button")
        ?.getAttribute("aria-label"),
    ).toBe("Open LOOSE");
    await title.click({ force: true });
    expect(mocks.navigate).toHaveBeenCalledWith(openWork("loose"));
    mocks.navigate.mockReset();
    await page.getByRole("button", { name: "Actions for LOOSE" }).click();
    await expect.element(page.getByRole("menuitem", { name: "Rename" })).toBeVisible();
    expect(mocks.navigate).not.toHaveBeenCalled();
  });

  it("opens a card's, a row's or a folder's menu on right-click", async () => {
    using _state = setup();
    await using _screen = await mountLibrary();
    await vi.waitFor(() => expect(shownWorks()).toHaveLength(3));
    rightClick(document.querySelector('[data-canvas-work="loose"]')!);
    await expect.element(page.getByRole("menuitem", { name: "Duplicate" })).toBeVisible();
    await page.getByRole("menuitem", { name: "Rename" }).click();
    await expect.element(page.getByRole("textbox", { name: "Rename canvas" })).toHaveValue("LOOSE");
    await userEvent.keyboard("{Escape}");
    await vi.waitFor(() => expect(document.querySelector('[role="dialog"]')).toBeNull());
    expect(mocks.navigate).not.toHaveBeenCalled();

    await page.getByRole("radio", { name: "Folders" }).click();
    await vi.waitFor(() => expect(shownFolders()).toEqual(["outer"]));
    rightClick(document.querySelector('[data-canvas-folder="outer"]')!);
    await page.getByRole("menuitem", { name: "Open" }).click();
    await vi.waitFor(() => expect(shownWorks()).toEqual(["filed"]));

    await page.getByRole("radio", { name: "List" }).click();
    await vi.waitFor(() => expect(document.querySelector("li[data-canvas-work]")).toBeTruthy());
    rightClick(document.querySelector('li[data-canvas-work="filed"]')!);
    await page.getByRole("menuitem", { name: "Archive" }).click();
    await vi.waitFor(() =>
      expect(mocks.api.update).toHaveBeenCalledWith({ id: "filed", archived: true }),
    );
  });

  it("says when a work last changed, and a click on it still opens the work", async () => {
    using _state = setup();
    await using _screen = await mountLibrary();
    const updated = await vi.waitFor(() => {
      const found = document.querySelector<HTMLElement>('[data-canvas-work="loose"] time');
      expect(found).toBeTruthy();
      return found!;
    });
    expect(updated.getAttribute("datetime")).toBe(time(5));
    expect(updated.textContent).toMatch(/^\d+[mhd]$/);
    expect(updated.parentElement!.textContent).toBe(`1 page · ${updated.textContent}`);
    updated.click();
    expect(mocks.navigate).toHaveBeenCalledWith(openWork("loose"));
  });
});
