import { describe, expect, it } from "vite-plus/test";

import { iconSharpness } from "./projectIconSource";

function png(width: number, height: number): string {
  const bytes = Buffer.alloc(33);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13]).copy(bytes);
  bytes.write("IHDR", 12, "ascii");
  bytes.writeUInt32BE(width, 16);
  bytes.writeUInt32BE(height, 20);
  return `data:image/png;base64,${bytes.toString("base64")}`;
}

describe("iconSharpness", () => {
  it("fills a slot with a vector or a large PNG, never a favicon-sized one", () => {
    expect(iconSharpness("data:image/svg+xml;base64,PHN2Zy8+")).toBe(true);
    expect(iconSharpness("https://host/api/assets/token/icon.svg?v=1")).toBe(true);
    expect(iconSharpness(png(144, 144))).toBe(true);
    expect(iconSharpness(png(96, 96))).toBe(true);
    expect(iconSharpness(png(32, 32))).toBe(false);
    expect(iconSharpness(png(512, 40))).toBe(false);
  });

  it("leaves the rest to the decoded image", () => {
    expect(iconSharpness("data:image/x-icon;base64,AAABAAEA")).toBeNull();
    expect(iconSharpness("https://host/api/assets/token/icon.png")).toBeNull();
    expect(iconSharpness("data:image/png;base64,iVBO")).toBeNull();
  });
});
