import {
  isDesignAttributeAllowed,
  DESIGN_HTML_TAGS,
} from "@t3tools/shared/matterDesign/designCanvasLayers";
import { DESIGN_SVG_TAGS } from "@t3tools/shared/matterDesign/designCanvasSvg";
import { describe, expect, it } from "vite-plus/test";
import { readFigmaClipboard } from "./figmaClipboard";
import { figmaClipboardHtml, figmaCommands } from "./figmaClipboardFixtures";
import { figmaToPaste, type FigmaPaste } from "./figmaToHtml";

type Fields = Record<string, unknown>;
const guid = (localID: number) => ({ sessionID: 1, localID });
const at = (x: number, y: number) => ({ m00: 1, m01: 0, m02: x, m10: 0, m11: 1, m12: y });
const solid = (r: number, g: number, b: number, a = 1) => ({
  type: "SOLID",
  color: { r, g, b, a },
  opacity: 1,
  visible: true,
});
const black = solid(0, 0, 0);
const font = (style = "Regular", family = "Inter") => ({ family, style, postscript: "" });
const node = (localID: number, parent: number, position: string, fields: Fields) => ({
  guid: guid(localID),
  parentIndex: { guid: guid(parent), position },
  ...fields,
});
const PAGE = [
  { guid: guid(0), type: "DOCUMENT", name: "Document" },
  node(1, 0, "!", { type: "CANVAS", name: "Page 1" }),
];

const pastes: FigmaPaste[] = [];
/** Node changes through Figma's clipboard encoding, decoded and mapped like a real paste. */
function paste(nodes: Fields[], blobs: Uint8Array[] = []): FigmaPaste {
  const html = figmaClipboardHtml({ nodeChanges: [...PAGE, ...nodes] as never, blobs });
  const result = figmaToPaste(readFigmaClipboard(html)!.message);
  pastes.push(result);
  return result;
}
const box = (localID: number, fields: Fields, parent = 1, position = "a") =>
  node(localID, parent, position, { type: "RECTANGLE", name: "Box", ...fields });

describe("Figma clipboard to canvas HTML", () => {
  it("turns auto layout into flex: padding, gap, alignment, fill, hug and absolute children", () => {
    const { roots, html } = paste([
      node(10, 1, "a", {
        type: "FRAME",
        name: "Row",
        size: { x: 300, y: 64 },
        transform: at(100, 50),
        fillPaints: [solid(1, 1, 1)],
        cornerRadius: 12,
        stackMode: "HORIZONTAL",
        stackSpacing: 12,
        stackHorizontalPadding: 16,
        stackVerticalPadding: 8,
        stackPaddingRight: 20,
        stackPaddingBottom: 8,
        stackPrimaryAlignItems: "CENTER",
        stackCounterAlignItems: "CENTER",
      }),
      box(
        11,
        { name: "Icon", size: { x: 24, y: 24 }, transform: at(16, 20), fillPaints: [black] },
        10,
        "a",
      ),
      node(12, 10, "b", {
        type: "FRAME",
        name: "Fill",
        size: { x: 100, y: 40 },
        transform: at(52, 12),
        stackChildPrimaryGrow: 1,
        stackChildAlignSelf: "STRETCH",
      }),
      node(13, 10, "c", {
        type: "FRAME",
        name: "Hug",
        size: { x: 60, y: 30 },
        transform: at(160, 17),
        stackMode: "VERTICAL",
        stackPrimarySizing: "RESIZE_TO_FIT_WITH_IMPLICIT_SIZE",
        stackCounterSizing: "RESIZE_TO_FIT",
        frameMaskDisabled: true,
      }),
      box(
        14,
        {
          name: "Badge",
          size: { x: 10, y: 10 },
          transform: at(290, 0),
          stackPositioning: "ABSOLUTE",
          fillPaints: [solid(1, 0, 0)],
        },
        10,
        "d",
      ),
    ]);
    expect(roots).toHaveLength(1);
    expect(roots[0]!.box).toEqual({ x: 0, y: 0, width: 300, height: 64 });
    expect(roots[0]!.frame?.style).toEqual({
      background: "#ffffff",
      "border-radius": "12px",
      overflow: "hidden",
      display: "flex",
      "flex-direction": "row",
      padding: "8px 20px 8px 16px",
      "box-sizing": "border-box",
      "justify-content": "center",
      gap: "12px",
      "align-items": "center",
    });
    expect(roots[0]!.frame?.children).toEqual([
      '<div data-name="Icon" style="flex-shrink:0;width:24px;height:24px;background:#000000"></div>',
      '<div data-name="Fill" style="position:relative;flex:1 1 0;min-width:0;align-self:stretch;overflow:hidden"></div>',
      '<div data-name="Hug" style="position:relative;flex-shrink:0;display:flex;flex-direction:column;align-items:flex-start"></div>',
      '<div data-name="Badge" style="position:absolute;left:290px;top:0;width:10px;height:10px;background:#ff0000"></div>',
    ]);
    // As a layer, the frame keeps its box and holds the same children.
    expect(html).toMatch(
      /^<div data-name="Row" style="position:absolute;left:0;top:0;width:300px;height:64px;background:#ffffff;/,
    );
    expect(html).toContain(roots[0]!.frame!.children.join(""));
  });

  it("maps linear, radial and angular gradients and stacks fills top first", () => {
    const vertical = { m00: 0, m01: 1, m02: 0, m10: -1, m11: 0, m12: 1 };
    const stops = [
      { color: { r: 1, g: 0, b: 0, a: 1 }, position: 0 },
      { color: { r: 0, g: 0, b: 1, a: 0.5 }, position: 1 },
    ];
    const gradient = (type: string, transform = at(0, 0)) => ({
      type,
      opacity: 1,
      visible: true,
      stops,
      transform,
    });
    const { html, notes } = paste([
      box(20, {
        size: { x: 200, y: 100 },
        transform: at(0, 0),
        fillPaints: [gradient("GRADIENT_LINEAR")],
      }),
      box(
        21,
        {
          size: { x: 200, y: 100 },
          transform: at(0, 0),
          fillPaints: [gradient("GRADIENT_LINEAR", vertical)],
        },
        1,
        "b",
      ),
      box(
        22,
        { size: { x: 100, y: 50 }, transform: at(0, 0), fillPaints: [gradient("GRADIENT_RADIAL")] },
        1,
        "c",
      ),
      box(
        23,
        {
          size: { x: 100, y: 100 },
          transform: at(0, 0),
          fillPaints: [gradient("GRADIENT_ANGULAR")],
        },
        1,
        "d",
      ),
      box(
        24,
        {
          size: { x: 10, y: 10 },
          transform: at(0, 0),
          fillPaints: [solid(0, 1, 0), gradient("GRADIENT_LINEAR")],
        },
        1,
        "e",
      ),
      box(
        25,
        {
          size: { x: 10, y: 10 },
          transform: at(0, 0),
          fillPaints: [{ type: "IMAGE", opacity: 1, visible: true }],
        },
        1,
        "f",
      ),
      box(
        26,
        {
          size: { x: 10, y: 10 },
          transform: at(0, 0),
          fillPaints: [{ ...solid(1, 0, 0), visible: false }, solid(0, 0, 0, 0.5)],
        },
        1,
        "g",
      ),
    ]);
    expect(html).toContain("background:linear-gradient(90deg,#ff0000 0%,rgba(0,0,255,0.5) 100%)");
    expect(html).toContain("background:linear-gradient(180deg,#ff0000 0%,rgba(0,0,255,0.5) 100%)");
    expect(html).toContain(
      "background:radial-gradient(50px 25px at 50% 50%,#ff0000 0%,rgba(0,0,255,0.5) 100%)",
    );
    expect(html).toContain(
      "background:conic-gradient(from 90deg at 50% 50%,#ff0000 0%,rgba(0,0,255,0.5) 100%)",
    );
    expect(html).toContain(
      "background:linear-gradient(90deg,#ff0000 0%,rgba(0,0,255,0.5) 100%),linear-gradient(#00ff00,#00ff00)",
    );
    expect(html).toContain("background:#e5e5e5");
    expect(html).toContain("background:rgba(0,0,0,0.5)");
    expect(notes).toEqual({ image: 1 });
  });

  it("writes text with its font, line height, spacing, case, alignment and styled runs", () => {
    const { html, fonts } = paste([
      node(30, 1, "a", {
        type: "TEXT",
        name: "Title",
        size: { x: 200, y: 24 },
        transform: at(0, 0),
        textAutoResize: "WIDTH_AND_HEIGHT",
        fontName: font("Regular"),
        fontSize: 16,
        lineHeight: { value: 24, units: "PIXELS" },
        letterSpacing: { value: -2, units: "PERCENT" },
        textCase: "UPPER",
        textAlignHorizontal: "CENTER",
        fillPaints: [black],
        textData: {
          characters: "Hello <world>",
          characterStyleIDs: [0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 1, 1, 1],
          styleOverrideTable: [
            {
              styleID: 1,
              fontName: font("Bold Italic", "Space Grotesk"),
              fillPaints: [solid(1, 0, 0)],
              textDecoration: "UNDERLINE",
            },
          ],
        },
      }),
      node(31, 1, "b", {
        type: "TEXT",
        name: "Body",
        size: { x: 120, y: 80 },
        transform: at(0, 40),
        fontName: font("SemiBold"),
        fontSize: 14,
        lineHeight: { value: 150, units: "PERCENT" },
        textAlignVertical: "CENTER",
        fillPaints: [black],
        textData: { characters: "Line one line two" },
      }),
    ]);
    expect(html).toContain(
      `<p data-name="Title" style="position:absolute;left:0;top:0;margin:0;font-family:'Inter',sans-serif;font-size:16px;font-weight:400;font-style:normal;line-height:24px;letter-spacing:-0.02em;text-transform:uppercase;color:#000000;white-space:pre;text-align:center">Hello <span style="font-family:'Space Grotesk',sans-serif;font-weight:700;font-style:italic;text-decoration:underline;color:#ff0000">&lt;world&gt;</span></p>`,
    );
    expect(html).toContain(
      `<div data-name="Body" style="position:absolute;left:0;top:40px;width:120px;height:80px;display:flex;flex-direction:column;justify-content:center"><p style="margin:0;font-family:'Inter',sans-serif;font-size:14px;font-weight:600;font-style:normal;line-height:1.5;color:#000000;white-space:pre-wrap">Line one\nline two</p></div>`,
    );
    expect(fonts).toEqual(["Inter", "Space Grotesk"]);
  });

  it("draws vectors as inline SVG from their path data, with gradient definitions", () => {
    const triangle = figmaCommands([["M", 0, 0], ["L", 10, 0], ["C", 10, 5, 5, 10, 0, 10], ["Z"]]);
    const { html, notes } = paste(
      [
        node(40, 1, "a", {
          type: "VECTOR",
          name: "Tri",
          size: { x: 10, y: 10 },
          transform: at(0, 0),
          fillPaints: [solid(0, 0, 0, 0.5)],
          fillGeometry: [{ windingRule: "ODD", commandsBlob: 0, styleID: 0 }],
          strokePaints: [solid(1, 0, 0)],
          strokeGeometry: [{ windingRule: "NONZERO", commandsBlob: 1, styleID: 0 }],
        }),
        node(41, 1, "b", {
          type: "STAR",
          name: "Star",
          size: { x: 10, y: 10 },
          transform: at(0, 0),
          fillPaints: [
            {
              type: "GRADIENT_LINEAR",
              opacity: 1,
              visible: true,
              stops: [
                { color: { r: 1, g: 1, b: 1, a: 1 }, position: 0 },
                { color: { r: 0, g: 0, b: 0, a: 1 }, position: 1 },
              ],
              transform: at(0, 0),
            },
          ],
          fillGeometry: [{ windingRule: "NONZERO", commandsBlob: 0, styleID: 0 }],
        }),
        node(42, 1, "c", {
          type: "VECTOR",
          name: "Empty",
          size: { x: 8, y: 8 },
          transform: at(0, 0),
        }),
      ],
      [triangle, figmaCommands([["M", 0, 0], ["L", 1, 1], ["Z"]])],
    );
    expect(html).toContain(
      `<svg data-name="Tri" width="10" height="10" viewBox="0 0 10 10" fill="none" style="position:absolute;left:0;top:0;width:10px;height:10px;display:block;overflow:visible"><path d="M0 0L10 0C10 5 5 10 0 10Z" fill-rule="evenodd" fill="#000000" fill-opacity="0.5"></path><path d="M0 0L1 1Z" fill="#ff0000"></path></svg>`,
    );
    expect(html).toContain(
      `<defs><linearGradient id="p0" gradientUnits="userSpaceOnUse" x1="0" y1="0.5" x2="1" y2="0.5" gradientTransform="matrix(10 0 0 10 0 0)"><stop offset="0" stop-color="#ffffff"></stop><stop offset="1" stop-color="#000000"></stop></linearGradient></defs><path d="M0 0L10 0C10 5 5 10 0 10Z" fill="url(#p0)"></path>`,
    );
    expect(html).toContain(
      `<div data-name="Empty" style="position:absolute;left:0;top:0;width:8px;height:8px;background:#e5e5e5"></div>`,
    );
    expect(notes).toEqual({ vector: 1 });
  });

  it("places group children from the group's parent space, and rotates with a matrix", () => {
    const { roots } = paste([
      node(50, 1, "a", {
        type: "FRAME",
        name: "Screen",
        size: { x: 300, y: 300 },
        transform: at(0, 0),
      }),
      node(51, 50, "a", {
        type: "GROUP",
        name: "Group",
        size: { x: 40, y: 40 },
        transform: at(50, 50),
      }),
      box(52, { size: { x: 10, y: 10 }, transform: at(60, 70) }, 51, "a"),
      box(
        53,
        {
          name: "Turned",
          size: { x: 20, y: 10 },
          transform: { m00: 0, m01: -1, m02: 150, m10: 1, m11: 0, m12: 0 },
        },
        50,
        "b",
      ),
    ]);
    expect(roots[0]!.frame?.children).toEqual([
      '<div data-name="Group" style="position:absolute;left:50px;top:50px;width:40px;height:40px"><div data-name="Box" style="position:absolute;left:10px;top:20px;width:10px;height:10px"></div></div>',
      '<div data-name="Turned" style="position:absolute;left:150px;top:0;transform-origin:0 0;transform:matrix(0,1,-1,0,0,0);width:20px;height:10px"></div>',
    ]);
  });

  it("draws strokes, shadows, blurs, opacity and blending; lines as bars", () => {
    const { html } = paste([
      box(60, {
        size: { x: 40, y: 40 },
        transform: at(0, 0),
        strokePaints: [black],
        strokeWeight: 2,
        strokeAlign: "INSIDE",
        effects: [
          {
            type: "DROP_SHADOW",
            color: { r: 0, g: 0, b: 0, a: 0.25 },
            offset: { x: 0, y: 4 },
            radius: 8,
            spread: 0,
            visible: true,
          },
          {
            type: "BACKGROUND_BLUR",
            color: { r: 0, g: 0, b: 0, a: 0 },
            offset: { x: 0, y: 0 },
            radius: 20,
            spread: 0,
            visible: true,
          },
        ],
        opacity: 0.5,
        blendMode: "MULTIPLY",
      }),
      node(61, 1, "b", {
        type: "LINE",
        name: "Rule",
        size: { x: 100, y: 0 },
        transform: at(0, 50),
        strokePaints: [black],
        strokeWeight: 2,
      }),
      node(62, 1, "c", {
        type: "ELLIPSE",
        name: "Dot",
        size: { x: 8, y: 8 },
        transform: at(0, 0),
        fillPaints: [black],
      }),
    ]);
    expect(html).toContain(
      'style="position:absolute;left:0;top:0;width:40px;height:40px;outline:2px solid #000000;outline-offset:-2px;backdrop-filter:blur(10px);box-shadow:0 4px 8px 0 rgba(0,0,0,0.25);opacity:0.5;mix-blend-mode:multiply"',
    );
    expect(html).toContain(
      '<div data-name="Rule" style="position:absolute;left:0;top:49px;width:100px;height:2px;background:#000000"></div>',
    );
    expect(html).toContain("width:8px;height:8px;background:#000000;border-radius:50%");
  });

  it("expands an instance from its main component with overrides", () => {
    const { roots } = paste([
      node(2, 0, "~", { type: "CANVAS", name: "Internal", internalOnly: true }),
      node(70, 2, "a", {
        type: "SYMBOL",
        name: "Button",
        size: { x: 80, y: 32 },
        transform: at(0, 0),
        fillPaints: [solid(0, 0, 1)],
      }),
      node(71, 70, "a", {
        type: "TEXT",
        name: "Label",
        size: { x: 40, y: 20 },
        transform: at(20, 6),
        fontName: font(),
        fontSize: 14,
        fillPaints: [solid(1, 1, 1)],
        textData: { characters: "OK" },
      }),
      node(72, 1, "a", {
        type: "INSTANCE",
        name: "Button",
        size: { x: 80, y: 32 },
        transform: at(0, 0),
        fillPaints: [solid(0, 0, 1)],
        symbolData: {
          symbolID: guid(70),
          symbolOverrides: [{ guidPath: { guids: [guid(71)] }, textData: { characters: "Save" } }],
        },
      }),
    ]);
    expect(roots.map((root) => root.name)).toEqual(["Button"]);
    expect(roots[0]!.frame?.children).toHaveLength(1);
    expect(roots[0]!.frame?.children[0]).toMatch(/data-name="Label".*>Save<\/p>$/);
  });

  it("notes masks and FigJam layers, keeps hidden layers hidden and escapes names and fonts", () => {
    const { html, notes, fonts } = paste([
      box(80, { size: { x: 10, y: 10 }, transform: at(0, 0), mask: true }),
      node(81, 1, "b", {
        type: "STICKY",
        name: "Note",
        size: { x: 10, y: 10 },
        transform: at(0, 0),
      }),
      box(
        82,
        {
          name: `"><img src=x onerror=alert(1)>`,
          size: { x: 10, y: 10 },
          transform: at(0, 0),
          visible: false,
        },
        1,
        "c",
      ),
      node(83, 1, "d", {
        type: "TEXT",
        name: "Evil font",
        size: { x: 10, y: 10 },
        transform: at(0, 0),
        fontName: font("Regular", "Evil'; } <x>"),
        textData: { characters: "a" },
      }),
    ]);
    expect(notes).toEqual({ mask: 1, unsupported: 1 });
    expect(html).toContain(
      'data-name="&quot;&gt;&lt;img src=x onerror=alert(1)&gt;" data-hidden="true"',
    );
    expect(html).not.toContain("<img");
    expect(html).toContain("font-family:'Evil  x',sans-serif");
    expect(fonts).toEqual(["Evil  x"]);
  });

  it("writes only tags and attributes the canvas sanitizer keeps", () => {
    const tag = /<([a-zA-Z]+)((?:\s+[a-zA-Z_:][-a-zA-Z0-9_:.]*="[^"]*")*)\s*>/g;
    const attribute = /([a-zA-Z_:][-a-zA-Z0-9_:.]*)="([^"]*)"/g;
    const unescape = (value: string) =>
      value
        .replaceAll("&quot;", '"')
        .replaceAll("&lt;", "<")
        .replaceAll("&gt;", ">")
        .replaceAll("&amp;", "&");
    expect(pastes.length).toBeGreaterThan(5);
    for (const result of pastes)
      for (const [, name, attributes] of result.html.matchAll(tag)) {
        expect(DESIGN_HTML_TAGS.has(name!) || DESIGN_SVG_TAGS.has(name!), name).toBe(true);
        for (const [, key, value] of attributes!.matchAll(attribute))
          expect(
            isDesignAttributeAllowed(name!, key!, unescape(value!)),
            `${name} ${key}="${value}"`,
          ).toBe(true);
      }
  });
});
