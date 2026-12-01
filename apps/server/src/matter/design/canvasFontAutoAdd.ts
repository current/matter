import type { CanvasWork, DesignFrame } from "@t3tools/contracts";
import { declaredStyles, designFontFamily } from "@t3tools/shared/matterDesign/designCanvasLayers";
import type { makeCanvasFontService } from "./canvasFonts.ts";
import type { makeCanvasLibraryStore } from "./canvasLibraryStore.ts";

/** Families added per write; a stack of new families arrives over a few writes at most. */
const MAX_FAMILIES_PER_WRITE = 4;
const GENERIC_FAMILIES = new Set(
  [
    "serif",
    "sans-serif",
    "monospace",
    "cursive",
    "fantasy",
    "system-ui",
    "ui-serif",
    "ui-sans-serif",
    "ui-monospace",
    "ui-rounded",
    "emoji",
    "math",
    "fangsong",
    "inherit",
    "initial",
    "unset",
    "revert",
    "-apple-system",
    "blinkmacsystemfont",
  ].map((name) => name.toLowerCase()),
);
/** Families every Mac or Windows machine has: never looked up, never reported. */
const SYSTEM_FAMILIES = new Set(
  [
    "Arial",
    "Helvetica",
    "Helvetica Neue",
    "Georgia",
    "Times",
    "Times New Roman",
    "Courier",
    "Courier New",
    "Verdana",
    "Tahoma",
    "Trebuchet MS",
    "Menlo",
    "Monaco",
    "Segoe UI",
    "Avenir",
    "Avenir Next",
    "Futura",
    "Gill Sans",
    "Optima",
    "Palatino",
    "Baskerville",
    "Didot",
    "American Typewriter",
    "Lucida Grande",
    "Apple Color Emoji",
  ].map((name) => name.toLowerCase()),
);

/** The first family of a font-family stack, unquoted. */
function firstFamily(stack: string): string | null {
  const match = /^\s*(?:"([^"]+)"|'([^']+)'|([^,]+))/.exec(stack);
  const name = (match?.[1] ?? match?.[2] ?? match?.[3] ?? "").replace(/!important/i, "").trim();
  return name || null;
}

/** The family a `font` shorthand names: everything after its size (and line height). */
function shorthandFamily(value: string): string | null {
  const match = /\d(?:px|pt|em|rem|%)(?:\s*\/\s*[^\s]+)?\s+(.+)$/i.exec(value);
  return match ? firstFamily(match[1]!) : null;
}

/** The first family of every font stack the styles declare, generic and system ones left out. */
export function declaredFontFamilies(styles: Iterable<string>): string[] {
  const found = new Map<string, string>();
  for (const style of styles) {
    const declared = declaredStyles(style);
    for (const name of [
      firstFamily(declared.get("font-family") ?? ""),
      shorthandFamily(declared.get("font") ?? ""),
    ]) {
      const key = name?.toLowerCase();
      if (!name || !key || GENERIC_FAMILIES.has(key) || SYSTEM_FAMILIES.has(key)) continue;
      if (/^canvas-/i.test(name) || /^var\(/i.test(name)) continue;
      if (!found.has(key)) found.set(key, name);
    }
  }
  return [...found.values()];
}

/** Styles of these layers (and the frame's own, when asked), for a write's font check. */
export function frameStyles(
  frame: Pick<DesignFrame, "layers" | "style">,
  layerIds: Iterable<string> | "all",
  withFrame: boolean,
): string[] {
  const wanted = layerIds === "all" ? null : new Set(layerIds);
  const styles = frame.layers.nodes.flatMap((node) =>
    node.type === "element" && (wanted === null || wanted.has(node.id))
      ? [node.attributes.style ?? ""]
      : [],
  );
  return withFrame ? [frame.style ?? "", ...styles] : styles;
}

export type FontAutoAddResult = {
  added: string[];
  /** Families that stay on their fallback, and why. */
  missing: { family: string; reason: string }[];
};

/**
 * Downloads each Google Fonts family the styles use that the work does not have yet (once:
 * the font service caches files on disk), so naming a family in HTML is enough. Offline, or
 * for a family Google Fonts does not have, the text keeps its fallback and the reason is listed.
 */
export async function addDeclaredFonts(input: {
  store: ReturnType<typeof makeCanvasLibraryStore>;
  fonts: ReturnType<typeof makeCanvasFontService>;
  work: CanvasWork;
  styles: Iterable<string>;
  authorize?: (() => Promise<void>) | undefined;
}): Promise<FontAutoAddResult> {
  const installed = new Set(
    (input.work.assets ?? []).map((asset) => designFontFamily(asset).toLowerCase()),
  );
  const wanted = declaredFontFamilies(input.styles).filter(
    (family) => !installed.has(family.toLowerCase()),
  );
  const result: FontAutoAddResult = { added: [], missing: [] };
  if (wanted.length === 0) return result;
  const catalog = await input.fonts.catalog();
  const listed = new Map(
    catalog.families.map((entry) => [entry.family.toLowerCase(), entry.family]),
  );
  for (const family of wanted) {
    const name = listed.get(family.toLowerCase());
    if (!catalog.available)
      result.missing.push({ family, reason: "the Google Fonts catalog is offline" });
    else if (!name)
      result.missing.push({
        family,
        reason: "not a Google Fonts family; import its WOFF2 with design_import_asset",
      });
    else if (result.added.length >= MAX_FAMILIES_PER_WRITE)
      result.missing.push({ family: name, reason: "too many new families in one write" });
    else {
      try {
        await input.store.putAssets(
          input.work.id,
          await input.fonts.download(name),
          input.authorize,
        );
        result.added.push(name);
      } catch (error) {
        result.missing.push({
          family: name,
          reason: error instanceof Error ? error.message : "the download failed",
        });
      }
    }
  }
  return result;
}
