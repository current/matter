// oxlint-disable effecttsgo/node-builtin-import -- Layer IDs, as the import makes them.
import * as NodeCrypto from "node:crypto";
import type { DesignLayer, DesignLayerTree } from "@t3tools/contracts/matterDesign/designCanvas";
import { declaredStyles } from "@t3tools/shared/matterDesign/designCanvasLayers";

/**
 * Form controls in imported HTML become plain layers (a box, its text, a drawn check or
 * chevron) in the design's own colours, so frames never show the browser's grey controls.
 * This runs on the cascaded styles, so `input[type=email]`, `.field` and an `accent-color`
 * from a stylesheet all reach the box. Controls already stored keep rendering as before.
 */

type Element = Extract<DesignLayer, { type: "element" }>;

const CONTROL_TAGS = new Set(["input", "textarea", "select"]);

/** The import's `dropped` item for a control: `<input type=email>`, `<select>`. */
export function formControlLabel(tag: string, type: string | undefined): string | null {
  if (!CONTROL_TAGS.has(tag)) return null;
  if (tag !== "input") return `<${tag}>`;
  const written = type?.trim().toLowerCase() ?? "";
  // The browser treats a type it does not know as text; the report never echoes markup.
  const kind = /^[a-z][a-z-]{0,23}$/.test(written) ? written : "text";
  return kind === "hidden" ? null : `<input type=${kind}>`;
}

const MUTED = (percent: number) => `color-mix(in srgb,currentColor ${percent}%,transparent)`;
const FIELD = {
  display: "inline-flex",
  "align-items": "center",
  padding: "6px 10px",
  border: `1px solid ${MUTED(30)}`,
  "border-radius": "6px",
  "background-color": "transparent",
  "white-space": "nowrap",
  overflow: "hidden",
  "vertical-align": "middle",
};
const BUTTON = { ...FIELD, "justify-content": "center", padding: "6px 14px" };
const MARK = {
  display: "inline-flex",
  "align-items": "center",
  "justify-content": "center",
  "flex-shrink": "0",
  width: "16px",
  height: "16px",
  border: `1.5px solid ${MUTED(45)}`,
  "border-radius": "4px",
  "background-color": "transparent",
  "vertical-align": "middle",
};
const SIZED = /^(?:(?:min-|max-)?(?:width|inline-size)|flex|flex-basis|flex-grow)$/;
const SIZED_BLOCK = /^(?:min-|max-)?(?:height|block-size)$/;
const APPEARANCE = /^(?:-webkit-|-moz-)?appearance$/;
// A checkbox, radio or slider the design did not restyle (`appearance:none`) ignores these,
// as the browser does; its border colour is kept for the drawn box.
const NOT_PAINTED = /^(?:padding|background|border|border-radius)(?:-.*)?$/;

const TEXT_FIELD_NAMES: Readonly<Record<string, string>> = {
  email: "Email field",
  password: "Password field",
  search: "Search field",
  tel: "Phone field",
  url: "URL field",
  number: "Number field",
  date: "Date field",
  time: "Time field",
  "datetime-local": "Date and time field",
  month: "Month field",
  week: "Week field",
};
const KEPT_ATTRIBUTE = /^(?:id|class|title|role|aria-[a-z]+|data-[a-z0-9_.:-]+)$/;

const withoutImportant = (value: string) => value.replace(/\s*!important\s*$/i, "").trim();
const UNSET = new Set(["", "auto", "inherit", "initial", "unset", "revert", "revert-layer"]);

/** A block display becomes flex and an inline one inline-flex, so the content stays centred. */
function flexDisplay(value: string): string {
  const important = /!important\s*$/i.test(value) ? " !important" : "";
  const display = withoutImportant(value).toLowerCase();
  if (/^(?:block|flow-root|list-item)$/.test(display)) return `flex${important}`;
  if (/^(?:inline|inline-block)$/.test(display)) return `inline-flex${important}`;
  return value;
}

/** Whether a colour is light enough to need a dark tick (hex and rgb() only; else no). */
function isLight(color: string): boolean {
  const value = color.trim().toLowerCase();
  let rgb: number[] | null = null;
  const hex = /^#([0-9a-f]{3}|[0-9a-f]{6})$/.exec(value)?.[1];
  if (hex) {
    const full = hex.length === 3 ? [...hex].map((digit) => digit + digit).join("") : hex;
    rgb = [0, 2, 4].map((at) => Number.parseInt(full.slice(at, at + 2), 16));
  } else {
    const match = /^rgba?\(\s*(\d+)[\s,]+(\d+)[\s,]+(\d+)/.exec(value);
    if (match) rgb = match.slice(1, 4).map(Number);
    else if (value === "white") rgb = [255, 255, 255];
  }
  if (!rgb) return false;
  const [red, green, blue] = rgb as [number, number, number];
  return 0.299 * red + 0.587 * green + 0.114 * blue > 160;
}

const numberOr = (value: string | undefined, fallback: number) => {
  const parsed = Number.parseFloat(value ?? "");
  return Number.isFinite(parsed) ? parsed : fallback;
};

/**
 * Replaces every input, textarea and select in a freshly imported, cascaded forest with plain
 * layers. Each box keeps the control's layer ID, its identity attributes and its resolved style
 * (over defaults a design's own declarations override); values become text layers only.
 * `frameStyle`: the html/body/:root declarations, where an inherited accent colour may live.
 */
export function drawFormControls(
  tree: DesignLayerTree,
  frameStyle = "",
  makeId = () => `layer_${NodeCrypto.randomUUID()}`,
): DesignLayerTree {
  if (!tree.nodes.some((node) => node.type === "element" && CONTROL_TAGS.has(node.tag)))
    return tree;
  const nodes = new Map(tree.nodes.map((node) => [node.id, node]));
  const parents = new Map<string, Element>();
  for (const node of tree.nodes)
    if (node.type === "element") for (const child of node.children) parents.set(child, node);
  /** A property on the control or the nearest forest ancestor, else the frame's, else none. */
  const inherited = (id: string, property: string): string | null => {
    for (let node = nodes.get(id); node?.type === "element"; node = parents.get(node.id)) {
      const value = withoutImportant(
        declaredStyles(node.attributes.style ?? "").get(property) ?? "",
      );
      if (value && value !== "inherit") return UNSET.has(value) ? null : value;
    }
    const value = withoutImportant(declaredStyles(frameStyle).get(property) ?? "");
    return UNSET.has(value) ? null : value;
  };
  const textOf = (id: string): string => {
    const node = nodes.get(id);
    if (!node) return "";
    return node.type === "text" ? node.text : node.children.map(textOf).join("");
  };
  const removed = new Set<string>();
  const removeSubtree = (id: string) => {
    removed.add(id);
    const node = nodes.get(id);
    if (node?.type === "element") node.children.forEach(removeSubtree);
  };
  const drawn = new Map<string, DesignLayer>();
  const added: DesignLayer[] = [];
  const text = (value: string) => {
    const id = makeId();
    added.push({ id, type: "text", text: value });
    return id;
  };
  const element = (
    tag: string,
    attributes: Record<string, string>,
    children: string[] = [],
  ): string => {
    const id = makeId();
    added.push({ id, type: "element", tag, attributes, children });
    return id;
  };
  const span = (style: string, children: string[] = []) => element("span", { style }, children);
  const muted = (value: string) => span(`color:${MUTED(45)}`, [text(value)]);

  for (const control of tree.nodes) {
    if (control.type !== "element" || !CONTROL_TAGS.has(control.tag)) continue;
    const attributes = control.attributes;
    const type = control.tag === "input" ? (attributes.type ?? "").trim().toLowerCase() : "";
    const authored = declaredStyles(attributes.style ?? "");
    const appearanceNone = [...authored].some(
      ([property, written]) => APPEARANCE.test(property) && withoutImportant(written) === "none",
    );
    const painted = ["checkbox", "radio", "range"].includes(type) && !appearanceNone;
    const fill = inherited(control.id, "accent-color") ?? "currentColor";
    const value = (attributes.value ?? "").replace(/[\r\n]/g, "");
    const placeholder = (attributes.placeholder ?? "").replace(/[\r\n]/g, "");
    /** Defaults first, then the design's declarations, then what the drawn state requires. */
    const box = (
      name: string,
      defaults: Readonly<Record<string, string>>,
      children: string[],
      options: {
        flex?: boolean;
        forced?: Record<string, string>;
        /** A size the box takes when the design sets none on that axis. */
        inlineSize?: [property: string, value: string];
        blockSize?: [property: string, value: string];
      } = {},
    ) => {
      const style = new Map(Object.entries(defaults));
      const declared = [...authored.keys()];
      if (options.inlineSize && !declared.some((property) => SIZED.test(property)))
        style.set(...options.inlineSize);
      if (options.blockSize && !declared.some((property) => SIZED_BLOCK.test(property)))
        style.set(...options.blockSize);
      for (const [property, written] of authored) {
        if (APPEARANCE.test(property)) continue;
        if (painted && NOT_PAINTED.test(property) && property !== "border-color") continue;
        style.delete(property);
        style.set(
          property,
          options.flex && property === "display" ? flexDisplay(written) : written,
        );
      }
      const align = withoutImportant(authored.get("text-align") ?? "").toLowerCase();
      if (options.flex && !authored.has("justify-content") && /^(?:center|right|end)$/.test(align))
        style.set("justify-content", align === "center" ? "center" : "flex-end");
      if (attributes.disabled !== undefined && !authored.has("opacity"))
        style.set("opacity", "0.55");
      for (const [property, forced] of Object.entries(options.forced ?? {})) {
        style.delete(property);
        style.set(property, forced);
      }
      const kept: Record<string, string> = {};
      for (const [key, attribute] of Object.entries(attributes))
        if (KEPT_ATTRIBUTE.test(key)) kept[key] = attribute;
      if (!kept["data-name"]?.trim()) kept["data-name"] = name;
      kept.style = [...style].map(([property, written]) => `${property}:${written}`).join(";");
      drawn.set(control.id, { ...control, tag: "span", attributes: kept, children });
    };

    control.children.forEach(removeSubtree);
    if (control.tag === "textarea") {
      const content = textOf(control.id);
      box(
        "Text area",
        {
          ...FIELD,
          display: "inline-block",
          "white-space": "pre-wrap",
          "overflow-wrap": "break-word",
          "vertical-align": "top",
        },
        content ? [text(content)] : placeholder ? [muted(placeholder)] : [],
        {
          inlineSize: ["min-width", "240px"],
          blockSize: ["min-height", "64px"],
        },
      );
    } else if (control.tag === "select") {
      const options = control.children.flatMap((id) => {
        const node = nodes.get(id);
        if (node?.type !== "element") return [];
        return node.tag === "optgroup" ? node.children : [id];
      });
      const chosen =
        options.find((id) => {
          const node = nodes.get(id);
          return node?.type === "element" && node.attributes.selected !== undefined;
        }) ?? options[0];
      const label = chosen ? textOf(chosen).replace(/\s+/g, " ").trim() : "";
      const chevron = element(
        "svg",
        { viewBox: "0 0 16 16", width: "16", height: "16", fill: "none", "aria-hidden": "true" },
        [
          element("path", {
            d: "M4 6l4 4 4-4",
            stroke: "currentColor",
            "stroke-width": "1.5",
            "stroke-linecap": "round",
            "stroke-linejoin": "round",
            "stroke-opacity": "0.6",
          }),
        ],
      );
      box(
        "Select",
        { ...FIELD, "justify-content": "space-between", gap: "8px", padding: "6px 8px 6px 10px" },
        [...(label ? [text(label)] : []), chevron],
        { flex: true },
      );
    } else if (type === "checkbox" || type === "radio") {
      const checked = attributes.checked !== undefined;
      const radio = type === "radio";
      const tick = isLight(
        fill === "currentColor" ? (inherited(control.id, "color") ?? "#000") : fill,
      )
        ? "#111111"
        : "#ffffff";
      const mark = !checked
        ? []
        : radio
          ? [span(`width:50%;height:50%;border-radius:50%;background-color:${fill}`)]
          : [
              element(
                "svg",
                {
                  viewBox: "0 0 16 16",
                  width: "100%",
                  height: "100%",
                  fill: "none",
                  "aria-hidden": "true",
                },
                [
                  element("path", {
                    d: "M4 8.5l2.5 2.5L12 5.5",
                    stroke: appearanceNone ? "currentColor" : tick,
                    "stroke-width": "2",
                    "stroke-linecap": "round",
                    "stroke-linejoin": "round",
                  }),
                ],
              ),
            ];
      const forced: Record<string, string> =
        checked && !appearanceNone
          ? radio
            ? { "border-color": fill }
            : { "border-color": fill, "background-color": fill }
          : {};
      box(
        radio ? "Radio button" : "Checkbox",
        radio ? { ...MARK, "border-radius": "50%" } : MARK,
        mark,
        { flex: true, forced },
      );
    } else if (type === "range") {
      const min = numberOr(attributes.min, 0);
      const max = Math.max(min, numberOr(attributes.max, 100));
      const current = Math.min(max, Math.max(min, numberOr(attributes.value, (min + max) / 2)));
      const percent = max === min ? 0 : Number((((current - min) / (max - min)) * 100).toFixed(2));
      const track = span(
        `position:relative;flex:1;height:4px;border-radius:2px;background-color:${MUTED(20)}`,
        [
          span(
            `position:absolute;left:0;top:0;bottom:0;width:${percent}%;border-radius:inherit;background-color:${fill}`,
          ),
          span(
            `position:absolute;left:${percent}%;top:50%;width:16px;height:16px;border-radius:50%;background-color:${fill};transform:translate(-50%,-50%)`,
          ),
        ],
      );
      box(
        "Slider",
        {
          display: "inline-flex",
          "align-items": "center",
          height: "16px",
          "vertical-align": "middle",
        },
        [track],
        { flex: true, inlineSize: ["width", "130px"] },
      );
    } else if (type === "color") {
      // Only the browser's own colour format reaches a style; anything else shows black.
      const swatch = /^#[0-9a-f]{6}$/i.test(value) ? value : "#000000";
      box(
        "Color swatch",
        { ...FIELD, width: "48px", height: "28px", padding: "3px" },
        [span(`flex:1;align-self:stretch;border-radius:3px;background-color:${swatch}`)],
        { flex: true },
      );
    } else if (["submit", "reset", "button", "image", "file"].includes(type)) {
      const label =
        type === "file"
          ? "Choose file"
          : value ||
            (type === "reset" ? "Reset" : type === "button" ? "" : attributes.alt || "Submit");
      box(type === "file" ? "File button" : "Button", BUTTON, label ? [text(label)] : [], {
        flex: true,
      });
    } else {
      const shown = type === "password" ? "•".repeat([...value].length) : value;
      box(
        TEXT_FIELD_NAMES[type] ?? "Text field",
        FIELD,
        shown ? [text(shown)] : placeholder ? [muted(placeholder)] : [],
        { flex: true, inlineSize: ["min-width", "180px"] },
      );
    }
  }
  return {
    roots: tree.roots,
    nodes: [
      ...tree.nodes.flatMap((node) => (removed.has(node.id) ? [] : [drawn.get(node.id) ?? node])),
      ...added,
    ],
  };
}
