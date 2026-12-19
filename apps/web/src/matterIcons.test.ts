import { icons } from "@iconify-json/hugeicons";
// oxlint-disable-next-line no-restricted-imports -- Check every mapped export, including pull request glyphs.
import * as Lucide from "lucide-react";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vite-plus/test";

import { createIcon } from "../../../matter/icons/createIcon";
import { HUGEICONS } from "../../../matter/icons/hugeicons";
import { ThinkingDots } from "./components/chat/matterWorkGlyphs.matter";

it("maps real Lucide exports to drawable icons on the Hugeicons grid", () => {
  for (const [name, glyph] of Object.entries(HUGEICONS)) {
    expect(name in Lucide, name).toBe(true);
    if (typeof glyph !== "string") {
      expect(glyph.body, name).toBeTruthy();
      continue;
    }
    const icon = icons.icons[glyph];
    expect(icon?.body, name).toBeTruthy();
    expect(icon?.width ?? icons.width, name).toBe(24);
    expect(icon?.height ?? icons.height, name).toBe(24);
  }
});

it("hoists fill='none' to the outer svg so fill-current and fill props fill the glyph", () => {
  const squareBody = icons.icons[HUGEICONS.SquareIcon]?.body;
  expect(squareBody).toBeTruthy();
  const SquareIcon = createIcon(createElement, "SquareIcon", squareBody!);

  const outlined = renderToStaticMarkup(createElement(SquareIcon, {}));
  expect(outlined).toContain('<svg xmlns="http://www.w3.org/2000/svg"');
  expect(outlined).toContain('fill="none"');
  expect(outlined.replace(/^<svg[^>]*>/, "")).not.toContain('fill="none"');

  const classFilled = renderToStaticMarkup(
    createElement(SquareIcon, { className: "size-3 fill-current text-destructive" }),
  );
  expect(classFilled).toContain(
    'class="lucide lucide-square size-3 fill-current text-destructive"',
  );
  expect(classFilled.replace(/^<svg[^>]*>/, "")).not.toContain('fill="none"');

  const propFilled = renderToStaticMarkup(createElement(SquareIcon, { fill: "currentColor" }));
  expect(propFilled).toContain('fill="currentColor"');
  expect(propFilled.replace(/^<svg[^>]*>/, "")).not.toContain('fill="none"');

  const PanelLeftIcon = createIcon(createElement, "PanelLeftIcon", HUGEICONS.PanelLeftIcon.body);
  const compound = renderToStaticMarkup(createElement(PanelLeftIcon, {}));
  expect(compound).toMatch(/^<svg[^>]*fill="none"/);
  expect(compound.replace(/^<svg[^>]*>/, "")).toContain('fill="currentColor"');
  expect(compound.replace(/^<svg[^>]*>/, "")).not.toContain('fill="none"');
});

it("renders thinking dots left to right independently of the single-path Hugeicons ellipsis", () => {
  const EllipsisIcon = createIcon(
    createElement,
    "EllipsisIcon",
    icons.icons[HUGEICONS.EllipsisIcon]!.body,
  );
  const className = "size-3.5 stroke-2";
  const settled = renderToStaticMarkup(createElement(EllipsisIcon, { className }));
  expect(settled).toContain("<path");
  expect(settled).not.toContain("<circle");

  const active = renderToStaticMarkup(createElement(ThinkingDots, { className }));
  expect(active).toContain("data-matter-thinking-dots");
  const dots = Array.from(active.matchAll(/<circle\b[^>]* cx="([^"]+)"/g), (match) =>
    Number(match[1]),
  );
  expect(dots.map(Math.round)).toEqual([6, 12, 18]);
});
