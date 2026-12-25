import { describe, expect, it } from "vite-plus/test";

import { shortHostLabel, shortMachineNames } from "./hostLabel.ts";

describe("what a list calls a machine", () => {
  it("knows the ways macOS writes the owner", () => {
    for (const name of [
      "Alexandra's MacBook Pro",
      "Mary Ann’s MacBook Pro",
      "Chris’ MacBook Pro",
      "MacBook Pro de Alexandra",
      "MacBook Pro von Alexandra",
      "Alexandras-MacBook-Pro",
    ])
      expect(shortHostLabel(name)).toBe("MacBook Pro");
    expect(shortHostLabel("Studio")).toBe("Studio");
    expect(shortHostLabel("Build de prod")).toBe("Build de prod");
  });

  it("keeps two machines apart when they shorten to the same words", () => {
    const names = (...labels: string[]) => [
      ...shortMachineNames(
        labels.map((label, index) => ({ environmentId: `${index}a2b-cdef-0123`, label })),
      ).values(),
    ];
    expect(names("Alex’s MacBook Pro", "Studio")).toEqual(["MacBook Pro", "Studio"]);
    expect(names("Alex’s MacBook Pro", "Sam's MacBook Pro", "Alex’s Mac mini")).toEqual([
      "Alex’s MacBook Pro",
      "Sam's MacBook Pro",
      "Mac mini",
    ]);
    expect(names("Alex’s MacBook Pro", "Alex’s MacBook Pro")).toEqual([
      "MacBook Pro · 0a2b",
      "MacBook Pro · 1a2b",
    ]);
  });
});
