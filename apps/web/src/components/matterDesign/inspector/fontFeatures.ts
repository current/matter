const numbered = (prefix: string) =>
  Array.from({ length: 20 }, (_, index) => `${prefix}${String(index + 1).padStart(2, "0")}`);

const NAMED_FEATURES = [
  "kern",
  "liga",
  "dlig",
  "tnum",
  "onum",
  "lnum",
  "smcp",
  "c2sc",
  "frac",
  "zero",
  "case",
] as const;
const STYLISTIC_SETS = numbered("ss");
const CHARACTER_VARIANTS = numbered("cv");
/** Shown when the font file can't be read: what most text faces have. */
const COMMON_FEATURES: ReadonlySet<string> = new Set([...NAMED_FEATURES, "ss01"]);
/** Browsers apply these unless a setting turns them off. */
const DEFAULT_ON: ReadonlySet<string> = new Set(["kern", "liga"]);

/** The panel's features this font has, in panel order; the common ones when unknown. */
export function availableFeatures(features: ReadonlySet<string> | null): {
  named: string[];
  sets: string[];
  variants: string[];
} {
  const has = (tag: string) => (features ?? COMMON_FEATURES).has(tag);
  return {
    named: NAMED_FEATURES.filter(has),
    sets: STYLISTIC_SETS.filter(has),
    variants: CHARACTER_VARIANTS.filter(has),
  };
}

const SETTING = /^\s*(["'])([\x20-\x7e]{4})\1\s*(on|off|\d+)?\s*$/i;

/** `"liga" 0, "tnum"` as tag → value (1 when omitted); `normal` or an unreadable item is skipped. */
export function parseFeatureSettings(value: string): Map<string, number> {
  const settings = new Map<string, number>();
  for (const item of value.split(",")) {
    const match = SETTING.exec(item);
    if (!match) continue;
    const raw = match[3]?.toLowerCase();
    settings.set(
      match[2]!,
      raw === undefined || raw === "on" ? 1 : raw === "off" ? 0 : Number(raw),
    );
  }
  return settings;
}

export const featureOn = (settings: ReadonlyMap<string, number>, tag: string) => {
  const value = settings.get(tag);
  return value === undefined ? DEFAULT_ON.has(tag) : value > 0;
};

/** The settings with one feature switched; a feature back at its default is left out. */
export function withFeature(
  settings: ReadonlyMap<string, number>,
  tag: string,
  on: boolean,
): Map<string, number> {
  const next = new Map(settings);
  if (on === DEFAULT_ON.has(tag)) next.delete(tag);
  else next.set(tag, on ? 1 : 0);
  return next;
}

/** `font-feature-settings` for the settings; null (remove the declaration) when empty. */
export function formatFeatureSettings(settings: ReadonlyMap<string, number>): string | null {
  if (settings.size === 0) return null;
  return [...settings]
    .map(([tag, value]) => (value === 1 ? `"${tag}"` : `"${tag}" ${value}`))
    .join(", ");
}

const AXIS_SETTING = /^\s*(["'])([\x20-\x7e]{4})\1\s+(-?\d*\.?\d+(?:e-?\d+)?)\s*$/i;

/** `"wdth" 75, "opsz" 32` as tag → value; `normal` is empty. */
export function parseVariationSettings(value: string): Map<string, number> {
  const settings = new Map<string, number>();
  for (const item of value.split(",")) {
    const match = AXIS_SETTING.exec(item);
    if (match) settings.set(match[2]!, Number(match[3]));
  }
  return settings;
}

/** `font-variation-settings` for the settings; null (remove the declaration) when empty. */
export function formatVariationSettings(settings: ReadonlyMap<string, number>): string | null {
  if (settings.size === 0) return null;
  return [...settings].map(([tag, value]) => `"${tag}" ${Number(value.toFixed(3))}`).join(", ");
}
