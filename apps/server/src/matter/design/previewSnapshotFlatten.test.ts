import {
  PreviewSnapshot,
  type PreviewSnapshotElement,
} from "@t3tools/contracts/matterDesign/previewSnapshot";
import * as Schema from "effect/Schema";
import { describe, expect, it } from "vite-plus/test";

import fixture from "./previewSnapshot.fixture.json" with { type: "json" };
import {
  flattenPreviewSnapshot,
  SNAPSHOT_HTML_BUDGET,
  SNAPSHOT_LAYER_BUDGET,
} from "./previewSnapshotFlatten.ts";

const snapshot = Schema.decodeUnknownSync(PreviewSnapshot)(fixture);
const assetIds = new Map([
  ["i0", "asset-a"],
  ["i1", "asset-b"],
]);

/** The opening tag of the first element whose markup contains `marker`. */
const tagWith = (html: string, marker: string) => {
  const at = html.indexOf(marker);
  if (at < 0) throw new Error(`No ${marker} in the HTML.`);
  const start = html.lastIndexOf("<", at);
  return html.slice(start, html.indexOf(">", at) + 1);
};

describe("flattenPreviewSnapshot", () => {
  const flat = flattenPreviewSnapshot(snapshot, { assetIds });

  it("takes the viewport's size, the page title and the page canvas's fill", () => {
    expect(flat).toMatchObject({
      width: 1280,
      height: 800,
      title: "Pricing — Acme",
      frameStyle: "background-color:rgb(250, 250, 250)",
      truncated: false,
    });
  });

  it("moves the document up by the scroll and draws fixed elements where the viewport did", () => {
    expect(flat.html.startsWith('<div style="color:rgb(17, 24, 39);font-family:Inter')).toBe(true);
    expect(tagWith(flat.html, "top:-120px")).toContain("position:relative;top:-120px;left:0px");
    // Hoisted after the document, positioned in viewport coordinates, identity transform gone.
    const header = flat.html.slice(flat.html.lastIndexOf("<header"));
    expect(tagWith(header, "<header")).toBe(
      '<header style="z-index:10;display:flex;align-items:center;justify-content:space-between;padding:12px 24px;background-color:rgb(255, 255, 255);border-bottom-width:1px;border-bottom-style:solid;border-bottom-color:rgb(229, 231, 235);width:1280px;height:56px;color:rgb(17, 24, 39);font-family:Inter, sans-serif;font-size:16px;position:absolute;left:0px;top:0px">',
    );
  });

  it("keeps only the canvas's properties and leaves out values that change nothing", () => {
    const body = tagWith(flat.html, "margin:0px");
    expect(body).toBe('<div style="margin:0px">');
    expect(flat.dropped).toContain("Left out CSS the canvas does not keep: cursor, transition");
    const main = tagWith(flat.html, "flex-direction:column");
    expect(main).not.toMatch(/opacity|max-width|width:|height:/);
    // A border-box page needs no box-sizing; content-box has to say so.
    expect(tagWith(flat.html, "Pricing")).toContain("box-sizing:content-box");
    expect(main).not.toContain("box-sizing");
  });

  it("keeps a size only where the box shows one was set", () => {
    // Filling its parent's content box (flex column, stretch) and its own content: no size.
    expect(tagWith(flat.html, "<h1")).toBe(
      '<h1 style="font-size:40px;font-weight:700;letter-spacing:-0.8px;margin-top:0px;margin-bottom:16px">',
    );
    // A grid cell is sized by its track; a box taller than its content had a height set.
    const card = tagWith(flat.html, "matter-asset:asset-a");
    expect(card).toContain("width:380px;height:300px");
    expect(card).toContain(
      "border-width:1px;border-style:solid;border-color:rgb(229, 231, 235);border-radius:12px",
    );
    expect(tagWith(flat.html, "<img")).toBe(
      '<img src="matter-asset:asset-b" alt="Plan icon" style="display:block;object-fit:cover;width:48px;height:48px">',
    );
  });

  it("turns captured images into asset references and leaves every other URL out", () => {
    expect(flat.imageIds.toSorted()).toEqual(["i0", "i1"]);
    expect(tagWith(flat.html, "matter-asset:asset-a")).toContain(
      "background-image:url(matter-asset:asset-a);background-size:cover",
    );
    expect(flat.html).not.toMatch(/https:|snapshot-image/);
    // An image the page would not let Matter read keeps its box.
    expect(tagWith(flat.html, "rgba(127, 127, 127, 0.15)")).toBe(
      '<div style="width:48px;height:48px;background-color:rgba(127, 127, 127, 0.15)">',
    );
    expect(flat.dropped).toContain("Dropped 1 background images that point outside the page");
    expect(flat.dropped).toContain(
      "Left out 1 image the page did not let Matter read (cross-origin without CORS, or not loaded)",
    );
  });

  it("escapes text, maps unknown tags, keeps only safe attributes and leaves scripts out", () => {
    expect(flat.html).toContain(">Simple &lt;pricing&gt; &amp; plans</h1>");
    expect(tagWith(flat.html, ">New")).toContain("<span");
    expect(tagWith(flat.html, "you@example.com")).toBe(
      '<input type="email" placeholder="you@example.com" value="a@b.co" style="width:300px;height:40px">',
    );
    expect(tagWith(flat.html, "Pricing")).toContain('aria-label="Pricing"');
    // Inline SVG markup is passed on whole: the canvas import checks it against its SVG subset.
    const outsideSvg = flat.html.replace(/<svg[\s\S]*?<\/svg>/g, "");
    expect(outsideSvg).not.toMatch(/onclick|onfocus|onerror|href=|<script|>alert/);
    // A value that would break out of its declaration is left out, not passed on.
    expect(tagWith(flat.html, "Starter")).not.toContain("red}");
    expect(flat.dropped).toContain("Dropped 1 CSS values the canvas cannot parse (color)");
  });

  it("names the font families the page uses, generic ones left out", () => {
    expect(flat.fonts).toEqual(["Inter", "Material Icons"]);
  });

  it("keeps the space of left-out parts and cuts a large page to the canvas's budgets", () => {
    expect(flat.html).toContain(
      '<div style="display:block;width:1280px;height:100px;flex-shrink:0"></div>',
    );
    const rows: PreviewSnapshotElement[] = Array.from({ length: 4000 }, (_, index) => ({
      tag: "div",
      style: {
        padding: "4px",
        "font-family": `Family ${index % 3}`,
        "background-color": `rgb(${index % 255}, 10, 20)`,
        width: "1280px",
        height: "40px",
      },
      rect: { x: 0, y: index * 40, width: 1280, height: 40 },
      contentHeight: 24,
      children: [{ text: `Row ${index} `.repeat(4) }],
    }));
    const large = flattenPreviewSnapshot(
      { ...snapshot, truncated: false, root: { tag: "html", children: rows } },
      { assetIds },
    );
    expect(large.truncated).toBe(true);
    expect(large.html.length).toBeLessThanOrEqual(SNAPSHOT_HTML_BUDGET);
    expect(large.html.match(/<div/g)!.length).toBeLessThan(SNAPSHOT_LAYER_BUDGET);
    expect(large.html).toContain("flex-shrink:0");
    expect(large.dropped.at(-1)).toMatch(/placeholders to fit the canvas's size limits/);
  });
});
