// The `window` front page's parts for build.mjs: the lifted pieces, their styles and the marks.

import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

const here = import.meta.dirname;
const root = NodePath.join(here, "../../../..");
const { pieces, css } = JSON.parse(NodeFS.readFileSync(NodePath.join(here, "lifted.json"), "utf8"));

const marks = NodePath.join(root, "apps/marketing/public/harnesses");
const svg = (file) =>
  NodeFS.readFileSync(NodePath.join(marks, file), "utf8")
    .replace(/<\?xml[^>]*>|<!--[^]*?-->/g, "")
    .replaceAll(/fill=["']#(?:fff|F5F5F5|EDECEC)["']/gi, 'fill="currentColor"')
    .replace("<svg ", '<svg aria-hidden="true" ');
/** A provider package's own icon, as ProviderPackageIcon draws it. */
const packaged = async (name) => {
  const source = await import(NodePath.join(root, `packages/provider-${name}/src/client.ts`));
  const find = (value, depth = 0) => {
    if (!value || typeof value !== "object" || depth > 3) return undefined;
    if (value.viewBox && value.paths) return value;
    return Object.values(value)
      .map((entry) => find(entry, depth + 1))
      .find(Boolean);
  };
  const { viewBox, fill, paths } = find({ ...source });
  const ink = (colour) => (colour.light === colour.dark ? colour.light : "currentColor");
  const id = (index) => `mark-${name}-${index}`;
  const blends = paths.flatMap(({ gradient }, index) =>
    gradient
      ? `<linearGradient id="${id(index)}" x1="${gradient.x1}" y1="${gradient.y1}" x2="${gradient.x2}" y2="${gradient.y2}" gradientUnits="userSpaceOnUse">${gradient.stops.map((stop) => `<stop offset="${stop.offset}" stop-color="${stop.color}"/>`).join("")}</linearGradient>`
      : [],
  );
  const drawn = paths.map((path, index) => {
    const own = path.gradient ? `url(#${id(index)})` : path.fill ? ink(path.fill) : ink(fill);
    const soft = path.fill && path.fill.light !== path.fill.dark ? ' opacity=".4"' : "";
    return `<path fill="${own}"${soft}${path.fillRule ? ` fill-rule="${path.fillRule}"` : ""} d="${path.d}"/>`;
  });
  return `<svg aria-hidden="true" viewBox="${viewBox}">${blends.length ? `<defs>${blends.join("")}</defs>` : ""}${drawn.join("")}</svg>`;
};
const AGENTS = [
  ["Claude Code", svg("claude-ai-icon.svg")],
  ["Codex", svg("openai_dark.svg")],
  ["Cursor", svg("grok-build-light.svg")],
  ["OpenCode", await packaged("opencode")],
  ["Grok Build", svg("grok-dark.svg")],
  [
    "Antigravity",
    `<img alt="" src="data:image/webp;base64,${NodeFS.readFileSync(NodePath.join(marks, "antigravity.webp")).toString("base64")}" />`,
  ],
  ["Kiro", await packaged("kiro")],
  ["Pi", await packaged("pi")],
  ["Muse Code", await packaged("muse")],
  ["fx", await packaged("fx")],
];

/** Every `data:` picture becomes a file, since the site's policy allows no inline ones. */
const outside = (text, asset) =>
  text.replaceAll(
    /data:image\/(svg\+xml|webp|png)(;base64)?,([^"]+)/g,
    (whole, type, base, data) => {
      const bytes = base ? Buffer.from(data, "base64") : Buffer.from(decodeURIComponent(data));
      const name = NodeCrypto.createHash("sha256").update(bytes).digest("hex").slice(0, 8);
      return asset(`${name}.${type === "svg+xml" ? "svg" : type}`, bytes);
    },
  );

/** `asset(name, bytes)` stores a file and returns its address. */
export function windowPage(asset, { repo }) {
  const grain = css.match(/url\("data:image\/svg\+xml,[^"]+"\)/)?.[0] ?? "none";
  const lifted = outside(css, asset);
  const page = NodeFS.readFileSync(NodePath.join(here, "index.html"), "utf8")
    .replaceAll(/\{\{lift:([\w-]+)\}\}/g, (_, name) => pieces[name])
    .replace(
      "{{agents}}",
      `${AGENTS.map(([name, mark]) => `<li>${mark}${name}</li>`).join("")}<li><a href="${repo}/blob/main/docs/user/providers-acp.md">and any ACP agent</a></li>`,
    )
    .replace(
      "{{states}}",
      Object.entries(pieces)
        .filter(([name]) => !["meters", "usage"].includes(name))
        .map(([name, html]) => `<template id="state-${name}">${html}</template>`)
        .join("\n"),
    );
  const style = NodeFS.readFileSync(NodePath.join(here, "window.css"), "utf8").replaceAll(
    'url("{{grain}}")',
    grain,
  );
  return {
    html: outside(page, asset),
    style: outside(style, asset),
    lifted,
    script: NodeFS.readFileSync(NodePath.join(here, "window.js"), "utf8"),
    mono: NodeFS.readFileSync(NodePath.join(here, "fonts/geist-mono.woff2")),
  };
}
