import type { CanvasWork } from "@t3tools/contracts/matterDesign/canvasLibrary";
import type { DesignFrame, DesignLayer } from "@t3tools/contracts/matterDesign/designCanvas";
import { describe, expect, it } from "vite-plus/test";
import { canvasNodeToReact } from "./designCanvasCode.ts";
import {
  designInstanceOverrides,
  materializeDesignInstance,
  syncDesignComponents,
} from "./designCanvasComponents.ts";
import {
  designFlowStart,
  formatDesignLinkTransition,
  parseDesignLinkTransition,
} from "./designCanvasPrototype.ts";

const element = (
  id: string,
  tag: string,
  attributes: Record<string, string> = {},
  children: string[] = [],
): DesignLayer => ({ id, type: "element", tag, attributes, children });
const text = (id: string, value: string): DesignLayer => ({ id, type: "text", text: value });

const frame = (id: string, roots: string[], nodes: DesignLayer[]): DesignFrame => ({
  id,
  title: id,
  x: 0,
  y: 0,
  width: 400,
  height: 300,
  revision: 1,
  layers: { roots, nodes },
});

let ids = 0;
const newId = () => `n${++ids}`;
const mainNodes = [
  element("btn", "button", { style: "padding:8px;background:#111;color:#fff" }, ["lbl"]),
  element("lbl", "span", {}, ["t"]),
  text("t", "Save"),
];

function workWithInstance(label: string, rootStyle = "position:absolute;left:20px") {
  const kit = frame("kit", ["btn"], mainNodes);
  const nodes = new Map(mainNodes.map((node) => [node.id, node]));
  const instance = materializeDesignInstance({
    componentId: "button",
    main: { nodes, rootId: "btn" },
    newId,
  });
  const placed = instance.nodes.map((node) => {
    if (node.id === instance.roots[0] && node.type === "element")
      return {
        ...node,
        attributes: { ...node.attributes, style: `${node.attributes.style};${rootStyle}` },
      };
    return node.type === "text" ? { ...node, text: label } : node;
  });
  const screen = frame("screen", [...instance.roots], placed);
  const work: CanvasWork = {
    version: 3,
    kind: "work",
    id: "work",
    title: "Work",
    folderId: null,
    projectId: null,
    createdAt: "",
    updatedAt: "",
    archivedAt: null,
    chats: [],
    pages: [
      {
        id: "page",
        title: "Page",
        viewport: { x: 0, y: 0, zoom: 1 },
        frames: [kit, screen],
        comments: [],
      },
    ],
    components: [
      {
        id: "button",
        name: "Button",
        pageId: "page",
        frameId: "kit",
        layerId: "btn",
        textProps: { label: "lbl" },
        createdAt: "",
      },
    ],
  };
  return { work, rootId: instance.roots[0]! };
}

/** The work with its main's root restyled and extra layers under it, in a frame with keyframes. */
function withMotionMain(
  work: CanvasWork,
  attributes: Record<string, string>,
  extra: DesignLayer[] = [],
): CanvasWork {
  const page = work.pages[0]!;
  const kit = page.frames[0]!;
  return {
    ...work,
    pages: [
      {
        ...page,
        frames: [
          {
            ...kit,
            revision: 2,
            keyframes: [
              { name: "pop", steps: [{ offsets: "0%", style: "scale:0.9" }] },
              { name: "spare", steps: [{ offsets: "0%", style: "opacity:0" }] },
            ],
            layers: {
              roots: ["btn"],
              nodes: [
                ...kit.layers.nodes.map((node) =>
                  node.id === "btn" && node.type === "element"
                    ? {
                        ...node,
                        attributes: { ...node.attributes, ...attributes },
                        children: [...node.children, ...extra.map((item) => item.id)],
                      }
                    : node,
                ),
                ...extra,
              ],
            },
          },
          ...page.frames.slice(1),
        ],
      },
    ],
  };
}

describe("instances", () => {
  it("derives a text override but not the instance's placement", () => {
    const { work, rootId } = workWithInstance("Publish");
    const screen = work.pages[0]!.frames[1]!;
    const overrides = designInstanceOverrides(
      { nodes: new Map(screen.layers.nodes.map((node) => [node.id, node])), rootId },
      { nodes: new Map(mainNodes.map((node) => [node.id, node])), rootId: "btn" },
    );
    expect(overrides).toEqual([{ kind: "text", key: "lbl", index: 0, text: "Publish" }]);
  });

  it("leaves a work alone when nothing a component reads changed", () => {
    const { work } = workWithInstance("Publish");
    const synced = syncDesignComponents(work, work, newId);
    expect(synced.changed).toEqual([]);
    expect(synced.work).toBe(work);
  });

  it("carries a main's change to the instance and bumps its frame once", () => {
    const { work, rootId } = workWithInstance("Publish");
    const kit = work.pages[0]!.frames[0]!;
    const edited: CanvasWork = {
      ...work,
      pages: [
        {
          ...work.pages[0]!,
          frames: [
            {
              ...kit,
              revision: 2,
              layers: {
                roots: ["btn"],
                nodes: kit.layers.nodes.map((node) =>
                  node.id === "btn" && node.type === "element"
                    ? { ...node, attributes: { style: "padding:12px;background:#111;color:#fff" } }
                    : node,
                ),
              },
            },
            work.pages[0]!.frames[1]!,
          ],
        },
      ],
    };
    const synced = syncDesignComponents(work, edited, newId);
    const screen = synced.work.pages[0]!.frames[1]!;
    expect(screen.revision).toBe(2);
    const root = screen.layers.nodes.find((node) => node.id === rootId);
    expect(root?.type === "element" && root.attributes.style).toBe(
      "padding:12px;background:#111;color:#fff;position:absolute;left:20px",
    );
    expect(
      screen.layers.nodes.some((node) => node.type === "text" && node.text === "Publish"),
    ).toBe(true);
  });

  it("brings the keyframes its main runs into the instance's frame", () => {
    const { work } = workWithInstance("Publish");
    const edited = withMotionMain(work, {
      style: "padding:8px;background:#111;color:#fff;animation:pop 200ms both",
    });
    const synced = syncDesignComponents(work, edited, newId);
    const screen = synced.work.pages[0]!.frames[1]!;
    expect(screen.keyframes?.map((rule) => rule.name)).toEqual(["pop"]);
    // Synced again with nothing new, the frame keeps the one rule.
    const again = syncDesignComponents(synced.work, synced.work, newId);
    expect(again.work).toBe(synced.work);
  });
});

describe("instances at breakpoints", () => {
  /** The work with one layer's attributes replaced, in frame `index` of its page. */
  const withAttributes = (
    work: CanvasWork,
    index: number,
    id: string,
    attributes: Record<string, string>,
  ): CanvasWork => {
    const page = work.pages[0]!;
    return {
      ...work,
      pages: [
        {
          ...page,
          frames: page.frames.map((item, at) =>
            at !== index
              ? item
              : {
                  ...item,
                  revision: item.revision + 1,
                  layers: {
                    ...item.layers,
                    nodes: item.layers.nodes.map((node) =>
                      node.id === id && node.type === "element" ? { ...node, attributes } : node,
                    ),
                  },
                },
          ),
        },
      ],
    };
  };
  const layerOf = (work: CanvasWork, index: number, id: string) =>
    work.pages[0]!.frames[index]!.layers.nodes.find((node) => node.id === id);

  it("keeps an instance's own override properties and takes the rest from the main", () => {
    const { work: base, rootId } = workWithInstance("Publish");
    const root = layerOf(base, 1, rootId);
    if (root?.type !== "element") throw new Error("no instance root");
    const work = withAttributes(base, 1, rootId, {
      ...root.attributes,
      "data-bp-style-390": "padding:4px;left:0",
    });
    const screen = work.pages[0]!.frames[1]!;
    expect(
      designInstanceOverrides(
        { nodes: new Map(screen.layers.nodes.map((node) => [node.id, node])), rootId },
        { nodes: new Map(mainNodes.map((node) => [node.id, node])), rootId: "btn" },
      ),
    ).toEqual([
      { kind: "style", key: "btn", property: "padding", value: "4px", breakpoint: 390 },
      { kind: "text", key: "lbl", index: 0, text: "Publish" },
    ]);

    const edited = withAttributes(work, 0, "btn", {
      style: "padding:8px;background:#111;color:#fff",
      "data-bp-style-390": "padding:6px;color:red",
      "data-bp-style-768": "padding:7px",
    });
    const synced = syncDesignComponents(work, edited, newId);
    const after = layerOf(synced.work, 1, rootId);
    expect(after?.type === "element" && after.attributes).toMatchObject({
      // The instance's padding at 390 wins; colour comes from the main; its placement stays.
      "data-bp-style-390": "padding:4px;color:red;left:0",
      "data-bp-style-768": "padding:7px",
    });
  });
});

describe("code export with components", () => {
  it("imports a main's shaders and writes its motion beside the component", () => {
    const { work } = workWithInstance("Publish");
    const edited = withMotionMain(
      work,
      {
        style: "padding:8px;background:#111;color:#fff;animation:pop 200ms both",
        "data-hover-style": "background:#333",
      },
      [element("glow", "matter-shader", { type: "mesh-gradient", style: "position:absolute" })],
    );
    const synced = syncDesignComponents(work, edited, newId).work;
    const code = canvasNodeToReact({
      frame: synced.pages[0]!.frames[1]!,
      layerId: null,
      flavor: "css",
      title: "Screen",
      // oxlint-disable-next-line effecttsgo/global-date -- an invalid date leaves the header undated.
      date: new Date(Number.NaN),
      work: synced,
    });
    expect(code).toContain('import { MeshGradient } from "@paper-design/shaders-react";');
    expect(code).toContain('function Button({ label = "Save", style }) {');
    expect(code).toContain("<MeshGradient");
    expect(code).toContain("@keyframes pop {");
    expect(code).not.toContain("@keyframes spare");
    expect(code).toContain(".hover-1:hover { background: #333 !important }");
    expect(code).toContain('<Button label="Publish"');
    expect(code.indexOf("@keyframes pop")).toBeLessThan(code.indexOf("function Button"));
  });

  it("defines a component once and uses it at instances with their text props", () => {
    const { work } = workWithInstance("Publish");
    const code = canvasNodeToReact({
      frame: work.pages[0]!.frames[1]!,
      layerId: null,
      flavor: "css",
      title: "Screen",
      // oxlint-disable-next-line effecttsgo/global-date -- an invalid date leaves the header undated.
      date: new Date(Number.NaN),
      work,
    });
    expect(code).toContain('function Button({ label = "Save", style }) {');
    expect(code).toContain("{label}");
    expect(code).toContain(
      `<Button label="Publish" style={{ left: '20px', position: 'absolute' }} />`,
    );
    expect(code).not.toContain("data-instance");
  });

  it("draws an instance out in full when it overrides more than text", () => {
    const { work } = workWithInstance("Publish", "background:#c00");
    const code = canvasNodeToReact({
      frame: work.pages[0]!.frames[1]!,
      layerId: null,
      flavor: "css",
      title: "Screen",
      // oxlint-disable-next-line effecttsgo/global-date -- an invalid date leaves the header undated.
      date: new Date(Number.NaN),
      work,
    });
    expect(code).not.toContain("<Button");
    expect(code).toContain("Publish");
  });
});

describe("prototype links", () => {
  it("reads and writes transitions, falling back to instant", () => {
    expect(parseDesignLinkTransition("slide up 250ms")).toEqual({
      type: "slide",
      direction: "up",
      durationMs: 250,
    });
    expect(parseDesignLinkTransition("wobble")).toMatchObject({ type: "instant" });
    expect(parseDesignLinkTransition("dissolve 9000")).toMatchObject({ durationMs: 2000 });
    expect(formatDesignLinkTransition(parseDesignLinkTransition("push right 400ms"))).toBe(
      "push right 400ms",
    );
  });

  it("starts a flow at its marked frame, else the first shown one", () => {
    const a = frame("a", [], []);
    const b = { ...frame("b", [], []), flowStart: true };
    expect(designFlowStart([a, b])?.id).toBe("b");
    expect(designFlowStart([{ ...a, hidden: true }, frame("c", [], [])])?.id).toBe("c");
  });
});
