import { describe, expect, it } from "vite-plus/test";

import { layoutStatusTextChange, statusTextMeasures } from "./statusTextLayout";

// A monospace line: every character, spaces included, is 10pt.
const change = (from: string, to: string, lineWidth = 1000) =>
  layoutStatusTextChange(
    from,
    to,
    statusTextMeasures(from, to).map((text) => [...text].length * 10),
    lineWidth,
  );

describe("layoutStatusTextChange", () => {
  it("holds shared words and glides one to its new place", () => {
    const result = change("Reading a.ts now", "Reading b.mjs now");
    expect(result.held.map(({ text, left, movePx }) => [text, left, movePx])).toEqual([
      ["Reading", 0, 0],
      ["now", 140, 10],
    ]);
    expect(result.held.map(({ glide }) => glide === null)).toEqual([true, false]);
    expect(result.was).toEqual([{ text: "a.ts", left: 80, width: null }]);
    expect(result.now).toEqual([{ text: "b.mjs", left: 80, width: null }]);
  });

  it("changes a cut-off tail together, ending in an ellipsis at the line's edge", () => {
    const result = change("Reading one two", "Reading one hundred files now", 200);
    expect(result.held.map(({ text }) => text)).toEqual(["Reading", "one"]);
    expect(result.now).toEqual([{ text: "hundred files now", left: 120, width: 80 }]);
    expect(result.was).toEqual([{ text: "two", left: 120, width: null }]);
    expect(result.to).toBe(200 + 48);
  });

  it("gives the last whole word up to the ellipsis when it has no room beside it", () => {
    const result = change("Reading one", "Reading one two", 115);
    expect(result.held.map(({ text }) => text)).toEqual(["Reading"]);
    expect(result.now).toEqual([{ text: "one two", left: 80, width: 35 }]);
  });
});
