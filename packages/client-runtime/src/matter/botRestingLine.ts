import { matterBotRoleKey } from "@t3tools/contracts/matterNativeBots";

import { botRoles, defaultBotInstructions } from "./botPresets.ts";

/** Each unedited preset's fingerprint, matched against a bot's `roleKey`. */
const PRESET_BY_ROLE_KEY = new Map(
  botRoles.flatMap((entry) =>
    entry.value === "custom"
      ? []
      : [[matterBotRoleKey(defaultBotInstructions[entry.value]), entry.label] as const],
  ),
);

export type BotRestingLine =
  /** The conversation's newest line. */
  | { readonly kind: "line"; readonly text: string }
  /** The untranslated preset name while the instructions are still the preset's. */
  | { readonly kind: "preset"; readonly label: string }
  | { readonly kind: "empty" };

/** Where a line has said enough to end at a colon or a dash. */
const LEAD_IN = /^(.{24,}?)\s*(?:[:;]|\s[–—-])\s.*$/su;
/** Punctuation left hanging at the end, before an ellipsis or not. */
const HANGING = /[\s,;:–—-]+…?$/u;

/**
 * A message as a row's one line. Rows cut it wherever their width ends, often right behind the
 * colon it leads up to ("except for one thing:…"), so it ends before one that comes late.
 */
export function botPreviewLine(text: string): string {
  return text.trim().replace(LEAD_IN, "$1…").replace(HANGING, "…");
}

/** What a bot's row says at rest, never its instructions; null when its host can't tell. */
export function botRestingLine(
  lastLine: string | null,
  roleKey: string | null,
): BotRestingLine | null {
  if (lastLine) return { kind: "line", text: botPreviewLine(lastLine) };
  if (roleKey === null) return null;
  const label = PRESET_BY_ROLE_KEY.get(roleKey);
  return label ? { kind: "preset", label } : { kind: "empty" };
}
