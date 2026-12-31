import type { DesignFrame } from "@t3tools/contracts/matterDesign/designCanvas";
import { expect, it } from "vite-plus/test";
import { DESIGN_BREAKPOINT_TARGET_ATTRIBUTE, designFrameAtWidth } from "./designBreakpoints";
import {
  attachDesignFrameRenderer,
  buildDesignFrameExport,
  type DesignRenderContext,
} from "./designCanvas";

const context: DesignRenderContext = { assetUrl: () => null, fonts: new Map() };

const frame: DesignFrame = {
  id: "frame",
  title: "Frame",
  x: 0,
  y: 0,
  width: 400,
  height: 200,
  revision: 1,
  style: "background:rgb(255, 255, 255)",
  breakpoints: [
    { name: "Tablet", width: 300, style: "background:rgb(0, 0, 255)", height: 260 },
    { name: "Phone", width: 200 },
  ],
  layers: {
    roots: ["title"],
    nodes: [
      {
        id: "title",
        type: "element",
        tag: "h1",
        attributes: {
          style: "color:rgb(0, 0, 0);font-size:40px",
          "data-bp-style-300": "color:rgb(255, 0, 0);font-size:30px",
          "data-bp-style-200": "font-size:20px",
        },
        children: [],
      },
    ],
  },
};

/** Puts `host` in the document until the test's `using` scope ends. */
const mounted = <H extends HTMLElement>(host: H) => {
  document.body.append(host);
  return Object.assign(host, { [Symbol.dispose]: () => host.remove() });
};

/** The frame rendered in a canvas-like host `width` pixels wide. */
function renderAt(width: number, content: DesignFrame = frame) {
  const host = mounted(document.createElement("div"));
  host.style.cssText = `width:${width}px;height:200px;`;
  const renderer = attachDesignFrameRenderer(host.attachShadow({ mode: "open" }));
  renderer.update(content, context);
  const title = renderer.element("title") as HTMLElement;
  return { renderer, title, root: renderer.root, [Symbol.dispose]: host[Symbol.dispose] };
}

it("applies each override where the host is that wide or narrower, narrower winning", () => {
  using wide = renderAt(400);
  expect(getComputedStyle(wide.title).color).toBe("rgb(0, 0, 0)");
  expect(getComputedStyle(wide.title).fontSize).toBe("40px");
  expect(getComputedStyle(wide.root).backgroundColor).toBe("rgb(255, 255, 255)");

  using tablet = renderAt(300);
  expect(getComputedStyle(tablet.title).color).toBe("rgb(255, 0, 0)");
  expect(getComputedStyle(tablet.title).fontSize).toBe("30px");
  expect(getComputedStyle(tablet.root).backgroundColor).toBe("rgb(0, 0, 255)");

  using phone = renderAt(200);
  // The Phone override sets only the size: the colour still comes from Tablet's.
  expect(getComputedStyle(phone.title).color).toBe("rgb(255, 0, 0)");
  expect(getComputedStyle(phone.title).fontSize).toBe("20px");
});

it("keeps override attributes out of the DOM and follows a changed override", () => {
  using rendered = renderAt(300);
  const { renderer, title } = rendered;
  expect(title.getAttribute(DESIGN_BREAKPOINT_TARGET_ATTRIBUTE)).toBe("title");
  expect(title.hasAttribute("data-bp-style-300")).toBe(false);
  const node = frame.layers.nodes[0]!;
  if (node.type !== "element") throw new Error("element expected");
  renderer.update(
    {
      ...frame,
      layers: {
        ...frame.layers,
        nodes: [
          {
            ...node,
            attributes: { ...node.attributes, "data-bp-style-300": "color:rgb(0, 128, 0)" },
          },
        ],
      },
    },
    context,
  );
  expect(getComputedStyle(title).color).toBe("rgb(0, 128, 0)");
});

it("adds nothing to a frame without breakpoints", () => {
  const { breakpoints: _breakpoints, ...plain } = frame;
  const node = frame.layers.nodes[0]!;
  if (node.type !== "element") throw new Error("element expected");
  using rendered = renderAt(300, {
    ...plain,
    layers: { ...frame.layers, nodes: [{ ...node, attributes: { style: "color:rgb(0, 0, 0)" } }] },
  });
  const { renderer, root, title } = rendered;
  expect(renderer.motionCss()).toBe("");
  expect(root.hasAttribute(DESIGN_BREAKPOINT_TARGET_ATTRIBUTE)).toBe(false);
  expect(title.hasAttribute(DESIGN_BREAKPOINT_TARGET_ATTRIBUTE)).toBe(false);
});

it("exports a frame laid out at a breakpoint's width and height", () => {
  const atTablet = designFrameAtWidth(frame, 300);
  expect(atTablet).toMatchObject({ width: 300, height: 260 });
  expect(designFrameAtWidth(frame, 200)).toMatchObject({ width: 200, height: 200 });
  using host = mounted(buildDesignFrameExport(atTablet, []));
  const title = host.querySelector("h1")!;
  expect(getComputedStyle(title).color).toBe("rgb(255, 0, 0)");
  expect(getComputedStyle(host.querySelector("[data-matter-export-root]")!).backgroundColor).toBe(
    "rgb(0, 0, 255)",
  );
});
