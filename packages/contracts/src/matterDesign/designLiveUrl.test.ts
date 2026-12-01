import { describe, expect, it } from "@effect/vitest";
import * as Schema from "effect/Schema";

import { PREVIEW_VIEWPORT_MAX_AREA } from "../preview.ts";
import { CanvasPageLayoutInput } from "./canvasLibrary.ts";
import {
  DESIGN_FRAME_LIVE_URL_MAX_LENGTH,
  designCompareViewport,
  isDesignFrameLiveUrl,
  resolveDesignFrameLiveUrl,
} from "./designLiveUrl.ts";

const decodeLayout = Schema.decodeUnknownSync(CanvasPageLayoutInput);
const layout = (liveUrl: unknown) => ({
  workId: "work",
  pageId: "page",
  frames: [{ id: "home", liveUrl }],
});

describe("a frame's live page link", () => {
  it.each([
    "http://localhost:5173/settings",
    "https://app.example.com",
    "/settings",
    "/settings?tab=account#billing",
    "/",
  ])("accepts %s", (value) => {
    expect(isDesignFrameLiveUrl(value)).toBe(true);
    expect(decodeLayout(layout(value)).frames?.[0]?.liveUrl).toBe(value);
  });

  it.each([
    "",
    "settings",
    "//evil.example.com/settings",
    "javascript:alert(1)",
    "file:///etc/passwd",
    "ftp://example.com",
    "http://",
    "/has space",
    `/${"a".repeat(DESIGN_FRAME_LIVE_URL_MAX_LENGTH)}`,
  ])("refuses %j", (value) => {
    expect(isDesignFrameLiveUrl(value)).toBe(false);
    expect(() => decodeLayout(layout(value))).toThrow();
  });

  it("takes null in a layout patch, which clears the link", () => {
    expect(decodeLayout(layout(null)).frames?.[0]?.liveUrl).toBeNull();
  });

  it("resolves a route against the preview page's origin and keeps a full URL", () => {
    expect(resolveDesignFrameLiveUrl("/settings", "http://localhost:5173/projects/1?x=2")).toBe(
      "http://localhost:5173/settings",
    );
    expect(resolveDesignFrameLiveUrl("https://example.com/a", null)).toBe("https://example.com/a");
    expect(resolveDesignFrameLiveUrl("/settings", null)).toBeNull();
    expect(resolveDesignFrameLiveUrl("/settings", "about:blank")).toBeNull();
  });
});

describe("the viewport a frame is compared at", () => {
  it("is the frame's size, one screen of a hugging frame, within the preview's limits", () => {
    expect(designCompareViewport({ width: 390, height: 844 })).toEqual({ width: 390, height: 844 });
    expect(designCompareViewport({ width: 1440, height: 4200, heightMode: "hug" })).toEqual({
      width: 1440,
      height: 1000,
    });
    expect(designCompareViewport({ width: 16, height: 16 })).toEqual({ width: 240, height: 240 });
    const wide = designCompareViewport({ width: 4096, height: 3840 });
    expect(wide.width * wide.height).toBeLessThanOrEqual(PREVIEW_VIEWPORT_MAX_AREA);
  });
});
