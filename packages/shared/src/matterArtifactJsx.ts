import { escapeUTF8 } from "entities/escape";
import { artifactFilter } from "./matterArtifactFilter.ts";

type Binding = { name: string; initial: string };
type Locals = Map<string, string | number>;

function literal(expr: string, locals: Locals) {
  if (/^(?:true|false|-?(?:\d+(?:\.\d*)?|\.\d+))$/.test(expr)) return expr;
  if (/^(?:"[^"]*"|'[^']*')$/.test(expr)) return expr.slice(1, -1);
  const local = locals.get(expr);
  if (local !== undefined) return String(local).length <= 1024 ? String(local) : null;
  // A single scale or offset covers common SVG bar positions without interpreting JS.
  const op = /^([\w.]+)\s*([-+*])\s*([\w.]+)$/.exec(expr);
  if (!op) return null;
  const a = Number(locals.get(op[1]!) ?? op[1]);
  const b = Number(locals.get(op[3]!) ?? op[3]);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
  return String(op[2] === "*" ? a * b : op[2] === "+" ? a + b : a - b);
}

function action(event: string, source: string, setters: Map<string, Binding>, locals: Locals) {
  const call = /^(?:\(\s*(\w*)\s*\)|(\w+))\s*=>\s*(\w+)\s*\((.*)\)$/s.exec(source);
  if (!call) return null;
  const binding = setters.get(call[3]!);
  if (!binding) return null;
  const { name, initial } = binding;
  const update = call[4]!.trim();
  if (event === "onChange") {
    const target = `${call[1] ?? call[2]}.target`;
    if (update === `${target}.checked`) return `data-check="${name}"`;
    if (
      update === `${target}.value` ||
      update === `Number(${target}.value)` ||
      update === `+${target}.value`
    )
      return `data-input="${name}"`;
    return null;
  }
  const functional = /^\(?\s*(\w+)\s*\)?\s*=>\s*(.*)$/s.exec(update);
  const from = functional?.[1] ?? name;
  const expression = (functional?.[2] ?? update).replaceAll(/\s/g, "");
  const step = /^(\w+)([+-]\d+)$/.exec(expression);
  let operation;
  if (step && step[1] === from && Number.isFinite(Number(initial))) operation = step[2]!;
  else if (expression === `!${from}` && (initial === "true" || initial === "false"))
    operation = "!";
  else {
    const value = literal(update, locals);
    if (value === null) return null;
    operation = "=" + value;
  }
  return `data-set="${name}" data-initial="${escapeUTF8(initial)}" data-op="${escapeUTF8(operation)}"`;
}

function inlineStyle(source: string, locals: Locals) {
  const declarations: string[] = [];
  for (const match of source.matchAll(
    /(?:^|,)\s*["']?([\w-]+)["']?\s*:\s*("[^"]*"|'[^']*'|[^,]+)(?=\s*,|\s*$)/g,
  )) {
    const key = match[1]!.replaceAll(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`);
    const unitless =
      /^(?:opacity|line-height|flex|flex-grow|flex-shrink|font-weight|z-index|order|aspect-ratio|grid-row|grid-column|stroke-width)$/;
    const expr = match[2]!.trim();
    const value = literal(expr, locals);
    if (value === null) return null;
    const numeric =
      !/^["']/.test(expr) && typeof locals.get(expr) !== "string" && /^-?[\d.]+$/.test(value);
    declarations.push(`${key}:${value}${numeric && !unitless.test(key) ? "px" : ""}`);
  }
  return `style="${escapeUTF8(declarations.join(";"))}"`;
}

function read(expr: string, attr: string | undefined, states: Map<string, string>, locals: Locals) {
  if (attr === "key") return "";
  const fixed = literal(expr, locals);
  const test =
    /^(\w+)(?:\s*(===|!==)\s*("[^"]*"|'[^']*'|[\w.]+))?(?:\s*\?\s*("[^"]*"|'[^']*'|[\w.]+)\s*:\s*("[^"]*"|'[^']*'|[\w.]+))?$/.exec(
      expr,
    );
  const name = test?.[1];
  const initial = name && states.get(name);
  let value = fixed;
  let binding = "";
  if (fixed === null && test && initial !== undefined) {
    const match = test[3] ? literal(test[3], locals) : "true";
    const yes = test[4] ? literal(test[4], locals) : "true";
    const no = test[5] ? literal(test[5], locals) : "false";
    if (match === null || yes === null || no === null) return null;
    binding = ` data-read="${name}"`;
    value = initial;
    if (test[2] || test[4]) {
      const [on, off] = test[2] === "!==" ? [no, yes] : [yes, no];
      binding += ` data-match="${escapeUTF8(match)}" data-yes="${escapeUTF8(on)}" data-no="${escapeUTF8(off)}"`;
      value = initial === match ? on : off;
    }
  }
  if (value === null) return null;
  if (!attr) return binding ? `<span${binding}>${escapeUTF8(value)}</span>` : escapeUTF8(value);
  if (binding) {
    if (!/^(?:value|checked|hidden|disabled|aria-pressed|className)$/.test(attr)) return null;
    binding += ` data-bind="${attr}"`;
  }
  if (/^(?:checked|hidden|disabled|selected|open|required|readOnly|defaultChecked)$/.test(attr))
    return (value === "true" ? attr : "") + binding;
  return `${attr}="${escapeUTF8(value)}"${binding}`;
}

// Only flat literal lists can be repeated. No nested loops, calls, or access to object prototypes.
function rows(source: string) {
  try {
    const json = source.replaceAll(
      /"[^"]*"|'([^']*)'|\b(\w{1,64})\s*:|,\s*(?=[}\]])/g,
      (token, str, key) =>
        str !== undefined
          ? JSON.stringify(str)
          : key
            ? `"${key}":`
            : token.startsWith(",")
              ? ""
              : token,
    );
    const list: unknown = JSON.parse(json);
    return Array.isArray(list) && list.length <= 256 ? (list as unknown[]) : null;
  } catch {
    return null;
  }
}

export function artifactJsx(source: string) {
  const start = /(?:^|\breturn\b|=>|\bexport\s+default)\s*(?:\(\s*)?(?=<)/.exec(source);
  if (!start) return null;
  const prefix = source.slice(0, start.index);
  const states = new Map<string, string>();
  const textStates = new Map<string, string>();
  const setters = new Map<string, Binding>();
  const state =
    /\[\s*(\w{1,64})\s*,\s*(\w{1,64})\s*\]\s*=\s*(?:React\.)?useState(?:<\w+>)?\(\s*(-?\d{1,15}(?:\.\d+)?|true|false|"[^"]{0,256}"|'[^']{0,256}')\s*\)/g;
  for (const match of prefix.matchAll(state)) {
    const name = match[1]!;
    const initial = match[3]!.replace(/^["']|["']$/g, "");
    states.set(name, initial);
    if (/^["']/.test(match[3]!)) textStates.set(name, initial);
    setters.set(match[2]!, { name, initial });
  }
  const lists = new Map<string, string>();
  for (const match of prefix.matchAll(/\bconst\s+(\w+)\s*=\s*(\[[^\]]*\])(?!\s*\.filter\b)/g))
    lists.set(match[1]!, match[2]!);
  const filters = new Map<
    string,
    { list: string; predicate: string; rendered: boolean; counted: boolean }
  >();
  for (const match of prefix.matchAll(
    /\bconst\s+(\w{1,64})\s*=\s*(\w{1,64})\s*\.filter\(([^{};]{1,512}?)\)\s*(?=;|$|const\b)/g,
  )) {
    filters.set(match[1]!, {
      list: match[2]!,
      predicate: match[3]!,
      rendered: false,
      counted: false,
    });
  }

  let interactive = false;
  let unsupported = false;
  let markup = "";
  // Charge for input and substitutions so even a list of mostly empty rows has bounded cost.
  let remaining = 524_288;
  const parsed = new Map<string, unknown[]>();
  function listRows(name: string) {
    const data = lists.get(name) ?? name;
    remaining -= data.length;
    if (remaining < 0) return null;
    const list = parsed.get(name) ?? rows(data);
    if (list) parsed.set(name, list);
    return list;
  }
  function lengthText(name: string) {
    const filter = filters.get(name);
    if (filter) {
      filter.counted = true;
      return `<span data-matter-count="${name}">0</span>`;
    }
    if (!lists.has(name)) return null;
    const list = parsed.get(name) ?? listRows(name);
    return list ? String(list.length) : null;
  }
  function render(fragment: string, locals: Locals, attributes = "") {
    remaining -= fragment.length + attributes.length;
    if (remaining < 0 || /<[A-Z]/.test(fragment)) {
      unsupported = true;
      return;
    }
    const tokens =
      /<style>\s*\{\s*`([^`]*)`\s*\}\s*<\/style>|style\s*=\s*\{\{([^{}]*)\}\}|(?:\b([\w-]{1,64})\s*=\s*)?\{([^{}]*)\}|[{}]/g;
    const rendered = fragment.replaceAll(tokens, (_, css, style, attr, body) => {
      if (unsupported) return "";
      if (css !== undefined && !css.includes("${"))
        return `<style>${css.replaceAll("<", "\\3c ")}</style>`;
      const expr = body?.trim();
      let result = null;
      if (style !== undefined) result = inlineStyle(style, locals);
      else if (expr && (attr === "onClick" || attr === "onChange")) {
        result = action(attr, expr, setters, locals);
        interactive = true;
      } else if (!attr && expr?.endsWith(".length") && !locals.has(expr)) {
        result = lengthText(expr.slice(0, -7));
      } else if (expr) result = read(expr, attr, states, locals);
      remaining -= result?.length ?? 0;
      if (result === null || remaining < 0) unsupported = true;
      return result ?? "";
    });
    // Insert after tokenization so braces and dollar signs in field values stay inert.
    markup += attributes ? rendered.replace(/^<\w+/, (tag) => tag + " " + attributes) : rendered;
  }
  const template = source
    .slice(start.index + start[0].length, source.lastIndexOf(">") + 1)
    .replaceAll(/<\/?(?:React\.Fragment)?>/g, "")
    .replaceAll(/\{\s*\/\*[\s\S]*?\*\/\s*\}/g, "")
    // HTML has no self-closing players: what follows one would become its hidden fallback.
    .replaceAll(/<(audio|video)\b([^<>]*?)\/>/g, "<$1$2></$1>");
  const repeat =
    /\{\s*(\w+|\[[^\]]*\])(?:\s*\.filter\(([^{};]{1,512}?)\))?\s*\.map\(\s*\(?\s*(\w+)(?:\s*,\s*(\w+))?\s*\)?\s*=>\s*\(?\s*(<[\s\S]*?>)\s*\)?\s*\)\s*\}/g;
  let offset = 0;
  for (const match of template.matchAll(repeat)) {
    render(template.slice(offset, match.index), new Map());
    const [, name, inline, row, indexName, fragment] = match;
    if (unsupported || !name || !row || !fragment) return null;
    const alias = filters.get(name);
    const predicate = alias?.predicate ?? inline;
    const filter = predicate ? artifactFilter(predicate, textStates) : null;
    if (predicate && (!filter || (alias && inline))) return null;
    const list = listRows(alias?.list ?? name);
    if (!list || list.length * fragment.length > remaining) return null;
    let count = "";
    if (filter) {
      if (!/^<(?:tr|li|div|p|section|article|label|button|option|span)(?=[\s>])/.test(fragment))
        return null;
      interactive = true;
      // Reusing the same results in a second view must not double the displayed total.
      if (alias && !alias.rendered) {
        alias.rendered = true;
        count = ` data-results="${name}"`;
      }
    }
    for (const [index, item] of list.entries()) {
      const locals: Locals = new Map();
      if (indexName && !filter) locals.set(indexName, index);
      if (typeof item === "number" || typeof item === "string") locals.set(row, item);
      else if (item && typeof item === "object" && !Array.isArray(item)) {
        for (const [key, value] of Object.entries(item)) {
          if (typeof value !== "number" && typeof value !== "string") return null;
          locals.set(`${row}.${key}`, value);
        }
      } else return null;
      const attributes = filter ? filter(row, locals) : "";
      if (attributes === null) return null;
      render(fragment, locals, attributes + count);
      if (unsupported) return null;
    }
    offset = match.index + match[0].length;
  }
  render(template.slice(offset), new Map());
  for (const filter of filters.values()) if (filter.counted && !filter.rendered) return null;
  return unsupported ? null : { markup, interactive };
}

// The opaque frame receives only this fixed script. Binding names never become selectors or URLs.
export const artifactControls = `
const values = new Map();
let filteredRows = [];
let totals = [];
function filterRows() {
  if (!filteredRows.length) return;
  const counts = new Map();
  for (const node of filteredRows) {
    const { matterFilter, start, mode, field0, field1, all, results } = node.dataset;
    if (field0 === undefined || start === undefined) continue;
    const query = (values.get(matterFilter) ?? start).slice(0, 1024);
    const term = mode === "fold" ? query.toLowerCase() : query;
    const show = mode === "equal" ? term === all || term === field0
      : field0.includes(term) || field1?.includes(term);
    node.toggleAttribute("hidden", !show);
    if (show && results) counts.set(results, (counts.get(results) ?? 0) + 1);
  }
  for (const node of totals)
    node.textContent = String(counts.get(node.dataset.matterCount) ?? 0);
}
function update(name, next) {
  values.set(name, next);
  for (const node of document.querySelectorAll("[data-read]")) {
    const { read, match, yes, no, bind } = node.dataset;
    if (read !== name) continue;
    const value = match === undefined ? next : next === match ? yes : no;
    if (!bind && node.matches("span")) node.textContent = value;
    else if (bind === "value" && node.matches("input,select,textarea,progress,meter")) {
      if (node !== document.activeElement && node.value !== value) node.value = value;
    } else if (bind === "checked" && node.matches("input")) node.checked = value === "true";
    else if (bind === "hidden") node.hidden = value === "true";
    else if (bind === "disabled") node.toggleAttribute("disabled", value === "true");
    else if (bind === "aria-pressed") node.setAttribute("aria-pressed", value);
    else if (bind === "className") node.setAttribute("class", value);
  }
  filterRows();
}
document.addEventListener("DOMContentLoaded", () => {
  for (const node of document.querySelectorAll("select[data-read],textarea[data-read]"))
    node.value = node.getAttribute("value") ?? "";
  filteredRows = document.querySelectorAll("[data-matter-filter]");
  totals = document.querySelectorAll("span[data-matter-count]");
  filterRows();
});
document.addEventListener("input", event => {
  const node = event.target;
  if (!node.matches("input,select,textarea")) return;
  if (node.dataset.input) update(node.dataset.input, node.value.slice(0, 1024));
  if (node.dataset.check) update(node.dataset.check, String(node.checked));
});
document.addEventListener("click", event => {
  const control = event.target.closest("[data-set][data-op][data-initial]");
  if (!control) return;
  const { set, initial, op } = control.dataset;
  const current = values.get(set) ?? initial;
  const next = op === "!" ? String(current !== "true")
    : op.startsWith("=") ? op.slice(1) : String(Number(current) + Number(op));
  update(set, next);
});
`;
