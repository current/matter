import { describe, expect, it } from "vite-plus/test";

import { connectionTone } from "../../connection/connectionTone";
import { MATTER_KIT_TONES, matterStatusDotClass, matterStatusPillTone } from "./matterKitTones";

describe("matterStatusPillTone", () => {
  it("reads the tone from the pill's text class", () => {
    expect(matterStatusPillTone("text-adaptive-emerald-700-300")).toBe("success");
    expect(matterStatusPillTone("text-adaptive-emerald-600-400")).toBe("success");
    expect(matterStatusPillTone("text-warning-foreground")).toBe("warning");
    expect(matterStatusPillTone("font-t3-medium text-danger-foreground")).toBe("danger");
    expect(matterStatusPillTone("text-update-foreground")).toBe("info");
    expect(matterStatusPillTone("text-foreground-secondary")).toBe("neutral");
  });

  it("gives every connection state a dot in its own tone", () => {
    expect(matterStatusDotClass(connectionTone("connected").textClassName)).toBe(
      "bg-adaptive-emerald-600-400",
    );
    expect(matterStatusDotClass(connectionTone("reconnecting").textClassName)).toBe(
      "bg-warning-foreground",
    );
    expect(matterStatusDotClass(connectionTone("connecting").textClassName)).toBe(
      "bg-update-foreground",
    );
    expect(matterStatusDotClass(connectionTone("reconnecting", true).textClassName)).toBe(
      "bg-update-foreground",
    );
    expect(matterStatusDotClass(connectionTone("error").textClassName)).toBe(
      "bg-danger-foreground",
    );
    expect(matterStatusDotClass(connectionTone("offline").textClassName)).toBe(
      "bg-danger-foreground",
    );
    expect(matterStatusDotClass(connectionTone("available").textClassName)).toBe("bg-icon-muted");
    expect(matterStatusDotClass(connectionTone("unsupported").textClassName)).toBe("bg-icon-muted");
  });

  it("keeps every tone on existing colour tokens", () => {
    for (const tone of Object.values(MATTER_KIT_TONES)) {
      expect(tone.glyph).toMatch(/^accent-/);
      expect(tone.tile).toMatch(/^bg-/);
      expect(tone.dot).toMatch(/^bg-/);
    }
  });
});
