import type { AppSymbolName } from "../../../components/ui/AppSymbol";

export type MatterKitTone = "neutral" | "info" | "success" | "warning" | "danger";

// Class names stay literal so the uniwind scanner generates them. The tiles reuse each tone's own
// tint (the Questions and Plan cards' blue and green tiles) or its glyph colour at 15%, as desktop's
// `--mla-tone-tint` does.
export const MATTER_KIT_TONES = {
  neutral: { glyph: "accent-icon-muted", tile: "bg-icon-muted/15", dot: "bg-icon-muted" },
  info: {
    glyph: "accent-adaptive-blue-600-400",
    tile: "bg-adaptive-blue-500-a20-blue-400-a15",
    // Pills say `info` in `text-update-foreground`; the dot takes the words' colour.
    dot: "bg-update-foreground",
  },
  success: {
    glyph: "accent-adaptive-emerald-600-400",
    tile: "bg-adaptive-emerald-500-a12-a16",
    dot: "bg-adaptive-emerald-600-400",
  },
  warning: {
    glyph: "accent-warning-foreground",
    tile: "bg-warning-foreground/15",
    dot: "bg-warning-foreground",
  },
  danger: {
    glyph: "accent-danger-foreground",
    tile: "bg-danger-foreground/15",
    dot: "bg-danger-foreground",
  },
} as const satisfies Record<MatterKitTone, { glyph: string; tile: string; dot: string }>;

// iOS's tertiary system fill: a neutral pill on a grouped page still reads as a capsule. Themes
// don't carry it, so it is picked by appearance.
export const MATTER_NEUTRAL_PILL_FILL = {
  light: "rgba(118,118,128,0.12)",
  dark: "rgba(118,118,128,0.24)",
} as const;

export const MATTER_NOTICE_SYMBOL = {
  neutral: "info.circle",
  info: "info.circle",
  success: "checkmark.circle",
  warning: "exclamationmark.triangle",
  danger: "exclamationmark.circle",
} as const satisfies Record<MatterKitTone, AppSymbolName>;

// Status pills keep upstream's `StatusTone` (a pill and a text class); the dot takes the words'
// tone, as desktop's `.mk-pill[data-dot]` does (success's dot is a step brighter than its words).
const STATUS_TONE_BY_TEXT_CLASS: Readonly<Record<string, MatterKitTone>> = {
  "text-adaptive-emerald-700-300": "success",
  "text-adaptive-emerald-600-400": "success",
  "text-update-foreground": "info",
  "text-warning-foreground": "warning",
  "text-danger-foreground": "danger",
};

export function matterStatusPillTone(textClassName: string): MatterKitTone {
  for (const token of textClassName.split(/\s+/)) {
    const tone = STATUS_TONE_BY_TEXT_CLASS[token];
    if (tone) return tone;
  }
  return "neutral";
}

export function matterStatusDotClass(textClassName: string): string {
  return MATTER_KIT_TONES[matterStatusPillTone(textClassName)].dot;
}
