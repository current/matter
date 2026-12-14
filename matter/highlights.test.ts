// oxlint-disable effecttsgo/node-builtin-import -- Tests of plain Node scripts, with no Effect runtime.
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import { describe, expect, it } from "vite-plus/test";

import { GECKO_COMMENT, scopeMatterHighlights } from "./highlights";

const WEB_SRC = NodePath.resolve(import.meta.dirname, "../apps/web/src");

describe("scopeMatterHighlights", () => {
  it("finds no catch-all highlight rule left in upstream's stylesheet", () => {
    const source = NodeFS.readFileSync(NodePath.join(WEB_SRC, "index.css"), "utf8");
    const { css, names } = scopeMatterHighlights(source);
    // Upstream now scopes its own highlights to their hosts. A name here is a new catch-all rule:
    // check it paints from its host.
    expect(names).toEqual([]);
    expect(css).toBe(source);
  });

  it("keeps the citation's host where its opacity animates", () => {
    const source = NodeFS.readFileSync(
      NodePath.join(WEB_SRC, "components/chat/AssistantCitationSource.tsx"),
      "utf8",
    );
    expect(source).toContain('root.dataset.citationHighlighted = "true"');
    expect(source).toContain("pulseAnimation = root.animate(");
  });

  it("rewrites only rules whose every selector is a t3 highlight", () => {
    const { css, names } = scopeMatterHighlights(
      [
        "/* a } comment */",
        "::highlight(t3-a),",
        '::highlight(t3-b) { color: red; content: "}"; @variant dark { color: blue; } }',
        "p::highlight(t3-c) { color: red; }",
        "::highlight(t3-d), ::selection { color: red; }",
        "@layer base { ::highlight(t3-e) { color: red; } :root { --x: 1; } }",
        "@media print { ::highlight(t3-f) { color: red; } }",
      ].join("\n"),
    );
    expect(names).toEqual(["t3-a", "t3-b", "t3-e"]);
    expect(css).toContain(
      ':root::highlight(t3-a),\n:root::highlight(t3-b) { color: red; content: "}"; @variant dark { color: blue; } }',
    );
    expect(css).toContain("p::highlight(t3-c) { color: red; }");
    expect(css).toContain("::highlight(t3-d), ::selection { color: red; }");
    expect(css).toContain(
      "@layer base { :root::highlight(t3-e) { color: red; } :root { --x: 1; } }",
    );
    expect(css).toContain("@media print { ::highlight(t3-f) { color: red; } }");
    expect(css).toContain(
      `${GECKO_COMMENT}\n@supports (-moz-appearance: none) {\n::highlight(t3-a),\n::highlight(t3-b) { color: red; content: "}"; @variant dark { color: blue; } }\n\n@layer base {\n::highlight(t3-e) { color: red; }\n}\n}`,
    );
  });

  it("leaves CSS without highlight rules untouched", () => {
    const source = ":root { --a: 1; }\n";
    expect(scopeMatterHighlights(source)).toEqual({ css: source, names: [] });
  });
});
