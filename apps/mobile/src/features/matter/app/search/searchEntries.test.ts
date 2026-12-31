import type { MatterThreadItem } from "@t3tools/client-runtime/matter/timeline-feed";
import { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { describe, expect, it } from "vite-plus/test";

import { parseRecentSearches, withRecentSearch } from "./recentSearches";
import { buildSearchEntries, highlightParts, snippetText } from "./searchEntries";

function chat(key: string): MatterThreadItem {
  return {
    key,
    ref: { environmentId: EnvironmentId.make("env"), threadId: ThreadId.make(key) },
    title: key,
    projectKey: null,
    projectName: null,
    attention: "idle",
    needsKind: null,
    failed: false,
    unread: false,
    pinned: false,
    settled: false,
    snoozed: false,
    activityAt: "2026-06-10T12:00:00.000Z",
    runningSince: null,
    waitsOnBackground: false,
    providerName: "Claude",
    driver: null,
    pullRequest: null,
    parentKey: null,
    createdAt: "2026-06-10T12:00:00.000Z",
    branch: null,
    worktreePath: null,
  };
}

const base = {
  recentSearches: [],
  recentChats: [],
  chats: [],
  messages: [],
  messagesPending: false,
  messagesFailed: false,
} as const;

describe("buildSearchEntries", () => {
  it("lists recent searches, then recent chats, before typing", () => {
    const entries = buildSearchEntries({
      ...base,
      query: " ",
      scope: "all",
      recentSearches: ["login"],
      recentChats: [chat("a")],
    });
    expect(entries.map((entry) => entry.key)).toEqual([
      "header:recentSearches",
      "recent:login",
      "header:recentChats",
      "chat:a",
    ]);
  });

  it("keeps a chat listed by title out of the message matches", () => {
    const entries = buildSearchEntries({
      ...base,
      query: "fix",
      scope: "all",
      chats: [chat("a")],
      messages: [
        { item: chat("a"), snippet: "fix", messageId: null },
        { item: chat("b"), snippet: "fix it", messageId: "m1" },
      ],
    });
    expect(entries.map((entry) => entry.key)).toEqual([
      "header:chats",
      "chat:a",
      "header:messages",
      "message:b",
    ]);
  });

  it("limits results to the scope and says when messages are still searching", () => {
    const input = {
      ...base,
      query: "fix",
      chats: [chat("a")],
      messagesPending: true,
    };
    expect(buildSearchEntries({ ...input, scope: "chats" }).map((entry) => entry.key)).toEqual([
      "header:chats",
      "chat:a",
    ]);
    expect(buildSearchEntries({ ...input, scope: "messages" }).map((entry) => entry.key)).toEqual([
      "header:messages",
      "status:searching",
    ]);
  });
});

describe("highlightParts", () => {
  it("marks every searched word without case", () => {
    expect(highlightParts("Fix the login bug", "login fix")).toEqual([
      { text: "Fix", match: true, start: 0 },
      { text: " the ", match: false, start: 3 },
      { text: "login", match: true, start: 8 },
      { text: " bug", match: false, start: 13 },
    ]);
  });
});

describe("recent searches", () => {
  it("moves a repeat to the front and caps the list", () => {
    const list = ["a", "b", "c", "d", "e", "f"];
    expect(withRecentSearch(list, " B ")).toEqual(["B", "a", "c", "d", "e", "f"]);
    expect(withRecentSearch(list, "g")).toEqual(["g", "a", "b", "c", "d", "e"]);
    expect(withRecentSearch(list, "  ")).toBe(list);
  });

  it("reads only strings from the stored file", () => {
    expect(parseRecentSearches('{"mattr:mobile-recent-searches:v1":["x",3,""]}')).toEqual(["x"]);
    expect(parseRecentSearches("not json")).toEqual([]);
  });
});

describe("snippetText", () => {
  it("drops Markdown and runs list items on with a dot, as the server joins lines", () => {
    expect(snippetText("## Done I added `clamp`. - Reads first - Asks before")).toBe(
      "Done I added clamp. · Reads first · Asks before",
    );
    expect(snippetText("…- Strict target clamping")).toBe("…Strict target clamping");
  });
});
