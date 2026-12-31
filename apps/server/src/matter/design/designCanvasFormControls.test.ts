import type {
  DesignFrame,
  DesignLayer,
  DesignLayerTree,
} from "@t3tools/contracts/matterDesign/designCanvas";
import {
  designLayerSubtree,
  serializeDesignLayers,
  validateDesignLayers,
} from "@t3tools/shared/matterDesign/designCanvasLayers";
import { describe, expect, it } from "@effect/vitest";
import { drawFormControls } from "./designCanvasFormControls.ts";
import { editDesignFrame, putDesignFrame } from "./designCanvasFrames.ts";

type Element = Extract<DesignLayer, { type: "element" }>;

const put = (html: string, css?: string) =>
  putDesignFrame([], {
    id: "form",
    title: "Form",
    html,
    ...(css ? { css } : {}),
    width: 800,
    height: 600,
    expectedRevision: 0,
  });

const nodesOf = (layers: DesignLayerTree) => new Map(layers.nodes.map((node) => [node.id, node]));
function box(layers: DesignLayerTree, key: string): Element {
  const node = layers.nodes.find(
    (item): item is Element => item.type === "element" && item.attributes["data-k"] === key,
  );
  if (!node) throw new Error(`No element with data-k=${key}`);
  return node;
}
const declarations = (element: Element) =>
  Object.fromEntries(
    (element.attributes.style ?? "")
      .split(";")
      .filter(Boolean)
      .map((item) => [item.slice(0, item.indexOf(":")), item.slice(item.indexOf(":") + 1)]),
  );
/** The serialized children of one layer, without layer IDs. */
const inner = (layers: DesignLayerTree, element: Element) =>
  element.children
    .map((id) => serializeDesignLayers(designLayerSubtree(layers, id), false))
    .join("");
const hasControls = (layers: DesignLayerTree) =>
  layers.nodes.some(
    (node) => node.type === "element" && ["input", "select", "textarea"].includes(node.tag),
  );

/** Every put frame must still be a valid, renderable forest with no control left in it. */
function drawn(html: string, css?: string) {
  const result = put(html, css);
  validateDesignLayers(result.frame.layers);
  expect(hasControls(result.frame.layers)).toBe(false);
  return { layers: result.frame.layers, dropped: result.dropped };
}

const MUTED = "color:color-mix(in srgb,currentColor 45%,transparent)";

describe("form controls drawn as static layers", () => {
  it("shows a text field's value, or its placeholder muted in the field's own colour", () => {
    const { layers } = drawn(
      '<input data-k="email" type="email" value="ada@example.com" placeholder="Email" name="email">' +
        '<input data-k="search" placeholder="Search" class="q" aria-label="Search">' +
        '<input data-k="secret" type="password" value="hunter2">' +
        '<input data-k="empty">',
    );
    const email = box(layers, "email");
    expect(email.tag).toBe("span");
    expect(email.attributes["data-name"]).toBe("Email field");
    // Form-only attributes are gone; what the value said is a text layer.
    expect(Object.keys(email.attributes).toSorted()).toEqual(["data-k", "data-name", "style"]);
    expect(inner(layers, email)).toBe("ada@example.com");
    const search = box(layers, "search");
    expect(search.attributes).toMatchObject({
      class: "q",
      "aria-label": "Search",
      "data-name": "Text field",
    });
    expect(inner(layers, search)).toBe(`<span style="${MUTED}">Search</span>`);
    expect(inner(layers, box(layers, "secret"))).toBe("•••••••");
    expect(box(layers, "secret").attributes["data-name"]).toBe("Password field");
    expect(box(layers, "empty").children).toEqual([]);
    // A bare field still reads as one: a border, padding and a width, centred text.
    expect(declarations(box(layers, "empty"))).toMatchObject({
      display: "inline-flex",
      "align-items": "center",
      padding: "6px 10px",
      border: "1px solid color-mix(in srgb,currentColor 30%,transparent)",
      "min-width": "180px",
    });
  });

  it("keeps the design's stylesheet on the box: tag, type, class and attribute selectors", () => {
    const { layers } = drawn(
      '<input data-k="a" type="email" class="field" placeholder="you@example.com">' +
        '<input data-k="b" style="display:block;width:100%;text-align:center" value="Centred">',
      [
        "input{border:2px solid #123456;border-radius:12px}",
        "input[type=email]{color:#ff0000}",
        ".field{padding:12px 16px}",
        "[placeholder]{background-color:#eeeeee}",
      ].join("\n"),
    );
    expect(declarations(box(layers, "a"))).toMatchObject({
      border: "2px solid #123456",
      "border-radius": "12px",
      color: "#ff0000",
      padding: "12px 16px",
      "background-color": "#eeeeee",
    });
    const b = declarations(box(layers, "b"));
    // A block field lays its text out as flex, so the text stays vertically centred.
    expect(b).toMatchObject({ display: "flex", width: "100%", "justify-content": "center" });
    expect(b["min-width"]).toBeUndefined();
    expect(b["background-color"]).toBe("transparent");
  });

  it("draws a textarea's text with its line breaks, or its placeholder", () => {
    const { layers } = drawn(
      '<textarea data-k="note" placeholder="ignored">Line one\nLine two</textarea>' +
        '<textarea data-k="blank" placeholder="Tell us more" style="height:120px"></textarea>',
    );
    const note = box(layers, "note");
    expect(note.attributes["data-name"]).toBe("Text area");
    expect(inner(layers, note)).toBe("Line one\nLine two");
    expect(declarations(note)).toMatchObject({ "white-space": "pre-wrap", "min-height": "64px" });
    const blank = box(layers, "blank");
    expect(inner(layers, blank)).toBe(`<span style="${MUTED}">Tell us more</span>`);
    expect(declarations(blank)["min-height"]).toBeUndefined();
  });

  it("draws a select as its chosen option and a chevron in the text colour", () => {
    const { layers } = drawn(
      '<select data-k="plan"><option>Free</option><optgroup label="Paid"><option>Pro</option><option selected>  Team\n plan </option></optgroup></select>' +
        '<select data-k="first"><option value="a">Monthly</option><option value="b">Yearly</option></select>',
    );
    const plan = box(layers, "plan");
    expect(plan.attributes["data-name"]).toBe("Select");
    expect(inner(layers, plan)).toBe(
      'Team plan<svg viewBox="0 0 16 16" width="16" height="16" fill="none" aria-hidden="true">' +
        '<path d="M4 6l4 4 4-4" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" stroke-opacity="0.6"></path></svg>',
    );
    expect(declarations(plan)).toMatchObject({
      display: "inline-flex",
      "justify-content": "space-between",
    });
    expect(inner(layers, box(layers, "first"))).toMatch(/^Monthly<svg/);
    // The options are gone with the control.
    expect(layers.nodes.some((node) => node.type === "element" && node.tag === "option")).toBe(
      false,
    );
  });

  it("fills a checked checkbox or radio with the design's accent colour, else its text colour", () => {
    const { layers } = drawn(
      '<label data-k="terms"><input data-k="on" type="checkbox" checked> I agree</label>' +
        '<input data-k="off" type="checkbox">' +
        '<input data-k="green" class="green" type="checkbox" checked>' +
        '<input data-k="light" type="checkbox" checked style="accent-color:#fde68a">' +
        '<div style="accent-color:auto;color:#ffffff"><input data-k="plain" type="checkbox" checked></div>' +
        '<input data-k="radio" type="radio" checked>' +
        '<input data-k="radio-off" type="radio">',
      ":root{accent-color:#7c3aed} .green{accent-color:#16a34a} input{padding:10px;border-radius:12px;border-color:#cccccc}",
    );
    // The label stays a label: its text still flows beside the box.
    const terms = box(layers, "terms");
    expect(terms.tag).toBe("label");
    expect(inner(layers, terms)).toMatch(/<\/span> I agree$/);
    const on = box(layers, "on");
    expect(on.attributes["data-name"]).toBe("Checkbox");
    expect(declarations(on)).toMatchObject({
      width: "16px",
      height: "16px",
      "border-radius": "4px",
      "background-color": "#7c3aed",
      "border-color": "#7c3aed",
    });
    // A field rule's padding and radius do not reach a native-looking checkbox.
    expect(declarations(on).padding).toBeUndefined();
    expect(inner(layers, on)).toBe(
      '<svg viewBox="0 0 16 16" width="100%" height="100%" fill="none" aria-hidden="true">' +
        '<path d="M4 8.5l2.5 2.5L12 5.5" stroke="#ffffff" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"></path></svg>',
    );
    const off = box(layers, "off");
    expect(off.children).toEqual([]);
    expect(declarations(off)).toMatchObject({
      "background-color": "transparent",
      "border-color": "#cccccc",
    });
    expect(declarations(box(layers, "green"))["background-color"]).toBe("#16a34a");
    // A light accent takes a dark tick.
    expect(inner(layers, box(layers, "light"))).toContain('stroke="#111111"');
    // With no accent, the text colour fills it (and white text takes a dark tick).
    expect(declarations(box(layers, "plain"))["background-color"]).toBe("currentColor");
    expect(inner(layers, box(layers, "plain"))).toContain('stroke="#111111"');
    const radio = box(layers, "radio");
    expect(radio.attributes["data-name"]).toBe("Radio button");
    expect(declarations(radio)).toMatchObject({
      "border-radius": "50%",
      "border-color": "#7c3aed",
    });
    expect(inner(layers, radio)).toBe(
      '<span style="width:50%;height:50%;border-radius:50%;background-color:#7c3aed"></span>',
    );
    expect(box(layers, "radio-off").children).toEqual([]);
  });

  it("keeps a design's own appearance:none checkbox styles", () => {
    const { layers } = drawn(
      '<input data-k="custom" type="checkbox" checked class="c">',
      ".c{appearance:none;width:20px;height:20px;border-radius:6px;background-color:#111111;color:#ffffff}",
    );
    const custom = declarations(box(layers, "custom"));
    expect(custom).toMatchObject({
      width: "20px",
      "border-radius": "6px",
      "background-color": "#111111",
    });
    expect(custom.appearance).toBeUndefined();
    expect(inner(layers, box(layers, "custom"))).toContain('stroke="currentColor"');
  });

  it("draws sliders, buttons, colour wells and file pickers; hidden inputs go", () => {
    const { layers, dropped } = drawn(
      '<input data-k="range" type="range" min="0" max="200" value="50" style="accent-color:#0ea5e9">' +
        '<input data-k="submit" type="submit" value="Create account">' +
        '<input data-k="reset" type="reset">' +
        '<input data-k="color" type="color" value="#ff8800">' +
        '<input data-k="bad-color" type="color" value="red;background:url(https://x)">' +
        '<input data-k="file" type="file">' +
        '<input type="hidden" name="csrf" value="secret">' +
        '<input data-k="off" disabled value="Locked">',
    );
    const range = box(layers, "range");
    expect(range.attributes["data-name"]).toBe("Slider");
    expect(declarations(range).width).toBe("130px");
    const [track] = range.children;
    const nodes = nodesOf(layers);
    const parts = (nodes.get(track!) as Element).children.map(
      (id) => (nodes.get(id) as Element).attributes.style,
    );
    expect(parts[0]).toContain("width:25%");
    expect(parts[0]).toContain("background-color:#0ea5e9");
    expect(parts[1]).toContain("left:25%");
    expect(inner(layers, box(layers, "submit"))).toBe("Create account");
    expect(box(layers, "submit").attributes["data-name"]).toBe("Button");
    expect(inner(layers, box(layers, "reset"))).toBe("Reset");
    expect(inner(layers, box(layers, "color"))).toContain("background-color:#ff8800");
    // Only the browser's own colour format reaches a style.
    expect(inner(layers, box(layers, "bad-color"))).toContain("background-color:#000000");
    expect(JSON.stringify(layers)).not.toContain("https://x");
    expect(inner(layers, box(layers, "file"))).toBe("Choose file");
    expect(JSON.stringify(layers)).not.toContain("csrf");
    expect(declarations(box(layers, "off")).opacity).toBe("0.55");
    expect(dropped).toContain(
      "Drew form controls as static layers in the design's colors: <input type=range>, <input type=submit>, <input type=reset>, <input type=color>, <input type=file>, <input type=text>",
    );
    expect(dropped).toContain(
      "Dropped tags with everything inside them: <input> (it is never shown)",
    );
  });

  it("keeps values that look like markup or URLs as inert text", () => {
    const value = '"><script>alert(1)</script>';
    const { layers, dropped } = drawn(
      `<input data-k="x" value='${value}'>` +
        '<input data-k="y" placeholder="javascript:alert(1)">' +
        '<textarea data-k="z">&lt;img src=x onerror=alert(1)&gt;</textarea>' +
        `<input data-k="t" type='"><b>'>`,
    );
    expect(inner(layers, box(layers, "x"))).toBe('"&gt;&lt;script&gt;alert(1)&lt;/script&gt;');
    const texts = layers.nodes.flatMap((node) => (node.type === "text" ? [node.text] : []));
    expect(texts).toEqual(
      expect.arrayContaining([value, "javascript:alert(1)", "<img src=x onerror=alert(1)>"]),
    );
    // No value reaches an attribute, and the serialized frame holds no live markup.
    for (const node of layers.nodes)
      if (node.type === "element")
        for (const attribute of Object.values(node.attributes))
          expect(attribute).not.toMatch(/script|javascript|onerror/);
    const html = serializeDesignLayers(layers, false);
    expect(html).not.toContain("<script");
    expect(html).not.toContain("<img");
    // An unknown type reads as text, in the layer and in the report.
    expect(box(layers, "t").attributes["data-name"]).toBe("Text field");
    expect(dropped.join("\n")).not.toContain("<b>");
  });

  it("draws editor imports too, silently, and leaves stored controls alone", () => {
    const base = put('<div data-k="row"></div><input data-k="old" type="checkbox" checked>').frame;
    // Built from a stored frame that still has a native control (as before this change).
    const legacy: DesignFrame = {
      ...base,
      layers: {
        roots: [...base.layers.roots, "legacy"],
        nodes: [
          ...base.layers.nodes,
          {
            id: "legacy",
            type: "element",
            tag: "input",
            attributes: { type: "text" },
            children: [],
          },
        ],
      },
    };
    const [row] = legacy.layers.roots;
    const edited = editDesignFrame(
      legacy,
      {
        frameId: legacy.id,
        mutationId: "m1",
        operations: [
          {
            type: "insert_html",
            parentId: row!,
            html: '<select data-k="new"><option>A</option></select>',
          },
        ],
      },
      {},
    );
    expect(box(edited.frame.layers, "new").tag).toBe("span");
    expect(edited.dropped.join("\n")).not.toContain("Drew form controls");
    expect(edited.frame.layers.nodes.find((node) => node.id === "legacy")).toMatchObject({
      tag: "input",
    });
    const agent = editDesignFrame(
      edited.frame,
      {
        frameId: legacy.id,
        mutationId: "m2",
        operations: [{ type: "insert_html", parentId: row!, html: "<textarea>Hi</textarea>" }],
      },
      { agent: true },
    );
    expect(agent.dropped).toContain(
      "Drew form controls as static layers in the design's colors: <textarea>",
    );
  });

  it("returns a forest without controls unchanged", () => {
    const tree: DesignLayerTree = {
      roots: ["a"],
      nodes: [{ id: "a", type: "element", tag: "div", attributes: {}, children: [] }],
    };
    expect(drawFormControls(tree)).toBe(tree);
  });
});
