import { isProjectFaviconFallbackUrl } from "@t3tools/shared/projectFavicon";
import type { EnvironmentProject } from "@t3tools/client-runtime/state/models";
import type { ProjectIconColor } from "@t3tools/contracts/project";
import { createElement } from "react";

import { deriveProjectIdentity } from "../projectIdentity";
import type { IslandProjectIcon } from "../../../../matter/island/types";

// The notch is always black, so every colour uses its light-on-dark (Tailwind 400) shade.
const ISLAND_PROJECT_ICON_COLORS: Record<ProjectIconColor, string> = {
  gray: "#9ca3af",
  red: "#f87171",
  orange: "#fb923c",
  amber: "#fbbf24",
  yellow: "#facc15",
  lime: "#a3e635",
  green: "#4ade80",
  emerald: "#34d399",
  teal: "#2dd4bf",
  cyan: "#22d3ee",
  sky: "#38bdf8",
  blue: "#60a5fa",
  indigo: "#818cf8",
  violet: "#a78bfa",
  purple: "#c084fc",
  fuchsia: "#e879f9",
  pink: "#f472b6",
  rose: "#fb7185",
};

export function islandProjectIconColor(color: ProjectIconColor): string {
  return ISLAND_PROJECT_ICON_COLORS[color];
}

const SVG_ELEMENTS = new Set([
  "svg",
  "g",
  "path",
  "circle",
  "rect",
  "line",
  "polyline",
  "polygon",
  "ellipse",
]);
const SVG_ATTRIBUTES = new Set([
  "xmlns",
  "width",
  "height",
  "viewBox",
  "fill",
  "stroke",
  "stroke-width",
  "stroke-linecap",
  "stroke-linejoin",
  "d",
  "cx",
  "cy",
  "r",
  "rx",
  "ry",
  "x",
  "y",
  "x1",
  "y1",
  "x2",
  "y2",
  "points",
]);
const SAFE_ATTRIBUTE_VALUE = /^[\w\s.,#%-]*$/;
const XMLNS_SVG = "http://www.w3.org/2000/svg";

/** Rebuilds SVG markup from allowed shape elements and their geometry and stroke attributes. */
export function sanitizeIslandSvgMarkup(markup: string): string | null {
  const out: string[] = [];
  let depth = 0;
  for (const match of markup.matchAll(/<(\/?)([a-zA-Z][\w-]*)([^>]*?)(\/?)>/g)) {
    const [, closing, rawName = "", rawAttributes = "", selfClosing] = match;
    const name = rawName.toLowerCase();
    if (!SVG_ELEMENTS.has(name)) continue;
    if (closing) {
      out.push(`</${name}>`);
      depth -= 1;
      continue;
    }
    const attributes: string[] = [];
    for (const attribute of rawAttributes.matchAll(/([a-zA-Z][\w:-]*)\s*=\s*"([^"]*)"/g)) {
      const [, attributeName = "", value = ""] = attribute;
      if (attributeName === "xmlns" ? value !== XMLNS_SVG : !SVG_ATTRIBUTES.has(attributeName)) {
        continue;
      }
      if (attributeName !== "xmlns" && !SAFE_ATTRIBUTE_VALUE.test(value)) continue;
      attributes.push(` ${attributeName}="${value}"`);
    }
    out.push(`<${name}${attributes.join("")}${selfClosing ? "/" : ""}>`);
    if (!selfClosing) depth += 1;
  }
  if (depth !== 0 || !out[0]?.startsWith("<svg")) return null;
  return out.join("");
}

function isIslandFaviconSource(src: string | null): src is string {
  return (
    src !== null &&
    (src.startsWith("data:image/") || /^https?:\/\//i.test(src)) &&
    !isProjectFaviconFallbackUrl(src)
  );
}

function monogramIcon(title: string): IslandProjectIcon {
  const identity = deriveProjectIdentity(title);
  return {
    kind: "monogram",
    text: identity.monogram,
    color: islandProjectIconColor(identity.color),
  };
}

/** Mirrors `ProjectFavicon`: the chosen icon, else the project's favicon, else its monogram. */
export function resolveIslandProjectIcon(
  project: Pick<EnvironmentProject, "title" | "projectIcon">,
  input: {
    /** The project's automatic favicon URL. */
    readonly faviconUrl: string | null;
    /** Sanitized markup of a lucide override; undefined until it has loaded. */
    readonly lucideMarkup: string | null | undefined;
  },
): IslandProjectIcon {
  const icon = project.projectIcon;
  switch (icon?.kind) {
    case "monogram":
      return { kind: "monogram", text: icon.text, color: islandProjectIconColor(icon.color) };
    case "emoji":
      return { kind: "emoji", emoji: icon.emoji };
    case "lucide":
      return input.lucideMarkup
        ? { kind: "svg", markup: input.lucideMarkup, color: islandProjectIconColor(icon.color) }
        : monogramIcon(project.title);
  }
  return isIslandFaviconSource(input.faviconUrl)
    ? { kind: "image", src: input.faviconUrl }
    : monogramIcon(project.title);
}

const lucideMarkupCache = new Map<string, string | null>();
const lucideMarkupLoads = new Map<string, Promise<void>>();

/** A lucide override's sanitized SVG; undefined until `loadIslandLucideMarkup` has finished. */
export function peekIslandLucideMarkup(name: string): string | null | undefined {
  return lucideMarkupCache.get(name);
}

/** Renders a lucide icon once per name; the icon set loads as one lazy chunk, like `ProjectFavicon`. */
export function loadIslandLucideMarkup(name: string): Promise<void> {
  const existing = lucideMarkupLoads.get(name);
  if (existing) return existing;
  const load = Promise.all([import("../lib/lucideIconByName"), import("react-dom/server")])
    .then(([{ lucideIconByName }, { renderToStaticMarkup }]) => {
      const icon = lucideIconByName(name);
      lucideMarkupCache.set(
        name,
        icon ? sanitizeIslandSvgMarkup(renderToStaticMarkup(createElement(icon))) : null,
      );
    })
    .catch(() => {
      lucideMarkupCache.set(name, null);
    });
  lucideMarkupLoads.set(name, load);
  return load;
}
