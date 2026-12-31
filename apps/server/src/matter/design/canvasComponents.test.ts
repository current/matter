// oxlint-disable effecttsgo/node-builtin-import -- Promise store tests over temp dirs.
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import type {
  CanvasComponentChangeInput,
  CanvasStreamEvent,
  CanvasWork,
} from "@t3tools/contracts/matterDesign/canvasLibrary";
import type {
  DesignFrame,
  DesignLayer,
  DesignLayerEdit,
} from "@t3tools/contracts/matterDesign/designCanvas";
import {
  DESIGN_INSTANCE_KEY_ATTRIBUTE,
  DESIGN_INSTANCE_OF_ATTRIBUTE,
  designComponentMain,
  designInstanceOverrideId,
  designInstanceOverrides,
} from "@t3tools/shared/matterDesign/designCanvasComponents";
import { afterEach, beforeEach, describe, expect, it } from "vite-plus/test";

import { makeCanvasLibraryStore } from "./canvasLibraryStore.ts";
import { setDesignCanvasEnabled } from "./designCanvasAccess.ts";

type Store = ReturnType<typeof makeCanvasLibraryStore>;
type Element = Extract<DesignLayer, { type: "element" }>;

const directories: string[] = [];
beforeEach(() => setDesignCanvasEnabled(true));
afterEach(async () => {
  setDesignCanvasEnabled(false);
  await Promise.all(
    directories.splice(0).map((dir) => NodeFSP.rm(dir, { recursive: true, force: true })),
  );
});

const BUTTON = `<button data-name="Button" style="display:flex;padding:8px 16px;background:#111;color:#fff;border-radius:8px"><span>Save</span></button>`;

let mutation = 0;
const edit = (store: Store, frameId: string, operations: DesignLayerEdit[], agent = false) =>
  store.editLayers(
    {
      workId: "work",
      pageId: "page-main",
      edit: { frameId, mutationId: `m${++mutation}`, operations },
    },
    undefined,
    undefined,
    agent ? { agent: true } : undefined,
  );
const change = (store: Store, operation: CanvasComponentChangeInput["operation"]) =>
  store.changeComponents({ workId: "work", operation });

async function setup() {
  const directory = await NodeFSP.mkdtemp(
    NodePath.join(NodeOS.tmpdir(), "matter-design-components-"),
  );
  directories.push(directory);
  const store = makeCanvasLibraryStore(directory);
  await store.create({ id: "work", title: "Work" });
  for (const id of ["kit", "screen"])
    await store.putFrame({
      workId: "work",
      pageId: "page-main",
      frame: { id, title: id, html: "", width: 400, height: 400, expectedRevision: 0 },
    });
  const made = await edit(store, "kit", [{ type: "insert_html", parentId: null, html: BUTTON }]);
  const mainId = made.frame.layers.roots[0]!;
  await change(store, {
    type: "create",
    id: "button",
    name: "Button",
    pageId: "page-main",
    frameId: "kit",
    layerId: mainId,
  });
  return { store, mainId };
}

const frameOf = (work: CanvasWork, frameId: string) =>
  work.pages[0]!.frames.find((frame) => frame.id === frameId)!;
const nodesOf = (frame: DesignFrame) => new Map(frame.layers.nodes.map((node) => [node.id, node]));
const instanceRoots = (frame: DesignFrame) =>
  frame.layers.nodes.filter(
    (node): node is Element =>
      node.type === "element" && node.attributes[DESIGN_INSTANCE_OF_ATTRIBUTE] !== undefined,
  );
const textIn = (frame: DesignFrame, rootId: string): string => {
  const nodes = nodesOf(frame);
  const visit = (id: string): string => {
    const node = nodes.get(id);
    if (!node) return "";
    return node.type === "text" ? node.text : node.children.map(visit).join("");
  };
  return visit(rootId);
};
const textNodeIn = (frame: DesignFrame, rootId: string) => {
  const nodes = nodesOf(frame);
  const find = (id: string): string | undefined => {
    const node = nodes.get(id);
    if (node?.type === "text") return node.id;
    return node?.children.map(find).find(Boolean);
  };
  return find(rootId)!;
};
const elementStyle = (frame: DesignFrame, id: string) =>
  (nodesOf(frame).get(id) as Element).attributes.style ?? "";
const placeInstance = async (store: Store, props = "") =>
  edit(
    store,
    "screen",
    [
      {
        type: "insert_html",
        parentId: null,
        html: `<x-instance component="Button"${props ? ` props='${props}'` : ""}></x-instance>`,
      },
    ],
    true,
  );

describe("components", () => {
  it("creates a component with a text property and names its main", async () => {
    const { store, mainId } = await setup();
    const work = await store.get("work");
    expect(work.components).toHaveLength(1);
    const [component] = work.components!;
    expect(component).toMatchObject({ id: "button", name: "Button", layerId: mainId });
    expect(Object.keys(component!.textProps ?? {})).toEqual(["label"]);
    await expect(
      change(store, {
        type: "create",
        id: "again",
        name: "Button",
        pageId: "page-main",
        frameId: "kit",
        layerId: mainId,
      }),
    ).rejects.toThrow("already the main");
  });

  it("places an instance with <x-instance> and sets its text props", async () => {
    const { store } = await setup();
    const placed = await placeInstance(store, '{"label":"Publish","color":"red"}');
    const [root] = instanceRoots(placed.frame);
    expect(root?.attributes[DESIGN_INSTANCE_OF_ATTRIBUTE]).toBe("button");
    expect(textIn(placed.frame, root!.id)).toBe("Publish");
    expect(placed.dropped.join("\n")).toContain("Ignored props color");
    // Every element below the root names the main layer it copies.
    const span = placed.frame.layers.nodes.find(
      (node) => node.type === "element" && node.tag === "span",
    ) as Element;
    expect(span.attributes[DESIGN_INSTANCE_KEY_ATTRIBUTE]).toBeDefined();
  });

  it("propagates main edits to instances and keeps their overrides", async () => {
    const { store, mainId } = await setup();
    const placed = await placeInstance(store, '{"label":"Publish"}');
    const rootId = instanceRoots(placed.frame)[0]!.id;
    // An override on the instance: its own fill.
    await edit(store, "screen", [
      { type: "set_styles", nodeId: rootId, styles: { background: "#c00" } },
    ]);
    const kit = frameOf(await store.get("work"), "kit");
    const events: CanvasStreamEvent[] = [];
    const unsubscribe = store.subscribe((event) => events.push(event));
    // The main changes its radius and its text.
    await edit(store, "kit", [
      { type: "set_styles", nodeId: mainId, styles: { "border-radius": "999px", color: "#ff0" } },
      { type: "set_text", nodeId: textNodeIn(kit, mainId), text: "Save now" },
    ]);
    unsubscribe();
    const screen = frameOf(await store.get("work"), "screen");
    const style = elementStyle(screen, rootId);
    expect(style).toContain("border-radius:999px");
    expect(style).toContain("color:#ff0");
    expect(style).toContain("background:#c00");
    // The overridden text stays; the root keeps its layer ID.
    expect(textIn(screen, rootId)).toBe("Publish");
    // Another frame changed, so subscribers refetch instead of replaying a delta.
    const changed = events.find((event) => event.type === "changed");
    expect(changed && "delta" in changed && changed.delta).toBeFalsy();
  });

  it("propagates main text to instances that did not override it", async () => {
    const { store, mainId } = await setup();
    const placed = await placeInstance(store);
    const rootId = instanceRoots(placed.frame)[0]!.id;
    const kit = frameOf(await store.get("work"), "kit");
    await edit(store, "kit", [
      { type: "set_text", nodeId: textNodeIn(kit, mainId), text: "Continue" },
    ]);
    expect(textIn(frameOf(await store.get("work"), "screen"), rootId)).toBe("Continue");
  });

  it("lists and resets overrides one at a time or all", async () => {
    const { store } = await setup();
    const placed = await placeInstance(store, '{"label":"Publish"}');
    const rootId = instanceRoots(placed.frame)[0]!.id;
    await edit(store, "screen", [
      { type: "set_styles", nodeId: rootId, styles: { background: "#c00" } },
    ]);
    let work = await store.get("work");
    const main = designComponentMain(work, work.components![0]!)!;
    const screen = frameOf(work, "screen");
    const overrides = designInstanceOverrides({ nodes: nodesOf(screen), rootId }, main);
    expect(overrides.map((item) => item.kind).toSorted()).toEqual(["style", "text"]);
    const fill = overrides.find((item) => item.kind === "style")!;
    work = await change(store, {
      type: "reset",
      pageId: "page-main",
      frameId: "screen",
      layerId: rootId,
      overrides: [designInstanceOverrideId(fill)],
    });
    expect(elementStyle(frameOf(work, "screen"), rootId)).toContain("background:#111");
    expect(textIn(frameOf(work, "screen"), rootId)).toBe("Publish");
    work = await change(store, {
      type: "reset",
      pageId: "page-main",
      frameId: "screen",
      layerId: rootId,
    });
    expect(textIn(frameOf(work, "screen"), rootId)).toBe("Save");
  });

  it("detaches an instance into plain layers that main edits no longer reach", async () => {
    const { store, mainId } = await setup();
    const placed = await placeInstance(store);
    const rootId = instanceRoots(placed.frame)[0]!.id;
    let work = await change(store, {
      type: "detach",
      pageId: "page-main",
      frameId: "screen",
      layerId: rootId,
    });
    expect(instanceRoots(frameOf(work, "screen"))).toHaveLength(0);
    expect(
      frameOf(work, "screen").layers.nodes.some(
        (node) => node.type === "element" && DESIGN_INSTANCE_KEY_ATTRIBUTE in node.attributes,
      ),
    ).toBe(false);
    await edit(store, "kit", [
      { type: "set_text", nodeId: textNodeIn(frameOf(work, "kit"), mainId), text: "Changed" },
    ]);
    work = await store.get("work");
    expect(textIn(frameOf(work, "screen"), rootId)).toBe("Save");
  });

  it("keeps an instance's replaced content and hides children as overrides", async () => {
    const { store, mainId } = await setup();
    const placed = await placeInstance(store);
    const rootId = instanceRoots(placed.frame)[0]!.id;
    const span = placed.frame.layers.nodes.find(
      (node) => node.type === "element" && node.tag === "span",
    )!;
    await edit(store, "screen", [
      { type: "set_attributes", nodeId: span.id, attributes: { "data-hidden": "true" } },
    ]);
    await edit(store, "kit", [{ type: "set_styles", nodeId: mainId, styles: { padding: "4px" } }]);
    const screen = frameOf(await store.get("work"), "screen");
    expect((nodesOf(screen).get(span.id) as Element).attributes["data-hidden"]).toBe("true");
    expect(elementStyle(screen, rootId)).toContain("padding:4px");
  });

  it("refuses an instance inside its own main", async () => {
    const { store } = await setup();
    const box = await edit(store, "kit", [
      { type: "insert_html", parentId: null, html: `<div style="padding:8px"></div>` },
    ]);
    const boxId = box.frame.layers.roots.at(-1)!;
    await change(store, {
      type: "create",
      id: "box",
      name: "Box",
      pageId: "page-main",
      frameId: "kit",
      layerId: boxId,
    });
    await expect(
      edit(
        store,
        "kit",
        [
          {
            type: "insert_html",
            parentId: boxId,
            html: `<x-instance component="Box"></x-instance>`,
          },
        ],
        true,
      ),
    ).rejects.toThrow("would contain itself");
  });

  it("picks a variant from a set by its props", async () => {
    const { store, mainId } = await setup();
    await change(store, { type: "update", id: "button", variant: { size: "md" } });
    const small = await edit(store, "kit", [
      { type: "insert_html", parentId: null, html: BUTTON.replace("8px 16px", "4px 8px") },
    ]);
    await change(store, {
      type: "create",
      id: "button-sm",
      name: "Button",
      variant: { size: "sm" },
      pageId: "page-main",
      frameId: "kit",
      layerId: small.frame.layers.roots.find((id) => id !== mainId)!,
    });
    const placed = await placeInstance(store, '{"size":"sm","label":"Go"}');
    const [root] = instanceRoots(placed.frame);
    expect(root?.attributes[DESIGN_INSTANCE_OF_ATTRIBUTE]).toBe("button-sm");
    expect(textIn(placed.frame, root!.id)).toBe("Go");
    await expect(placeInstance(store, '{"size":"xl"}')).rejects.toThrow("No variant of Button");
  });

  it("deletes a component and leaves its instances as plain layers", async () => {
    const { store } = await setup();
    const placed = await placeInstance(store);
    const rootId = instanceRoots(placed.frame)[0]!.id;
    const work = await change(store, { type: "delete", id: "button" });
    expect(work.components).toBeUndefined();
    expect(textIn(frameOf(work, "screen"), rootId)).toBe("Save");
    expect(instanceRoots(frameOf(work, "screen"))).toHaveLength(0);
  });

  it("refreshes nested instances that came with a main, keeping swaps", async () => {
    const { store, mainId } = await setup();
    // A card main holding a Button instance.
    const card = await edit(
      store,
      "kit",
      [
        {
          type: "insert_html",
          parentId: null,
          html: `<div data-name="Card" style="padding:16px"><x-instance component="Button"></x-instance></div>`,
        },
      ],
      true,
    );
    const cardId = card.frame.layers.roots.at(-1)!;
    await change(store, {
      type: "create",
      id: "card",
      name: "Card",
      pageId: "page-main",
      frameId: "kit",
      layerId: cardId,
    });
    const placed = await edit(
      store,
      "screen",
      [{ type: "insert_html", parentId: null, html: `<x-instance component="Card"></x-instance>` }],
      true,
    );
    const cardInstance = placed.frame.layers.roots[0]!;
    // Editing the Button main reaches the Button inside the Card main and the Card's instance.
    const kit = frameOf(await store.get("work"), "kit");
    await edit(store, "kit", [{ type: "set_text", nodeId: textNodeIn(kit, mainId), text: "Buy" }]);
    let work = await store.get("work");
    expect(textIn(frameOf(work, "kit"), cardId)).toBe("Buy");
    expect(textIn(frameOf(work, "screen"), cardInstance)).toBe("Buy");
    // A swapped nested instance keeps its other component through Card edits.
    const link = await edit(
      store,
      "kit",
      [
        {
          type: "insert_html",
          parentId: null,
          html: `<a data-name="Link" style="color:#06c">More</a>`,
        },
      ],
      true,
    );
    await change(store, {
      type: "create",
      id: "link",
      name: "Link",
      pageId: "page-main",
      frameId: "kit",
      layerId: link.frame.layers.roots.at(-1)!,
    });
    work = await store.get("work");
    const nested = instanceRoots(frameOf(work, "screen")).find(
      (node) => node.attributes[DESIGN_INSTANCE_OF_ATTRIBUTE] === "button",
    )!;
    work = await change(store, {
      type: "swap",
      pageId: "page-main",
      frameId: "screen",
      layerId: nested.id,
      componentId: "link",
    });
    expect(textIn(frameOf(work, "screen"), cardInstance)).toBe("More");
    await edit(store, "kit", [{ type: "set_styles", nodeId: cardId, styles: { padding: "24px" } }]);
    work = await store.get("work");
    expect(textIn(frameOf(work, "screen"), cardInstance)).toBe("More");
    expect(elementStyle(frameOf(work, "screen"), cardInstance)).toContain("padding:24px");
  });

  it("loads old works without components unchanged", async () => {
    const { store } = await setup();
    await change(store, { type: "delete", id: "button" });
    const before = await store.get("work");
    await edit(store, "screen", [{ type: "set_frame_styles", styles: { background: "#fff" } }]);
    const after = await store.get("work");
    expect(frameOf(after, "kit")).toEqual(frameOf(before, "kit"));
    expect(after.components).toBeUndefined();
  });

  it("marks a frame as a flow start through the layout", async () => {
    const { store } = await setup();
    let work = await store.layout({
      workId: "work",
      pageId: "page-main",
      frames: [{ id: "screen", flowStart: true }],
    });
    expect(frameOf(work, "screen").flowStart).toBe(true);
    work = await store.layout({
      workId: "work",
      pageId: "page-main",
      frames: [{ id: "screen", flowStart: false }],
    });
    expect("flowStart" in frameOf(work, "screen")).toBe(false);
  });
});
