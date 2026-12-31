import "../../index.css";

import { describe, expect, it, vi } from "vite-plus/test";

const local = vi.hoisted(() => ({
  contextMenu: { show: vi.fn() },
  dialogs: { confirm: vi.fn() },
}));
vi.mock(import("../../localApi"), async (original) => ({
  ...(await original()),
  readLocalApi: () => local as never,
  ensureLocalApi: () => local as never,
}));
// The Editor's activity indicator, reduced to the markers these lists place.
vi.mock("./editor/CanvasAgentActivity", () => ({
  CanvasAgentIndicator: ({ active, scope }: { active: boolean; scope: string }) =>
    active ? (
      <span
        data-canvas-page-activity={scope}
        aria-label={
          scope === "otherPage"
            ? "An agent is working on another page"
            : "An agent is working on this page"
        }
      />
    ) : null,
  CanvasAgentIconSlot: ({
    active,
    scope,
    icon,
    className,
  }: {
    active: boolean;
    scope: string;
    icon: ReactNode;
    className?: string;
  }) =>
    active ? (
      <span data-canvas-agent-slot="" className={`relative flex shrink-0 ${className ?? ""}`}>
        {icon}
        <span data-canvas-page-activity={scope} className="absolute inset-0" />
      </span>
    ) : (
      icon
    ),
}));

import type { ContextMenuItem } from "@t3tools/contracts/ipc";
import type {
  CanvasPage,
  CanvasPageChangeInput,
  CanvasPageDivider,
  CanvasWork,
} from "@t3tools/contracts/matterDesign/canvasLibrary";
import {
  canvasPageList,
  canvasPageListParts,
  moveCanvasPageListItem,
  type CanvasPageListItem,
} from "@t3tools/shared/matterDesign/designCanvasPages";
import { useState, type ReactNode } from "react";
import { userEvent } from "vite-plus/test/browser";

import { render } from "../../../test/render";
import { CanvasWorkCrumb } from "./canvasPane";
import { CanvasPageMenu } from "./CanvasPageMenu";
import { CanvasPagesSection } from "./CanvasPagesSection";
import { useCanvasActivityStore } from "./canvasStores";
import {
  CanvasCacheProvider,
  createCanvasCache,
  storeCanvasWork,
  useCanvasWork,
} from "./canvasWorkCache";
import type { MatterDesignRpcApi } from "./rpc/matterDesignRpcApi";

const api = { changePages: vi.fn() };

const at = (second: number) => new Date(Date.UTC(2026, 10, 10, 0, 0, second)).toISOString();

const page = (id: string, extra: Partial<CanvasPage> = {}): CanvasPage => ({
  id,
  title: id.toUpperCase(),
  viewport: { x: 0, y: 0, zoom: 1 },
  frames: [],
  comments: [],
  ...extra,
});
const dividers: CanvasPageDivider[] = [
  { id: "d1", beforePageId: "p2" },
  { id: "d2", beforePageId: null },
];
const initialWork = (): CanvasWork => ({
  version: 3,
  kind: "work",
  id: "work1",
  title: "Work",
  folderId: null,
  projectId: null,
  createdAt: at(0),
  updatedAt: at(1),
  archivedAt: null,
  chats: [],
  pages: [page("p1", { icon: "swatch" }), page("p2"), page("p3")],
  dividers,
});

/** The store's page list operations, in memory (the real ones are covered on the server). */
function servePages(initial: CanvasWork) {
  let saved = initial;
  let second = 2;
  api.changePages.mockImplementation(async (input: CanvasPageChangeInput) => {
    const operation = input.operation;
    let list: CanvasPageListItem<CanvasPage>[] = canvasPageList(saved);
    if (operation.type === "move")
      list = moveCanvasPageListItem(list, operation.id, operation.beforeId);
    else if (operation.type === "add_divider")
      list = moveCanvasPageListItem(
        [...list, { kind: "divider", id: operation.id }],
        operation.id,
        operation.beforeId,
      );
    else if (operation.type === "delete_divider" || operation.type === "delete")
      list = list.filter((item) => item.id !== operation.id);
    else if (operation.type === "create")
      list = [...list, { kind: "page", id: operation.id, page: page(operation.id) }];
    else
      list = list.map((item) => {
        if (item.kind !== "page" || item.id !== operation.id) return item;
        if (operation.type === "rename")
          return { ...item, page: { ...item.page, title: operation.title } };
        if (operation.type !== "set_icon") return item;
        const { icon: _icon, ...rest } = item.page;
        return { ...item, page: operation.icon ? { ...rest, icon: operation.icon } : rest };
      });
    saved = { ...saved, updatedAt: at(second++), ...canvasPageListParts(list) };
    return saved;
  });
  return {
    get work() {
      return saved;
    },
  };
}

const rows = () =>
  [...document.querySelectorAll<HTMLElement>("section [data-page-row]")].map(
    (row) => row.dataset.pageRow,
  );
const row = (id: string) => document.querySelector<HTMLElement>(`section [data-page-row="${id}"]`)!;
const switcherTitleLeft = (label: string) =>
  [...document.querySelectorAll<HTMLElement>('[role="menu"] [role="menuitem"]')]
    .find((item) => item.textContent?.includes(label))!
    .querySelector("span.flex-1")!
    .getBoundingClientRect().left;
/** The header's page switcher (the first menu trigger). */
const switcher = () => document.querySelector<HTMLElement>('button[aria-haspopup="menu"]')!;
/** What the event bridge records for an agent's write on a page (or its turn's end). */
const agentOnPage = (pageId: string, ended = false) =>
  useCanvasActivityStore.getState().record({
    type: "activity",
    workId: "work1",
    pageId,
    frameIds: ended ? [] : ["f1"],
    threadId: "chat1" as never,
    expiresAt: ended ? "2000-01-01T00:00:00.000Z" : "2999-01-01T00:00:00.000Z",
    ...(ended ? { ended: true } : {}),
  });
const operations = () =>
  api.changePages.mock.calls.map(([input]) => (input as CanvasPageChangeInput).operation);
const menuItems = (call = -1) =>
  local.contextMenu.show.mock.calls.at(call)![0] as ContextMenuItem[];
const menuIds = (call = -1) => menuItems(call).map((item) => item.id);

function Pages({ onSelect }: { onSelect: (id: string) => void }) {
  const { data } = useCanvasWork("work1", { enabled: false });
  const [pageId, setPageId] = useState("p1");
  if (!data) return null;
  const choose = (id: string) => {
    setPageId(id);
    onSelect(id);
  };
  return (
    <div className="w-[300px]">
      <CanvasPageMenu work={data} pageId={pageId} onSelect={choose} />
      <CanvasPagesSection work={data} pageId={pageId} onSelect={choose} />
    </div>
  );
}

async function mountPages(work = initialWork()) {
  const server = servePages(work);
  const cache = createCanvasCache(api as unknown as MatterDesignRpcApi);
  storeCanvasWork(cache, work);
  const onSelect = vi.fn();
  const screen = await render(
    <CanvasCacheProvider cache={cache}>
      <Pages onSelect={onSelect} />
    </CanvasCacheProvider>,
    { router: false },
  );
  return { server, screen, onSelect };
}

function drag(source: HTMLElement, target: HTMLElement, edge: "top" | "bottom") {
  const data = new DataTransfer();
  source.dispatchEvent(new DragEvent("dragstart", { bubbles: true, dataTransfer: data }));
  const box = target.getBoundingClientRect();
  const point = { clientX: box.left + 20, clientY: edge === "top" ? box.top + 2 : box.bottom - 2 };
  return {
    // The list renders the drag before it takes drag-overs, as between real events.
    over: async () => {
      await vi.waitFor(() => expect(source.className).toContain("opacity-40"));
      target.dispatchEvent(
        new DragEvent("dragover", {
          bubbles: true,
          cancelable: true,
          dataTransfer: data,
          ...point,
        }),
      );
    },
    drop: () => {
      target.dispatchEvent(
        new DragEvent("drop", { bubbles: true, cancelable: true, dataTransfer: data, ...point }),
      );
      source.dispatchEvent(new DragEvent("dragend", { bubbles: true, dataTransfer: data }));
    },
  };
}

const rightClick = (target: HTMLElement) => {
  const box = target.getBoundingClientRect();
  target.dispatchEvent(
    new MouseEvent("contextmenu", {
      bubbles: true,
      cancelable: true,
      button: 2,
      clientX: box.left + 10,
      clientY: box.top + 4,
    }),
  );
};

/** Clean mocks and storage for one test; the agent activity it records goes with it. */
function freshState(): Disposable {
  localStorage.clear();
  api.changePages.mockReset();
  local.contextMenu.show.mockReset();
  local.dialogs.confirm.mockReset();
  return { [Symbol.dispose]: () => useCanvasActivityStore.setState({ frames: {}, layers: {} }) };
}

describe("canvas page list", () => {
  it("lists pages and dividers in one order, with icons, the open page selected and agent work", async () => {
    using _state = freshState();
    await using _screen = (await mountPages()).screen;
    expect(rows()).toEqual(["p1", "d1", "p2", "p3", "d2"]);
    expect(row("d1").getAttribute("aria-disabled")).toBe("true");
    expect(row("p1").querySelector('[data-canvas-page-icon="swatch"]')).toBeTruthy();
    expect(row("p1").hasAttribute("data-canvas-page-current")).toBe(true);
    expect(row("p1").getAttribute("aria-selected")).toBe("true");
    expect(row("p2").hasAttribute("data-canvas-page-current")).toBe(false);
    expect(row("p2").getAttribute("aria-selected")).toBe("false");
    // A page an agent works on hands its icon slot to the activity indicator, and back.
    agentOnPage("p1");
    await vi.waitFor(() =>
      expect(row("p1").querySelector("[data-canvas-page-activity]")).toBeTruthy(),
    );
    agentOnPage("p1", true);
    await vi.waitFor(() => expect(row("p1").querySelector("[data-canvas-agent-slot]")).toBeNull());
    expect(row("p1").querySelector('[data-canvas-page-icon="swatch"]')).toBeTruthy();
  });

  it("marks the page switcher while an agent works on a page other than the open one", async () => {
    using _state = freshState();
    await using _screen = (await mountPages()).screen;
    const marker = () => switcher().querySelector('[data-canvas-page-activity="otherPage"]');
    expect(switcher().textContent).toContain("P1");
    agentOnPage("p1");
    await vi.waitFor(() =>
      expect(row("p1").querySelector("[data-canvas-page-activity]")).toBeTruthy(),
    );
    expect(marker()).toBeNull();
    agentOnPage("p3");
    await vi.waitFor(() => expect(marker()).toBeTruthy());
    expect(marker()!.getAttribute("aria-label")).toBe("An agent is working on another page");
    expect(marker()!.nextElementSibling?.tagName.toLowerCase()).toBe("svg");
    // The open page's activity ends; another page's keeps it.
    agentOnPage("p1", true);
    await vi.waitFor(() =>
      expect(row("p1").querySelector("[data-canvas-page-activity]")).toBeNull(),
    );
    expect(marker()).toBeTruthy();
    switcher().click();
    await vi.waitFor(() => expect(document.querySelector('[role="menu"]')).toBeTruthy());
    const menuRow = [
      ...document.querySelectorAll<HTMLElement>('[role="menu"] [role="menuitem"]'),
    ].find((item) => item.textContent?.includes("P3"))!;
    expect(menuRow.querySelector('[data-canvas-page-activity="page"]')).toBeTruthy();
    expect(switcherTitleLeft("P3")).toBe(switcherTitleLeft("P2"));
    menuRow.click();
    await vi.waitFor(() => expect(switcher().textContent).toContain("P3"));
    await vi.waitFor(() => expect(marker()).toBeNull());
  });

  it("sizes the pages list with the splitter under it, remembered; a double-click fits the pages", async () => {
    using _state = freshState();
    const many = {
      ...initialWork(),
      pages: Array.from({ length: 12 }, (_, index) => page(`p${index + 1}`)),
      dividers: [],
    };
    {
      await using _screen = (await mountPages(many)).screen;
      const list = document.querySelector<HTMLElement>("[data-canvas-pages-list]")!;
      const splitter = document.querySelector<HTMLElement>("[data-canvas-pages-splitter]")!;
      expect(list.getBoundingClientRect().height).toBe(224);
      const box = splitter.getBoundingClientRect();
      const x = box.left + 40;
      const y = box.top + box.height / 2;
      splitter.dispatchEvent(
        new PointerEvent("pointerdown", { bubbles: true, button: 0, clientX: x, clientY: y }),
      );
      const overlay = document.body.lastElementChild!;
      for (const step of [-30, -60, -100])
        overlay.dispatchEvent(
          new PointerEvent("pointermove", {
            bubbles: true,
            buttons: 1,
            clientX: x,
            clientY: y + step,
          }),
        );
      overlay.dispatchEvent(
        new PointerEvent("pointerup", { bubbles: true, clientX: x, clientY: y - 100 }),
      );
      await vi.waitFor(() => expect(list.getBoundingClientRect().height).toBe(124));
      expect(localStorage.getItem("mattr:design:pages-height:v1")).toBe("124");

      splitter.focus();
      splitter.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, key: "ArrowDown" }));
      await vi.waitFor(() => expect(list.getBoundingClientRect().height).toBe(140));
      splitter.dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
      await vi.waitFor(() => expect(list.getBoundingClientRect().height).toBe(list.scrollHeight));
      expect(list.scrollHeight).toBeGreaterThan(224);
    }
    // A new editor opens the list at the remembered height.
    await using _again = (await mountPages(many)).screen;
    const list = document.querySelector<HTMLElement>("[data-canvas-pages-list]")!;
    expect(list.getBoundingClientRect().height).toBe(list.scrollHeight);
  });

  it("reorders pages and dividers by dragging, showing where they land", async () => {
    using _state = freshState();
    const mounted = await mountPages();
    await using _screen = mounted.screen;
    const first = drag(row("p3"), row("d1"), "top");
    await first.over();
    await vi.waitFor(() => expect(row("d1").querySelector("[data-tree-row-drop]")).toBeTruthy());
    first.drop();
    await vi.waitFor(() => expect(rows()).toEqual(["p1", "p3", "d1", "p2", "d2"]));
    expect(operations()).toEqual([{ type: "move", id: "p3", beforeId: "d1" }]);
    const second = drag(row("d2"), row("p1"), "bottom");
    await second.over();
    await vi.waitFor(() => expect(row("p1").querySelector("[data-tree-row-drop]")).toBeTruthy());
    second.drop();
    await vi.waitFor(() => expect(rows()).toEqual(["p1", "d2", "p3", "d1", "p2"]));
    expect(operations().at(-1)).toEqual({ type: "move", id: "d2", beforeId: "p3" });
    expect(mounted.server.work.pages.map((item) => item.id)).toEqual(["p1", "p3", "p2"]);
    // Dropping a row where it already is saves nothing.
    const still = drag(row("p3"), row("p3"), "top");
    await still.over();
    await vi.waitFor(() => expect(row("p3").querySelector("[data-tree-row-drop]")).toBeTruthy());
    still.drop();
    expect(api.changePages).toHaveBeenCalledTimes(2);
  });

  it("moves the focused page or divider with Alt+arrow keys and keeps it focused", async () => {
    using _state = freshState();
    await using _screen = (await mountPages()).screen;
    row("p2").focus();
    row("p2").dispatchEvent(
      new KeyboardEvent("keydown", { key: "ArrowUp", altKey: true, bubbles: true }),
    );
    await vi.waitFor(() => expect(rows()).toEqual(["p1", "p2", "d1", "p3", "d2"]));
    await vi.waitFor(() => expect(document.activeElement).toBe(row("p2")));
    row("d1").focus();
    row("d1").dispatchEvent(
      new KeyboardEvent("keydown", { key: "ArrowDown", altKey: true, bubbles: true }),
    );
    await vi.waitFor(() => expect(rows()).toEqual(["p1", "p2", "p3", "d1", "d2"]));
    expect(operations()).toEqual([
      { type: "move", id: "p2", beforeId: "d1" },
      { type: "move", id: "d1", beforeId: "d2" },
    ]);
    // Plain arrows still walk the rows, dividers included.
    row("p3").focus();
    row("p3").dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }));
    expect(document.activeElement).toBe(row("d1"));
  });

  it("offers Rename, Add divider, the icon submenu and Delete on a page, and acts on them", async () => {
    using _state = freshState();
    const mounted = await mountPages();
    await using _screen = mounted.screen;
    local.contextMenu.show.mockResolvedValueOnce("icon:slides");
    rightClick(row("p2"));
    await vi.waitFor(() =>
      expect(row("p2").querySelector('[data-canvas-page-icon="slides"]')).toBeTruthy(),
    );
    expect(menuIds()).toEqual(["rename", "add-divider", "icon:none", "delete"]);
    const iconRow = menuItems(0)[2]!;
    expect(iconRow.children?.map((item) => item.id)).toContain("icon:pie-chart");

    // With an icon set, the submenu starts with the default.
    local.contextMenu.show.mockResolvedValueOnce("icon:none");
    rightClick(row("p2"));
    await vi.waitFor(() => expect(row("p2").querySelector("[data-canvas-page-icon]")).toBeNull());
    expect(menuItems(1)[2]!.children?.[0]?.id).toBe("icon:none");

    local.contextMenu.show.mockResolvedValueOnce("add-divider");
    rightClick(row("p3"));
    await vi.waitFor(() => expect(rows()).toHaveLength(6));
    expect([rows()[3], rows()[5]]).toEqual(["p3", "d2"]);
    expect(row(rows()[4]!).hasAttribute("data-page-divider")).toBe(true);
    expect(operations().at(-1)).toMatchObject({ type: "add_divider", beforeId: "d2" });

    local.contextMenu.show.mockResolvedValueOnce("rename");
    rightClick(row("p3"));
    const input = await vi.waitFor(() => {
      const found = row("p3").querySelector("input");
      expect(found).toBeTruthy();
      return found!;
    });
    input.value = "Review";
    input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    await vi.waitFor(() => expect(row("p3").textContent).toContain("Review"));

    // Deleting the open page opens the one after it, not the first one.
    local.dialogs.confirm.mockResolvedValueOnce(true);
    local.contextMenu.show.mockResolvedValueOnce("delete");
    rightClick(row("p1"));
    await vi.waitFor(() => expect(mounted.onSelect).toHaveBeenCalledWith("p2"));
    expect(rows()).not.toContain("p1");
  });

  it("offers Duplicate and Remove on a divider", async () => {
    using _state = freshState();
    await using _screen = (await mountPages()).screen;
    local.contextMenu.show.mockResolvedValueOnce("duplicate-divider");
    rightClick(row("d1"));
    await vi.waitFor(() => expect(rows()).toHaveLength(6));
    expect(menuIds()).toEqual(["duplicate-divider", "delete-divider"]);
    expect(operations().at(-1)).toMatchObject({ type: "add_divider", beforeId: "p2" });
    local.contextMenu.show.mockResolvedValueOnce("delete-divider");
    rightClick(row("d1"));
    await vi.waitFor(() => expect(rows()).toHaveLength(5));
    expect(rows()).not.toContain("d1");
  });

  it("shows dividers and icons in the header page switcher, with the same menu", async () => {
    using _state = freshState();
    await using screen = (await mountPages()).screen;
    await screen.getByRole("button", { name: /P1/ }).click();
    const popup = await vi.waitFor(() => {
      const found = document.querySelector<HTMLElement>('[role="menu"]');
      expect(found).toBeTruthy();
      return found!;
    });
    expect(popup.querySelectorAll("[data-page-divider]")).toHaveLength(2);
    expect(popup.querySelector('[data-canvas-page-icon="swatch"]')).toBeTruthy();
    local.contextMenu.show.mockResolvedValueOnce(null);
    const second = [...popup.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((item) =>
      item.textContent?.includes("P2"),
    )!;
    rightClick(second);
    await vi.waitFor(() => expect(local.contextMenu.show).toHaveBeenCalled());
    expect(menuIds()).toEqual(["rename", "add-divider", "icon:none", "delete"]);
    local.contextMenu.show.mockResolvedValueOnce("delete-divider");
    rightClick(popup.querySelector<HTMLElement>("[data-page-divider]")!);
    await vi.waitFor(() => expect(popup.querySelectorAll("[data-page-divider]")).toHaveLength(1));
  });

  it("names the switcher's add, rename and delete buttons in the app's tooltip", async () => {
    using _state = freshState();
    await using screen = (await mountPages()).screen;
    const tooltipShows = async (target: HTMLElement, text: string) => {
      await userEvent.hover(target);
      await vi.waitFor(() =>
        expect(
          [...document.querySelectorAll('[data-slot="tooltip-popup"]')].map(
            (item) => item.textContent,
          ),
        ).toContain(text),
      );
    };
    await screen.getByRole("button", { name: /P1/ }).click();
    const popup = await vi.waitFor(() => {
      const found = document.querySelector<HTMLElement>('[role="menu"]');
      expect(found).toBeTruthy();
      return found!;
    });
    const add = popup.querySelector<HTMLElement>('[aria-label="Add page"]')!;
    expect(add.getAttribute("title")).toBeNull();
    await tooltipShows(add, "Add page");
    const second = [...popup.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((item) =>
      item.textContent?.includes("P2"),
    )!;
    await userEvent.hover(second);
    await tooltipShows(
      second.querySelector<HTMLElement>('[aria-label="Rename page"]')!,
      "Rename page",
    );
    await tooltipShows(
      second.querySelector<HTMLElement>('[aria-label="Delete page"]')!,
      "Delete page",
    );
  });
});

describe("full editor crumb", () => {
  it("separates the work's title and its page with the native crumb's muted slash", async () => {
    const work = initialWork();
    const cache = createCanvasCache(api as unknown as MatterDesignRpcApi);
    storeCanvasWork(cache, work);
    await using screen = await render(
      <CanvasCacheProvider cache={cache}>
        <div data-testid="crumb" className="flex w-[480px] items-center gap-1">
          <CanvasWorkCrumb
            work={work}
            pageId="p1"
            editable
            reload={async () => undefined}
            onSelectPage={() => {}}
          />
        </div>
      </CanvasCacheProvider>,
      { router: false },
    );
    const crumb = screen.container.querySelector<HTMLElement>('[data-testid="crumb"]')!;
    const separator = crumb.querySelector<HTMLElement>("[data-canvas-crumb-separator]")!;
    expect(crumb.textContent).toBe("Work/P1");
    expect(separator.getAttribute("aria-hidden")).toBe("true");
    // Between the title and the page switcher, in the crumb's muted icon ink.
    const title = crumb.querySelector("h1")!.getBoundingClientRect();
    const box = separator.getBoundingClientRect();
    expect(box.left).toBeGreaterThanOrEqual(title.right);
    expect(box.right).toBeLessThanOrEqual(switcher().getBoundingClientRect().left);
    expect(getComputedStyle(separator).color).not.toBe(
      getComputedStyle(crumb.querySelector("h1")!).color,
    );
  });
});
