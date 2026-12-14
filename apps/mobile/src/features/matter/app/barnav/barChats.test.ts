import { describe, expect, it } from "vite-plus/test";

import { matchesQuery, mergeNewest, splitNowEntries } from "./barChats";

const section = (kind: string) =>
  ({ type: "section", key: `section:${kind}`, section: { kind } }) as never;
const chat = (key: string) => ({ type: "chat", key }) as never;

describe("splitNowEntries", () => {
  it("lifts the chats of Needs you and Active into cards and keeps the rest as a list", () => {
    const { now, rest } = splitNowEntries([
      section("needs"),
      chat("a"),
      section("working"),
      chat("b"),
      chat("c"),
      section("today"),
      chat("d"),
      section("settled"),
    ]);
    expect(now.map((entry) => entry.key)).toEqual(["a", "b", "c"]);
    expect(rest.map((entry) => entry.key)).toEqual(["section:today", "d", "section:settled"]);
  });
});

describe("mergeNewest", () => {
  it("keeps the newest of both lists", () => {
    const merged = mergeNewest([{ time: 5 }, { time: 1 }], [{ time: 3 }], 2);
    expect(merged.map((item) => item.time)).toEqual([5, 3]);
  });
});

describe("matchesQuery", () => {
  it("needs every word, ignoring case and accents", () => {
    expect(matchesQuery("cafe launch", "Café", "Launch plan")).toBe(true);
    expect(matchesQuery("cafe moon", "Café", "Launch plan")).toBe(false);
    expect(matchesQuery("  ", "anything")).toBe(false);
  });
});
