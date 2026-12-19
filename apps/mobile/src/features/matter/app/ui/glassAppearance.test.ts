import { expect, it } from "vite-plus/test";

import { glassAppearance } from "./glassAppearance";

it("leaves both the composer layer and control disc unclipped and undecorated on Regular", () => {
  for (const radius of [28, 22]) {
    const input = { radius, native: true, materialized: true, dark: false };
    const custom = glassAppearance({ ...input, preference: "custom" });
    expect(custom.surface).toHaveProperty("boxShadow");
    expect(custom.rim?.boxShadow).toContain("inset");
    expect(custom.rim?.borderRadius).toBe(radius);
    const regular = glassAppearance({ ...input, preference: "regular" });
    expect(regular.glassEffectStyle.style).toBe("regular");
    expect(regular.surface).toEqual({ borderRadius: radius, borderCurve: "continuous" });
    expect(regular.rim).toBeNull();
    expect(custom.surface).not.toHaveProperty("overflow");
  }
});

it("hides the custom edge with a merging or fading glass and keeps the older blur fallback", () => {
  const input = {
    radius: 22,
    native: true,
    dark: true,
    preference: "custom",
    materialized: false,
  } as const;
  const hidden = glassAppearance(input);
  expect(hidden.glassEffectStyle.style).toBe("none");
  expect(hidden.rim).toBeNull();
  expect(hidden.surface).not.toHaveProperty("boxShadow");
  expect(glassAppearance({ ...input, materialized: true }).rim).not.toBeNull();
  expect(glassAppearance({ ...input, native: false, preference: "regular" }).rim).not.toBeNull();
});
