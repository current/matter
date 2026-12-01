import {
  DESIGN_SVG_TAGS,
  designSvgAttributeProblem,
} from "@t3tools/shared/matterDesign/designCanvasSvg";

// Bundled icon sets for design_icons: nothing is fetched, each set loads on its first search.

interface IconifyIcon {
  readonly body: string;
  readonly width?: number;
  readonly height?: number;
}
interface IconifyAlias {
  readonly parent: string;
  readonly hFlip?: boolean;
  readonly vFlip?: boolean;
  readonly rotate?: number;
}
export interface IconifySet {
  readonly icons: Readonly<Record<string, IconifyIcon>>;
  readonly aliases?: Readonly<Record<string, IconifyAlias>>;
  readonly width?: number;
  readonly height?: number;
}

type DesignIconSetName = "tabler" | "phosphor" | "brands";
export type DesignIconSets = Readonly<Record<DesignIconSetName, IconifySet>>;
export type DesignIconStyle = "outline" | "filled" | "duotone";

const load = (module: Promise<{ readonly default: unknown }>) =>
  module.then((loaded) => loaded.default as IconifySet);

let loading: Promise<DesignIconSets> | undefined;
/** Loads the three sets once; a failed load is retried on the next search. */
export const loadDesignIconSets = (): Promise<DesignIconSets> => {
  loading ??= Promise.all([
    load(import("@iconify-json/tabler/icons.json", { with: { type: "json" } })),
    load(import("@iconify-json/ph/icons.json", { with: { type: "json" } })),
    load(import("@iconify-json/simple-icons/icons.json", { with: { type: "json" } })),
  ]).then(
    ([tabler, phosphor, brands]) => ({ tabler, phosphor, brands }),
    (error: unknown) => {
      loading = undefined;
      throw error;
    },
  );
  return loading;
};

const PHOSPHOR_WEIGHTS = ["-bold", "-duotone", "-fill", "-light", "-thin"] as const;

/** The base name an icon matches under `style`, or undefined when it is another style. */
const styledName = (
  set: DesignIconSetName,
  name: string,
  style: DesignIconStyle,
): string | undefined => {
  if (set === "tabler") {
    if (style === "duotone") return undefined;
    const filled = name.endsWith("-filled");
    if (filled !== (style === "filled")) return undefined;
    return filled ? name.slice(0, -"-filled".length) : name;
  }
  const weight = PHOSPHOR_WEIGHTS.find((suffix) => name.endsWith(suffix));
  const wanted = style === "outline" ? undefined : style === "filled" ? "-fill" : "-duotone";
  if (weight !== wanted) return undefined;
  return weight === undefined ? name : name.slice(0, -weight.length);
};

const TAG = /<\s*([a-zA-Z][\w-]*)([^>]*?)\/?\s*>/g;
const ATTRIBUTE = /([^\s=/]+)\s*=\s*"([^"]*)"/g;

/** True when the canvas keeps every element and attribute of the body as written. */
const pastesCleanly = (body: string) => {
  for (const [, tag = "", attributes = ""] of body.matchAll(TAG)) {
    if (!DESIGN_SVG_TAGS.has(tag)) return false;
    for (const [, name = "", value = ""] of attributes.matchAll(ATTRIBUTE))
      if (designSvgAttributeProblem(tag, name, value) !== null) return false;
  }
  return true;
};

/** The icon's own body and box; aliases that flip or rotate are left out. */
const iconOf = (set: IconifySet, name: string) => {
  const alias = set.icons[name] === undefined ? set.aliases?.[name] : undefined;
  if (alias !== undefined && (alias.hFlip || alias.vFlip || alias.rotate)) return undefined;
  const icon = set.icons[alias?.parent ?? name];
  if (icon === undefined || !pastesCleanly(icon.body)) return undefined;
  return {
    body: icon.body,
    width: icon.width ?? set.width ?? 16,
    height: icon.height ?? set.height ?? 16,
  };
};

const svgOf = (icon: { body: string; width: number; height: number }, size: number) => {
  const height = Math.round((size * icon.height) / icon.width);
  return `<svg viewBox="0 0 ${icon.width} ${icon.height}" width="${size}" height="${height}" style="flex-shrink:0">${icon.body}</svg>`;
};

const words = (query: string) =>
  query
    .toLowerCase()
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .split(/[^a-z0-9]+/)
    .filter((word) => word !== "");

/** How well an icon name's words answer the query's words; 0 is no match. */
const nameScore = (queryWords: ReadonlyArray<string>, name: string) => {
  const tokens = name.split("-");
  const extra = Math.max(0, tokens.length - queryWords.length);
  if (tokens.join(" ") === queryWords.join(" ")) return 100;
  if (queryWords.every((word) => tokens.includes(word))) return 80 - extra * 4;
  if (queryWords.every((word) => tokens.some((token) => token.startsWith(word))))
    return 55 - extra * 4;
  if (queryWords.every((word) => name.includes(word))) return 30 - extra * 4;
  return 0;
};

/** Simple Icons' slug rule: "American Express" → americanexpress, "Dot.com" → dotdotcom. */
const brandSlug = (query: string) =>
  query
    .toLowerCase()
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replaceAll("+", "plus")
    .replaceAll(".", "dot")
    .replaceAll("&", "and")
    .replace(/[^a-z0-9]/g, "");

// Words a brand query often carries that its mark's slug does not.
const BRAND_NOISE =
  /\b(?:the|inc|llc|ltd|corp|co|company|group|logo|mark|icon|brand|app|bank|card|n\.?a)\b\.?/gi;

export interface DesignIconsInput {
  readonly queries: ReadonlyArray<string>;
  readonly kind?: "icon" | "brand" | undefined;
  readonly style?: DesignIconStyle | undefined;
  readonly set?: "tabler" | "phosphor" | undefined;
  readonly size?: number | undefined;
  readonly limit?: number | undefined;
}

/** Most SVGs one call returns, whatever the queries and limit ask for. */
export const DESIGN_ICONS_MAX_RESULTS = 24;

/** Paste-ready inline SVGs for each query, as text. */
export const searchDesignIcons = (sets: DesignIconSets, input: DesignIconsInput): string => {
  const kind = input.kind ?? "icon";
  const size = input.size ?? (kind === "brand" ? 24 : 20);
  const limit = input.limit ?? 3;
  let budget = DESIGN_ICONS_MAX_RESULTS;
  const sections: Array<string> = [];
  const missing: Array<string> = [];

  for (const query of input.queries) {
    const lines: Array<string> = [];
    if (kind === "brand") {
      const full = brandSlug(query);
      const core = brandSlug(query.replace(BRAND_NOISE, " "));
      const exact = [...new Set([full, core])].filter(
        (slug) => slug !== "" && iconOf(sets.brands, slug) !== undefined,
      );
      // Only names that extend the query (google → googlepay), never shorter ones inside it.
      const family =
        core.length < 3
          ? []
          : Object.keys(sets.brands.icons)
              .filter((slug) => slug !== core && slug.startsWith(core))
              .toSorted((a, b) => a.length - b.length);
      for (const slug of [...exact, ...family].slice(0, Math.min(limit, budget))) {
        const icon = iconOf(sets.brands, slug);
        if (icon !== undefined) lines.push(`brands:${slug} ${svgOf(icon, size)}`);
      }
      if (exact.length === 0) missing.push(query);
    } else {
      const style = input.style ?? "outline";
      const queryWords = words(query);
      const ranked: Array<{ name: string; score: number }> = [];
      // One set per call keeps a design's icons consistent: Tabler's outlines, Phosphor's solids.
      const set = input.set ?? (style === "outline" ? "tabler" : "phosphor");
      const source = sets[set];
      for (const name of [...Object.keys(source.icons), ...Object.keys(source.aliases ?? {})]) {
        const base = styledName(set, name, style);
        if (base === undefined) continue;
        const score = queryWords.length === 0 ? 0 : nameScore(queryWords, base);
        if (score > 0) ranked.push({ name, score });
      }
      ranked.sort((a, b) => b.score - a.score || a.name.length - b.name.length);
      for (const { name } of ranked) {
        if (lines.length >= Math.min(limit, budget)) break;
        const icon = iconOf(source, name);
        if (icon !== undefined) lines.push(`${set}:${name} ${svgOf(icon, size)}`);
      }
    }
    budget -= lines.length;
    sections.push(
      `"${query}":${lines.length === 0 ? " no match." : ""}${lines.map((line) => `\n${line}`).join("")}`,
    );
  }

  const notes =
    kind === "brand"
      ? [
          "Brand marks are one colour (fill currentColor): set color on the svg to the brand's own colour when you know it, else your ink. Use a mark only for the real company it belongs to.",
          ...(missing.length === 0
            ? []
            : [
                `No mark for ${missing.map((query) => `"${query}"`).join(", ")}. If it is a real brand, try its short name (Chase, not JPMorgan Chase Bank); if it is fictional or not covered, design its mark (a simple shape or wordmark in its own colour) instead of initials in a tile.`,
              ]),
        ]
      : [
          "Keep one set and one style across a design. Each svg paints with currentColor: set color on it or its parent. Try other names for a miss (gear for settings, trash for delete).",
        ];
  return [...sections, "", ...notes].join("\n");
};
