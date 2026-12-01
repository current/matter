import type { CanvasToken } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";
import { canvasNodeToReact } from "./designCanvasCode.ts";
import {
  designColorKey,
  designColorKeysIn,
  designTokenCycles,
  designTokenDeclarations,
  designTokensCss,
  designTokensTailwindTheme,
  designTokensUsedBy,
  designVariableReferences,
  designWorkWithTokens,
  inferDesignTokenKind,
  resolveDesignToken,
} from "./designCanvasTokens.ts";

const tokens: CanvasToken[] = [
  { name: "--ink", kind: "color", value: "#1a1a1a", dark: "#f4f4f4" },
  { name: "--color-text", kind: "color", value: "var(--ink)" },
  { name: "--radius-card", kind: "radius", value: "12px" },
  { name: "--gap", kind: "spacing", value: "16px" },
];

describe("design tokens", () => {
  it("declares tokens in the work's theme and puts them before the frame's own style", () => {
    expect(designTokenDeclarations(tokens, "light")).toBe(
      "--ink:#1a1a1a;--color-text:var(--ink);--radius-card:12px;--gap:16px",
    );
    expect(designTokenDeclarations(tokens, "dark")).toContain("--ink:#f4f4f4");
    const work = designWorkWithTokens({
      tokens: [tokens[0]!],
      tokenTheme: undefined,
      pages: [
        {
          id: "p",
          title: "P",
          viewport: { x: 0, y: 0, zoom: 1 },
          comments: [],
          frames: [
            {
              id: "f",
              title: "F",
              x: 0,
              y: 0,
              width: 100,
              height: 100,
              revision: 1,
              style: "--ink:red",
              layers: { roots: [], nodes: [] },
            },
          ],
        },
      ],
    });
    expect(work.pages[0]!.frames[0]!.style).toBe("--ink:#1a1a1a;--ink:red");
  });

  it("follows aliases and finds loops", () => {
    expect(resolveDesignToken(tokens, "--color-text", "light")).toBe("#1a1a1a");
    expect(resolveDesignToken(tokens, "--color-text", "dark")).toBe("#f4f4f4");
    expect(resolveDesignToken(tokens, "--missing", "light")).toBeNull();
    expect(designVariableReferences("var(--a, var(--b)) var(--c)")).toEqual(["--a", "--b", "--c"]);
    expect(
      designTokenCycles([
        { name: "--a", kind: "other", value: "var(--b)" },
        { name: "--b", kind: "other", value: "var(--a)" },
        { name: "--c", kind: "other", value: "var(--a)" },
      ]).toSorted(),
    ).toEqual(["--a", "--b"]);
  });

  it("compares colours across notations", () => {
    const key = designColorKey("#1a1a1a");
    expect(key).toBe("#1a1a1aff");
    expect(designColorKey("rgb(26, 26, 26)")).toBe(key);
    expect(designColorKey("rgb(26 26 26 / 100%)")).toBe(key);
    expect(designColorKey("#fff")).toBe(designColorKey("white"));
    expect(designColorKey("hsl(0 100% 50%)")).toBe(designColorKey("red"));
    expect(designColorKeysIn("1px solid #1A1A1A")).toEqual([key]);
    expect(designColorKeysIn("var(--red) 4px")).toEqual([]);
  });

  it("infers a kind from the name, then the value", () => {
    expect(inferDesignTokenKind("--background", "#fff")).toBe("color");
    expect(inferDesignTokenKind("--brand", "oklch(0.6 0.2 30)")).toBe("color");
    expect(inferDesignTokenKind("--font-sans", '"Inter", sans-serif')).toBe("font-family");
    expect(inferDesignTokenKind("--text-sm", "14px")).toBe("font-size");
    expect(inferDesignTokenKind("--radius", "0.5rem")).toBe("radius");
    expect(inferDesignTokenKind("--shadow-card", "0 1px 2px #0002")).toBe("shadow");
    expect(inferDesignTokenKind("--spacing-4", "16px")).toBe("spacing");
    expect(inferDesignTokenKind("--z-modal", "50")).toBe("other");
  });

  it("writes CSS and a Tailwind v4 theme", () => {
    expect(designTokensCss(tokens)).toBe(
      [
        ":root {",
        "  --ink: #1a1a1a;",
        "  --color-text: var(--ink);",
        "  --radius-card: 12px;",
        "  --gap: 16px;",
        "}",
        ".dark {",
        "  --ink: #f4f4f4;",
        "}",
      ].join("\n"),
    );
    const tailwind = designTokensTailwindTheme(tokens);
    expect(tailwind).toContain("@theme {\n  --color-text: var(--ink);\n  --radius-card: 12px;\n}");
    expect(tailwind).toContain(
      "@theme inline {\n  --color-ink: var(--ink);\n  --spacing-gap: var(--gap);\n}",
    );
    expect(tailwind).toContain(":root {\n  --ink: #1a1a1a;\n  --gap: 16px;\n}");
  });

  it("keeps only the tokens code reads, with their aliases", () => {
    expect(designTokensUsedBy(tokens, ["color: var(--color-text)"]).map((t) => t.name)).toEqual([
      "--ink",
      "--color-text",
    ]);
  });

  it("writes the tokens an exported component reads beside its code", () => {
    const code = canvasNodeToReact({
      frame: {
        width: 100,
        height: 100,
        style: "",
        layers: {
          roots: ["a"],
          nodes: [
            {
              id: "a",
              type: "element",
              tag: "p",
              attributes: { style: "color:var(--color-text)" },
              children: ["t"],
            },
            { id: "t", type: "text", text: "Hi" },
          ],
        },
      },
      layerId: null,
      flavor: "css",
      title: "T",
      // @effect-diagnostics-next-line globalDate:off -- an invalid date leaves the header undated.
      date: new Date(Number.NaN),
      tokens,
    });
    expect(code).toContain(" *   --color-text: var(--ink);");
    expect(code).toContain(" * @theme");
    expect(code).not.toContain("--radius-card");
    expect(code.indexOf("Design tokens")).toBeLessThan(code.indexOf("export default"));
  });
});
