export const COLORS = [
  {
    id: "black",
    light: "#000000",
    dark: "#FFFFFF",
    lightFrom: "#585858",
    lightTo: "#000000",
    darkFrom: "#FFFFFF",
    darkTo: "#C2C2C2",
  },
  {
    id: "brown",
    light: "#A27952",
    dark: "#855C36",
    lightFrom: "#AE8968",
    lightTo: "#855C36",
    darkFrom: "#A27952",
    darkTo: "#604227",
  },
  {
    id: "red",
    light: "#FF3E51",
    dark: "#E02135",
    lightFrom: "#FF5667",
    lightTo: "#E02135",
    darkFrom: "#FF3E51",
    darkTo: "#A21826",
  },
  {
    id: "orange",
    light: "#FF781C",
    dark: "#FF6700",
    lightFrom: "#FF8838",
    lightTo: "#E05B00",
    darkFrom: "#FF781C",
    darkTo: "#C24E00",
  },
  {
    id: "yellow",
    light: "#FFAF38",
    dark: "#FF9800",
    lightFrom: "#FFAF38",
    lightTo: "#E08600",
    darkFrom: "#FFA31C",
    darkTo: "#C27400",
  },
  {
    id: "green",
    light: "#00C972",
    dark: "#009957",
    lightFrom: "#1CCF82",
    lightTo: "#009957",
    darkFrom: "#00C972",
    darkTo: "#008048",
  },
  {
    id: "cyan",
    light: "#1CC3B0",
    dark: "#00A592",
    lightFrom: "#58D3C5",
    lightTo: "#00A592",
    darkFrom: "#1CC3B0",
    darkTo: "#007769",
  },
  {
    id: "blue",
    light: "#2A92FE",
    dark: "#0E74E0",
    lightFrom: "#459FFE",
    lightTo: "#0E74E0",
    darkFrom: "#2A92FE",
    darkTo: "#0C64C1",
  },
  {
    id: "violet",
    light: "#A97EFE",
    dark: "#804EE0",
    lightFrom: "#B792FE",
    lightTo: "#804EE0",
    darkFrom: "#9159FE",
    darkTo: "#5C39A1",
  },
  {
    id: "magenta",
    light: "#FF5EB1",
    dark: "#E02A88",
    lightFrom: "#FF77BE",
    lightTo: "#E02A88",
    darkFrom: "#FF47A6",
    darkTo: "#A21E62",
  },
  {
    id: "gray",
    light: "#959595",
    dark: "#777777",
    lightFrom: "#A6A6A6",
    lightTo: "#696969",
    darkFrom: "#B7B7B7",
    darkTo: "#777777",
  },
] as const;
export const MATTER_BOT_AVATAR_COLORS = COLORS.map((c) => ({ ...c, hex: c.light }));
export type MatterBotAvatarColor = (typeof COLORS)[number]["id"] | "white";
export function avatarPalette(color: MatterBotAvatarColor, dark = false) {
  const token = COLORS.find((c) => c.id === color) ?? COLORS[0];
  const [ink, from, to] = dark
    ? [token.dark, token.darkFrom, token.darkTo]
    : [token.light, token.lightFrom, token.lightTo];
  return { ink, from, to, gradient: `linear-gradient(135deg, ${from}, ${to})` };
}
export function matterBotAvatarColorHex(color: MatterBotAvatarColor, dark = false) {
  return avatarPalette(color, dark).ink;
}
