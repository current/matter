// Lifts a rendered piece of the app into plain HTML and CSS: the app's own elements, sizes, inks
// and glyphs, with no app behind them. Light and dark are read from the same elements and
// written together as light-dark(). `lift(page, selector)` returns { html, css }.

const PROPS =
  `display position top right bottom left z-index box-sizing width max-width height margin-top margin-right
  margin-bottom margin-left padding-top padding-right padding-bottom padding-left border-top-width
  border-right-width border-bottom-width border-left-width border-top-style border-right-style
  border-bottom-style border-left-style border-top-color border-right-color border-bottom-color
  border-left-color border-top-left-radius border-top-right-radius border-bottom-right-radius
  border-bottom-left-radius background-color background-image background-size background-position
  background-repeat background-clip opacity visibility box-shadow filter transform translate rotate
  scale clip-path mask-image mask-size mask-position mask-repeat mask-composite flex-direction
  flex-wrap flex-grow flex-shrink flex-basis align-items align-self align-content justify-content
  justify-items justify-self order row-gap column-gap grid-template-columns grid-template-rows
  grid-column-start grid-column-end grid-row-start grid-row-end grid-auto-flow object-fit
  vertical-align outline-style outline-width outline-color outline-offset isolation overflow-x
  overflow-y text-box-trim text-box-edge transform-origin text-overflow text-decoration-line text-decoration-color text-decoration-thickness
  -webkit-line-clamp -webkit-box-orient content`
    .trim()
    .split(/\s+/);
const INHERITED =
  `color font-family font-size font-weight font-style font-variant-numeric font-feature-settings
  letter-spacing line-height text-align text-transform white-space-collapse text-wrap-mode
  word-break overflow-wrap fill fill-opacity stroke stroke-width stroke-linecap stroke-linejoin
  stroke-dasharray stroke-dashoffset stroke-opacity list-style-type text-underline-offset
  -webkit-text-fill-color`
    .trim()
    .split(/\s+/);

/** What window.js drives: lifted elements keep these names. */
const HOOKS = [
  [".mts-row[data-matter-timeline-row]", "row", ".mts-hit"],
  ["[data-mst-live] .mst-text, [data-matter-shimmer]", "live"],
  [".mts-l2 [data-mst-live] .mst-text", "step"],
  [".mts-spin", "spin"],
  ["main[data-slot=sidebar-inset]", "main"],
  ["[data-app-sidebar]", "sidebar"],
  ["[data-matter-composer]", "composer"],
  ["[data-matter-timeline-section]", "section", ":scope"],
];

const read = ([selector, props, inherited, pass, hooks, fluid]) => {
  const root = typeof selector === "string" ? document.querySelector(selector) : selector;
  if (!root) throw new Error(`Nothing matches ${selector}`);
  const labelled = (element, label) =>
    label === ":scope" ? element.ariaLabel : element.querySelector(label).ariaLabel;
  const named = hooks.map(([match, name, label]) => [
    match,
    name,
    (element) => (label ? labelled(element, label) : ""),
  ]);
  const frame = document.createElement("iframe");
  frame.style.cssText = "position:fixed;left:-9999px";
  document.body.append(frame);
  const blank = frame.contentDocument;
  // window.css resets lifted elements the same way.
  blank.body.innerHTML = "<div style='box-sizing:border-box;border:0 solid'></div>";
  const plain = frame.contentWindow.getComputedStyle(blank.body.firstChild);
  const all = [...props, ...inherited];
  const defaults = Object.fromEntries(all.map((prop) => [prop, plain.getPropertyValue(prop)]));
  const styleOf = (element, pseudo) => {
    const style = getComputedStyle(element, pseudo);
    return Object.fromEntries(all.map((prop) => [prop, style.getPropertyValue(prop)]));
  };
  const nodes = [];
  const walk = (element) => {
    if (pass === "dark" && !element.hasAttribute("data-lifted")) return null;
    const svg = element.namespaceURI.endsWith("svg");
    const style = styleOf(element);
    if (
      style.display === "none" ||
      style.visibility === "hidden" ||
      element.matches("[data-matter-sidebar-rail], .sr-only") ||
      /^(script|style|template|title)$/i.test(element.tagName)
    )
      return null;
    const box = element.getBoundingClientRect();
    if (!svg && box.width <= 1 && box.height <= 1 && style.position === "absolute") return null;
    if (!svg) {
      // Scrollers become plain boxes, so the room their gutters took becomes padding.
      const left = element.clientLeft - parseFloat(style["border-left-width"]);
      const right =
        element.offsetWidth -
        element.clientWidth -
        element.clientLeft -
        parseFloat(style["border-right-width"]);
      if (style.display !== "inline" && /auto|scroll/.test(style["overflow-y"])) {
        style["padding-left"] = `${parseFloat(style["padding-left"]) + left}px`;
        style["padding-right"] = `${parseFloat(style["padding-right"]) + right}px`;
      }
      for (const axis of ["overflow-x", "overflow-y"])
        if (/auto|scroll/.test(style[axis])) style[axis] = "hidden";
    }
    // A fluid piece keeps the app's own stretch and centring instead of the width it was seen at.
    if (
      fluid &&
      !svg &&
      /^(block|flex|grid|list-item)$/.test(style.display) &&
      !/absolute|fixed/.test(style.position)
    ) {
      const around = getComputedStyle(element.parentElement);
      const room =
        element.parentElement.clientWidth -
        parseFloat(around.paddingLeft) -
        parseFloat(around.paddingRight);
      const [left, right] = [parseFloat(style["margin-left"]), parseFloat(style["margin-right"])];
      const row = around.display.includes("flex") && around.flexDirection === "row";
      if (row && Number(style["flex-grow"]) > 0)
        Object.assign(style, { width: "auto", "min-width": "0px" });
      if (row && left > 100) style["margin-left"] = "auto";
      if (/^[\d.]+px$/.test(style["grid-template-columns"]))
        style["grid-template-columns"] = "minmax(0, 1fr)";
      if (!row && Math.abs(room - box.width - left - right) < 1) {
        style.width = "auto";
        if (left > 8 && Math.abs(left - right) < 1) {
          style["max-width"] = `${box.width}px`;
          style.width = "100%";
          style["margin-left"] = style["margin-right"] = "auto";
        }
      }
    }
    if (style.transform === "none" && style.scale === "none" && style.rotate === "none")
      delete style["transform-origin"];
    const id = pass === "dark" ? Number(element.getAttribute("data-lifted")) : nodes.length;
    const node = { id, style, children: [] };
    nodes[id] = node;
    if (pass !== "dark") element.setAttribute("data-lifted", id);
    const tag = element.tagName.toLowerCase();
    node.tag = svg || tag === "img" ? element.tagName : "div";
    if (tag === "img") node.tag = "img";
    node.attributes = {};
    for (const { name, value } of element.attributes)
      if (name === "data-lifted" || name === "class" || name === "style" || name === "id") continue;
      else if (svg && !/^(aria|data|role|focusable)/.test(name)) node.attributes[name] = value;
    for (const [match, name, value] of named)
      if (element.matches(match)) node.attributes[`data-${name}`] = value(element);
    if (svg && element.id) node.attributes.id = element.id;
    if (tag === "img") node.attributes.src = element.currentSrc || element.src;
    for (const pseudo of ["::before", "::after"]) {
      const own = styleOf(element, pseudo);
      if (own.content !== "none" && own.content !== "normal" && own.display !== "none")
        node[pseudo] = own;
    }
    if (tag === "textarea" || tag === "input") {
      node.children.push({ text: element.value || element.placeholder });
      return node;
    }
    for (const child of element.childNodes) {
      if (child.nodeType === 3) {
        if (child.data) node.children.push({ text: child.data });
      } else if (child.nodeType === 1) {
        const next = walk(child);
        if (next) node.children.push(next);
      }
    }
    return node;
  };
  const tree = walk(root);
  frame.remove();
  return { tree, defaults };
};

const COLOUR = /(?:rgba?|oklch|oklab|color|lab|lch|hsla?)\((?:[^()]|\([^()]*\))*\)/g;
const both = (light, dark) => {
  if (light === dark || dark === undefined) return light;
  if (light.replaceAll(COLOUR, "§") !== dark.replaceAll(COLOUR, "§")) return null;
  const inks = dark.match(COLOUR) ?? [];
  let index = 0;
  return light.replaceAll(COLOUR, (ink) => {
    const other = inks[index++];
    return other === ink ? ink : `light-dark(${ink},${other})`;
  });
};
const PAINT = /color|background|shadow|opacity|filter|fill|stroke|image|outline/;
const escape = (text) =>
  text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
const face = (value) =>
  /mono/i.test(value) ? "var(--mono)" : /geist/i.test(value) ? "var(--sans)" : value;

/** Styles shared by every lifted piece, so states of one window repeat no rules. */
export function createLifter(prefix = "l") {
  const rules = new Map();
  const media = new Map();
  const name = (body, dark) => {
    const key = `${body}§${dark}`;
    if (!rules.has(key)) {
      rules.set(key, `${prefix}${rules.size.toString(36)}`);
      if (dark) media.set(rules.get(key), dark);
    }
    return rules.get(key);
  };
  const lift = async (page, selector, fluid = false) => {
    const settle = async (scheme) => {
      await page.emulateMedia({ colorScheme: scheme, reducedMotion: "reduce" });
      await page.waitForTimeout(700);
    };
    await settle("light");
    const light = await page.evaluate(read, [selector, PROPS, INHERITED, "light", HOOKS, fluid]);
    await settle("dark");
    const dark = await page.evaluate(read, [selector, PROPS, INHERITED, "dark", HOOKS, fluid]);
    await settle("light");
    const images = new Map();
    const inks = new Map();
    const index = (node) => {
      if (node.id !== undefined) inks.set(node.id, node);
      node.children?.forEach(index);
    };
    index(dark.tree);
    const load = async (node) => {
      const src = node.attributes?.src;
      if (src && !src.startsWith("data:") && !images.has(src))
        images.set(
          src,
          await page.evaluate(async (url) => {
            const blob = await (await fetch(url)).blob();
            return new Promise((resolve) => {
              const reader = new FileReader();
              reader.onload = () => resolve(reader.result);
              reader.readAsDataURL(blob);
            });
          }, src),
        );
      for (const child of node.children ?? []) await load(child);
    };
    await load(light.tree);
    const { defaults } = light;
    const css = (own, other, parent, pseudo) => {
      const body = [];
      const night = [];
      for (const prop of [...PROPS, ...INHERITED]) {
        const value = own[prop];
        if (value === undefined) continue;
        const base = INHERITED.includes(prop) ? (parent?.[prop] ?? defaults[prop]) : defaults[prop];
        const dim = PAINT.test(prop) ? other?.[prop] : value;
        const dimBase = parent?.dark?.[prop] ?? base;
        if (prop === "content" && !pseudo) continue;
        if (prop === "max-width" && !/px$/.test(own["max-width"] ?? "")) continue;
        if (
          value === base &&
          (dim === undefined || dim === (INHERITED.includes(prop) ? dimBase : base))
        )
          continue;
        // Colours of borders and outlines nobody draws.
        const edge = prop.match(/^(border-\w+|outline)-color$/)?.[1];
        if (edge && (own[`${edge}-style`] === "none" || own[`${edge}-width`] === "0px")) continue;
        if (prop === "font-family") {
          body.push(`${prop}:${face(value)}`);
          continue;
        }
        const joined = both(value, dim);
        if (joined === null) {
          body.push(`${prop}:${value}`);
          night.push(`${prop}:${dim}`);
        } else body.push(`${prop}:${joined}`);
      }
      return [body.join(";"), night.join(";")];
    };
    const html = (node, parent) => {
      if (node.text !== undefined) return escape(node.text);
      const other = inks.get(node.id);
      const names = [];
      const [body, night] = css(node.style, other?.style, parent);
      if (body) names.push(name(body, night));
      const mine = { ...node.style, dark: other?.style };
      for (const pseudo of ["::before", "::after"])
        if (node[pseudo]) {
          const [text, late] = css(node[pseudo], other?.[pseudo], mine, pseudo);
          names.push(name(`${pseudo}${text}`, late));
        }
      const attributes = Object.entries(node.attributes)
        .map(
          ([key, value]) =>
            ` ${key}="${escape(key === "src" ? (images.get(value) ?? value) : value)}"`,
        )
        .join("");
      const open = `<${node.tag}${names.length ? ` class="${names.join(" ")}"` : ""}${attributes}${node.tag === "img" ? ' alt=""' : ""}>`;
      if (node.tag === "img") return open;
      return `${open}${node.children.map((child) => html(child, mine)).join("")}</${node.tag}>`;
    };
    return html(light.tree, null);
  };
  const styles = () => {
    const rule = (selector, body) => {
      const pseudo = body.match(/^::(before|after)/)?.[0] ?? "";
      return `.${selector}${pseudo}{${body.slice(pseudo.length)}}`;
    };
    const night = [...media].map(([selector, body]) => {
      const [key] = [...rules].find(([, value]) => value === selector);
      const pseudo = key.match(/^::(before|after)/)?.[0] ?? "";
      return `.${selector}${pseudo}{${body}}`;
    });
    return `${[...rules].map(([key, selector]) => rule(selector, key.slice(0, key.lastIndexOf("§")))).join("\n")}
@media (prefers-color-scheme:dark){${night.join("\n")}}`;
  };
  return { lift, styles };
}
