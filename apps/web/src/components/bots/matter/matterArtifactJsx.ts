import { escapeUTF8 } from "entities/escape";

type Binding = { name: string; initial: string };

// Recognize a few literal state updates as data. Nothing from the component becomes script.
function clickAction(source: string, setters: Map<string, Binding>) {
  const call = /^\(\s*\)\s*=>\s*(\w+)\s*\((.*)\)$/s.exec(source.trim());
  const binding = call && setters.get(call[1]!);
  if (!binding) return null;
  const { name, initial } = binding;
  const update = call[2]!.trim();
  const functional = /^\(?\s*(\w+)\s*(?:\)\s*)?=>\s*(.*)$/s.exec(update);
  const from = functional?.[1] ?? name;
  const expression = (functional?.[2] ?? update).replaceAll(/\s/g, "");
  const step = /^(\w+)([+-]\d+)$/.exec(expression);
  let operation;
  if (step && step[1] === from && Number.isFinite(Number(initial))) operation = step[2];
  else if (expression === `!${from}` && (initial === "true" || initial === "false"))
    operation = "!";
  else if (/^(?:-?\d+|true|false)$/.test(expression)) operation = `=${expression}`;
  else return null;
  return `data-set="${name}" data-initial="${initial}" data-op="${operation}"`;
}

function inlineStyle(source: string) {
  const declarations: string[] = [];
  for (const match of source.matchAll(
    /(?:^|,)\s*([\w-]+)\s*:\s*(?:"([^"]*)"|'([^']*)'|(-?[\d.]+))/g,
  )) {
    const key = match[1]!.replaceAll(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`);
    const unitless =
      /^(?:opacity|line-height|flex|flex-grow|flex-shrink|font-weight|z-index|order)$/;
    const value = match[2] ?? match[3] ?? `${match[4]}${unitless.test(key) ? "" : "px"}`;
    declarations.push(`${key}:${value}`);
  }
  return `style="${escapeUTF8(declarations.join(";"))}"`;
}

export function artifactJsx(source: string) {
  const start = /(?:^|\breturn\b|=>|\bexport\s+default)\s*(?:\(\s*)?(?=<)/.exec(source);
  if (!start) return null;
  const states = new Map<string, string>();
  const setters = new Map<string, Binding>();
  const state =
    /\[\s*(\w{1,64})\s*,\s*(\w{1,64})\s*\]\s*=\s*(?:React\.)?useState\(\s*(-?\d{1,15}|true|false)\s*\)/g;
  for (const match of source.slice(0, start.index).matchAll(state)) {
    const name = match[1]!;
    const initial = match[3]!;
    states.set(name, initial);
    setters.set(match[2]!, { name, initial });
  }
  let interactive = false;
  let unsupported = false;
  const template = source
    .slice(start.index + start[0].length, source.lastIndexOf(">") + 1)
    .replaceAll(/<\/?(?:React\.Fragment)?>/g, "")
    .replaceAll(/\bstyle\s*=\s*\{\{([^{}]*)\}\}/g, (_, styles: string) => inlineStyle(styles))
    .replaceAll(/\bonClick\s*=\s*\{([^{}]*)\}/g, (_, handler: string) => {
      const action = clickAction(handler, setters);
      if (action) interactive = true;
      else unsupported = true;
      return action ?? "";
    });
  if (unsupported || /=\s*\{/.test(template)) return null;
  const markup = template.replaceAll(/\{([^{}]*)\}/g, (_, expression: string) => {
    const label = /^(\w+)\s*\?\s*["']([^"']*)["']\s*:\s*["']([^"']*)["']$/.exec(expression.trim());
    const name = label?.[1] ?? expression.trim();
    const initial = states.get(name);
    if (initial === undefined) {
      unsupported = true;
      return "";
    }
    const yes = escapeUTF8(label?.[2] ?? "true");
    const no = escapeUTF8(label?.[3] ?? "false");
    const value = label ? (initial === "true" ? yes : no) : initial;
    return `<span data-read="${name}" data-yes="${yes}" data-no="${no}">${value}</span>`;
  });
  return unsupported ? null : { markup, interactive };
}

// Fixed, nonce-authorized code in the opaque frame. Only text nodes change, never HTML or URLs.
export const artifactControls = `
const values = new Map();
document.addEventListener("click", event => {
  const control = event.target.closest("[data-set][data-op][data-initial]");
  if (!control) return;
  const { set, initial, op } = control.dataset;
  const current = values.get(set) ?? initial;
  const next = op === "!" ? String(current !== "true")
    : op.startsWith("=") ? op.slice(1) : String(Number(current) + Number(op));
  values.set(set, next);
  for (const label of document.querySelectorAll("span[data-read]")) {
    const { read, yes, no } = label.dataset;
    if (read === set) label.textContent = next === "true" ? yes : next === "false" ? no : next;
  }
});
`;
