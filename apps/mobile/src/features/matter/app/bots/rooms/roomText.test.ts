import { describe, expect, it } from "vite-plus/test";

import { completeMention, mentionOptions, mentionQuery } from "./roomText";

const members = [
  { handle: "ravi", name: "Ravi" },
  { handle: "scout", name: "Scout" },
];

describe("room mentions", () => {
  it("reads the handle being typed at the caret", () => {
    expect(mentionQuery("ask @ra", 7)).toBe("ra");
    expect(mentionQuery("@", 1)).toBe("");
    expect(mentionQuery("mail me@ra", 10)).toBeNull();
    expect(mentionQuery("ask @ra now", 11)).toBeNull();
  });

  it("completes the handle and moves the caret after it", () => {
    expect(completeMention("ask @ra please", 7, "ravi")).toEqual({
      text: "ask @ravi  please",
      caret: 10,
    });
  });

  it("offers matching members, then Everyone", () => {
    expect(mentionOptions("", members, "Everyone").map((option) => option.handle)).toEqual([
      "ravi",
      "scout",
      "all",
    ]);
    expect(mentionOptions("s", members, "Everyone").map((option) => option.handle)).toEqual([
      "scout",
    ]);
    expect(mentionOptions(null, members, "Everyone")).toEqual([]);
  });
});
