import type { DesignFrame, DesignLayer } from "@t3tools/contracts";
import { declaredStyles } from "@t3tools/shared/matterDesign/designCanvasLayers";

type Element = Extract<DesignLayer, { type: "element" }>;

const MAX_REPORTED = 20;
const FLEX_ITEM = ["flex", "flex-grow", "flex-shrink", "flex-basis"];
const LAYOUT_ITEM = ["align-self", "justify-self", "order"];
const CONTAINER = [
  "justify-content",
  "align-items",
  "align-content",
  "flex-direction",
  "flex-wrap",
];
const GAP = ["gap", "row-gap", "column-gap"];
const OFFSETS = ["top", "right", "bottom", "left", "inset", "z-index"];
const SIZES = ["width", "height", "min-width", "min-height", "max-width", "max-height"];
/** Tags laid out inline when no display is declared; width and height do not apply to them. */
const INLINE_TAGS = new Set("span a b i u s em strong small sub sup mark code label".split(" "));

const displayOf = (styles: Map<string, string>) =>
  (styles.get("display") ?? "")
    .replace(/!important/i, "")
    .trim()
    .toLowerCase();
const isFlex = (display: string) => /(?:^|\s|-)flex\b/.test(display);
const isGrid = (display: string) => /(?:^|\s|-)grid\b/.test(display);

/**
 * Declarations that do nothing where the layer sits: flex-item properties under a parent that
 * is not flex, container properties and gap on a layer that is not flex or grid, offsets on a
 * static layer, sizes on an inline one. Read from declared styles only, as agents write them.
 */
export function ignoredDesignStyles(
  frame: Pick<DesignFrame, "layers" | "style">,
  layerIds: Iterable<string>,
  options: { frame?: boolean } = {},
): string[] {
  const nodes = new Map(frame.layers.nodes.map((node) => [node.id, node]));
  const parents = new Map<string, Element>();
  for (const node of frame.layers.nodes)
    if (node.type === "element") for (const child of node.children) parents.set(child, node);
  const frameStyles = declaredStyles(frame.style ?? "");
  const lines: string[] = [];
  const check = (label: string, styles: Map<string, string>, parentDisplay: string | null) => {
    const display = displayOf(styles);
    const laidOutByParent =
      parentDisplay !== null && (isFlex(parentDisplay) || isGrid(parentDisplay));
    const position = (styles.get("position") ?? "static").trim().toLowerCase();
    const reasons: string[] = [];
    const take = (properties: readonly string[], reason: string) => {
      const found = properties.filter((property) => styles.has(property));
      if (found.length > 0) reasons.push(`${found.join(", ")} (${reason})`);
    };
    if (parentDisplay !== null && !isFlex(parentDisplay) && !/^(?:absolute|fixed)/.test(position))
      take(FLEX_ITEM, "its parent is not display:flex");
    if (parentDisplay !== null && !laidOutByParent)
      take(LAYOUT_ITEM, "its parent is not flex or grid");
    if (!isFlex(display) && !isGrid(display)) {
      take(CONTAINER, "it is not display:flex");
      take(GAP, "gap spaces the children of a flex or grid layer only");
    }
    if (position === "static")
      take(laidOutByParent ? OFFSETS.slice(0, 5) : OFFSETS, "it is position:static");
    if (display === "inline" && !laidOutByParent) take(SIZES, "it is display:inline");
    if (reasons.length > 0) lines.push(`${label}: ${reasons.join("; ")}`);
  };
  if (options.frame) check("the frame", frameStyles, null);
  for (const id of new Set(layerIds)) {
    if (lines.length >= MAX_REPORTED) break;
    const node = nodes.get(id);
    if (node?.type !== "element" || node.tag === "svg" || isSvgChild(node, parents)) continue;
    const styles = declaredStyles(node.attributes.style ?? "");
    if (styles.size === 0) continue;
    const parent = parents.get(id);
    const parentDisplay = parent
      ? displayOf(declaredStyles(parent.attributes.style ?? ""))
      : displayOf(frameStyles);
    const inline = displayOf(styles) === "" && INLINE_TAGS.has(node.tag);
    check(
      `layer ${id} (<${node.tag}>)`,
      inline ? new Map([...styles, ["display", "inline"]]) : styles,
      parentDisplay,
    );
  }
  return lines.slice(0, MAX_REPORTED);
}

function isSvgChild(node: Element, parents: ReadonlyMap<string, Element>): boolean {
  for (let parent = parents.get(node.id); parent; parent = parents.get(parent.id))
    if (parent.tag === "svg") return true;
  return false;
}
