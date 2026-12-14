// oxlint-disable effecttsgo/node-builtin-import -- Fixture projects in temp folders.
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vite-plus/test";

import { makeCanvasLibraryStore } from "./canvasLibraryStore.ts";
import { setDesignCanvasEnabled } from "./designCanvasAccess.ts";
import {
  parseCssTokens,
  parseDtcgTokens,
  parseTailwindConfigTokens,
} from "./projectTokenParsers.ts";
import { importProjectTokens } from "./projectTokens.ts";

const SHADCN_CSS = `
@tailwind base;
@layer base {
  :root {
    --background: 0 0% 100%;
    --primary: 222.2 47.4% 11.2%;
    --radius: 0.5rem;
  }
  .dark {
    --background: 222.2 84% 4.9%;
  }
}
.button { --button-pad: 8px; }
`;

const TAILWIND_V4_CSS = `
@import "tailwindcss";
@theme {
  --color-brand: oklch(0.62 0.19 35);
  --font-display: "Fraunces", serif;
  --color-*: initial;
}
:root { --surface: #ffffff; }
[data-theme="dark"] { --surface: #101010; }
@media (prefers-color-scheme: dark) { :root { --ink: #fafafa; } }
:root { --ink: #111111; }
`;

const TAILWIND_V3_CONFIG = `
const plugin = require("tailwindcss/plugin");
/** @type {import('tailwindcss').Config} */
module.exports = {
  content: ["./src/**/*.{ts,tsx}"],
  theme: {
    extend: {
      colors: {
        primary: { DEFAULT: "hsl(var(--primary))", foreground: '#fff' },
        accent: "rgb(var(--accent) / <alpha-value>)",
        dynamic: someVariable,
        ...spread,
      },
      fontFamily: { sans: ["Inter Variable", "system-ui", "sans-serif"] },
      borderRadius: { lg: "var(--radius)", md: \`calc(var(--radius) - 2px)\` },
      spacing: { "4.5": "1.125rem" },
    },
  },
  plugins: [plugin(function () {})],
};
`;

const DTCG = JSON.stringify({
  color: {
    $type: "color",
    brand: { $value: "#0a7", $description: "Brand green" },
    action: { $value: "{color.brand}" },
  },
  space: { md: { $type: "dimension", $value: { value: 16, unit: "px" } } },
  shadow: {
    card: {
      $type: "shadow",
      $value: { offsetX: "0px", offsetY: "1px", blur: "2px", spread: "0px", color: "#0003" },
    },
  },
});

describe("project token parsers", () => {
  it("reads :root, .dark and layered CSS variables, not component ones", () => {
    expect(parseCssTokens(SHADCN_CSS)).toEqual([
      { name: "--background", value: "0 0% 100%", theme: "light", format: "css" },
      { name: "--primary", value: "222.2 47.4% 11.2%", theme: "light", format: "css" },
      { name: "--radius", value: "0.5rem", theme: "light", format: "css" },
      { name: "--background", value: "222.2 84% 4.9%", theme: "dark", format: "css" },
    ]);
  });

  it("reads Tailwind v4 @theme, data-theme and dark colour-scheme media", () => {
    const tokens = parseCssTokens(TAILWIND_V4_CSS);
    expect(tokens.filter((token) => token.format === "tailwind-v4")).toEqual([
      {
        name: "--color-brand",
        value: "oklch(0.62 0.19 35)",
        theme: "light",
        format: "tailwind-v4",
      },
      { name: "--font-display", value: '"Fraunces", serif', theme: "light", format: "tailwind-v4" },
    ]);
    expect(tokens.filter((token) => token.format === "css")).toEqual([
      { name: "--surface", value: "#ffffff", theme: "light", format: "css" },
      { name: "--surface", value: "#101010", theme: "dark", format: "css" },
      { name: "--ink", value: "#fafafa", theme: "dark", format: "css" },
      { name: "--ink", value: "#111111", theme: "light", format: "css" },
    ]);
  });

  it("reads a Tailwind v3 config's literal theme as text, skipping what would need running", () => {
    expect(
      parseTailwindConfigTokens(TAILWIND_V3_CONFIG).map((token) => [
        token.name,
        token.value,
        token.kind,
      ]),
    ).toEqual([
      ["--color-primary", "hsl(var(--primary))", "color"],
      ["--color-primary-foreground", "#fff", "color"],
      ["--color-accent", "rgb(var(--accent) / 1)", "color"],
      ["--font-sans", '"Inter Variable", system-ui, sans-serif', "font-family"],
      ["--radius-lg", "var(--radius)", "radius"],
      ["--radius-md", "calc(var(--radius) - 2px)", "radius"],
      ["--spacing-4_5", "1.125rem", "spacing"],
    ]);
    expect(parseTailwindConfigTokens("module.exports = { content: [] }")).toEqual([]);
    expect(parseTailwindConfigTokens("export default { theme: buildTheme() }")).toEqual([]);
  });

  it("reads DTCG tokens with references, dimensions and shadows", () => {
    expect(parseDtcgTokens(DTCG)).toEqual([
      {
        name: "--color-brand",
        value: "#0a7",
        theme: "light",
        format: "dtcg",
        kind: "color",
        description: "Brand green",
      },
      {
        name: "--color-action",
        value: "var(--color-brand)",
        theme: "light",
        format: "dtcg",
        kind: "color",
      },
      { name: "--space-md", value: "16px", theme: "light", format: "dtcg" },
      {
        name: "--shadow-card",
        value: "0px 1px 2px 0px #0003",
        theme: "light",
        format: "dtcg",
        kind: "shadow",
      },
    ]);
    expect(parseDtcgTokens("not json")).toEqual([]);
  });
});

describe("project token scan and import", () => {
  const directories: string[] = [];
  beforeEach(() => setDesignCanvasEnabled(true));
  afterEach(async () => {
    setDesignCanvasEnabled(false);
    await Promise.all(
      directories.splice(0).map((directory) => NodeFSP.rm(directory, { recursive: true })),
    );
  });
  const folder = async (files: Record<string, string>) => {
    const root = await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "matter-project-"));
    directories.push(root);
    for (const [path, contents] of Object.entries(files)) {
      await NodeFSP.mkdir(NodePath.dirname(NodePath.join(root, path)), { recursive: true });
      await NodeFSP.writeFile(NodePath.join(root, path), contents);
    }
    return root;
  };

  it("finds the usual files and skips node_modules, build output and ignored folders", async () => {
    const root = await folder({
      ".gitignore": "generated/\n",
      "src/app/globals.css": SHADCN_CSS,
      "tailwind.config.ts": TAILWIND_V3_CONFIG,
      "src/styles/theme.css": TAILWIND_V4_CSS,
      "src/components/button.css": ":root { --not-a-style-file: 1px; }",
      "node_modules/pkg/index.css": ":root { --from-dependency: red; }",
      "dist/index.css": ":root { --from-build: red; }",
      "generated/tokens.css": ":root { --from-ignored: red; }",
      "design-tokens.json": DTCG,
    });
    const directory = await folder({});
    const store = makeCanvasLibraryStore(directory);
    await store.create({ id: "w", title: "W" });
    const { work, report } = await importProjectTokens({ store, workId: "w", root });
    const names = (work.tokens ?? []).map((token) => token.name);
    expect(names).toContain("--primary");
    expect(names).toContain("--color-brand");
    expect(names).toContain("--font-sans");
    expect(names).toContain("--surface");
    expect(names.some((name) => /from-|not-a-style/.test(name))).toBe(false);
    expect(work.tokens?.find((token) => token.name === "--background")).toMatchObject({
      value: "0 0% 100%",
      modes: { dark: "222.2 84% 4.9%" },
    });
    expect(report.sources.map((source) => `${source.path} ${source.format}`).toSorted()).toEqual([
      "design-tokens.json dtcg",
      "src/app/globals.css css",
      "src/styles/theme.css css",
      "src/styles/theme.css tailwind-v4",
      "tailwind.config.ts tailwind-v3",
    ]);
  });

  it("imports any [data-theme] or [data-mode] as a token mode", async () => {
    expect(
      parseCssTokens(
        ':root { --ink: #222; } [data-mode="high-contrast"] { --ink: #000; } [data-theme=Brand_B] { --ink: #a07; } .card { --ink: red; }',
      ),
    ).toEqual([
      { name: "--ink", value: "#222", theme: "light", format: "css" },
      { name: "--ink", value: "#000", theme: "high-contrast", format: "css" },
      { name: "--ink", value: "#a07", theme: "brand-b", format: "css" },
    ]);
    const root = await folder({
      "src/app/globals.css":
        ':root { --ink: #222; } .dark { --ink: #eee; } [data-mode="high-contrast"] { --ink: #000; }',
    });
    const directory = await folder({});
    const store = makeCanvasLibraryStore(directory);
    await store.create({ id: "w", title: "W" });
    const { work } = await importProjectTokens({ store, workId: "w", root });
    expect(work.tokenModes?.map((mode) => mode.id)).toEqual(["light", "dark", "high-contrast"]);
    expect(work.tokens).toEqual([
      {
        name: "--ink",
        kind: "color",
        value: "#222",
        modes: { dark: "#eee", "high-contrast": "#000" },
      },
    ]);
  });

  it("imports into a work, reports what changed, and is idempotent", async () => {
    const root = await folder({
      "src/index.css": TAILWIND_V4_CSS,
      "src/app/globals.css": SHADCN_CSS,
    });
    const directory = await folder({});
    const store = makeCanvasLibraryStore(directory);
    await store.create({ id: "w", title: "W" });
    const first = await importProjectTokens({ store, workId: "w", root });
    expect(first.report.created).toContain("--color-brand");
    expect(first.report.message).toMatch(/^Imported \d+ tokens from /);
    const primary = first.work.tokens?.find((token) => token.name === "--primary");
    expect(primary).toEqual({
      name: "--primary",
      kind: "other",
      value: "222.2 47.4% 11.2%",
      description: "HSL channels: use hsl(var(--primary))",
    });
    expect(first.work.tokens?.find((token) => token.name === "--radius")?.value).toBe("8px");
    const second = await importProjectTokens({ store, workId: "w", root });
    expect(second.report.created).toEqual([]);
    expect(second.report.updated).toEqual([]);
    expect(second.report.unchanged).toBe(first.report.found);
  });

  it("says plainly when there is no design system", async () => {
    const root = await folder({ "README.md": "# app", "src/main.ts": "console.log(1)" });
    const directory = await folder({});
    const store = makeCanvasLibraryStore(directory);
    await store.create({ id: "w", title: "W" });
    const result = await importProjectTokens({ store, workId: "w", root });
    expect(result.report.found).toBe(0);
    expect(result.report.message).toMatch(/^No design system found in this project/);
    expect(result.work.tokens).toBeUndefined();
  });

  it("skips aliases of names the project does not define", async () => {
    const root = await folder({
      "app.css": "@theme inline { --color-card: var(--card); --color-ok: #0a0; }",
    });
    const directory = await folder({});
    const store = makeCanvasLibraryStore(directory);
    await store.create({ id: "w", title: "W" });
    const result = await importProjectTokens({ store, workId: "w", root });
    expect(result.work.tokens?.map((token) => token.name)).toEqual(["--color-ok"]);
    expect(result.report.skipped).toEqual([
      { name: "--color-card", reason: "aliases --card, which the project does not define here" },
    ]);
  });
});
