// The `plain` front page for build.mjs: a site page and, with --one-file, one HTML file.

import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

const here = import.meta.dirname;
const root = NodePath.join(here, "../../../..");
const read = (...path) => NodeFS.readFileSync(NodePath.join(here, ...path));
const marks = NodePath.join(root, "apps/marketing/public/harnesses");

/** Every mark is drawn in the ink of the words beside it. */
const svg = (file) =>
  NodeFS.readFileSync(NodePath.join(marks, file), "utf8")
    .replace(/<\?xml[^>]*>|<!--[^]*?-->/g, "")
    .replaceAll(/fill=["']#[0-9a-f]{3,6}["']/gi, 'fill="currentColor"')
    .replace(/ width="\d+" height="\d+"/, "")
    .replace("<svg ", '<svg class="mark" aria-hidden="true" ')
    .trim();
const packaged = async (name) => {
  const source = await import(NodePath.join(root, `packages/provider-${name}/src/client.ts`));
  const find = (value, depth = 0) => {
    if (!value || typeof value !== "object" || depth > 3) return undefined;
    if (value.viewBox && value.paths) return value;
    return Object.values(value)
      .map((entry) => find(entry, depth + 1))
      .find(Boolean);
  };
  const { viewBox, paths } = find({ ...source });
  const drawn = paths.map(({ d, fill, fillRule }) => {
    const white = /^#f{3,6}$/i.test(fill?.light ?? "") && fill.light === fill.dark;
    const soft = !white && fill && fill.light !== fill.dark ? ' opacity=".4"' : "";
    const rule = fillRule ? ` fill-rule="${fillRule}"` : "";
    return `<path fill="${white ? "#fff" : "currentColor"}"${soft}${rule} d="${d}"/>`;
  });
  return `<svg class="mark" aria-hidden="true" viewBox="${viewBox}">${drawn.join("")}</svg>`;
};
const MARKS = {
  claude: svg("claude-ai-icon.svg"),
  codex: svg("openai_dark.svg"),
  cursor: svg("grok-build-light.svg"),
  grok: svg("grok-dark.svg"),
  opencode: await packaged("opencode"),
  kiro: await packaged("kiro"),
  pi: await packaged("pi"),
  muse: await packaged("muse"),
  fx: await packaged("fx"),
};

const glyph = (name, box, inner) =>
  `<svg class="${name}" viewBox="0 0 ${box}" fill="none" aria-hidden="true">${inner}</svg>`;
/** One state glyph: a quarter arc while working, a dot when it asks, a tick when done. */
const ARC = glyph(
  "state",
  "16 16",
  '<circle class="track" cx="8" cy="8" r="5.5"/><path class="arc" d="M8 2.500A5.500 5.500 0 0 1 13.500 8"/><circle class="spot" cx="8" cy="8" r="4"/><path class="tick" d="m3.800 8.300 2.900 2.900 5.500-6.200"/>',
);
const FACE = glyph(
  "face",
  "48 36",
  '<path fill="currentColor" d="M10 8.500C15 4 27 2 35 3.500c8 1.500 12 7 11.500 14.500C46 27 40 31 31 32c-9 1.200-19 2-25-3S-.500 17 10 8.500Z"/><path d="m27.500 10 2 6.500m6-7.500 2 6.500" stroke="#fff" stroke-width="3.600" stroke-linecap="round"/>',
);
const COPY = `<button class="copy" type="button" data-copy><code>{{command}}</code>${glyph(
  "icon",
  "16 16",
  '<path class="sheets" d="M5.500 5.500v-2a1 1 0 0 1 1-1h6a1 1 0 0 1 1 1v6a1 1 0 0 1-1 1h-2m-7-5h6a1 1 0 0 1 1 1v6a1 1 0 0 1-1 1h-6a1 1 0 0 1-1-1v-6a1 1 0 0 1 1-1Z"/><path class="tick" d="m3.300 8.400 3.100 3.100 6.300-7"/>',
)}<span class="word" role="status">Copy</span></button>`;

const TYPES = { webp: "image/webp", svg: "image/svg+xml", woff2: "font/woff2" };

/** `file(name, bytes)` stores a site file and returns its address, `fill` puts in the site's
 * shared pieces, `write(name, html)` adds a page and `allow(css)` adds a style to the policy. */
export function buildPlain({ file, fill, write, allow, geist, favicon, oneFile }) {
  const inline = (name, bytes) =>
    `data:${TYPES[name.split(".").at(-1)]};base64,${Buffer.from(bytes).toString("base64")}`;

  const make = (store, single) => {
    const font = (name) => store(name, name === "geist.woff2" ? geist : read("fonts", name));
    const css = read("page.css")
      .toString()
      .replaceAll(/\{\{font:([^}]+)\}\}/g, (_, name) => font(name))
      .replaceAll(/\/\*[^]*?\*\/|^\s+/gm, "");
    const js = read("page.js").toString();
    let html = read("index.html")
      .toString()
      .replaceAll("{{copy}}", () => COPY)
      .replaceAll("{{arc}}", () => ARC)
      .replaceAll("{{face}}", () => FACE)
      .replaceAll(/\{\{mark:(\w+)\}\}/g, (_, name) => MARKS[name])
      .replace("{{antigravity}}", () => {
        const drawn = NodeFS.readFileSync(NodePath.join(marks, "antigravity.webp"));
        return `<img class="mark" src="${store("antigravity.webp", drawn)}" width="18" height="18" alt="" />`;
      })
      .replace(/<style>[^]*?<\/style>/, () => `<style>${css}</style>`);
    if (single)
      html = html
        .replaceAll(/<link\s+rel="preload"[^>]*>/g, "")
        .replace("/favicon.svg", () => inline("favicon.svg", favicon))
        .replace('src="{{script}}"></script>', () => `>${js}</script>`)
        .replaceAll(/href="\/(terms|privacy)"/g, 'href="https://matter.pm/$1"');
    else {
      allow(css);
      html = html
        .replaceAll(/\{\{font:([^}]+)\}\}/g, (_, name) => font(name))
        .replace("{{script}}", () => file("plain.js", Buffer.from(js)));
    }
    return fill(html);
  };

  write("drafts/plain", make(file, false));
  if (!oneFile) return;
  const out = NodePath.join(root, ".t3/site-plain");
  NodeFS.mkdirSync(out, { recursive: true });
  NodeFS.writeFileSync(NodePath.join(out, "matter-plain.html"), make(inline, true));
}
