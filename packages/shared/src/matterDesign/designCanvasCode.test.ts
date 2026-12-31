import type { CanvasWork } from "@t3tools/contracts/matterDesign/canvasLibrary";
import type { DesignFrame, DesignLayer } from "@t3tools/contracts/matterDesign/designCanvas";
import { transformWithOxc } from "vite-plus";
import { describe, expect, it } from "vite-plus/test";
import { type CanvasCodeFlavor, canvasNodeToReact } from "./designCanvasCode.ts";

type Frame = Pick<
  DesignFrame,
  "width" | "height" | "style" | "layers" | "keyframes" | "breakpoints"
>;
type Rendered = { tag: string; props: Record<string, unknown>; children: Rendered[] } | string;

const element = (
  id: string,
  tag: string,
  attributes: Record<string, string> = {},
  children: string[] = [],
): DesignLayer => ({ id, type: "element", tag, attributes, children });
const text = (id: string, value: string): DesignLayer => ({ id, type: "text", text: value });

const frameOf = (roots: string[], nodes: DesignLayer[], style?: string): Frame => ({
  width: 400,
  height: 300,
  ...(style !== undefined ? { style } : {}),
  layers: { roots, nodes },
});

const exportCode = (
  frame: Frame,
  layerId: string | null,
  flavor: CanvasCodeFlavor = "css",
  title = "Card",
) =>
  canvasNodeToReact({
    frame,
    layerId,
    flavor,
    title,
    // oxlint-disable-next-line effecttsgo/global-date -- the export header reads the local calendar day.
    date: new Date(2026, 10, 7),
  });

async function compile(code: string): Promise<string> {
  const result = await transformWithOxc(code, "Export.tsx", {
    jsx: { runtime: "classic", pragma: "h", pragmaFrag: "Fragment" },
  });
  return result.code;
}

async function parseErrors(code: string): Promise<string[]> {
  try {
    await compile(code);
    return [];
  } catch (error) {
    return [String(error)];
  }
}

const h = (tag: string, props: Record<string, unknown> | null, ...children: Rendered[]) => ({
  tag,
  props: props ?? {},
  children,
});

/** Runs the exported component with a JSX factory that records the element tree. */
async function render(code: string): Promise<Rendered> {
  const output = (await compile(code)).replace(/^export default /m, "exports.default = ");
  const exports: { default?: () => Rendered } = {};
  new Function("exports", "h", "Fragment", output)(exports, h, "fragment");
  return exports.default!();
}

/** The node at a path of child indexes. */
const at = (node: Rendered, ...path: number[]): Rendered =>
  path.reduce<Rendered>(
    (current, index) => (typeof current === "string" ? current : current.children[index]!),
    node,
  );
const childCount = (node: Rendered) => (typeof node === "string" ? 0 : node.children.length);

describe("canvasNodeToReact", () => {
  it("carries keyframes, transitions and hover styles as CSS beside the JSX", () => {
    const frame: Frame = {
      ...frameOf(
        ["card", "other"],
        [
          element(
            "card",
            "a",
            {
              style: "animation:rise .3s ease-out both;transition:background .2s",
              "data-hover-style": "background:#eee",
              "data-hover-group": "",
            },
            ["arrow"],
          ),
          element("arrow", "b", { "data-group-hover-style": "translate:4px 0" }, ["t"]),
          text("t", "→"),
          element("other", "div", { style: "animation:spin 1s linear infinite" }),
        ],
      ),
      keyframes: [
        { name: "rise", steps: [{ offsets: "0%", style: "opacity:0" }] },
        { name: "spin", steps: [{ offsets: "100%", style: "rotate:1turn" }] },
      ],
    };
    const code = exportCode(frame, "card");
    expect(code).toContain("@keyframes rise {\n *   0% { opacity:0 }\n * }");
    expect(code).not.toContain("@keyframes spin");
    // Children are written before their parent, so the arrow takes the first class.
    expect(code).toContain(".hover-group:hover .hover-1 { translate: 4px 0 !important }");
    expect(code).toContain(".hover-2:hover { background: #eee !important }");
    expect(code).toContain('className="hover-group hover-2"');
    expect(code).toContain('className="hover-1"');
    expect(code).toContain("transition: 'background .2s'");
    expect(code).not.toContain("data-hover");
    expect(exportCode(frame, null)).toContain("@keyframes spin");
  });

  it("keeps Canvas box sizing on descendants without a global CSS reset", async () => {
    const frame = frameOf(
      ["outer"],
      [
        element("outer", "div", {}, ["implicit", "explicit"]),
        element("implicit", "div", { style: "width:100px;padding:20px" }),
        element("explicit", "div", { style: "width:100px;padding:20px;box-sizing:content-box" }),
      ],
    );
    const exported = await render(exportCode(frame, null));
    expect(at(exported, 0, 0)).toMatchObject({ props: { style: { boxSizing: "border-box" } } });
    expect(at(exported, 0, 1)).toMatchObject({ props: { style: { boxSizing: "content-box" } } });
  });

  it("wraps the JSX in a default-exported component with a dated header", () => {
    expect(exportCode(frameOf(["box"], [element("box", "div")]), "box")).toBe(
      [
        "/**",
        " * From Matter Design: Card",
        " * Nov 7, 2026",
        " */",
        "export default function () {",
        "  return (",
        "    <div style={{ boxSizing: 'border-box' }} />",
        "  );",
        "}",
      ].join("\n"),
    );
  });

  it("writes sorted camelCase keys, bare unitless numbers and quoted custom properties", () => {
    const code = exportCode(
      frameOf(
        ["box"],
        [
          element("box", "div", {}, ["dot"]),
          element("dot", "span", {
            style:
              "z-index:2;opacity:.5;font-weight:600 !important;line-height:1.4;-webkit-line-clamp:2;--accent:#f00;background-color:#fff;margin:0 auto",
          }),
        ],
      ),
      "box",
    );
    expect(code).toContain(
      "<span style={{ '--accent': '#f00', backgroundColor: '#fff', boxSizing: 'border-box', fontWeight: 600, lineHeight: 1.4, margin: '0 auto', opacity: 0.5, WebkitLineClamp: 2, zIndex: 2 }} />",
    );
  });

  it("keeps the declared cascade when sorting shorthands and longhands", () => {
    const code = exportCode(
      frameOf(
        ["box"],
        [
          element("box", "div", {}, ["panel"]),
          element("panel", "div", { style: "padding-top:4px;padding:8px;inset:0;bottom:auto" }),
        ],
      ),
      "box",
    );
    // React applies keys in order, so `inset` must come before the `bottom` that overrides it.
    expect(code).toContain(
      "<div style={{ inset: '0', bottom: 'auto', boxSizing: 'border-box', padding: '8px' }} />",
    );
  });

  it("makes a copied layer the root: positioning dropped, inherited text styles carried", () => {
    const frame = frameOf(
      ["column"],
      [
        element("column", "div", { style: "display:flex;line-height:20px;gap:8px" }, ["label"]),
        element(
          "label",
          "p",
          { style: "position:absolute;top:8px;left:0;z-index:3;font-size:14px;margin:0" },
          ["copy"],
        ),
        text("copy", "Hi"),
      ],
      "font-family:Inter;color:#111;padding:24px",
    );
    expect(exportCode(frame, "label")).toContain(
      "<p style={{ boxSizing: 'border-box', color: '#111', fontFamily: 'Inter', fontSize: '14px', fontSynthesis: 'none', lineHeight: '20px', margin: '0', MozOsxFontSmoothing: 'grayscale', overflowWrap: 'anywhere', WebkitFontSmoothing: 'antialiased' }}>",
    );
  });

  it("carries inherited OpenType features, variation axes and text stroke to a copied layer", () => {
    const frame = frameOf(
      ["label"],
      [element("label", "p", { style: "margin:0" }, ["copy"]), text("copy", "Hi")],
      `font-feature-settings:"tnum";font-variation-settings:"wdth" 75;-webkit-text-stroke:1px #000;paint-order:stroke fill`,
    );
    const code = exportCode(frame, "label");
    for (const entry of [
      `fontFeatureSettings: '"tnum"'`,
      `fontVariationSettings: '"wdth" 75'`,
      "WebkitTextStroke: '1px #000'",
      "paintOrder: 'stroke fill'",
    ])
      expect(code).toContain(entry);
  });

  it("exports the whole frame as a fixed-size div with the frame's own style", () => {
    const frame = frameOf(
      ["box"],
      [element("box", "div")],
      "display:flex;gap:12px;background:#0a0a0a;width:50%",
    );
    expect(exportCode(frame, null)).toContain(
      [
        "    <div style={{ background: '#0a0a0a', boxSizing: 'border-box', display: 'flex', gap: '12px', height: '300px', overflow: 'hidden', position: 'relative', width: '400px' }}>",
        "      <div style={{ boxSizing: 'border-box' }} />",
        "    </div>",
      ].join("\n"),
    );
  });

  it("skips hidden layers and editor-only attributes, and maps attributes to React", () => {
    const frame = frameOf(
      ["form"],
      [
        element("form", "div", {}, ["logo", "secret", "label", "check"]),
        element("logo", "img", {
          class: "logo",
          src: "matter-asset:logo",
          alt: "",
          "data-name": "Logo",
          "data-locked": "true",
        }),
        element("secret", "div", { "data-hidden": "true" }, ["secretText"]),
        text("secretText", "Hidden copy"),
        element("label", "label", { for: "email", tabindex: "0", "aria-label": "Email" }, [
          "labelText",
        ]),
        text("labelText", "Email"),
        element("check", "input", { type: "checkbox", checked: "", value: "yes" }),
      ],
    );
    const code = exportCode(frame, null);
    expect(code).toContain(
      '<img className="logo" src="matter-asset:logo" alt="" style={{ boxSizing: \'border-box\' }} />',
    );
    expect(code).toContain(
      '<label htmlFor="email" tabIndex="0" aria-label="Email" style={{ boxSizing: \'border-box\' }}>',
    );
    expect(code).toContain(
      '<input type="checkbox" defaultChecked defaultValue="yes" style={{ boxSizing: \'border-box\' }} />',
    );
    expect(code).not.toMatch(/data-name|data-locked|data-hidden|Hidden copy/);
  });

  it("keeps hostile text and attribute values literal while staying valid TSX", async () => {
    const hostile =
      "  {props.secret} </p>\n<script>alert('x')</script> \\ back\u2028\ud800 // */  ";
    const frame = frameOf(
      ["note"],
      [
        element(
          "note",
          "p",
          {
            title: 'say "hi" \\ & {x}\n',
            "aria-label": "</p>",
            "data-x.y": "dropped",
            onclick: "steal()",
            style: "font-family:\"A'B\", serif;content:'*/'",
          },
          ["body"],
        ),
        text("body", hostile),
      ],
    );
    for (const flavor of ["css", "tailwind"] as const) {
      const code = exportCode(frame, "note", flavor, "Evil */ alert(1) /*\nnext");
      expect(await parseErrors(code)).toEqual([]);
      const root = await render(code);
      if (typeof root === "string") throw new Error("expected an element");
      expect(root.props).toMatchObject({ title: 'say "hi" \\ & {x}\n', "aria-label": "</p>" });
      expect(Object.keys(root.props)).not.toContain("onclick");
      expect(Object.keys(root.props)).not.toContain("data-x.y");
      expect(root.props.style).toMatchObject({ fontFamily: '"A\'B", serif', content: "'*/'" });
      expect(root.children).toEqual([
        "{props.secret} </p> <script>alert('x')</script> \\ back\u2028\ud800 // */",
      ]);
    }
  });

  it("collapses whitespace like HTML while keeping the spaces that render", async () => {
    const frame = frameOf(
      ["intro", "gap", "line", "code"],
      [
        element("intro", "div", {}, ["introText"]),
        text("introText", "\n  Hello\n   world  \n"),
        text("gap", "\n  "),
        element("line", "p", {}, ["before", "strong", "after"]),
        text("before", "Hello "),
        element("strong", "b", {}, ["strongText"]),
        text("strongText", "world"),
        text("after", "!"),
        element("code", "pre", {}, ["codeText"]),
        text("codeText", "a\n  b"),
      ],
    );
    const root = await render(exportCode(frame, null));
    expect(childCount(root)).toBe(3);
    expect(at(root, 0, 0)).toBe("Hello world");
    expect([at(root, 1, 0), at(root, 1, 1, 0), at(root, 1, 2)]).toEqual(["Hello ", "world", "!"]);
    expect(at(root, 2, 0)).toBe("a\n  b");
  });

  it("writes a text with styled spans as one line that renders the same text and spans", async () => {
    const frame = frameOf(
      ["p"],
      [
        element("p", "p", { style: "font-size:16px" }, ["t1", "s1", "t2", "s2", "text-three"]),
        text("t1", "  Ship "),
        element("s1", "span", { style: "font-weight:700;color:#2f6f4e" }, ["u1"]),
        text("u1", "twice  as fast"),
        text("t2", " & "),
        element("s2", "span", { style: "font-style:italic" }, ["u2"]),
        text("u2", "{safely}"),
        text("text-three", " today "),
      ],
    );
    const code = exportCode(frame, "p");
    expect(await parseErrors(code)).toEqual([]);
    expect(code).toContain(
      `Ship <span style={{ boxSizing: 'border-box', color: '#2f6f4e', fontWeight: 700 }}>twice as fast</span>{" & "}<span style={{ boxSizing: 'border-box', fontStyle: 'italic' }}>{"{safely}"}</span> today`,
    );
    const rendered = await render(code);
    expect(rendered).toMatchObject({ tag: "p" });
    expect(childCount(rendered)).toBe(5);
    expect(at(rendered, 0)).toBe("Ship ");
    expect(at(rendered, 1)).toMatchObject({ tag: "span", children: ["twice as fast"] });
    expect(at(rendered, 2)).toBe(" & ");
    expect(at(rendered, 3)).toMatchObject({ tag: "span", children: ["{safely}"] });
    expect(at(rendered, 4)).toBe(" today");
    // Tailwind classes on the spans, on the same line.
    expect(exportCode(frame, "p", "tailwind")).toContain('Ship <span className="');
  });

  it("converts styles to Tailwind classes in declaration order with an inline fallback", async () => {
    const frame = frameOf(
      ["card"],
      [
        element("card", "div", {
          class: "card",
          style:
            'display:flex;flex-direction:column;align-items:center;justify-content:space-between;gap:8px;padding:12px 16px;margin:0 auto;width:100%;height:24px;border-radius:8px;background-color:#fff;color:#111;font-size:14px;font-weight:600;line-height:20px;letter-spacing:0.02em;font-family:"Inter", sans-serif;box-shadow:0 1px 2px rgba(0, 0, 0, 0.1);border:1px solid #e5e5e5;opacity:0.5;transform:rotate(4deg)',
        }),
      ],
    );
    const code = exportCode(frame, null, "tailwind");
    expect(await parseErrors(code)).toEqual([]);
    expect(code).toContain(
      `<div className="card flex flex-col items-center justify-between gap-[8px] py-[12px] px-[16px] my-0 mx-auto w-full h-[24px] rounded-[8px] bg-[#fff] text-[#111] text-[14px] font-semibold leading-[20px] tracking-[0.02em] font-['Inter',sans-serif] shadow-[0_1px_2px_rgba(0,0,0,0.1)] border-[1px] border-solid border-[#e5e5e5] opacity-[0.5] box-border" style={{ transform: 'rotate(4deg)' }} />`,
    );
    expect(code).toContain(
      `<div className="w-[400px] h-[300px] relative overflow-hidden bg-[#fff] box-border">`,
    );
  });

  it("keeps values Tailwind can't express safely inline, with the longhands after them", () => {
    const frame = frameOf(
      ["box"],
      [
        element("box", "div", {}, ["swatch"]),
        element("swatch", "div", {
          style:
            'font-family:"Odd_Name";background:linear-gradient(red, blue);background-color:#fff;width:24px',
        }),
      ],
    );
    expect(exportCode(frame, "box", "tailwind")).toContain(
      `<div className="w-[24px] box-border" style={{ background: 'linear-gradient(red, blue)', backgroundColor: '#fff', fontFamily: '"Odd_Name"' }} />`,
    );
  });
  it("exports inline SVG with React's attribute names, its title and per-SVG gradient IDs", async () => {
    const icon = (prefix: string, color: string): DesignLayer[] => [
      element(`${prefix}svg`, "svg", { viewBox: "0 0 24 24", width: "24", "stroke-width": "2" }, [
        `${prefix}title`,
        `${prefix}space`,
        `${prefix}grad`,
        `${prefix}path`,
      ]),
      element(`${prefix}title`, "title", {}, [`${prefix}label`]),
      text(`${prefix}label`, "Star"),
      text(`${prefix}space`, "  "),
      element(`${prefix}grad`, "linearGradient", { id: "g", gradientUnits: "userSpaceOnUse" }, [
        `${prefix}stop`,
      ]),
      element(`${prefix}stop`, "stop", { offset: "0", "stop-color": color }),
      element(`${prefix}path`, "path", {
        d: "M0 0h24v24z",
        fill: "url(#g)",
        "fill-rule": "evenodd",
      }),
    ];
    const frame = frameOf(
      ["row"],
      [element("row", "div", {}, ["asvg", "bsvg"]), ...icon("a", "#f00"), ...icon("b", "#00f")],
    );
    const code = exportCode(frame, "row");
    expect(await parseErrors(code)).toEqual([]);
    const row = await render(code);
    const first = at(row, 0);
    const second = at(row, 1);
    if (typeof first === "string" || typeof second === "string") throw new Error("not elements");
    expect(first.tag).toBe("svg");
    expect(first.props).toMatchObject({ viewBox: "0 0 24 24", width: "24", strokeWidth: "2" });
    // Whitespace inside the SVG is not text; the title is.
    expect(first.children.map((child) => (typeof child === "string" ? child : child.tag))).toEqual([
      "title",
      "linearGradient",
      "path",
    ]);
    expect(at(first, 0, 0)).toBe("Star");
    const ids = [first, second].map((svg) => {
      const gradient = at(svg, 1);
      return typeof gradient === "string" ? "" : String(gradient.props.id);
    });
    expect(ids[0]).not.toBe(ids[1]);
    expect(at(first, 1, 0)).toMatchObject({ props: { offset: "0", stopColor: "#f00" } });
    expect(at(second, 2)).toMatchObject({
      props: { d: "M0 0h24v24z", fill: `url(#${ids[1]})`, fillRule: "evenodd" },
    });
    // A shape copied alone keeps its SVG's ID scope.
    expect(exportCode(frame, "apath")).toContain(`fill="url(#${ids[0]})"`);
  });

  it("exports a shader layer as the package's component with its stored props", async () => {
    const frame = frameOf(
      ["hero"],
      [
        element("hero", "section", { style: "position:relative;height:400px" }, [
          "glow",
          "dots",
          "title",
        ]),
        element("glow", "matter-shader", {
          "data-name": "Glow",
          "aria-hidden": "true",
          type: "mesh-gradient",
          params: '{"colors":["#ff5500","#101010"],"distortion":0.6,"fit":"cover"}',
          speed: "0.4",
          frame: "1200",
          style: "position:absolute;inset:0;width:100%;height:100%",
        }),
        element("dots", "matter-shader", {
          type: "halftone-dots",
          params: '{"originalColors":true,"image":"matter-asset:photo_1"}',
          style: "width:200px;height:120px",
        }),
        element("title", "h1", { style: "margin:0" }, ["titleText"]),
        text("titleText", "Hello"),
      ],
    );
    const code = exportCode(frame, null);
    expect(code.split("\n").slice(0, 6)).toEqual([
      "/**",
      " * From Matter Design: Card",
      " * Nov 7, 2026",
      " */",
      'import { HalftoneDots, MeshGradient } from "@paper-design/shaders-react";',
      "",
    ]);
    expect(code).toContain(
      "<MeshGradient aria-hidden=\"true\" colors={['#ff5500', '#101010']} distortion={0.6} fit=\"cover\" speed={0.4} frame={1200} style={{ boxSizing: 'border-box', height: '100%', inset: '0', position: 'absolute', width: '100%' }} />",
    );
    expect(code).toContain(
      "<HalftoneDots originalColors={true} image=\"matter-asset:photo_1\" style={{ boxSizing: 'border-box', height: '120px', width: '200px' }} />",
    );
    expect(code).not.toMatch(/params=|type="|data-name/);
    expect(await parseErrors(code)).toEqual([]);
    const rendered = await render(
      code.replace(/^import \{ (.+) \} from .+$/m, (_, names: string) =>
        names
          .split(", ")
          .map((name) => `const ${name} = "${name}";`)
          .join(" "),
      ),
    );
    expect(at(rendered, 0, 0)).toMatchObject({
      tag: "MeshGradient",
      props: { colors: ["#ff5500", "#101010"], distortion: 0.6, speed: 0.4, frame: 1200 },
      children: [],
    });
    expect(at(rendered, 0, 2)).toMatchObject({ tag: "h1", children: ["Hello"] });

    // One import per component, however many layers use it; none without shaders.
    const twice = frameOf(
      ["a", "b"],
      [
        element("a", "matter-shader", { type: "waves" }),
        element("b", "matter-shader", { type: "waves", params: '{"amplitude":0.2}' }),
      ],
    );
    const lines = exportCode(twice, null).split("\n");
    expect(lines.filter((line) => line.startsWith("import"))).toEqual([
      'import { Waves } from "@paper-design/shaders-react";',
    ]);
    expect(lines).toContain("      <Waves style={{ boxSizing: 'border-box' }} />");
    expect(lines).toContain("      <Waves amplitude={0.2} style={{ boxSizing: 'border-box' }} />");
    expect(exportCode(frameOf(["box"], [element("box", "div")]), null)).not.toContain("import");
    // A copied shader is the component's root, its position dropped; Tailwind takes its sizes.
    expect(exportCode(frame, "glow", "tailwind")).toContain(
      '<MeshGradient className="w-full h-full box-border" aria-hidden="true" colors={[\'#ff5500\', \'#101010\']} distortion={0.6} fit="cover" speed={0.4} frame={1200} />',
    );
  });

  describe("breakpoints", () => {
    const responsive = (): Frame => ({
      width: 1440,
      height: 900,
      style: "padding:48px",
      breakpoints: [
        { name: "Phone", width: 390 },
        { name: "Tablet", width: 768, style: "padding:24px;width:10px", height: 1100 },
      ],
      layers: {
        roots: ["title", "row"],
        nodes: [
          element(
            "title",
            "h1",
            {
              style: "font-size:64px;margin:0",
              "data-bp-style-768": "font-size:40px;color:var(--accent)",
              "data-bp-style-390": "font-size:28px;text-wrap:balance",
            },
            ["titleText"],
          ),
          text("titleText", "Ship it"),
          element("row", "div", {
            style: "display:flex;gap:24px;position:absolute;left:40px;box-shadow:var(--lift)",
            "data-bp-style-768": "flex-direction:column;left:0;box-shadow:none",
            "data-bp-style-390": "grid-template-areas:'a_b'",
          }),
        ],
      },
    });

    it("writes each layer's overrides as a class with @media rules, widest first", async () => {
      const code = canvasNodeToReact({
        frame: responsive(),
        layerId: null,
        flavor: "css",
        title: "Card",
        // oxlint-disable-next-line effecttsgo/global-date -- the export header reads the local calendar day.
        date: new Date(2026, 10, 7),
        tokens: [{ name: "--accent", kind: "color", value: "#f50" }],
      });
      expect(code).toContain(
        [
          " * Responsive, desktop-first: each breakpoint's styles apply at its width and narrower, the",
          " * narrower winning.",
          " * Add these rules to your CSS (e.g. globals.css):",
          " *",
          " * @media (max-width: 768px) {",
          " *   .bp-1 { font-size: 40px !important; color: var(--accent) !important }",
          " *   .bp-2 { flex-direction: column !important; left: 0 !important; box-shadow: none !important }",
          " *   .bp-3 { padding: 24px !important; width: 768px !important; height: 1100px !important }",
          " * }",
          " * @media (max-width: 390px) {",
          " *   .bp-1 { font-size: 28px !important; text-wrap: balance !important }",
          " *   .bp-2 { grid-template-areas: 'a_b' !important }",
          " *   .bp-3 { width: 390px !important }",
          " * }",
          " */",
        ].join("\n"),
      );
      // A token read only at a breakpoint is still written out.
      expect(code).toContain("--accent: #f50;");
      expect(code).not.toContain("data-bp-style");
      expect(code).not.toContain("max-[");
      expect(await parseErrors(code)).toEqual([]);
      const rendered = await render(code);
      expect(rendered).toMatchObject({
        props: { className: "bp-3", style: { width: "1440px", padding: "48px" } },
      });
      expect(at(rendered, 0)).toMatchObject({
        tag: "h1",
        props: { className: "bp-1", style: { fontSize: "64px" } },
      });
      expect(at(rendered, 1)).toMatchObject({ props: { className: "bp-2" } });

      // A copied layer is the component's root: its placement goes at every width too.
      const row = exportCode(responsive(), "row");
      expect(row).toContain(
        ".bp-1 { flex-direction: column !important; box-shadow: none !important }",
      );
      expect(row).not.toMatch(/left|width: 768px !/);
    });

    it("writes Tailwind max-[…] classes, with ! where the base stays inline", () => {
      const code = exportCode(responsive(), null, "tailwind");
      expect(code).toContain(
        'className="text-[64px] m-0 box-border max-[769px]:text-[40px] max-[769px]:[color:var(--accent)] max-[391px]:text-[28px] max-[391px]:[text-wrap:balance]"',
      );
      // box-shadow:var(--lift) stays inline, so its override needs !important to beat it.
      expect(code).toContain(
        'className="flex gap-[24px] absolute left-[40px] box-border bp-1 max-[769px]:flex-col max-[769px]:left-0 max-[769px]:shadow-none!"',
      );
      expect(code).toContain("style={{ boxShadow: 'var(--lift)' }}");
      // The frame root: padding and the breakpoint's own size.
      expect(code).toContain(
        "max-[769px]:p-[24px] max-[769px]:w-[768px] max-[769px]:h-[1100px] max-[391px]:w-[390px]",
      );
      // What no class can carry falls back to a rule; the note maps each variant to its width.
      expect(code).toContain(" *   .bp-1 { grid-template-areas: 'a_b' !important }");
      expect(code).toContain(
        " * Tailwind's max-[w] stops short of w: max-[769px] is 768px and narrower, max-[391px] is 390px and narrower.",
      );
      expect(code).not.toContain("@media (max-width: 768px)");
    });

    const kit = (rootAttributes: Record<string, string>): CanvasWork => {
      const button = (id: string, label: string, attributes: Record<string, string>) => [
        element(id, "button", attributes, [`${id}-label`]),
        element(`${id}-label`, "span", { "data-bp-style-390": "font-size:12px" }, [`${id}-text`]),
        text(`${id}-text`, label),
      ];
      const instance = (id: string, label: string, attributes: Record<string, string>) =>
        button(id, label, {
          ...rootAttributes,
          ...attributes,
          "data-instance-of": "button",
        }).map((node) =>
          node.type === "element" && node.id !== id
            ? { ...node, attributes: { ...node.attributes, "data-instance-key": "btn-label" } }
            : node,
        );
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
      return {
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
            frames: [
              frame("kit", ["btn"], button("btn", "Save", rootAttributes)),
              frame(
                "screen",
                ["a", "b"],
                [
                  ...instance("a", "Publish", {}),
                  ...instance("b", "Cancel", { "data-bp-style-390": "padding:2px" }),
                ],
              ),
            ],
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
            textProps: { label: "btn-label" },
            createdAt: "",
          },
        ],
      };
    };
    const screenCode = (work: CanvasWork) =>
      canvasNodeToReact({
        frame: work.pages[0]!.frames[1]!,
        layerId: null,
        flavor: "css",
        title: "Screen",
        // oxlint-disable-next-line effecttsgo/global-date -- an invalid date leaves the header undated.
        date: new Date(Number.NaN),
        work,
      });

    it("defines a main's overrides in its component function and uses it at instances", () => {
      const work = kit({ style: "padding:8px", "data-bp-style-390": "padding:4px" });
      const code = screenCode(work);
      expect(code.match(/function Button/g)).toHaveLength(1);
      expect(code).toMatch(
        /<button className="bp-2" style=\{\{ [^}]*padding: '8px'[^}]*\.\.\.style \}\}>/,
      );
      expect(code).toContain(
        "<span className=\"bp-1\" style={{ boxSizing: 'border-box' }}>\n        {label}",
      );
      expect(code).toContain('<Button label="Publish" />');
      expect(code).toContain(" *   .bp-2 { padding: 4px !important }");
      // Instance "b" overrides more than text: drawn out in full, with its own rule.
      expect(code).not.toContain('<Button label="Cancel"');
      expect(code).toContain(" *   .bp-4 { padding: 2px !important }");
    });

    it("draws out an instance placed at a breakpoint, as its function drops placement there", () => {
      const work = kit({
        style: "padding:8px;position:absolute",
        "data-bp-style-390": "padding:4px;left:0",
      });
      const code = screenCode(work);
      expect(code).not.toContain("<Button");
      expect(code).toContain(" *   .bp-2 { padding: 4px !important; left: 0 !important }");
      const main = canvasNodeToReact({
        frame: work.pages[0]!.frames[0]!,
        layerId: "btn",
        flavor: "css",
        title: "Button",
        // oxlint-disable-next-line effecttsgo/global-date -- an invalid date leaves the header undated.
        date: new Date(Number.NaN),
      });
      expect(main).toContain(" *   .bp-2 { padding: 4px !important }");
    });

    it("leaves a frame without breakpoints as it was", () => {
      const plain = frameOf(["box"], [element("box", "div", { style: "padding:8px" })]);
      for (const flavor of ["css", "tailwind"] as const) {
        const code = exportCode(plain, null, flavor);
        expect(exportCode({ ...plain, breakpoints: [] }, null, flavor)).toBe(code);
        expect(code).not.toMatch(/bp-|max-\[|Responsive/);
      }
    });
  });
});
