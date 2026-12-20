import { describe, expect, it } from "vite-plus/test";

import {
  matterAdvanceCandidates,
  matterNavigationOrder,
  matterNavigationTarget,
  timelineSectionRows,
  timelineSubagentRows,
} from "./matterThreadNavigation.logic";

type Row = { readonly key: string; readonly attention: "needs" | "running" | "review" | "idle" };

const row = (key: string, attention: Row["attention"] = "idle"): Row => ({ key, attention });
const keysOf = (rows: ReadonlyArray<{ readonly key: string }>) => rows.map((entry) => entry.key);

describe("timelineSectionRows", () => {
  const items = [row("a"), row("b"), row("c")];

  it("lists every row of an open section", () => {
    expect(keysOf(timelineSectionRows(items, true, "b"))).toEqual(["a", "b", "c"]);
  });

  it("keeps only the open thread's row in a folded section", () => {
    expect(keysOf(timelineSectionRows(items, false, "b"))).toEqual(["b"]);
    expect(timelineSectionRows(items, false, "z")).toEqual([]);
    expect(timelineSectionRows(items, false, null)).toEqual([]);
  });
});

describe("timelineSubagentRows", () => {
  const active = [row("s1"), row("s2"), row("s3"), row("s4"), row("s5"), row("s6", "needs")];

  it("shows a few until the row is expanded, always keeping those that need you", () => {
    const collapsed = timelineSubagentRows(active, { expanded: false, activeThreadKey: null });
    expect(keysOf(collapsed.rows)).toEqual(["s1", "s2", "s6"]);
    expect(collapsed.hiddenCount).toBe(3);
    const expanded = timelineSubagentRows(active, { expanded: true, activeThreadKey: null });
    expect(keysOf(expanded.rows)).toEqual(keysOf(active));
    expect(expanded.hiddenCount).toBe(3);
  });

  it("keeps the open subagent in the preview", () => {
    const rows = timelineSubagentRows(active, { expanded: false, activeThreadKey: "s5" }).rows;
    expect(keysOf(rows)).toEqual(["s1", "s5", "s6"]);
  });
});

describe("matterNavigationOrder", () => {
  it("puts each row's nested rows right after it", () => {
    const nested: Record<string, ReadonlyArray<Row>> = {
      a: [row("a1"), row("a2")],
      c: [row("c1")],
    };
    const order = matterNavigationOrder([row("a"), row("b"), row("c")], (parent) => {
      return nested[parent.key] ?? [];
    });
    expect(keysOf(order)).toEqual(["a", "a1", "a2", "b", "c", "c1"]);
  });

  it("follows Timeline sections, skipping folded ones but the open thread's row", () => {
    const sections = [
      { items: [row("needs1", "needs")], open: true },
      { items: [row("pin1")], open: true },
      { items: [row("work1", "running")], open: true },
      { items: [row("old1"), row("old2")], open: false },
      { items: [row("today1"), row("today2")], open: true },
    ];
    const rows = sections.flatMap((section) =>
      timelineSectionRows(section.items, section.open, "old2"),
    );
    const order = matterNavigationOrder(rows, (parent) =>
      parent.key === "work1" ? [row("work1-sub", "running")] : [],
    );
    expect(keysOf(order)).toEqual([
      "needs1",
      "pin1",
      "work1",
      "work1-sub",
      "old2",
      "today1",
      "today2",
    ]);
  });
});

describe("matterAdvanceCandidates", () => {
  const rows = ["a", "b", "c"].map((key) => ({ key, settled: false, snoozed: false }));

  it("falls through when the active thread and its stand-in are both filtered out", () => {
    expect(matterAdvanceCandidates(rows, -1, false)).toEqual([]);
    expect(matterAdvanceCandidates(rows, -1, true)).toEqual([]);
  });

  it("wraps from a visible anchor only for settle and snooze", () => {
    expect(keysOf(matterAdvanceCandidates(rows, 1, false))).toEqual(["c"]);
    expect(keysOf(matterAdvanceCandidates(rows, 1, true))).toEqual(["c", "a"]);
  });
});

describe("matterNavigationTarget", () => {
  const keys = ["a", "b", "c", "d"];
  const at = (activeKey: string | null, standInKey: string | null = null) => ({
    activeKey,
    standInKey,
  });

  it("moves to the neighbouring row and wraps at the ends", () => {
    expect(matterNavigationTarget(keys, "thread.next", at("b"))).toBe("c");
    expect(matterNavigationTarget(keys, "thread.previous", at("b"))).toBe("a");
    expect(matterNavigationTarget(keys, "thread.next", at("d"))).toBe("a");
    expect(matterNavigationTarget(keys, "thread.previous", at("a"))).toBe("d");
  });

  it("starts from the top or bottom when the open thread has no row", () => {
    expect(matterNavigationTarget(keys, "thread.next", at(null))).toBe("a");
    expect(matterNavigationTarget(keys, "thread.previous", at(null))).toBe("d");
    expect(matterNavigationTarget(keys, "thread.next", at("hidden"))).toBe("a");
  });

  it("counts a hidden subagent from the row it runs under", () => {
    expect(matterNavigationTarget(keys, "thread.next", at("hidden-sub", "b"))).toBe("c");
    expect(matterNavigationTarget(keys, "thread.previous", at("hidden-sub", "b"))).toBe("a");
  });

  it("jumps to the Nth row", () => {
    expect(matterNavigationTarget(keys, "thread.jump.1", at("c"))).toBe("a");
    expect(matterNavigationTarget(keys, "thread.jump.4", at(null))).toBe("d");
    expect(matterNavigationTarget(keys, "thread.jump.5", at(null))).toBeNull();
  });

  it("ignores other commands", () => {
    expect(matterNavigationTarget(keys, "chat.new", at("a"))).toBeNull();
  });
});
