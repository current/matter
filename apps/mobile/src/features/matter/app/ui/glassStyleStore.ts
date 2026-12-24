import { createDeviceChoice } from "./deviceChoice";

export type GlassStyle = "custom" | "regular";

const glassStyle = createDeviceChoice<GlassStyle>({
  fileName: "matter-glass-style.json",
  parse: (text) => (text !== null && JSON.parse(text) === "regular" ? "regular" : "custom"),
  serialize: (value) => JSON.stringify(value),
  fallback: "custom",
});

export const setGlassStyle = glassStyle.set;
export const useGlassStyle = glassStyle.useChoice;
