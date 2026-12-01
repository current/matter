import "../../../index.css";
import "../../../../../../matter/design.css";
import "../../../../../../matter/design-editor.css";

import { describe, expect, it, vi } from "vite-plus/test";

const native = vi.hoisted(() => ({
  canvas: {
    editLayers: vi.fn(),
    layout: vi.fn(),
    restoreFrames: vi.fn(),
    get: vi.fn(),
    getAsset: vi.fn(),
    setChatSelection: vi.fn(),
    fontCatalog: vi.fn(),
  },
  contextMenu: { show: vi.fn() },
  dialogs: { confirm: vi.fn() },
}));
vi.mock("~/localApi", () => ({ ensureLocalApi: () => native, readLocalApi: () => native }));

import { flushCanvasCameras } from "./canvasCamera";
import {
  element,
  frameOf,
  mountCanvas,
  resetCanvasStores,
  select,
  serveCanvas,
  workOf,
} from "./canvasEditorTestHarness";

const work = () =>
  workOf([frameOf("f1", [element("box", "width:80px;height:40px;background:#ff0000")], ["box"])]);

// A custom theme as Settings → Appearance applies one: an id on <html> and its palette inline.
const THEME = {
  "--app-theme-canvas": "rgb(20, 24, 40)",
  "--app-theme-text": "rgb(230, 232, 240)",
  "--app-theme-surface-overlay": "rgb(34, 40, 64)",
  "--app-theme-message-action": "rgb(16, 160, 120)",
  "--app-theme-message-action-foreground": "rgb(255, 255, 255)",
  "--app-theme-border": "rgb(60, 66, 90)",
} as const;

/** What the browser resolves a colour expression to, so expectations read like the theme. */
function resolved(color: string) {
  const probe = document.createElement("div");
  probe.style.backgroundColor = color;
  document.body.append(probe);
  const value = getComputedStyle(probe).backgroundColor;
  probe.remove();
  return value;
}

describe("canvas chrome under a custom theme", () => {
  it("takes its surfaces, accent and backdrop from the theme's tokens", async () => {
    resetCanvasStores();
    serveCanvas(native, work());
    const html = document.documentElement;
    html.dataset.themeId = "custom-test";
    for (const [name, value] of Object.entries(THEME)) html.style.setProperty(name, value);
    const { screen, root } = await mountCanvas(work(), { toolbar: true, inspector: true });
    try {
      select([{ kind: "frame", frameId: "f1" }]);
      await vi.waitFor(() => expect(root.querySelector('[data-canvas-handle="se"]')).toBeTruthy());
      const style = (selector: string) =>
        getComputedStyle(document.querySelector<HTMLElement>(selector)!);

      // The canvas ground is the theme's canvas tinted toward its text.
      expect(getComputedStyle(root).backgroundColor).toBe(
        resolved(
          `color-mix(in srgb, ${THEME["--app-theme-canvas"]} 96%, ${THEME["--app-theme-text"]})`,
        ),
      );
      // The floating toolbar is the theme's overlay surface with its border.
      expect(style("[data-canvas-toolbar]").backgroundColor).toBe(
        THEME["--app-theme-surface-overlay"],
      );
      // Selection takes the theme's accent; its handles are filled with the theme's canvas.
      const badge = root.querySelector<HTMLElement>(
        "[data-canvas-selection-group] > div:last-child",
      )!;
      expect(getComputedStyle(badge).backgroundColor).toBe(THEME["--app-theme-message-action"]);
      expect(getComputedStyle(badge).color).toBe(THEME["--app-theme-message-action-foreground"]);
      const handle = style('[data-canvas-handle="se"]');
      expect(handle.backgroundColor).toBe(THEME["--app-theme-canvas"]);
      expect(handle.borderTopColor).toBe(THEME["--app-theme-message-action"]);
      // Agent activity is the accent turned toward violet, never a fixed colour.
      const agent = resolved("var(--canvas-agent)");
      expect(agent).not.toBe(resolved(THEME["--app-theme-message-action"]));
      html.style.setProperty("--app-theme-message-action", "rgb(200, 60, 60)");
      expect(resolved("var(--canvas-agent)")).not.toBe(agent);
    } finally {
      await screen.unmount();
      flushCanvasCameras();
      delete html.dataset.themeId;
      for (const name of [...Object.keys(THEME), "--app-theme-message-action"])
        html.style.removeProperty(name);
    }
  });
});
