import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import { describe, expect, it } from "vite-plus/test";

import { GECKO_COMMENT, scopeMatterHighlights } from "./highlights";

const WEB_SRC = NodePath.resolve(import.meta.dirname, "../apps/web/src");

describe("scopeMatterHighlights", () => {
  it("moves upstream's catch-all highlight rules onto their hosts and keeps them for Gecko", () => {
    const source = NodeFS.readFileSync(NodePath.join(WEB_SRC, "index.css"), "utf8");
    const { css, names } = scopeMatterHighlights(source);
    // A new name here is a new catch-all rule upstream: check it paints from its host.
    expect(names.toSorted()).toEqual([
      "t3-assistant-citation",
      "t3-assistant-citation-comment",
      "t3-file-find",
      "t3-file-find-active",
      "t3-read-aloud-block",
      "t3-read-aloud-hover",
      "t3-read-aloud-word",
      "t3-thread-find",
      "t3-thread-find-active",
    ]);
    const [scoped, gecko] = css.split(GECKO_COMMENT);
    expect(scoped).not.toMatch(/(^|[,{}])\s*::highlight\(/);
    expect(scoped).toContain("[data-citation-highlighted]::highlight(t3-assistant-citation) {");
    for (const name of names.filter((name) => name !== "t3-assistant-citation")) {
      expect(scoped).toContain(`:root::highlight(${name})`);
    }
    for (const name of names) expect(gecko).toMatch(new RegExp(`\\s::highlight\\(${name}\\)`));
    expect(gecko).toContain("@layer base {\n::highlight(t3-assistant-citation) {");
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
