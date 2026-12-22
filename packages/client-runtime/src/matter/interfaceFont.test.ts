import { describe, expect, it } from "vite-plus/test";

import {
  INTERFACE_FONT_STORAGE_KEY,
  INTERFACE_FONTS,
  interfaceFontFamilies,
  interfaceFontFamily,
  interfaceFontFiles,
  parseStoredInterfaceFont,
} from "./interfaceFont.ts";

const stored = (value: unknown) => JSON.stringify({ [INTERFACE_FONT_STORAGE_KEY]: value });

describe("parseStoredInterfaceFont", () => {
  it("reads a known face", () => {
    expect(parseStoredInterfaceFont(stored("geist"))).toBe("geist");
    expect(parseStoredInterfaceFont(stored("ibm-plex-sans"))).toBe("ibm-plex-sans");
  });

  it("reads anything else as the default face", () => {
    expect(parseStoredInterfaceFont(stored("system"))).toBe("system");
    expect(parseStoredInterfaceFont(null)).toBe("geist");
    expect(parseStoredInterfaceFont("not json")).toBe("geist");
    expect(parseStoredInterfaceFont("null")).toBe("geist");
    // A desktop-only face (licensed, no bundled stand-in on the phone).
    expect(parseStoredInterfaceFont(stored("berkeley-mono"))).toBe("geist");
    expect(parseStoredInterfaceFont(stored(3))).toBe("geist");
  });
});

describe("interfaceFontFamily", () => {
  it("leaves the system font to React Native", () => {
    expect(interfaceFontFamily("system", "600")).toBeUndefined();
    expect(interfaceFontFamilies("system")).toEqual({
      regular: "System",
      semibold: "System",
      bold: "System",
    });
  });

  it("names the bundled file for each weight", () => {
    expect(interfaceFontFamily("geist")).toBe("Geist-Regular");
    expect(interfaceFontFamily("geist", "normal")).toBe("Geist-Regular");
    expect(interfaceFontFamily("geist", "500")).toBe("Geist-Medium");
    expect(interfaceFontFamily("geist", "semibold")).toBe("Geist-SemiBold");
    expect(interfaceFontFamily("geist", 600)).toBe("Geist-SemiBold");
    expect(interfaceFontFamily("geist", "bold")).toBe("Geist-Bold");
    expect(interfaceFontFamilies("inter")).toEqual({
      regular: "Inter-Regular",
      semibold: "Inter-SemiBold",
      bold: "Inter-Bold",
    });
  });

  it("rounds weights between files to the nearest one it bundles", () => {
    expect(interfaceFontFamily("figtree", "300")).toBe("Figtree-Regular");
    expect(interfaceFontFamily("figtree", "light")).toBe("Figtree-Regular");
    expect(interfaceFontFamily("figtree", "800")).toBe("Figtree-Bold");
    expect(interfaceFontFamily("figtree", "black")).toBe("Figtree-Bold");
    expect(interfaceFontFamily("figtree", "nonsense")).toBe("Figtree-Regular");
  });
});

describe("interfaceFontFiles", () => {
  it("embeds four weights of every bundled face, and nothing for the system font", () => {
    const bundled = INTERFACE_FONTS.filter((font) => font.faces !== null);
    expect(bundled.map((font) => font.id)).toContain("geist");
    expect(interfaceFontFiles()).toHaveLength(bundled.length * 4);
    expect(interfaceFontFiles()).toContain(
      "@expo-google-fonts/geist/600SemiBold/Geist_600SemiBold.ttf",
    );
  });
});
