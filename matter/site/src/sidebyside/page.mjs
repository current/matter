// The `sidebyside` front page for build.mjs: a site page and, with --one-file, one HTML file.

import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

const here = import.meta.dirname;
const root = NodePath.join(here, "../../../..");
const read = (...path) => NodeFS.readFileSync(NodePath.join(here, ...path));
const PHOTOS = JSON.parse(read("photos.json").toString());

const marks = NodePath.join(root, "apps/marketing/public/harnesses");
/** Marks take the ink of the words beside them: the page keeps its one colour for one meaning. */
const svg = (file) =>
  NodeFS.readFileSync(NodePath.join(marks, file), "utf8")
    .replace(/<\?xml[^>]*>|<!--[^]*?-->/g, "")
    .replaceAll(/fill=["']#[0-9a-f]{3,6}["']/gi, 'fill="currentColor"')
    .replace(/ width="\d+" height="\d+"/, "")
    .replace("<svg ", '<svg class="mark" aria-hidden="true" ')
    .trim();
/** A provider package's own icon, in one ink. */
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
  const drawn = paths.map((path) => {
    const white = /^#f{3,6}$/i.test(path.fill?.light ?? "") && path.fill.light === path.fill.dark;
    if (white) return `<path fill="#fbfbfb" d="${path.d}"/>`;
    const soft = path.fill && path.fill.light !== path.fill.dark ? ' opacity=".4"' : "";
    const rule = path.fillRule ? ` fill-rule="${path.fillRule}"` : "";
    return `<path fill="currentColor"${soft}${rule} d="${path.d}"/>`;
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

const TYPES = { avif: "image/avif", webp: "image/webp", svg: "image/svg+xml", woff2: "font/woff2" };

/** Builds the page. `file(name, bytes)` stores a site file and returns its address; `fill` puts in
 * the site's shared pieces; `write(name, html)` adds a page; `allow(css)` adds a style to the policy. */
export function buildSideBySide({ file, fill, write, allow, geist, copy, favicon, oneFile }) {
  const inline = (name, bytes) =>
    `data:${TYPES[name.split(".").at(-1)]};base64,${Buffer.from(bytes).toString("base64")}`;

  const make = (store, single) => {
    const kept = new Map();
    const asset = (name) => {
      if (!kept.has(name))
        kept.set(
          name,
          store(
            name,
            name === "geist.woff2" ? geist : read(/woff2$/.test(name) ? "fonts" : "art", name),
          ),
        );
      return kept.get(name);
    };
    const photo = (name, alt, sizes, loading = "lazy") => {
      const { widths, ratio } = PHOTOS[name];
      const [w, h] = ratio;
      const narrow = PHOTOS[`${name}-phone`];
      const set = (key, list) =>
        single
          ? asset(`${key}-${list.toSorted((a, b) => a - b).at(-1)}.avif`)
          : list.map((width) => `${asset(`${key}-${width}.avif`)} ${width}w`).join(", ");
      const phone = narrow
        ? `<source media="(max-width: 700px)" type="image/avif" srcset="${set(`${name}-phone`, narrow.widths)}" sizes="100vw" width="${narrow.ratio[0]}" height="${narrow.ratio[1]}" />`
        : "";
      const last = single ? asset(`${name}-${Math.max(...widths)}.avif`) : asset(`${name}.webp`);
      return `<picture>${phone}<source type="image/avif" srcset="${set(name, widths)}" sizes="${sizes}" /><img src="${last}" width="${w}" height="${h}" alt="${alt}" ${loading === "eager" ? 'fetchpriority="high"' : 'loading="lazy"'} decoding="async" /></picture>`;
    };
    const css = read("page.css")
      .toString()
      .replaceAll(/\{\{asset:([^}]+)\}\}/g, (_, name) => asset(name))
      .replaceAll(/\/\*[^]*?\*\/|^\s+/gm, "");
    const js = read("page.js")
      .toString()
      .replace('import "../copy.js";', () => copy);
    let html = read("index.html")
      .toString()
      .replaceAll(/\{\{photo:([^}]+)\}\}/g, (_, spec) =>
        photo(...spec.split("|").map((part) => part.replaceAll(/\s+/g, " ").trim())),
      )
      .replace("{{antigravity}}", () => {
        const drawn = NodeFS.readFileSync(NodePath.join(marks, "antigravity.webp"));
        return `<img class="mark" src="${store("antigravity.webp", drawn)}" width="18" height="18" alt="" loading="lazy" />`;
      })
      .replaceAll(/\{\{mark:(\w+)\}\}/g, (_, name) => MARKS[name])
      .replace(/<style>[^]*?<\/style>/, () => `<style>${css}</style>`)
      .replaceAll(/\{\{font:([^}]+)\}\}/g, (_, name) => asset(name));
    if (single)
      html = html
        .replace(/<link\s+rel="preload"[^>]*>/, "")
        .replace("/favicon.svg", () => inline("favicon.svg", favicon))
        .replace('src="{{script}}"></script>', () => `>${js}</script>`)
        .replaceAll(/href="\/(terms|privacy)"/g, 'href="https://matter.pm/$1"');
    else {
      allow(css);
      html = html.replace("{{script}}", () => file("sidebyside.js", Buffer.from(js)));
    }
    return fill(html);
  };

  write("drafts/sidebyside", make(file, false));
  if (!oneFile) return;
  const out = NodePath.join(root, ".t3/site-sidebyside");
  NodeFS.mkdirSync(out, { recursive: true });
  NodeFS.writeFileSync(NodePath.join(out, "matter-sidebyside.html"), make(inline, true));
}
