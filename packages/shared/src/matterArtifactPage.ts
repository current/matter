/** What the person picked and typed in a page, by field name. It stays on their device. */
export type ArtifactPageValues = Readonly<Record<string, string>>;
export interface ArtifactPageMessage {
  readonly values: ArtifactPageValues;
  /** What the page's answer block says now. Absent when it has none. */
  readonly answer?: string;
}

const MAX_FIELDS = 512;
const MAX_NAME = 200;
const MAX_VALUE = 8_192;
const MAX_VALUES = 65_536;
export const ARTIFACT_ANSWER_MAX = 30_000;

/**
 * The fixed script that watches a page's fields and its `data-answer` block, and tells the app
 * around it. It runs after `artifactControls`, whose `values` and `update` hold a React page's
 * state, and reads the saved values from the data block just before it.
 */
export const artifactPageScript = `
{
const saved = JSON.parse(document.currentScript.previousElementSibling.textContent);
const state = typeof values === "undefined" ? null : values;
const words = text => (text ?? "").replace(/\\s+/g, " ").trim().slice(0, 100);
const pick = node => node.matches("[type=checkbox],[type=radio]");
const near = node => {
  const copy = node.closest("label,li,tr,p,dd")?.cloneNode(true);
  for (const field of copy?.querySelectorAll("select,textarea,button") ?? []) field.remove();
  return copy?.textContent;
};
const nameOf = node => words(node.name || node.id || node.getAttribute("aria-label")
  || (node.labels?.length && !node.closest("label") ? node.labels[0].textContent : near(node)) || node.placeholder);
const read = node => pick(node) ? String(node.checked)
  : node.multiple && node.options ? JSON.stringify([...node.selectedOptions].map(option => option.value))
  : node.value;
let fields = [];
let answer = null;
function findFields() {
  const seen = new Map();
  const all = [...document.querySelectorAll("input,select,textarea")].filter(node =>
    !node.dataset.input && !node.dataset.check
    && !/^(?:button|submit|reset|hidden|password|file|image)$/.test(node.type));
  fields = all.map((node, index) => {
    const own = nameOf(node);
    let name = (pick(node) ? "pick:" : node.options ? "list:" : "text:") + (own || "#" + index + "/" + all.length)
      + (own && pick(node) && node.hasAttribute("value") ? "=" + words(node.value) : "");
    const count = (seen.get(name) ?? 0) + 1;
    seen.set(name, count);
    if (count > 1) name += "#" + count;
    return { node, name, initial: read(node) };
  });
}
const typeOf = value => value === "true" || value === "false" ? 1 : value !== "" && Number.isFinite(Number(value)) ? 2 : 3;
function restore() {
  for (const { node, name } of fields) {
    const value = Object.hasOwn(saved, name) ? saved[name] : null;
    if (value === null) continue;
    if (pick(node)) node.checked = value === "true";
    else if (node.multiple && node.options) {
      let chosen = [];
      try { chosen = JSON.parse(value); } catch {}
      for (const option of node.options) option.selected = chosen.includes(option.value);
    } else if (!node.options || [...node.options].some(option => option.value === value)) node.value = value;
  }
  if (!state) return;
  const nodes = [...document.querySelectorAll("[data-set],[data-input],[data-check]")];
  for (const [key, value] of Object.entries(saved)) {
    const name = key.startsWith("state:") ? key.slice(6) : null;
    const own = nodes.filter(({ dataset }) => name && [dataset.set, dataset.input, dataset.check].includes(name));
    if (!own.length || own.some(({ dataset }) => dataset.set && typeOf(dataset.initial) !== typeOf(value))) continue;
    update(name, value);
    for (const node of own) {
      if (node.dataset.input) node.value = value;
      if (node.dataset.check) node.checked = value === "true";
    }
  }
}
// Lines follow the page's own layout: what it stacks is stacked, what shares a row stays on it.
function joint(node) {
  const { display } = getComputedStyle(node);
  if (/^(?:inline|contents|ruby)/.test(display)) return "";
  const row = getComputedStyle(node.parentElement);
  return node.parentElement.closest("label") || (/flex/.test(row.display) && row.flexDirection.startsWith("row")) ? " " : "\\n";
}
function say(node) {
  if (node.nodeType === 3) return node.data.replace(/\\s+/g, " ");
  if (node.nodeType !== 1 || node.checkVisibility?.() === false) return "";
  if (node.matches("input,select,textarea")) {
    if (pick(node)) return node.checked ? "[x] " : "[ ] ";
    if (/^(?:button|submit|reset|hidden)$/.test(node.type)) return "";
    return node.options ? [...node.selectedOptions].map(option => option.text).join(", ") : node.value;
  }
  if (node.matches("button,audio,video,svg,style,script,progress,meter")) return "";
  if (node.tagName === "BR") return "\\n";
  const text = [...node.childNodes].map(say).join("");
  if (/^T[DH]$/.test(node.tagName)) return text.trim() + (node.nextElementSibling ? " | " : "");
  if (node.tagName === "LI") return "\\n" + (/^\\s*\\[[x ]\\]/.test(text) ? "" : "- ") + text.trim();
  if (node.tagName === "TR") return "\\n" + text.trim();
  const edge = joint(node);
  return edge + text + edge;
}
function send() {
  let room = ${MAX_VALUES};
  const entries = [];
  const add = (name, value) => {
    const kept = value.slice(0, ${MAX_VALUE});
    room -= name.length + kept.length;
    if (room >= 0 && entries.length < ${MAX_FIELDS} && name.length <= ${MAX_NAME}) entries.push([name, kept]);
  };
  for (const { node, name, initial } of fields) if (read(node) !== initial) add(name, read(node));
  for (const [name, value] of state ?? []) add("state:" + name, String(value));
  // An older version may lack a field that a newer one has, so what it can't show is kept too.
  for (const [name, value] of Object.entries(saved))
    if (!fields.some(field => field.name === name) && !state?.has(name.slice(6))) add(name, value);
  const message = { t: "matter:page", v: Object.fromEntries(entries) };
  if (answer) message.a = say(answer).replace(/[^\\S\\n]+/g, " ").replace(/ ?\\n ?/g, "\\n")
    .replace(/\\n{3,}/g, "\\n\\n").replace(/^(\\[[x ]\\].*)\\n\\n(?=\\[[x ]\\])/gm, "$1\\n").trim().slice(0, ${ARTIFACT_ANSWER_MAX});
  parent.postMessage(message, "*");
}
let timer = 0;
const changed = () => { timer ||= setTimeout(() => { timer = 0; send(); }, 50); };
document.addEventListener("DOMContentLoaded", () => {
  answer = document.querySelector("[data-answer]");
  findFields();
  restore();
  for (const type of ["input", "change", "click"]) document.addEventListener(type, changed);
  // Pressing one of the app's own buttons takes focus from the page first.
  addEventListener("blur", send);
  send();
});
}
`;

/** What someone reads in their draft must be all there is: no controls, no hidden or turned text. */
export const ARTIFACT_ANSWER_HIDDEN =
  /[^\t\n\P{Cc}]|[\u061c\u200b-\u200f\u2028-\u202e\u2060-\u206f\ufeff]|[\u{e0000}-\u{e007f}]|\p{Cs}/gu;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

function readValues(value: unknown): ArtifactPageValues | null {
  if (!isRecord(value)) return null;
  const entries = Object.entries(value);
  if (entries.length > MAX_FIELDS) return null;
  let size = 0;
  for (const [name, text] of entries) {
    if (typeof text !== "string" || name.length > MAX_NAME || text.length > MAX_VALUE) return null;
    size += name.length + text.length;
  }
  return size <= MAX_VALUES ? Object.fromEntries(entries as [string, string][]) : null;
}

/** A message from a page's frame, or null for anything else. Check its source before trusting it. */
export function readArtifactPageMessage(data: unknown): ArtifactPageMessage | null {
  if (!isRecord(data) || data.t !== "matter:page") return null;
  if (Object.keys(data).some((key) => key !== "t" && key !== "v" && key !== "a")) return null;
  const values = readValues(data.v);
  if (!values) return null;
  if (data.a === undefined) return { values };
  if (typeof data.a !== "string" || data.a.length > ARTIFACT_ANSWER_MAX) return null;
  return { values, answer: data.a.replaceAll(ARTIFACT_ANSWER_HIDDEN, "") };
}

/** What the device kept for a page, or null when it kept nothing it can read. */
export function parseStoredArtifactPage(text: string | null) {
  if (text === null) return null;
  try {
    const stored: unknown = JSON.parse(text);
    if (!isRecord(stored) || typeof stored.at !== "number") return null;
    const values = readValues(stored.values);
    return values && { at: stored.at, values };
  } catch {
    return null;
  }
}
