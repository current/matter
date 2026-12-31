import { designBreakpointWidthOfAttribute } from "@t3tools/shared/matterDesign/designCanvasBreakpoints";
import type { CanvasWork } from "@t3tools/contracts/matterDesign/canvasLibrary";
import type { DesignFrame } from "@t3tools/contracts/matterDesign/designCanvas";
import { declaredFontFamilies } from "@t3tools/shared/matterDesign/designCanvasFonts";
import { designFontFamily } from "@t3tools/shared/matterDesign/designCanvasLayers";
import type { makeCanvasFontService } from "./canvasFonts.ts";
import type { makeCanvasLibraryStore } from "./canvasLibraryStore.ts";

/** Families added per write; a stack of new families arrives over a few writes at most. */
const MAX_FAMILIES_PER_WRITE = 4;

/** Styles of these layers (and the frame's own, when asked), for a write's font check. */
export function frameStyles(
  frame: Pick<DesignFrame, "layers" | "style" | "breakpoints">,
  layerIds: Iterable<string> | "all",
  withFrame: boolean,
): string[] {
  const wanted = layerIds === "all" ? null : new Set(layerIds);
  // Breakpoint overrides name fonts too.
  const styles = frame.layers.nodes.flatMap((node) =>
    node.type === "element" && (wanted === null || wanted.has(node.id))
      ? Object.entries(node.attributes).flatMap(([name, value]) =>
          name === "style" || designBreakpointWidthOfAttribute(name) !== null ? [value] : [],
        )
      : [],
  );
  return withFrame
    ? [
        frame.style ?? "",
        ...(frame.breakpoints ?? []).flatMap((breakpoint) => breakpoint.style ?? []),
        ...styles,
      ]
    : styles;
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
