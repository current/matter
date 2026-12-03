import { describe, expect, it } from "vite-plus/test";

import { textExceedsHeight } from "./chatTextMetrics";

// A 402pt iPhone's bubble at the default size, against half its window.
const PHONE = { width: 268, fontSize: 17, lineHeight: 22, limit: 437 };

describe("textExceedsHeight", () => {
  it("counts CJK characters at a full em, so a 400-character Chinese message is tall", () => {
    expect(textExceedsHeight("汉".repeat(400), PHONE)).toBe(true);
    expect(textExceedsHeight("a".repeat(400), PHONE)).toBe(false);
  });

  it("counts every line break as at least a line", () => {
    expect(textExceedsHeight(Array.from({ length: 19 }, () => "ok").join("\n"), PHONE)).toBe(false);
    expect(textExceedsHeight(Array.from({ length: 20 }, () => "ok").join("\n"), PHONE)).toBe(true);
  });

  it("reads emoji as wide", () => {
    expect(textExceedsHeight("🙂".repeat(320), PHONE)).toBe(true);
    expect(textExceedsHeight("🙂".repeat(250), PHONE)).toBe(false);
  });
});
