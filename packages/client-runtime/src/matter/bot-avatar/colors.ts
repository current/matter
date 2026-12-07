// Ported from Rakazo (github.com/elie222/rakazo, Apache-2.0): packages/contracts/src/bots/bot-avatar.ts
// and packages/core/src/avatars/bot-avatar-colors.ts.
import type { MatterBotAvatar } from "@t3tools/contracts";

export type MatterBotAvatarColor = Extract<MatterBotAvatar, { kind: "mascot" }>["color"];

export interface MatterBotAvatarColorDef {
  readonly id: MatterBotAvatarColor;
  readonly name: string;
  readonly hex: string;
}

/** The one bot palette, in picker order. */
export const MATTER_BOT_AVATAR_COLORS: readonly MatterBotAvatarColorDef[] = [
  { id: "white", name: "Staff White", hex: "#FFFFFF" },
  { id: "violet", name: "Executive Violet", hex: "#A97EFE" },
  { id: "green", name: "Emerald", hex: "#00C972" },
  { id: "orange", name: "Forge Orange", hex: "#FF781C" },
  { id: "cyan", name: "Cyber Cyan", hex: "#1CC3B0" },
  { id: "blue", name: "Cobalt Blue", hex: "#2A92FE" },
  { id: "yellow", name: "Amber Gold", hex: "#FFAF38" },
  { id: "brown", name: "Caramel Bronze", hex: "#A27952" },
  { id: "red", name: "Crimson Red", hex: "#FF3E51" },
  { id: "magenta", name: "Neon Pink", hex: "#FF5EB1" },
  { id: "gray", name: "Slate Silver", hex: "#94A3B8" },
];

export function matterBotAvatarColorHex(color: MatterBotAvatarColor): string {
  return (
    MATTER_BOT_AVATAR_COLORS.find((def) => def.id === color)?.hex ??
    MATTER_BOT_AVATAR_COLORS[1]!.hex
  );
}

/**
 * Which ink the eyes take. They are cut-outs in the page colour, unless the body is pale or
 * dark enough that the cut-out would fade in one scheme; then they keep the ink that
 * contrasts with the body (amber, emerald, cyan, white and silver are pale enough).
 */
export function matterBotEyeTone(bodyHex: string): "page" | "dark" | "light" {
  if (contrastRatio(bodyHex, "#FFFFFF") < 2.4) return "dark";
  if (contrastRatio(bodyHex, "#000000") < 2) return "light";
  return "page";
}

/** WCAG contrast ratio between two hex colours. */
function contrastRatio(a: string, b: string): number {
  const [x, y] = [relativeLuminance(a), relativeLuminance(b)];
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}

function relativeLuminance(hex: string): number {
  const c = expandHex(hex);
  const [r, g, b] = [0, 2, 4].map((offset) => {
    const channel = (Number.parseInt(c.substring(offset, offset + 2), 16) || 0) / 255;
    return channel <= 0.03928 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * (r ?? 0) + 0.7152 * (g ?? 0) + 0.0722 * (b ?? 0);
}

function expandHex(hex: string): string {
  const c = hex.replace("#", "");
  if (c.length !== 3) return c;
  return [...c].map((ch) => ch + ch).join("");
}
