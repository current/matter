import "../../../index.css";

import type { CanvasToken, CanvasWork } from "@t3tools/contracts";
import { describe, expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

const native = vi.hoisted(() => ({
  canvas: {
    editLayers: vi.fn(),
    layout: vi.fn(),
    restoreFrames: vi.fn(),
    get: vi.fn(),
    getAsset: vi.fn(),
    setChatSelection: vi.fn(),
    fontCatalog: vi.fn(),
    addFont: vi.fn(),
    importImage: vi.fn(),
    setTokens: vi.fn(),
    importProjectTokens: vi.fn(),
  },
  contextMenu: { show: vi.fn() },
  dialogs: { confirm: vi.fn() },
}));
vi.mock("~/localApi", () => ({ ensureLocalApi: () => native, readLocalApi: () => native }));

import { toastManager } from "../../ui/toast";
import {
  element,
  frameOf,
  mountCanvas,
  resetCanvasStores,
  select,
  serveCanvas,
  workOf,
} from "../editor/canvasEditorTestHarness";

const TOKENS: CanvasToken[] = [
  { name: "--brand", kind: "color", value: "#4f46e5", dark: "#818cf8" },
  { name: "--ink", kind: "color", value: "#111111" },
  { name: "--space-2", kind: "spacing", value: "8px" },
];

const workWith = (overrides: Partial<CanvasWork> = {}): CanvasWork => ({
  ...workOf([
    frameOf(
      "f1",
      [
        element(
          "badge",
          "position:absolute;left:20px;top:20px;width:40px;height:40px;background-color:#ff0000",
        ),
      ],
      ["badge"],
    ),
  ]),
  tokens: TOKENS,
  ...overrides,
});

function savedStyle(server: ReturnType<typeof serveCanvas>, id: string) {
  const node = server.frame("f1").layers.nodes.find((item) => item.id === id);
  const style = node?.type === "element" ? (node.attributes.style ?? "") : "";
  return Object.fromEntries(
    style
      .split(";")
      .filter(Boolean)
      .map((item) => [
        item.slice(0, item.indexOf(":")).trim(),
        item.slice(item.indexOf(":") + 1).trim(),
      ]),
  );
}

function pressEnter(target: Element) {
  target.dispatchEvent(
    new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }),
  );
}

async function mount(work = workWith()) {
  await page.viewport(1200, 900);
  resetCanvasStores();
  for (const mock of Object.values(native.canvas)) mock.mockReset();
  native.canvas.fontCatalog.mockResolvedValue({ families: [], available: true });
  native.canvas.getAsset.mockRejectedValue(new Error("no assets in this test"));
  const server = serveCanvas(native, work);
  const mountedCanvas = await mountCanvas(work, { inspector: true });
  return {
    server,
    ...mountedCanvas,
    [Symbol.asyncDispose]: async () => {
      select([]);
      await mountedCanvas.screen.unmount();
    },
  };
}

describe("colour tokens in colour fields", () => {
  it("binds a fill to a picked token, shows its name and detaches to the colour", async () => {
    await using canvas = await mount();
    const { server, layer } = canvas;
    select([{ kind: "layer", frameId: "f1", layerId: "badge" }]);
    await page.getByRole("button", { name: "Use a token for Fill" }).click();
    await page.getByRole("button", { name: /^--brand/ }).click();
    await vi.waitFor(() =>
      expect(savedStyle(server, "badge")["background-color"]).toBe("var(--brand)"),
    );
    const chip = page.getByRole("button", { name: "Fill token, change it" });
    await expect.element(chip).toHaveTextContent("--brand");
    await vi.waitFor(() =>
      expect(getComputedStyle(layer("badge")!).backgroundColor).toBe("rgb(79, 70, 229)"),
    );

    await page.getByRole("button", { name: "Detach Fill from its token" }).click();
    await vi.waitFor(() => expect(savedStyle(server, "badge")["background-color"]).toBe("#4F46E5"));
    await expect
      .element(page.getByRole("textbox", { name: "Fill", exact: true }))
      .toHaveValue("4F46E5");
  });

  it("offers no token picker where the work has no colour tokens", async () => {
    await using _canvas = await mount(workWith({ tokens: [] }));
    select([{ kind: "layer", frameId: "f1", layerId: "badge" }]);
    await expect
      .element(page.getByRole("textbox", { name: "Fill", exact: true }))
      .toHaveValue("FF0000");
    expect(page.getByRole("button", { name: "Use a token for Fill" }).elements()).toHaveLength(0);
  });
});

describe("tokens section", () => {
  it("adds, renames and deletes tokens, switches the theme, and hides Import without a project", async () => {
    await using canvas = await mount();
    const { server } = canvas;
    await expect.element(page.getByRole("button", { name: "Edit --brand" })).toBeVisible();
    await expect.element(page.getByRole("button", { name: "Edit --space-2" })).toBeVisible();
    expect(
      page.getByRole("button", { name: "Import tokens from the project" }).elements(),
    ).toHaveLength(0);

    await page.getByRole("button", { name: "Add token" }).click();
    await page.getByRole("textbox", { name: "Token name" }).fill("accent");
    await page.getByRole("textbox", { name: "Token value" }).fill("#ff8800");
    await page.getByRole("button", { name: "Add token" }).last().click();
    await vi.waitFor(() =>
      expect(server.work.tokens?.at(-1)).toEqual({
        name: "--accent",
        kind: "color",
        value: "#ff8800",
      }),
    );
    const accent = page.getByRole("button", { name: "Edit --accent" });
    await expect.element(accent).toBeVisible();

    await accent.click();
    const name = page.getByRole("dialog", { name: "--accent" }).getByRole("textbox", {
      name: "Token name",
    });
    await name.fill("--brand-accent");
    pressEnter(name.element());
    await vi.waitFor(() =>
      expect(native.canvas.setTokens).toHaveBeenLastCalledWith({
        workId: "work1",
        operations: [{ type: "rename", name: "--accent", to: "--brand-accent" }],
      }),
    );
    await expect.element(page.getByRole("button", { name: "Edit --brand-accent" })).toBeVisible();

    const editor = page.getByRole("dialog", { name: "--brand-accent" });
    const dark = editor.getByRole("textbox", { name: "Token dark value" });
    await dark.fill("#cc6600");
    pressEnter(dark.element());
    await vi.waitFor(() =>
      expect(server.work.tokens?.find((token) => token.name === "--brand-accent")?.dark).toBe(
        "#cc6600",
      ),
    );

    await editor.getByRole("button", { name: "Delete token" }).click();
    await vi.waitFor(() =>
      expect(server.work.tokens?.map((token) => token.name)).toEqual([
        "--brand",
        "--ink",
        "--space-2",
      ]),
    );

    await page.getByRole("radio", { name: "Dark" }).click();
    await vi.waitFor(() => expect(server.work.tokenTheme).toBe("dark"));
    expect(native.canvas.setTokens).toHaveBeenLastCalledWith({
      workId: "work1",
      operations: [],
      theme: "dark",
    });
    await expect.element(page.getByRole("radio", { name: "Dark" })).toBeChecked();
  });

  it("refuses a name that is taken, and shows a refused write's reason", async () => {
    await using _canvas = await mount();
    const toast = vi.spyOn(toastManager, "add");
    await page.getByRole("button", { name: "Edit --ink" }).click();
    const name = page.getByRole("textbox", { name: "Token name" });
    await name.fill("--brand");
    pressEnter(name.element());
    await expect
      .element(page.getByRole("alert"))
      .toHaveTextContent("A token with this name exists.");

    native.canvas.setTokens.mockRejectedValueOnce(new Error("--ink: var(--nope) is not a token."));
    const value = page.getByRole("textbox", { name: "Token value" });
    await value.fill("var(--nope)");
    pressEnter(value.element());
    await vi.waitFor(() =>
      expect(toast).toHaveBeenCalledWith(
        expect.objectContaining({
          type: "error",
          title: "Could not save the tokens",
          description: "--ink: var(--nope) is not a token.",
        }),
      ),
    );
    toast.mockRestore();
  });

  it("imports from the linked project and shows the report", async () => {
    await using canvas = await mount(
      workWith({ projectId: "project1" as CanvasWork["projectId"] }),
    );
    const toast = vi.spyOn(toastManager, "add");
    native.canvas.importProjectTokens.mockResolvedValue({
      work: canvas.server.work,
      report: {
        found: 2,
        created: ["--a", "--b"],
        updated: [],
        unchanged: 0,
        skipped: [],
        sources: [],
        message: "Imported 2 tokens from src/index.css.",
      },
    });
    await page.getByRole("button", { name: "Import tokens from the project" }).click();
    await vi.waitFor(() =>
      expect(toast).toHaveBeenCalledWith(
        expect.objectContaining({
          type: "success",
          title: "Imported 2 tokens from src/index.css.",
        }),
      ),
    );
    expect(native.canvas.importProjectTokens).toHaveBeenCalledWith({ workId: "work1" });
    toast.mockRestore();
  });
});
