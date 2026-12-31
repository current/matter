import type {
  PreviewSnapshot,
  PreviewSnapshotElement,
  PreviewSnapshotNode,
} from "@t3tools/contracts/matterDesign/previewSnapshot";
import {
  PREVIEW_SNAPSHOT_CAPTURE_DEFAULTS,
  capturePreviewSnapshotInPage,
  previewSnapshotCaptureExpression,
} from "@t3tools/shared/matterDesign/previewSnapshotCapture";
import { expect, it } from "vite-plus/test";

// A 2x1 opaque PNG, same-origin as a data URL.
const PNG =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAIAAAABCAIAAAB7QOjdAAAAD0lEQVR4nGP4z8DA8J8BAAf/Af8Bf4mnAAAAAElFTkSuQmCC";

const PAGE = `
  <style>
    .card { color: rgb(200, 0, 0); padding: 12px; margin: 0; border-radius: 8px; }
    .card span { font-weight: 700; }
    .gone { display: none; }
  </style>
  <script>window.__ran = true</script>
  <header style="position: fixed; top: 0; left: 0; width: 200px; height: 40px; background: rgb(0, 0, 255)">Fixed</header>
  <div class="card" id="card">Hello <span>World</span>
    <svg viewBox="0 0 10 10" width="10" height="10"><circle cx="5" cy="5" r="4" style="fill: rgb(0, 128, 0)"/></svg>
    <img src="${PNG}" style="width: 20px; height: 10px" alt="Dot">
    <input type="password" value="hunter2">
    <p class="gone">Hidden</p>
    <p style="visibility: hidden; height: 30px; margin: 0">Invisible</p>
  </div>
  <section style="margin-top: 5000px; height: 50px">Far below</section>
`;

/** The test page's body, swapped for the fixture until disposed. */
function mountPage() {
  const previous = [...document.body.childNodes];
  const scroll = window.scrollY;
  document.body.innerHTML = PAGE;
  return {
    [Symbol.dispose]() {
      document.body.replaceChildren(...previous);
      window.scrollTo(0, scroll);
    },
  };
}

const elements = (node: PreviewSnapshotNode | undefined): PreviewSnapshotElement[] =>
  node && "tag" in node ? [node, ...(node.children ?? []).flatMap(elements)] : [];
const texts = (node: PreviewSnapshotNode): string[] =>
  "text" in node ? [node.text] : (node.children ?? []).flatMap(texts);
const byTag = (snapshot: PreviewSnapshot, tag: string) =>
  elements(snapshot.root).filter((element) => element.tag === tag);

it("captures the visible page as pruned styles, assets and placeholders", async () => {
  using _page = mountPage();
  const snapshot = await capturePreviewSnapshotInPage(PREVIEW_SNAPSHOT_CAPTURE_DEFAULTS);
  const all = texts(snapshot.root).join(" ");

  expect(snapshot.viewport.width).toBe(document.documentElement.clientWidth);
  expect(all).toContain("Hello");
  expect(all).not.toMatch(/Hidden|Invisible|window\.__ran|\.card/);
  expect(byTag(snapshot, "script")).toEqual([]);
  expect(byTag(snapshot, "style")).toEqual([]);

  // Only what differs from the tag's default, or from the inherited value.
  const card = elements(snapshot.root).find(
    (element) => element.style?.color === "rgb(200, 0, 0)",
  )!;
  expect(card.style).toMatchObject({
    "padding-top": "12px",
    "border-top-left-radius": "8px",
  });
  expect(card.style).not.toHaveProperty("display");
  const span = byTag(snapshot, "span").find((element) => texts(element).includes("World"))!;
  expect(span.style).toMatchObject({ "font-weight": "700" });
  expect(span.style).not.toHaveProperty("color");

  // The invisible paragraph keeps its space; the far section is a placeholder.
  expect(card.children?.some((child) => "tag" in child && child.layout === "spacer")).toBe(true);
  const far = elements(snapshot.root).filter((element) => element.layout === "spacer");
  expect(far.some((element) => element.rect?.height === 50)).toBe(true);

  const [header] = byTag(snapshot, "header");
  expect(header).toMatchObject({ layout: "fixed", rect: { x: 0, y: 0, width: 200, height: 40 } });

  const [svg] = byTag(snapshot, "svg");
  expect(svg!.svg).toMatch(/^<svg[^>]*>.*fill="rgb\(0, 128, 0\)"/);

  const [image] = byTag(snapshot, "img");
  expect(image!.attrs).toEqual({ alt: "Dot" });
  const stored = snapshot.images.find((entry) => entry.id === image!.image);
  expect(stored?.mimeType).toMatch(/^image\/(webp|png)$/);

  // A password never leaves the page.
  expect(byTag(snapshot, "input")[0]!.attrs).toMatchObject({ type: "password", value: "•••••••" });
  expect(snapshot.truncated).toBe(false);
  // The scratch document for tag defaults is gone again.
  expect(document.querySelectorAll("iframe")).toHaveLength(0);
});

it("runs as a self-contained expression and reports a cut-short capture", async () => {
  using _page = mountPage();
  const expression = previewSnapshotCaptureExpression({
    ...PREVIEW_SNAPSHOT_CAPTURE_DEFAULTS,
    maxNodes: 4,
  });
  const snapshot = (await new Function(`return ${expression}`)()) as PreviewSnapshot;
  expect(snapshot.truncated).toBe(true);
  // Elements and text count toward the cap; the rest keeps its space as placeholders.
  const kept = elements(snapshot.root).filter((element) => element.layout !== "spacer");
  expect(kept.length).toBeLessThanOrEqual(4);
  expect(elements(snapshot.root).some((element) => element.layout === "spacer")).toBe(true);
});
