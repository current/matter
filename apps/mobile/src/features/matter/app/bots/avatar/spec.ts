export {
  MATTER_BOT_AVATAR_COLORS as BOT_COLOR_LIST,
  matterBotAvatarColorHex as botColorHex,
  MATTER_BOT_AVATAR_SHAPE_KEYS as SHIPPED_BOT_AVATAR_SHAPE_KEYS,
  type MatterBotAvatarColor as BotColorId,
  matterBotAvatarShapePath as shippedBotAvatarShapePath,
  avatarHash as shippedHash,
} from "@t3tools/client-runtime/matter/bot-avatar";
export type AvatarMotionMode = "live" | "lazy" | "static";
export function contrastRatio(a: string, b: string): number {
  const [high, low] = [relativeLuminance(a), relativeLuminance(b)].sort((x, y) => y - x);
  return ((high ?? 0) + 0.05) / ((low ?? 0) + 0.05);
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
  if (c.length === 3) return `${c[0]}${c[0]}${c[1]}${c[1]}${c[2]}${c[2]}`;
  return c;
}

/**
 * Which ink a bot's eyes take. They are cut-outs in the page colour, unless the body is pale or
 * dark enough that the cut-out would fade in one theme; then they stay the ink that contrasts.
 */
export function botEyeTone(bodyHex: string): "page" | "dark" | "light" {
  if (contrastRatio(bodyHex, "#FFFFFF") < 2.4) return "dark";
  if (contrastRatio(bodyHex, "#000000") < 2) return "light";
  return "page";
}

/** The eye ink {@link botEyeTone} picks, on a page with these two colours. */
export function botEyeInk(bodyColor: string, page: { background: string; foreground: string }) {
  const tone = botEyeTone(bodyColor);
  if (tone === "page") return page.background;
  const [darker, lighter] =
    contrastRatio(page.background, "#FFFFFF") > contrastRatio(page.foreground, "#FFFFFF")
      ? [page.background, page.foreground]
      : [page.foreground, page.background];
  return tone === "dark" ? darker : lighter;
}

/** Two eyes of one size, placed by their centres in the avatar's own view box. */
export interface AvatarEyes {
  readonly width: number;
  readonly height: number;
  readonly leftCx: number;
  readonly rightCx: number;
  readonly cy: number;
}

export const SHIPPED_BOT_AVATAR_VIEWBOX = "-15 -15 259 259";
export const SHIPPED_BOT_AVATAR_CENTER = 114.2705;

/** Bar eyes in the 259-unit box, so every shape wears the same face. */
export const SHIPPED_BOT_AVATAR_EYES: AvatarEyes = {
  width: 15,
  height: 52,
  leftCx: SHIPPED_BOT_AVATAR_CENTER - 22.5,
  rightCx: SHIPPED_BOT_AVATAR_CENTER + 22.5,
  cy: SHIPPED_BOT_AVATAR_CENTER - 8,
};
