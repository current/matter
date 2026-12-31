import type { ThreadId } from "@t3tools/contracts/baseSchemas";
import type { CanvasHandoffPrompt } from "@t3tools/contracts/matterDesign/canvasHandoff";
import type { CanvasWork } from "@t3tools/contracts/matterDesign/canvasLibrary";
import type { DesignFrame } from "@t3tools/contracts/matterDesign/designCanvas";
import { canvasNodeToReact } from "@t3tools/shared/matterDesign/designCanvasCode";
import {
  designFrameTokenMode,
  designTokenModes,
  designTokensCss,
  designTokensTailwindTheme,
  designTokensUsedBy,
  designWorkTokens,
} from "@t3tools/shared/matterDesign/designCanvasTokens";

/** The reference code and the tokens are capped so the message stays well under provider limits. */
export const HANDOFF_CODE_MAX_CHARS = 40_000;
const HANDOFF_TOKENS_MAX_CHARS = 12_000;

export interface DesignHandoffTarget {
  readonly workId: string;
  readonly pageId: string;
  readonly frameId: string;
  readonly layerId?: string | undefined;
}

/** The longest whole-line prefix within `max` characters, and whether anything was cut. */
function capped(text: string, max: number) {
  if (text.length <= max) return { text, cut: false };
  const end = text.lastIndexOf("\n", max);
  return { text: text.slice(0, end > 0 ? end : max), cut: true };
}

const fence = (language: string, body: string) => `\`\`\`${language}\n${body}\n\`\`\``;

/** The frame and layer a handoff names, checked against the work. */
export function resolveDesignHandoffTarget(work: CanvasWork, target: DesignHandoffTarget) {
  const page = work.pages.find((candidate) => candidate.id === target.pageId);
  if (!page) throw new Error("Canvas page not found.");
  const frame = page.frames.find((candidate) => candidate.id === target.frameId);
  if (!frame) throw new Error("Canvas view not found.");
  if (target.layerId === undefined) return { page, frame, layer: null };
  const layer = frame.layers.nodes.find((node) => node.id === target.layerId);
  if (!layer) throw new Error(`Layer ${target.layerId} was not found in frame ${frame.id}.`);
  if (layer.type !== "element")
    throw new Error(`Layer ${layer.id} is a text layer; hand off the element that holds it.`);
  return { page, frame, layer };
}

const layerName = (layer: Extract<DesignFrame["layers"]["nodes"][number], { type: "element" }>) =>
  layer.attributes["data-name"]?.trim() || `<${layer.tag}>`;

/** The chats linked to a work, most recently used first. */
export const designHandoffLinkedChats = (work: CanvasWork): ThreadId[] =>
  work.chats.toSorted((a, b) => b.usedAt.localeCompare(a.usedAt)).map((chat) => chat.threadId);

/**
 * The "Build in code" message for a coding agent: what to build and how, the design's link,
 * the tokens it reads in every mode (CSS and Tailwind v4) and the design's React export (with
 * its component functions, shader imports and motion CSS) as a reference.
 */
export function buildDesignHandoff(
  work: CanvasWork,
  target: DesignHandoffTarget,
  options: { readonly screenshotAttached: boolean; readonly now: Date },
): CanvasHandoffPrompt {
  const { page, frame, layer } = resolveDesignHandoffTarget(work, target);
  const label = layer ? layerName(layer) : frame.title;
  const modes = designTokenModes(work);
  const mode = designFrameTokenMode(work, page, frame);
  const modeName =
    mode === undefined || mode === modes[0]!.id
      ? undefined
      : (modes.find((item) => item.id === mode)?.name ?? mode);
  // No tokens passed: they go in their own section below rather than a comment in the code.
  const code = canvasNodeToReact({
    frame,
    layerId: layer?.id ?? null,
    flavor: "css",
    title: `${work.title} / ${label}`,
    date: options.now,
    tokenMode: modeName === undefined ? undefined : mode,
    work,
  });
  const tokens = designTokensUsedBy(designWorkTokens(work), [frame.style ?? "", code]);
  const shownCode = capped(code, HANDOFF_CODE_MAX_CHARS);
  const tokenCss = capped(designTokensCss(tokens, modes), HANDOFF_TOKENS_MAX_CHARS);
  const tokenTheme = capped(designTokensTailwindTheme(tokens, modes), HANDOFF_TOKENS_MAX_CHARS);
  const ids = `workId "${work.id}", pageId "${page.id}", frameId "${frame.id}"${layer ? `, layerId "${layer.id}"` : ""}`;

  const sections = [
    `Build this design in code: "${label}"${layer ? ` in frame "${frame.title}"` : ""}, from the Matter Design work "${work.title}".`,
    [
      "How to build it:",
      "- Match the design: layout, spacing, type, colours, radii and every state it shows.",
      "- Build it with this project's own components, styles and design tokens. The code below is a reference export of the canvas for exact values and structure, not code to paste: never copy its inline styles verbatim.",
      "- Where a value below matches a token the project already has, use the project's token; add a design token only when the project has none for it.",
      options.screenshotAttached
        ? "- The attached image is the design as drawn. Before you finish, compare your result against it and fix what differs."
        : `- No image of the design is attached: call design_screenshot (${ids}) to see it, and compare your result against it before you finish.`,
    ].join("\n"),
    [
      "Design link (Matter Design):",
      `- Work: "${work.title}" (${work.id})`,
      `- Page: "${page.title}" (${page.id})`,
      `- Frame: "${frame.title}" (${frame.id}), ${frame.width}×${frame.height}`,
      ...(frame.breakpoints?.length
        ? [
            `- Breakpoints: ${frame.breakpoints.map((breakpoint) => `${breakpoint.name} ${breakpoint.width}px`).join(", ")}; each applies at its width and narrower (the code's @media rules)`,
          ]
        : []),
      ...(layer ? [`- Layer: "${label}" (${layer.id})`] : []),
      ...(modeName === undefined
        ? []
        : [`- Token mode: ${modeName} (the code's root carries data-mode="${mode}")`]),
      `Read the canvas itself with design_read_canvas, design_read_layers, design_read_styles, design_read_code and design_screenshot (${ids}).`,
    ].join("\n"),
    ...(tokens.length === 0
      ? []
      : [
          [
            `Design tokens it reads (${tokens.length}), as plain CSS:`,
            fence("css", tokenCss.text),
            "Or as a Tailwind v4 theme:",
            fence("css", tokenTheme.text),
            ...(tokenCss.cut || tokenTheme.cut
              ? ["The tokens were cut short; read them all with design_get_tokens."]
              : []),
          ].join("\n"),
        ]),
    [
      "Reference code (React, inline styles):",
      fence("tsx", shownCode.text),
      ...(shownCode.cut
        ? [
            `The export was cut at ${shownCode.text.length} of ${code.length} characters; read the rest with design_read_code (${ids}).`,
          ]
        : []),
    ].join("\n"),
  ];
  return {
    title: `Build ${label}`.slice(0, 120),
    text: sections.join("\n\n"),
    projectId: work.projectId,
    linkedChats: designHandoffLinkedChats(work),
  };
}
