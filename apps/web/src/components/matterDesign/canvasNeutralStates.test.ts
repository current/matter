// oxlint-disable effecttsgo/node-builtin-import -- a plain test that scans the design sources once.
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import { describe, expect, it } from "vite-plus/test";

// Matter's theme accent is `--primary` (and the focus ring follows it); custom themes recolour
// it. Design chrome hovers, selections and pressed states use the neutral fills (`bg-muted`,
// `bg-accent`, `color-mix` of `--foreground`); the fixed `--canvas-accent` blue is only for
// selection drawn on the canvas itself.
const THEME_ACCENT_STATE =
  /(?<![\w-])(?:[\w[\]=&-]+:)+(?:bg-primary|bg-info|ring-primary)(?:\/\d+)?(?![\w-])/g;

function sourceFiles(dir: string): string[] {
  return NodeFS.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = NodePath.join(dir, entry.name);
    if (entry.isDirectory()) return sourceFiles(path);
    if (!/\.tsx?$/.test(entry.name) || /\.test\.tsx?$/.test(entry.name)) return [];
    return [path];
  });
}

describe("design chrome states", () => {
  it("never uses the theme accent as a hover, selection or pressed fill", () => {
    const dir = import.meta.dirname;
    const hits = sourceFiles(dir).flatMap((path) =>
      [...NodeFS.readFileSync(path, "utf8").matchAll(THEME_ACCENT_STATE)].map(
        (match) => `${NodePath.relative(dir, path)}: ${match[0]}`,
      ),
    );
    expect(hits, hits.join("\n")).toEqual([]);
  });

  it("recognizes the accent state shapes", () => {
    const flagged = [
      "hover:bg-primary",
      "data-[state=on]:bg-primary/20",
      "aria-selected:bg-info",
      "group-hover/row:ring-primary",
    ];
    const allowed = ["bg-primary", "hover:bg-primary-foreground", "text-primary", "hover:bg-muted"];
    expect(flagged.filter((sample) => !sample.match(THEME_ACCENT_STATE))).toEqual([]);
    expect(allowed.filter((sample) => sample.match(THEME_ACCENT_STATE))).toEqual([]);
  });
});
