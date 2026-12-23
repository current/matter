// Builds matter.pm into dist/: `node matter/site/build.mjs`. With --serve it also serves the
// result on 127.0.0.1:4173 (or PORT), the way the host does. Plain files, no framework.

import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodeHttp from "node:http";
import * as NodePath from "node:path";
import * as NodeZlib from "node:zlib";

import { windowPage } from "./src/window/page.mjs";
import { MATTER_MARK_PATH, MATTER_MARK_VIEW_BOX } from "../../packages/shared/src/matterMark.ts";

// The page at matter.pm: "a" the cube, "b" the conversation, "c" one sentence.
const FRONT = "a";

const here = import.meta.dirname;
const root = NodePath.dirname(NodePath.dirname(here));
const dist = NodePath.join(here, "dist");
const REPO = "https://github.com/current/matter";
const COMMAND = "brew install --cask current/tap/matter";

const read = (...path) => NodeFS.readFileSync(NodePath.join(here, ...path));
const hash = (bytes) => NodeCrypto.createHash("sha256").update(bytes);

const [geist] = NodeFS.globSync(
  "node_modules/.pnpm/@fontsource-variable+geist@*/node_modules/@fontsource-variable/geist/files/geist-latin-wght-normal.woff2",
  { cwd: root },
);
if (!geist) throw new Error("Geist is missing. Run `vp i` in the repository first.");

const mark = `<svg viewBox="${MATTER_MARK_VIEW_BOX}" width="23" height="25" aria-hidden="true"><path fill="currentColor" d="${MATTER_MARK_PATH}"/></svg>`;
const install = `<button class="command" type="button"><code>${COMMAND.replace("--cask", "<i>--cask</i>")}</code><span aria-live="polite">Copy</span></button>`;

const written = new Map();
/** Writes one file under a name that changes with its content, so it can be cached for good. */
function asset(name) {
  if (written.has(name)) return written.get(name);
  let bytes;
  if (name === "geist.woff2") bytes = NodeFS.readFileSync(NodePath.join(root, geist));
  else if (/\.(js|css)$/.test(name)) {
    bytes = fill(read("src", name).toString()).replaceAll(
      /(from|import) "\.\/([\w-]+\.js)"/g,
      (_, word, file) => `${word} "${asset(file)}"`,
    );
  } else bytes = read("images", name);
  const { name: stem, ext } = NodePath.parse(name);
  const url = `/assets/${stem}.${hash(bytes).digest("hex").slice(0, 10)}${ext}`;
  NodeFS.writeFileSync(NodePath.join(dist, url), bytes);
  written.set(name, url);
  return url;
}

/** One picture in both schemes, with a smaller one for phones when there is one. */
function picture(name, alt) {
  const sources = [
    `<source srcset="${asset(`${name}-dark.webp`)}" media="(prefers-color-scheme: dark)" />`,
  ];
  if (NodeFS.existsSync(NodePath.join(here, `images/${name}-narrow-light.webp`)))
    sources.unshift(
      `<source srcset="${asset(`${name}-narrow-dark.webp`)}" media="(max-width: 820px) and (prefers-color-scheme: dark)" />`,
      `<source srcset="${asset(`${name}-narrow-light.webp`)}" media="(max-width: 820px)" />`,
    );
  return `<picture>${sources.join("")}<img src="${asset(`${name}-light.webp`)}" width="1560" height="1560" loading="lazy" decoding="async" alt="${alt.replaceAll(/\s+/g, " ").trim()}" /></picture>`;
}

/** The cube before the script draws it, and the picture that stands in when nothing moves. It is
 * hidden and lazy, so a browser that draws the cube never fetches it. */
function poster(first) {
  if (!first) return mark;
  const open = ["dark", "light"].map((scheme) => asset(`cube-${scheme}.webp`));
  return `${mark}<picture><source srcset="${open[0]}" media="(prefers-color-scheme: dark)" /><img src="${open[1]}" width="1200" height="1200" loading="lazy" alt="" /></picture>`;
}

/** A cut of a picture set in a line of text (direction C only). */
const piece = (name) =>
  `<picture><source srcset="${asset(`../drafts/images/${name}-dark.webp`)}" media="(prefers-color-scheme: dark)" /><img class="piece" src="${asset(`../drafts/images/${name}-light.webp`)}" alt="" /></picture>`;

function fill(source) {
  return source
    .replaceAll(/\{\{include:([^}]+)\}\}/g, (_, name) => fill(read("src", name).toString()))
    .replaceAll(/\{\{asset:([^}]+)\}\}/g, (_, name) => asset(name))
    .replaceAll(/\{\{picture:([^|}]+)\|([^}]+)\}\}/g, (_, name, alt) => picture(name, alt))
    .replaceAll(/\{\{piece:([\w-]+)\}\}/g, (_, name) => piece(name))
    .replaceAll("{{poster}}", () => poster(true))
    .replaceAll("{{poster:end}}", () => poster(false))
    .replaceAll("{{mark}}", mark)
    .replaceAll("{{install}}", install)
    .replaceAll("{{command}}", COMMAND)
    .replaceAll("{{repo}}", REPO);
}

/** The `window` front page, at /?v=window and as one file in .t3/site-window with --one-file. */
function buildWindow() {
  const data = (name, bytes) =>
    `data:${{ svg: "image/svg+xml", webp: "image/webp", png: "image/png", woff2: "font/woff2" }[name.split(".").at(-1)]};base64,${Buffer.from(bytes).toString("base64")}`;
  const file = (name, bytes) => {
    const { name: stem, ext } = NodePath.parse(name);
    const url = `/assets/${stem}.${hash(bytes).digest("hex").slice(0, 10)}${ext}`;
    NodeFS.writeFileSync(NodePath.join(dist, url), bytes);
    return url;
  };
  for (const store of process.argv.includes("--one-file") ? [file, data] : [file]) {
    const parts = windowPage(store, { repo: REPO });
    const own = {
      "geist-mono.woff2": parts.mono,
      "geist.woff2": NodeFS.readFileSync(NodePath.join(root, geist)),
    };
    const style = parts.style
      .replaceAll(/\{\{asset:([^}]+)\}\}/g, (_, name) => store(name, own[name]))
      .replaceAll(/\/\*[^]*?\*\/|^\s+/gm, "");
    const script = parts.script.replace('import "./copy.js";', () =>
      read("src/copy.js").toString(),
    );
    let html = parts.html
      .replace(
        "{{head}}",
        `<title>Matter, front page: the window</title><meta name="robots" content="noindex" />`,
      )
      .replace(/<style>[^]*?<\/style>/, () => `<style>${style}</style>`)
      .replace(/<link rel="stylesheet"[^>]*>/, () => `<style>${parts.lifted}</style>`);
    if (store === file) {
      for (const text of [style, parts.lifted])
        styles.add(`'sha256-${hash(text).digest("base64")}'`);
      html = html.replace("{{asset:window.js}}", file("window.js", script));
      write("drafts/window", fill(html));
    } else {
      html = html
        .replace(
          /<script type="module"[^>]*><\/script>/,
          () => `<script type="module">${script}</script>`,
        )
        .replace(
          /href="\/favicon.svg"/,
          () => `href="${data("i.svg", read("public/favicon.svg"))}"`,
        );
      const out = NodePath.join(root, ".t3/site-window");
      NodeFS.mkdirSync(out, { recursive: true });
      NodeFS.writeFileSync(NodePath.join(out, "matter-window.html"), fill(html));
    }
  }
}

const styles = new Set();
function page(source, stylesheet) {
  const style = fill(read("src", stylesheet).toString()).replaceAll(/\/\*[^]*?\*\/|^\s+/gm, "");
  styles.add(`'sha256-${hash(style).digest("base64")}'`);
  // The policy hashes the style element's exact text.
  return fill(source).replace(
    /<style>\s*\{\{style\}\}\s*<\/style>/,
    () => `<style>${style}</style>`,
  );
}

NodeFS.rmSync(dist, { recursive: true, force: true });
NodeFS.mkdirSync(NodePath.join(dist, "assets"), { recursive: true });
NodeFS.cpSync(NodePath.join(here, "public"), dist, { recursive: true });
NodeFS.mkdirSync(NodePath.join(dist, "drafts"));
const write = (name, html) => NodeFS.writeFileSync(NodePath.join(dist, `${name}.html`), html);

const FRONTS = {
  a: ["index.html", "site.css"],
  b: ["../drafts/b.html", "../drafts/b.css"],
  c: ["../drafts/c.html", "../drafts/c.css"],
};
for (const [name, [file, stylesheet]] of Object.entries(FRONTS)) {
  const html = page(read("src", file).toString(), stylesheet);
  write(
    `drafts/${name}`,
    html.replace(
      "{{head}}",
      `<title>Matter, front page ${name.toUpperCase()}</title><meta name="robots" content="noindex" />`,
    ),
  );
  if (name === FRONT) write("index", html.replace("{{head}}", read("src/head.html").toString()));
}
buildWindow();
write("404", page(read("src/404.html").toString(), "site.css"));

const [marked] = NodeFS.globSync(
  "node_modules/.pnpm/marked@*/node_modules/marked/lib/marked.esm.js",
  { cwd: root },
)
  .toSorted((a, b) => a.localeCompare(b, "en", { numeric: true }))
  .toReversed();
const { parse } = await import(NodePath.join(root, marked));
for (const [name, title] of [
  ["privacy", "Privacy"],
  ["terms", "Terms"],
])
  write(
    name,
    page(read("src/text.html").toString(), "site.css")
      .replaceAll("{{name}}", name)
      .replaceAll("{{title}}", title)
      .replace("{{text}}", () => parse(read(`legal/${name}.md`).toString())),
  );

const headers = NodePath.join(dist, "_headers");
NodeFS.writeFileSync(
  headers,
  NodeFS.readFileSync(headers, "utf8").replace("{{styles}}", [...styles].join(" ")),
);
const size = NodeFS.globSync("**/*", { cwd: dist })
  .map((file) => NodeFS.statSync(NodePath.join(dist, file)))
  .reduce((sum, stat) => sum + (stat.isFile() ? stat.size : 0), 0);
console.log(`Built ${dist} (${Math.round(size / 1024)} KB in all).`);

if (process.argv.includes("--serve")) {
  const types = {
    ".html": "text/html; charset=utf-8",
    ".js": "text/javascript",
    ".svg": "image/svg+xml",
    ".png": "image/png",
    ".webp": "image/webp",
    ".woff2": "font/woff2",
    ".txt": "text/plain; charset=utf-8",
    ".xml": "application/xml",
  };
  const rules = () =>
    NodeFS.readFileSync(headers, "utf8")
      .split(/\n(?=\/)/)
      .map((block) => block.trim().split("\n"))
      .map(([path, ...lines]) => [path, lines.map((line) => line.trim().split(/: (.*)/))]);
  const port = Number(process.env.PORT ?? 4173);
  NodeHttp.createServer((request, response) => {
    const { pathname } = new URL(request.url, "http://localhost");
    const named = pathname === "/" ? "/index.html" : pathname;
    // The host serves /privacy from privacy.html.
    const asked = NodePath.extname(named) === "" ? `${named}.html` : named;
    const wanted = NodePath.join(dist, NodePath.normalize(asked));
    const found = NodeFS.existsSync(wanted) && NodeFS.statSync(wanted).isFile();
    const file = found ? wanted : NodePath.join(dist, "404.html");
    for (const [path, lines] of rules())
      if (path === "/*" || (path.endsWith("*") && pathname.startsWith(path.slice(0, -1))))
        for (const [name, value] of lines) response.setHeader(name, value);
    const type = types[NodePath.extname(file)] ?? "application/octet-stream";
    let body = NodeFS.readFileSync(file);
    if (
      /text|xml|javascript/.test(type) &&
      /\bbr\b/.test(request.headers["accept-encoding"] ?? "")
    ) {
      body = NodeZlib.brotliCompressSync(body);
      response.setHeader("content-encoding", "br");
    }
    response.writeHead(found ? 200 : 404, { "content-type": type, "content-length": body.length });
    response.end(body);
  }).listen(port, "127.0.0.1", () => console.log(`http://127.0.0.1:${port} (PID ${process.pid})`));
}
