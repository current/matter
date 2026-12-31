// oxlint-disable effecttsgo/global-date -- a fixed date for the export header.
import { ProjectId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { CanvasWork } from "@t3tools/contracts/matterDesign/canvasLibrary";
import type { DesignFrame, DesignLayer } from "@t3tools/contracts/matterDesign/designCanvas";
import { materializeDesignInstance } from "@t3tools/shared/matterDesign/designCanvasComponents";
import { describe, expect, it } from "vite-plus/test";

import { buildDesignHandoff, HANDOFF_CODE_MAX_CHARS } from "./canvasHandoff.ts";

const frame = (children = 1): DesignFrame => ({
  id: "frame-1",
  title: "Checkout",
  x: 0,
  y: 0,
  width: 390,
  height: 844,
  revision: 1,
  style: "background: var(--surface)",
  layers: {
    roots: ["card"],
    nodes: [
      {
        id: "card",
        type: "element",
        tag: "div",
        attributes: { style: "color: var(--ink); padding: 16px", "data-name": "Order card" },
        children: Array.from({ length: children }, (_, index) => `t${index}`),
      },
      ...Array.from({ length: children }, (_, index) => ({
        id: `t${index}`,
        type: "text" as const,
        text: `Line ${index} of the order summary`,
      })),
    ],
  },
});

const work = (overrides: Partial<CanvasWork> = {}, frames = [frame()]): CanvasWork => ({
  version: 3,
  kind: "work",
  id: "work-1",
  title: "Shop",
  folderId: null,
  projectId: ProjectId.make("project-1"),
  createdAt: "",
  updatedAt: "",
  archivedAt: null,
  chats: [
    { threadId: ThreadId.make("older"), pageId: "page-1", usedAt: "2026-01-01T00:00:00.000Z" },
    { threadId: ThreadId.make("newer"), pageId: "page-1", usedAt: "2026-02-01T00:00:00.000Z" },
  ],
  pages: [
    {
      id: "page-1",
      title: "Mobile",
      viewport: { x: 0, y: 0, zoom: 1 },
      comments: [],
      frames,
    },
  ],
  tokens: [
    { name: "--ink", kind: "color", value: "var(--brand)", modes: { dark: "#fff" } },
    { name: "--brand", kind: "color", value: "#0a7" },
    { name: "--surface", kind: "color", value: "#fafafa" },
    { name: "--unused", kind: "spacing", value: "4px" },
  ],
  ...overrides,
});

const now = new Date("2026-12-01T00:00:00.000Z");
const target = { workId: "work-1", pageId: "page-1", frameId: "frame-1" };

describe("buildDesignHandoff", () => {
  it("carries the frame's code, the tokens it reads, the design's link and the instruction", () => {
    const prompt = buildDesignHandoff(work(), target, { screenshotAttached: true, now });

    expect(prompt.title).toBe("Build Checkout");
    expect(prompt.projectId).toBe("project-1");
    expect(prompt.linkedChats).toEqual(["newer", "older"]);
    // The React export, as design_read_code returns it.
    expect(prompt.text).toContain("Reference code (React, inline styles):");
    expect(prompt.text).toContain("export default function () {");
    expect(prompt.text).toContain("Line 0 of the order summary");
    // Tokens the frame reads, aliases included, as CSS and as a Tailwind v4 theme.
    expect(prompt.text).toContain("Design tokens it reads (3), as plain CSS:");
    expect(prompt.text).toContain(':root, [data-mode="light"] {\n  --ink: var(--brand);');
    expect(prompt.text).toContain('[data-mode="dark"] {\n  --ink: #fff;\n}');
    expect(prompt.text).toContain("@theme inline {");
    expect(prompt.text).not.toContain("--unused");
    // The link and the tools that read it.
    expect(prompt.text).toContain('- Work: "Shop" (work-1)');
    expect(prompt.text).toContain('- Page: "Mobile" (page-1)');
    expect(prompt.text).toContain('- Frame: "Checkout" (frame-1), 390×844');
    expect(prompt.text).toContain("design_read_canvas");
    expect(prompt.text).toContain("design_screenshot");
    // How to build it.
    expect(prompt.text).toContain("this project's own components, styles and design tokens");
    expect(prompt.text).toContain("The attached image is the design as drawn");
  });

  it("writes every token mode, library tokens, components, shaders and motion", () => {
    const main: DesignLayer[] = [
      { id: "btn", type: "element", tag: "button", attributes: {}, children: ["lbl"] },
      { id: "lbl", type: "element", tag: "span", attributes: {}, children: ["bt"] },
      { id: "bt", type: "text", text: "Save" },
    ];
    let ids = 0;
    const instance = materializeDesignInstance({
      componentId: "button",
      main: { nodes: new Map(main.map((node) => [node.id, node])), rootId: "btn" },
      newId: () => `i${++ids}`,
    });
    const screen: DesignFrame = {
      ...frame(),
      tokenMode: "dim",
      keyframes: [{ name: "rise", steps: [{ offsets: "0%", style: "opacity:0" }] }],
      layers: {
        roots: ["card", "btn", "glow", ...instance.roots],
        nodes: [
          {
            id: "card",
            type: "element",
            tag: "div",
            attributes: { style: "color: var(--ink); animation: rise .3s both" },
            children: [],
          },
          ...main,
          {
            id: "glow",
            type: "element",
            tag: "matter-shader",
            attributes: { type: "mesh-gradient", params: '{"colors":["#ff5500","#101010"]}' },
            children: [],
          },
          ...instance.nodes,
        ],
      },
    };
    const prompt = buildDesignHandoff(
      work(
        {
          tokenModes: [
            { id: "light", name: "Light" },
            { id: "dim", name: "Dim" },
          ],
          tokens: [{ name: "--ink", kind: "color", value: "var(--brand)", modes: { dim: "#ccc" } }],
          tokenLibraries: [
            {
              workId: "kit",
              title: "Kit",
              hash: "h",
              linkedAt: "",
              modes: [{ id: "light", name: "Light" }],
              tokens: [{ name: "--brand", kind: "color", value: "#0a7" }],
            },
          ],
          components: [
            {
              id: "button",
              name: "Button",
              pageId: "page-1",
              frameId: "frame-1",
              layerId: "btn",
              textProps: { label: "lbl" },
              createdAt: "",
            },
          ],
        },
        [screen],
      ),
      target,
      { screenshotAttached: true, now },
    );
    expect(prompt.text).toContain("Design tokens it reads (2), as plain CSS:");
    expect(prompt.text).toContain("--brand: #0a7;");
    expect(prompt.text).toContain('[data-mode="dim"] {\n  --ink: #ccc;\n}');
    expect(prompt.text).toContain("@custom-variant dim");
    expect(prompt.text).toContain('- Token mode: Dim (the code\'s root carries data-mode="dim")');
    expect(prompt.text).toContain('data-mode="dim"');
    expect(prompt.text).toContain('import { MeshGradient } from "@paper-design/shaders-react";');
    expect(prompt.text).toContain("function Button(");
    expect(prompt.text).toContain("@keyframes rise {");
    // Tokens have their own section, not a second copy in the code.
    expect(prompt.text).not.toContain("Design tokens this component reads");
  });

  it("names the frame's breakpoints and carries their rules and the tokens they read", () => {
    const base = frame();
    const card = base.layers.nodes[0]! as Extract<DesignLayer, { type: "element" }>;
    const responsive: DesignFrame = {
      ...base,
      breakpoints: [{ name: "Small", width: 320, style: "padding: 8px" }],
      layers: {
        ...base.layers,
        nodes: [
          {
            ...card,
            attributes: { ...card.attributes, "data-bp-style-320": "gap: var(--unused)" },
          },
          ...base.layers.nodes.slice(1),
        ],
      },
    };
    const prompt = buildDesignHandoff(work({}, [responsive]), target, {
      screenshotAttached: true,
      now,
    });
    expect(prompt.text).toContain(
      "- Breakpoints: Small 320px; each applies at its width and narrower (the code's @media rules)",
    );
    expect(prompt.text).toContain(" * @media (max-width: 320px) {");
    expect(prompt.text).toContain(" *   .bp-1 { gap: var(--unused) !important }");
    expect(prompt.text).toContain("Design tokens it reads (4), as plain CSS:");
  });

  it("names the layer and exports only its subtree", () => {
    const prompt = buildDesignHandoff(
      work(),
      { ...target, layerId: "card" },
      { screenshotAttached: true, now },
    );
    expect(prompt.title).toBe("Build Order card");
    expect(prompt.text).toContain('- Layer: "Order card" (card)');
    expect(prompt.text).toContain('layerId "card"');
  });

  it("asks for design_screenshot when no image goes with it", () => {
    const prompt = buildDesignHandoff(work(), target, { screenshotAttached: false, now });
    expect(prompt.text).not.toContain("The attached image");
    expect(prompt.text).toContain(
      'No image of the design is attached: call design_screenshot (workId "work-1", pageId "page-1", frameId "frame-1")',
    );
  });

  it("leaves the tokens out when the frame reads none", () => {
    const prompt = buildDesignHandoff(work({ tokens: [] }), target, {
      screenshotAttached: true,
      now,
    });
    expect(prompt.text).not.toContain("Design tokens it reads");
  });

  it("cuts long code at a line and says where to read the rest", () => {
    const prompt = buildDesignHandoff(work({}, [frame(2_000)]), target, {
      screenshotAttached: true,
      now,
    });
    const code = prompt.text.slice(prompt.text.indexOf("```tsx\n") + 7);
    expect(code.indexOf("\n```")).toBeLessThanOrEqual(HANDOFF_CODE_MAX_CHARS);
    expect(prompt.text).toMatch(
      /The export was cut at \d+ of \d+ characters; read the rest with design_read_code/,
    );
    expect(prompt.text.length).toBeLessThan(60_000);
  });

  it("refuses a missing frame and a text layer", () => {
    expect(() =>
      buildDesignHandoff(work(), { ...target, frameId: "nope" }, { screenshotAttached: true, now }),
    ).toThrow("Canvas view not found.");
    expect(() =>
      buildDesignHandoff(work(), { ...target, layerId: "t0" }, { screenshotAttached: true, now }),
    ).toThrow("is a text layer");
  });
});
