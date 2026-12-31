// A paste copied in Figma: decoded to canvas HTML, placed as new frames (a copied frame) or as
// layers (anything else, or into a selection), then the fonts it names are added to the work
// and one toast lists what could not come over.

import type { CanvasWork } from "@t3tools/contracts/matterDesign/canvasLibrary";
import {
  DESIGN_CANVAS_MAX_SOURCE_BYTES,
  DESIGN_FRAME_MAX_HEIGHT,
  DESIGN_FRAME_MAX_WIDTH,
  DESIGN_FRAME_MIN_SIZE,
  type DesignFrame,
  type DesignLayerEdit,
} from "@t3tools/contracts/matterDesign/designCanvas";
import { declaredFontFamilies } from "@t3tools/shared/matterDesign/designCanvasFonts";
import { designFontFamily } from "@t3tools/shared/matterDesign/designCanvasLayers";
import { msg, plural, part } from "gt-react";
import { mSource as m } from "gt-react";
import { randomUUID } from "~/lib/utils";
import { runCanvasWrite, type CanvasCache } from "../canvasWorkCache";
import { readFigmaClipboard } from "../lib/figmaClipboard";
import { figmaToPaste, type FigmaNoteKind, type FigmaPaste } from "../lib/figmaToHtml";
import { toastManager } from "../../ui/toast";
import type { CanvasCommands } from "./canvasCommands";
import type { CanvasEditorApi } from "./CanvasEditorContext";
import type { Point } from "./canvasMeasure";

/** Fonts added for one paste at most; the rest keep their fallback. */
const MAX_PASTED_FONTS = 8;

/** Figma's clipboard HTML as canvas HTML; null when it holds no Figma data, "unreadable" if broken. */
export function readFigmaPaste(html: string): FigmaPaste | "unreadable" | null {
  try {
    const clipboard = readFigmaClipboard(html);
    return clipboard ? figmaToPaste(clipboard.message) : null;
  } catch {
    return "unreadable";
  }
}

const clampSize = (value: number, max: number) =>
  Math.min(max, Math.max(DESIGN_FRAME_MIN_SIZE, Math.round(value)));

/** Child HTML in as few inserts as fit the size limit of one. */
function insertBatches(html: readonly string[]): DesignLayerEdit[] {
  const batches: string[] = [];
  for (const piece of html) {
    const last = batches.at(-1);
    if (last !== undefined && last.length + piece.length <= DESIGN_CANVAS_MAX_SOURCE_BYTES)
      batches[batches.length - 1] = last + piece;
    else batches.push(piece);
  }
  return batches.map((batch) => ({ type: "insert_html", parentId: null, html: batch }));
}

/** Copied frames as new frames around `center`, keeping their layout; one undo step. */
async function pasteFrames(editor: CanvasEditorApi, paste: FigmaPaste, center: Point) {
  const left = Math.round(center.x - paste.width / 2);
  const top = Math.round(center.y - paste.height / 2);
  const placed = paste.roots.flatMap(({ name, box, frame }) => {
    if (!frame) return [];
    const shell: DesignFrame = {
      id: `frame_${randomUUID().replaceAll("-", "")}`,
      title: name.trim().slice(0, 120) || m(msg("Figma frame")),
      x: left + Math.round(box.x),
      y: top + Math.round(box.y),
      width: clampSize(box.width, DESIGN_FRAME_MAX_WIDTH),
      height: clampSize(box.height, DESIGN_FRAME_MAX_HEIGHT),
      revision: 1,
      style: "",
      layers: { roots: [], nodes: [] },
    };
    return [{ shell, frame }];
  });
  await editor.batch(async () => {
    const shells = placed.map(({ shell }) => shell);
    if (!(await editor.run({ kind: "restore", frames: shells, removeFrameIds: [] }))) return;
    for (const { shell, frame } of placed) {
      // A frame without fills is see-through in Figma; canvas frames start white.
      const styles = { background: "transparent", ...frame.style };
      const operations: DesignLayerEdit[] = [
        { type: "set_frame_styles", styles },
        ...insertBatches(frame.children),
      ];
      await editor.run({ kind: "edit", frameId: shell.id, operations });
    }
    editor.select(shells.map(({ id }) => ({ kind: "frame", frameId: id })));
  });
}

const NOTES: Record<FigmaNoteKind, (count: number) => string> = {
  image: (count) =>
    m(
      msg`${plural(
        { count },
        {
          one: "An image fill became a gray placeholder",
          other: part`${{ count }} image fills became gray placeholders`,
        },
      )}: Figma does not copy image files`,
    ),
  vector: (count) =>
    m(
      msg`${plural(
        { count },
        {
          one: "A vector without path data became a placeholder",
          other: part`${{ count }} vectors without path data became placeholders`,
        },
      )}`,
    ),
  mask: () => m(msg("Masks were left out; the layers they clipped show in full")),
  gradient: () => m(msg("Some gradients were approximated")),
  "text-paint": () => m(msg("Gradient or image text fills became solid colors")),
  instance: () => m(msg("Some component instances came without their main component's layers")),
  unsupported: (count) =>
    m(
      msg`${plural(
        { count },
        {
          one: "A FigJam or widget layer was skipped",
          other: part`${{ count }} FigJam or widget layers were skipped`,
        },
      )}`,
    ),
  "too-many": () => m(msg("The copy had too many layers; the rest were left out")),
};

/** Adds the Google Fonts families named in `families` the work lacks; returns the ones left out. */
export async function addCanvasFonts(
  cache: CanvasCache,
  work: Pick<CanvasWork, "id" | "assets">,
  families: readonly string[],
): Promise<string[]> {
  const installed = new Set(
    (work.assets ?? []).map((asset) => designFontFamily(asset).toLowerCase()),
  );
  const wanted = declaredFontFamilies(
    families.map((family) => `font-family:'${family.replaceAll("'", "")}'`),
  ).filter((family) => !installed.has(family.toLowerCase()));
  if (wanted.length === 0) return [];
  const catalog = await cache.api.fontCatalog({}).catch(() => null);
  const listed = new Map(
    (catalog?.available ? catalog.families : []).map((entry) => [
      entry.family.toLowerCase(),
      entry.family,
    ]),
  );
  const missing: string[] = [];
  let added = 0;
  for (const family of wanted) {
    const name = listed.get(family.toLowerCase());
    if (!name || added >= MAX_PASTED_FONTS) {
      missing.push(family);
      continue;
    }
    try {
      await runCanvasWrite(cache, work.id, () =>
        cache.api.addFont({ workId: work.id, family: name }),
      );
      added++;
    } catch {
      missing.push(family);
    }
  }
  return missing;
}

/**
 * Pastes Figma's copy. With nothing selected, copied frames become frames and other layers a
 * frame of their size; into a selection it goes through `pasteHtml` like pasted HTML. Then its
 * fonts are added and one toast lists what did not come over.
 */
export async function pasteFigma(
  editor: CanvasEditorApi,
  commands: CanvasCommands,
  paste: FigmaPaste | "unreadable",
  center: Point,
  pasteHtml: (html: string) => Promise<void>,
): Promise<void> {
  if (paste === "unreadable" || paste.roots.length === 0) {
    toastManager.add({
      type: "error",
      title:
        paste === "unreadable"
          ? m(msg("Could not read this copy from Figma"))
          : m(msg("Nothing in this copy from Figma can go on the canvas")),
    });
    return;
  }
  if (editor.selection.length > 0) await pasteHtml(paste.html);
  else if (paste.roots.every((root) => root.frame)) await pasteFrames(editor, paste, center);
  else
    await commands.createFrame(
      {
        x: center.x - paste.width / 2,
        y: center.y - paste.height / 2,
        width: paste.width,
        height: paste.height,
      },
      paste.html,
    );
  const missingFonts = await commands.addFonts(paste.fonts);
  const lines = (Object.entries(paste.notes) as [FigmaNoteKind, number][]).map(([kind, count]) =>
    NOTES[kind](count),
  );
  if (missingFonts.length)
    lines.push(
      m(msg`Text in these fonts uses a fallback: ${{ families: missingFonts.join(", ") }}`),
    );
  if (lines.length)
    toastManager.add({
      type: "warning",
      title: m(msg("Pasted from Figma with changes")),
      description: lines.join("\n"),
    });
}
