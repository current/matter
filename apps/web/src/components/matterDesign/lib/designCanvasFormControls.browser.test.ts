import type { DesignLayer } from "@t3tools/contracts/matterDesign/designCanvas";
import { expect, it } from "vite-plus/test";
import { renderDesignFrame, type DesignRenderContext } from "./designCanvas";

const context: DesignRenderContext = { assetUrl: () => null, fonts: new Map() };
const el = (
  id: string,
  tag: string,
  attributes: Record<string, string> = {},
  children: string[] = [],
): DesignLayer => ({ id, type: "element", tag, attributes, children });
const text = (id: string, value: string): DesignLayer => ({ id, type: "text", text: value });

// What the server's import stores for
// `<label><input type="checkbox" checked> Remember me</label><input type="email" placeholder="you@example.com"><select><option>Pro</option></select>`
// under `:root{accent-color:#7c3aed}` (see designCanvasFormControls.ts).
const MUTED_BORDER = "border:1px solid color-mix(in srgb,currentColor 30%,transparent)";
const layers = {
  roots: ["label", "email", "plan"],
  nodes: [
    el("label", "label", {}, ["check", "label-text"]),
    el(
      "check",
      "span",
      {
        "data-name": "Checkbox",
        style:
          "display:inline-flex;align-items:center;justify-content:center;flex-shrink:0;width:16px;height:16px;border:1.5px solid color-mix(in srgb,currentColor 45%,transparent);border-radius:4px;vertical-align:middle;border-color:#7c3aed;background-color:#7c3aed",
      },
      ["tick"],
    ),
    el(
      "tick",
      "svg",
      { viewBox: "0 0 16 16", width: "100%", height: "100%", fill: "none", "aria-hidden": "true" },
      ["tick-path"],
    ),
    el("tick-path", "path", {
      d: "M4 8.5l2.5 2.5L12 5.5",
      stroke: "#ffffff",
      "stroke-width": "2",
      "stroke-linecap": "round",
      "stroke-linejoin": "round",
    }),
    text("label-text", " Remember me"),
    el(
      "email",
      "span",
      {
        "data-name": "Email field",
        style: `display:inline-flex;align-items:center;padding:6px 10px;${MUTED_BORDER};border-radius:6px;background-color:transparent;white-space:nowrap;overflow:hidden;vertical-align:middle;min-width:180px`,
      },
      ["placeholder"],
    ),
    el("placeholder", "span", { style: "color:color-mix(in srgb,currentColor 45%,transparent)" }, [
      "placeholder-text",
    ]),
    text("placeholder-text", "you@example.com"),
    el(
      "plan",
      "span",
      {
        "data-name": "Select",
        style: `display:inline-flex;align-items:center;justify-content:space-between;gap:8px;padding:6px 8px 6px 10px;${MUTED_BORDER};border-radius:6px`,
      },
      ["plan-text", "chevron"],
    ),
    text("plan-text", "Pro"),
    el(
      "chevron",
      "svg",
      { viewBox: "0 0 16 16", width: "16", height: "16", fill: "none", "aria-hidden": "true" },
      ["chevron-path"],
    ),
    el("chevron-path", "path", {
      d: "M4 6l4 4 4-4",
      stroke: "currentColor",
      "stroke-width": "1.5",
      "stroke-opacity": "0.6",
    }),
  ],
};

it("paints normalized form controls in the design's colours, with no native control", () => {
  const host = document.createElement("div");
  host.style.cssText = "position:fixed;left:0;top:0;width:400px;height:200px";
  document.body.append(host);
  using cleanup = new DisposableStack();
  cleanup.defer(() => host.remove());
  const shadow = host.attachShadow({ mode: "open" });
  const { root } = renderDesignFrame(shadow, { layers, style: "color:#123456" }, context);
  expect(shadow.querySelector("input, select, textarea")).toBeNull();
  const check = root.querySelector<HTMLElement>('[data-matter-layer-id="check"]')!;
  const box = check.getBoundingClientRect();
  expect([box.width, box.height]).toEqual([16, 16]);
  expect(getComputedStyle(check).backgroundColor).toBe("rgb(124, 58, 237)");
  expect(getComputedStyle(check.querySelector("path")!).stroke).toBe("rgb(255, 255, 255)");
  // The placeholder takes the field's own text colour, muted; the chevron follows the text.
  const placeholder = root.querySelector<HTMLElement>('[data-matter-layer-id="placeholder"]')!;
  expect(placeholder.textContent).toBe("you@example.com");
  expect(getComputedStyle(placeholder).color).not.toBe(getComputedStyle(root).color);
  expect(getComputedStyle(placeholder).color).toMatch(/0\.45\)$/);
  const chevron = root.querySelector('[data-matter-layer-id="chevron"] path')!;
  expect(getComputedStyle(chevron).stroke).toBe("rgb(18, 52, 86)");
  expect(root.querySelector('[data-matter-layer-id="label"]')!.textContent).toBe(" Remember me");
});
