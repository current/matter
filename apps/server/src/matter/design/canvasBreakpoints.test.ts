// oxlint-disable effecttsgo/node-builtin-import -- Promise store tests over temp dirs.
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import type { CanvasChangedEvent } from "@t3tools/contracts/matterDesign/canvasLibrary";
import type {
  DesignFrame,
  DesignLayer,
  DesignLayerTree,
} from "@t3tools/contracts/matterDesign/designCanvas";
import { afterEach, beforeEach, describe, expect, it } from "vite-plus/test";

import { makeCanvasLibraryStore } from "./canvasLibraryStore.ts";
import { setDesignCanvasEnabled } from "./designCanvasAccess.ts";
import { inlineDesignStyles } from "./designCanvasInline.ts";
import { importDesignLayers, reportSvgPart } from "./designCanvasLayers.ts";

type Element = Extract<DesignLayer, { type: "element" }>;

function inline(html: string, css: string, breakpoints?: readonly number[]) {
  let next = 0;
  const dropped: string[] = [];
  const layers = importDesignLayers(
    html,
    () => `n${next++}`,
    undefined,
    [],
    reportSvgPart(dropped),
    {
      note: (message) => dropped.push(message),
    },
  );
  const inlined = inlineDesignStyles({
    layers,
    css,
    width: 1440,
    height: 900,
    ...(breakpoints ? { breakpoints } : {}),
  });
  return { ...inlined, dropped: [...dropped, ...inlined.dropped] };
}
const element = (layers: DesignLayerTree, key: string) =>
  layers.nodes.find(
    (node): node is Element => node.type === "element" && node.attributes["data-k"] === key,
  )!;
const attributesOf = (layers: DesignLayerTree, key: string) => {
  const { "data-k": _key, class: _class, ...rest } = element(layers, key).attributes;
  return rest;
};

describe("max-width rules become breakpoint overrides", () => {
  it("stores what each narrower width changes, and lets inline styles win as in a browser", () => {
    const { layers, dropped } = inline(
      '<div data-k="hero" class="hero" style="color:#111"></div>',
      [
        ".hero{display:flex;gap:48px;padding:96px}",
        "@media (max-width: 768px){.hero{gap:24px;padding:48px;color:red}}",
        "@media screen and (max-width: 24.375rem){.hero{flex-direction:column;padding:24px}}",
      ].join(" "),
      [768, 390],
    );
    expect(attributesOf(layers, "hero")).toEqual({
      style: "display:flex;gap:48px;padding:96px;color:#111",
      // The inline colour beats the media rule, so no width overrides it.
      "data-bp-style-768": "gap:24px;padding:48px",
      "data-bp-style-390": "flex-direction:column;padding:24px",
    });
    expect(dropped).toEqual([]);
  });

  it("takes @container max-width too, and folds queries as wide as the frame into its style", () => {
    const { layers } = inline(
      '<p data-k="copy" class="copy"></p>',
      "@container card (max-width: 600px){.copy{font-size:14px}} @media (max-width: 1600px){.copy{color:blue}}",
    );
    expect(attributesOf(layers, "copy")).toEqual({
      style: "color:blue",
      "data-bp-style-600": "font-size:14px",
    });
  });

  it("drops what cannot vary by width and reports it", () => {
    const { layers, dropped } = inline(
      '<a data-k="link" class="link"></a>',
      [
        ".link{color:black}",
        "@container (min-width: 600px){.link{color:red}}",
        "@media (max-width: 768px){.link:hover{color:blue}}",
        "@media (min-width: 1024px){.link{gap:4px}}",
      ].join(" "),
      [768],
    );
    expect(attributesOf(layers, "link")).toEqual({ style: "color:black;gap:4px" });
    expect(dropped).toEqual([
      expect.stringContaining("Dropped @container (min-width: 600px)"),
      expect.stringContaining("a hover state is the same at every width"),
      expect.stringContaining("@media (min-width: 1024px) was applied as at the frame's 1440px"),
    ]);
  });

  it("sanitizes written overrides like style and drops malformed override names", () => {
    const { layers, dropped } = inline(
      `<div data-k="box" data-bp-style-390="padding:8px;background:url(https://evil.test/x.png)" data-bp-style-phone="padding:4px" data-bp-style-0390="x:y"></div>`,
      "@media (max-width: 390px){div{gap:2px}}",
    );
    expect(attributesOf(layers, "box")).toEqual({ "data-bp-style-390": "gap:2px;padding:8px" });
    expect(dropped).toEqual(
      expect.arrayContaining([
        expect.stringContaining("data-bp-style-phone"),
        expect.stringContaining("data-bp-style-0390"),
        expect.stringContaining("Dropped 390px breakpoint background"),
      ]),
    );
  });
});

const directories: string[] = [];
beforeEach(() => setDesignCanvasEnabled(true));
afterEach(async () => {
  setDesignCanvasEnabled(false);
  await Promise.all(
    directories.splice(0).map((path) => NodeFSP.rm(path, { recursive: true, force: true })),
  );
});

async function setup() {
  const directory = await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "matter-design-bp-"));
  directories.push(directory);
  const store = makeCanvasLibraryStore(directory);
  await store.create({ id: "work", title: "Work" });
  await store.putFrame({
    workId: "work",
    pageId: "page-main",
    frame: {
      id: "home",
      title: "Home",
      html: '<main data-k="main" class="main"><h1 data-k="title">Hello</h1></main>',
      css: ".main{display:flex;padding:96px} @media (max-width: 768px){.main{padding:48px}} @media (max-width: 390px){.main{padding:24px}}",
      width: 1440,
      height: 900,
      expectedRevision: 0,
    },
  });
  const home = async () => (await store.get("work")).pages[0]!.frames[0]!;
  const layout = (breakpoints: unknown, extra: Record<string, unknown> = {}) =>
    store.layout({
      workId: "work",
      pageId: "page-main",
      frames: [{ id: "home", breakpoints: breakpoints as never, ...extra }],
    });
  const edit = (mutationId: string, operations: unknown[]) =>
    store.editLayers(
      {
        workId: "work",
        pageId: "page-main",
        edit: { frameId: "home", mutationId, operations: operations as never },
      },
      undefined,
      undefined,
      { agent: true },
    );
  return { store, home, layout, edit };
}
const main = (frame: DesignFrame) => element(frame.layers, "main");

describe("frame breakpoints in the store", () => {
  it("adds, renames, moves and removes breakpoints with their overrides", async () => {
    const { home, layout } = await setup();
    const before = await home();
    expect(main(before).attributes).toMatchObject({
      "data-bp-style-768": "padding:48px",
      "data-bp-style-390": "padding:24px",
    });
    // Out of order on purpose: frames store them widest first.
    await layout([
      { name: "Phone", width: 390 },
      { name: "Tablet", width: 768 },
    ]);
    let frame = await home();
    expect(frame.breakpoints).toEqual([
      { name: "Tablet", width: 768 },
      { name: "Phone", width: 390 },
    ]);
    expect(frame.revision).toBe(before.revision + 1);

    await layout([
      { name: "iPad", width: 820, previousWidth: 768 },
      { name: "Phone", width: 390 },
    ]);
    frame = await home();
    expect(frame.breakpoints?.map((item) => `${item.name} ${item.width}`)).toEqual([
      "iPad 820",
      "Phone 390",
    ]);
    expect(main(frame).attributes["data-bp-style-820"]).toBe("padding:48px");
    expect(main(frame).attributes).not.toHaveProperty("data-bp-style-768");

    // A breakpoint left out takes its overrides with it.
    await layout([{ name: "iPad", width: 820 }]);
    frame = await home();
    expect(main(frame).attributes).not.toHaveProperty("data-bp-style-390");
    expect(main(frame).attributes["data-bp-style-820"]).toBe("padding:48px");
    await layout(null);
    frame = await home();
    expect(frame).not.toHaveProperty("breakpoints");
    expect(Object.keys(main(frame).attributes).some((name) => name.startsWith("data-bp"))).toBe(
      false,
    );
  });

  it("refuses breakpoints as wide as the frame, and a frame narrowed onto them", async () => {
    const { layout } = await setup();
    await expect(layout([{ name: "Huge", width: 1440 }])).rejects.toThrow(
      "narrower than the frame",
    );
    await expect(
      layout([
        { name: "A", width: 768 },
        { name: "a", width: 600 },
      ]),
    ).rejects.toThrow('Two breakpoints are named "a"');
    await expect(layout([{ name: "Gone", width: 700, previousWidth: 600 }])).rejects.toThrow(
      "No 600px breakpoint to move",
    );
    await layout([{ name: "Tablet", width: 768 }]);
    await expect(layout(undefined, { width: 768 })).rejects.toThrow("narrower than the frame");
  });

  it("patches a breakpoint's override with set_styles, and its frame style with set_frame_styles", async () => {
    const { store, home, layout, edit } = await setup();
    await layout([
      { name: "Tablet", width: 768 },
      { name: "Phone", width: 390 },
    ]);
    const mainId = main(await home()).id;
    await expect(
      edit("no-such", [
        { type: "set_styles", nodeId: mainId, styles: { gap: "8px" }, breakpoint: 600 },
      ]),
    ).rejects.toThrow("no 600px breakpoint; its breakpoints: 768px (Tablet), 390px (Phone)");

    const events: CanvasChangedEvent[] = [];
    const unsubscribe = store.subscribe((event) => {
      if (event.type === "changed") events.push(event);
    });
    await edit("phone-gap", [
      {
        type: "set_styles",
        nodeId: mainId,
        styles: { gap: "8px", padding: null },
        breakpoint: 390,
      },
    ]);
    expect(main(await home()).attributes["data-bp-style-390"]).toBe("gap:8px");
    // Layer overrides travel as a delta, as set_styles always has.
    expect(events.at(-1)?.delta?.operations).toEqual([
      { type: "set_attributes", nodeId: mainId, attributes: { "data-bp-style-390": "gap:8px" } },
    ]);
    await edit("phone-clear", [
      { type: "set_styles", nodeId: mainId, styles: { gap: null }, breakpoint: 390 },
    ]);
    expect(main(await home()).attributes).not.toHaveProperty("data-bp-style-390");

    await edit("phone-frame", [
      { type: "set_frame_styles", styles: { "flex-direction": "column" }, breakpoint: 390 },
    ]);
    expect((await home()).breakpoints?.[1]).toEqual({
      name: "Phone",
      width: 390,
      style: "flex-direction:column",
    });
    // A breakpoint's frame style is not in a delta: clients refetch the work.
    expect(events.at(-1)?.delta).toBeUndefined();
    unsubscribe();
  });

  it("keeps breakpoints when a frame is replaced and copies them with fromFrameId", async () => {
    const { store, home, layout } = await setup();
    await layout([{ name: "Tablet", width: 768 }]);
    const before = await home();
    const replaced = await store.putFrame({
      workId: "work",
      pageId: "page-main",
      frame: {
        id: "home",
        title: "Home",
        html: '<p data-k="p" class="p">Hi</p>',
        css: "html{background:white} .p{font-size:20px} @media (max-width:768px){html{background:#eee} .p{font-size:16px}} @media (max-width:500px){body{color:red}}",
        width: 1440,
        height: 900,
        expectedRevision: before.revision,
      },
    });
    expect(replaced.frame.breakpoints).toEqual([
      { name: "Tablet", width: 768, style: "background:#eee" },
    ]);
    expect(replaced.dropped).toContainEqual(expect.stringContaining("no 500px breakpoint"));
    expect(element(replaced.frame.layers, "p").attributes["data-bp-style-768"]).toBe(
      "font-size:16px",
    );
    const copy = await store.copyFrame({
      workId: "work",
      pageId: "page-main",
      fromFrameId: "home",
      frame: { id: "copy", title: "Copy" },
    });
    expect(copy.frame.breakpoints).toEqual(replaced.frame.breakpoints);
    expect(element(copy.frame.layers, "p").attributes["data-bp-style-768"]).toBe("font-size:16px");
  });
});
