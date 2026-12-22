import { matterBotRoleKey } from "@t3tools/contracts";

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

/** What a bot's row says at rest, never its instructions; null when its host can't tell. */
export function botRestingLine(
  lastLine: string | null,
  roleKey: string | null,
): BotRestingLine | null {
  if (lastLine) return { kind: "line", text: lastLine };
  if (roleKey === null) return null;
  const label = PRESET_BY_ROLE_KEY.get(roleKey);
  return label ? { kind: "preset", label } : { kind: "empty" };
}
