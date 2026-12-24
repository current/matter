// Builds matter.pm into dist/: `node matter/site/build.mjs`. With --serve it also serves the
// result on 127.0.0.1:4173 (or PORT), the way the host does. Plain files, no framework.

import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodeHttp from "node:http";
import * as NodePath from "node:path";
import * as NodeZlib from "node:zlib";

import { MATTER_MARK_PATH, MATTER_MARK_VIEW_BOX } from "../../packages/shared/src/matterMark.ts";

const here = import.meta.dirname;
const root = NodePath.dirname(NodePath.dirname(here));
const dist = NodePath.join(here, "dist");
const REPO = "https://github.com/current/matter";
const COMMAND = "brew install --cask current/tap/matter";

const read = (...path) => NodeFS.readFileSync(NodePath.join(here, ...path));
const hash = (bytes) => NodeCrypto.createHash("sha256").update(bytes);
/** The newest installed copy of a package's file. */
function installed(pattern) {
  const [file] = NodeFS.globSync(`node_modules/.pnpm/${pattern}`, { cwd: root })
    .toSorted((a, b) => a.localeCompare(b, "en", { numeric: true }))
    .toReversed();
  if (!file) throw new Error(`${pattern} is missing. Run \`vp i\` in the repository first.`);
  return NodePath.join(root, file);
}

const written = new Map();
/** Writes one file under a name that changes with its content, so it can be cached for good. */
function asset(name) {
  if (written.has(name)) return written.get(name);
  let bytes;
  if (name === "geist.woff2")
    bytes = NodeFS.readFileSync(
      installed(
        "@fontsource-variable+geist@*/node_modules/@fontsource-variable/geist/files/geist-latin-wght-normal.woff2",
      ),
    );
  else if (name === "antigravity.png")
    bytes = Buffer.from(icons.match(/data:image\/png;base64,([^"]+)/)[1], "base64");
  else if (name.endsWith(".js")) bytes = read("src", name);
  else bytes = read(name.endsWith(".woff2") ? "src/fonts" : "src/art", name);
  const { name: stem, ext } = NodePath.parse(name);
  const url = `/assets/${stem}.${hash(bytes).digest("hex").slice(0, 10)}${ext}`;
  NodeFS.writeFileSync(NodePath.join(dist, url), bytes);
  written.set(name, url);
  return url;
}

/** The agents' marks are the app's own, in the ink of the words beside them: the page keeps its
 * one colour for what needs you. */
const icons = NodeFS.readFileSync(NodePath.join(root, "apps/web/src/components/Icons.tsx"), "utf8");
const drawn = (viewBox, paths) =>
  `<svg class="mark" aria-hidden="true" viewBox="${viewBox}">${paths}</svg>`;
function bundled(name) {
  const [, viewBox, path] = icons.match(
    new RegExp(`const ${name}: Icon[^]*?viewBox="([^"]+)"[^]*?\\bd="([^"]+)"`),
  );
  return drawn(viewBox, `<path fill="currentColor" fill-rule="evenodd" d="${path}"/>`);
}
async function packaged(name) {
  const client = await import(NodePath.join(root, `packages/provider-${name}/src/client.ts`));
  const { icon } = Object.values(client).find((value) => value?.icon);
  const paths = icon.paths.map(({ d, fill, fillRule }) => {
    const own = fill && fill.light === fill.dark;
    const ink = own && /^#f+$|^white$/i.test(fill.light) ? "#fff" : "currentColor";
    const soft = fill && !own ? ' opacity=".4"' : "";
    return `<path fill="${ink}"${soft}${fillRule ? ` fill-rule="${fillRule}"` : ""} d="${d}"/>`;
  });
  return drawn(icon.viewBox, paths.join(""));
}
const MARKS = { claude: bundled("ClaudeAI"), codex: bundled("OpenAI") };
for (const name of ["cursor", "opencode", "kiro", "pi", "muse", "fx"])
  MARKS[name] = await packaged(name);

const logo = `<svg viewBox="${MATTER_MARK_VIEW_BOX}" width="19" height="21" aria-hidden="true"><path fill="currentColor" d="${MATTER_MARK_PATH}"/></svg>`;
const install = `<button class="command" type="button"><code>${COMMAND.replace(/\S+$/, (tap) => `<i class="word">${tap.replaceAll("/", "/<wbr>")}</i>`)}</code><span aria-live="polite">Copy</span></button>`;
const send = `<button class="push send" type="button">Send this page to your Mac</button>`;

const fill = (source) =>
  source
    .replaceAll(/\{\{include:([^}]+)\}\}/g, (_, name) => fill(read("src", name).toString()))
    .replaceAll(/\{\{asset:([^}]+)\}\}/g, (_, name) => asset(name))
    .replaceAll(/\{\{set:([\w-]+):([\d,]+)\}\}/g, (_, name, widths) =>
      widths
        .split(",")
        .map((width) => `${asset(`${name}-${width}.avif`)} ${width}w`)
        .join(", "),
    )
    .replaceAll(/\{\{mark:(\w+)\}\}/g, (_, name) => MARKS[name])
    .replaceAll("{{logo}}", logo)
    .replaceAll("{{send}}", send)
    .replaceAll("{{install}}", install)
    .replaceAll("{{repo}}", REPO);

const styles = new Set();
/** Writes a page with its stylesheets inlined. The policy hashes the style element's exact text. */
function page(name, source, ...sheets) {
  const style = sheets
    .map((sheet) => fill(read("src", sheet).toString()))
    .join("")
    .replaceAll(/\/\*[^]*?\*\/|^\s+/gm, "");
  styles.add(`'sha256-${hash(style).digest("base64")}'`);
  const slot = /<style>\s*\{\{style\}\}\s*<\/style>/;
  if (!slot.test(source)) throw new Error(`${name}.html needs {{style}} alone in its <style>`);
  const html = fill(source).replace(slot, () => `<style>${style}</style>`);
  NodeFS.writeFileSync(NodePath.join(dist, `${name}.html`), html);
}

NodeFS.rmSync(dist, { recursive: true, force: true });
NodeFS.mkdirSync(NodePath.join(dist, "assets"), { recursive: true });
NodeFS.cpSync(NodePath.join(here, "public"), dist, { recursive: true });

page("index", read("src/index.html").toString(), "base.css", "front.css");
page("404", read("src/404.html").toString(), "base.css", "text.css");
// Where Clerk sends someone who made an account in the browser.
page("signed-in", read("src/signed-in.html").toString(), "base.css", "text.css", "signed-in.css");
const { parse } = await import(installed("marked@*/node_modules/marked/lib/marked.esm.js"));
for (const [name, title, about] of [
  [
    "privacy",
    "Privacy",
    "What Matter Connect and share.matter.pm store about you, and for how long.",
  ],
  ["terms", "Terms", "The terms for Matter Connect and for pages shared on share.matter.pm."],
])
  page(
    name,
    read("src/text.html")
      .toString()
      .replaceAll("{{name}}", name)
      .replaceAll("{{title}}", title)
      .replaceAll("{{about}}", about)
      .replace("{{text}}", () => parse(read(`legal/${name}.md`).toString())),
    "base.css",
    "text.css",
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
    ".avif": "image/avif",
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
