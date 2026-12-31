import "../../../index.css";

import type { CanvasToken, CanvasWork } from "@t3tools/contracts/matterDesign/canvasLibrary";
import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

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
    list: vi.fn(),
    changePages: vi.fn(),
  },
  contextMenu: { show: vi.fn() },
  dialogs: { confirm: vi.fn() },
}));
vi.mock("~/localApi", () => ({ ensureLocalApi: () => native, readLocalApi: () => native }));

import { toastManager } from "../../ui/toast";
import { invalidateCanvasSummaries } from "../canvasWorkCache";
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
  { name: "--brand", kind: "color", value: "#4f46e5", modes: { dark: "#818cf8" } },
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

const libraryWork = (tokens: CanvasToken[]): CanvasWork => ({
  ...workOf([]),
  id: "lib1",
  title: "Brand kit",
  tokens,
});

async function pick(combobox: string, option: string) {
  await page.getByRole("combobox", { name: combobox, exact: true }).click();
  await page.getByRole("option", { name: option, exact: true }).click();
}

async function mount(work = workWith(), others: CanvasWork[] = []) {
  await page.viewport(1200, 900);
  resetCanvasStores();
  for (const mock of Object.values(native.canvas)) mock.mockReset();
  native.canvas.fontCatalog.mockResolvedValue({ families: [], available: true });
  native.canvas.getAsset.mockRejectedValue(new Error("no assets in this test"));
  const server = serveCanvas(native, work, others);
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
  it("shows a font stack by its first family, unquoted", async () => {
    await using _canvas = await mount(
      workWith({
        tokens: [
          ...TOKENS,
          { name: "--font-sans", kind: "font-family", value: "'Familjen Grotesk', sans-serif" },
        ],
      }),
    );
    await expect
      .element(page.getByRole("button", { name: "Edit --font-sans" }))
      .toMatchTextContent(/^--font-sansFamiljen Grotesk$/);
    // Hex colours read as the colour fields write them: upper case, no hash.
    await expect
      .element(page.getByRole("button", { name: "Edit --brand" }))
      .toMatchTextContent(/--brand.*4F46E5$/);
  });

  it("adds, renames and deletes tokens, switches the mode, and hides Import without a project", async () => {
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
    // The editor is titled by the token's kind; its Name field holds the name.
    await expect
      .element(page.getByRole("heading", { name: "Color token --accent", exact: true }))
      .toBeVisible();
    const name = page.getByRole("dialog", { name: /--accent$/ }).getByRole("textbox", {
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

    const editor = page.getByRole("dialog", { name: /--brand-accent$/ });
    const dark = editor.getByRole("textbox", { name: "Token value in Dark" });
    await dark.fill("#cc6600");
    pressEnter(dark.element());
    await vi.waitFor(() =>
      expect(server.work.tokens?.find((token) => token.name === "--brand-accent")?.modes).toEqual({
        dark: "#cc6600",
      }),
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
    await expect
      .element(page.getByRole("button", { name: "Edit --brand" }))
      .toMatchTextContent(/818CF8$/);
    await expect
      .element(page.getByRole("button", { name: "Edit --ink" }))
      .toMatchTextContent(/111111$/);
  });

  it("adds a mode, sets and clears a token's value in it, and makes it the default", async () => {
    await using canvas = await mount();
    const { server } = canvas;
    await page.getByRole("button", { name: "Edit modes" }).click();
    const added = page.getByRole("textbox", { name: "New mode" });
    await added.fill("High contrast");
    pressEnter(added.element());
    await vi.waitFor(() =>
      expect(server.work.tokenModes).toEqual([
        { id: "light", name: "Light" },
        { id: "dark", name: "Dark" },
        { id: "high-contrast", name: "High contrast" },
      ]),
    );
    await expect
      .element(page.getByRole("combobox", { name: "Token mode" }))
      .toHaveTextContent("Light");

    await page.getByRole("button", { name: "Make High contrast the default" }).click();
    await vi.waitFor(() => expect(server.work.tokenModes?.[0]?.id).toBe("high-contrast"));
    expect(server.work.tokens?.find((token) => token.name === "--brand")).toEqual(TOKENS[0]);
    await page.getByRole("button", { name: "Delete mode Light" }).click();
    await vi.waitFor(() =>
      expect(server.work.tokenModes?.map((mode) => mode.id)).toEqual(["high-contrast", "dark"]),
    );
    await userEvent.keyboard("{Escape}");

    await page.getByRole("button", { name: "Edit --ink" }).click();
    const ink = page.getByRole("dialog", { name: /--ink$/ });
    const dark = ink.getByRole("textbox", { name: "Token value in Dark" });
    // Hex reads as everywhere else in the inspector; a bare hex typed back gets its "#".
    await expect.element(dark).toHaveAttribute("placeholder", "111111");
    await dark.fill("EEEEEE");
    pressEnter(dark.element());
    await vi.waitFor(() =>
      expect(server.work.tokens?.find((token) => token.name === "--ink")?.modes).toEqual({
        dark: "#eeeeee",
      }),
    );
    await expect.element(dark).toHaveValue("EEEEEE");
    await dark.fill("");
    pressEnter(dark.element());
    await vi.waitFor(() =>
      expect(server.work.tokens?.find((token) => token.name === "--ink")?.modes).toBeUndefined(),
    );
  });

  it("switches modes from a select once they no longer fit as segments", async () => {
    await using canvas = await mount(
      workWith({
        tokenModes: [
          { id: "light", name: "Light" },
          { id: "dark", name: "Dark" },
          { id: "dim", name: "Dim" },
          { id: "print", name: "Print" },
        ],
      }),
    );
    await pick("Token mode", "Print");
    await vi.waitFor(() => expect(canvas.server.work.tokenTheme).toBe("print"));
    expect(page.getByRole("radio", { name: "Print" }).elements()).toHaveLength(0);
  });

  it("sets a page's and a frame's own mode, and follows again", async () => {
    await using canvas = await mount();
    const { server } = canvas;
    await pick("Page token mode", "Dark");
    await vi.waitFor(() => expect(server.work.pages[0]!.tokenMode).toBe("dark"));

    select([{ kind: "frame", frameId: "f1" }]);
    await expect
      .element(page.getByRole("combobox", { name: "Frame token mode" }))
      .toHaveTextContent("Page mode (Dark)");
    await pick("Frame token mode", "Light");
    await vi.waitFor(() => expect(server.frame("f1").tokenMode).toBe("light"));
    await pick("Frame token mode", "Page mode (Dark)");
    await vi.waitFor(() => expect(server.frame("f1").tokenMode).toBeUndefined());

    select([]);
    await pick("Page token mode", "Work mode (Light)");
    await vi.waitFor(() => expect(server.work.pages[0]!.tokenMode).toBeUndefined());
  });

  it("links a library, marks overridden tokens, updates it when it changes, and unlinks it", async () => {
    const library = libraryWork([
      { name: "--brand", kind: "color", value: "#00aa00" },
      { name: "--radius", kind: "radius", value: "4px" },
    ]);
    await using canvas = await mount(workWith(), [library]);
    const { server } = canvas;
    await page.getByRole("button", { name: "Link a token library" }).click();
    await page.getByRole("menuitem", { name: /Brand kit/ }).click();
    await vi.waitFor(() =>
      expect(server.work.tokenLibraries?.map((item) => item.workId)).toEqual(["lib1"]),
    );
    const header = page.getByRole("button", { name: /^Brand kit/ });
    await expect.element(header).toMatchTextContent("2 tokens");
    expect(page.getByRole("button", { name: "Library changed · Update" }).elements()).toHaveLength(
      0,
    );

    await header.click();
    const libraryRows = page.getByRole("listitem").filter({ hasText: "--radius" });
    await expect.element(libraryRows).toMatchTextContent("4px");
    await expect
      .element(page.getByRole("listitem").filter({ hasText: "Overridden" }))
      .toMatchTextContent("--brand");

    server.setOther({
      ...library,
      tokens: [...library.tokens!, { name: "--gap", kind: "spacing", value: "12px" }],
    });
    await invalidateCanvasSummaries(canvas.cache);
    await page.getByRole("button", { name: "Library changed · Update" }).click();
    await vi.waitFor(() => expect(server.work.tokenLibraries?.[0]?.tokens).toHaveLength(3));
    await expect.element(header).toMatchTextContent("3 tokens");
    await expect
      .element(page.getByRole("button", { name: "Library changed · Update" }))
      .not.toBeInTheDocument();

    await page.getByRole("button", { name: "Unlink Brand kit" }).click();
    await vi.waitFor(() => expect(server.work.tokenLibraries).toBeUndefined());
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
