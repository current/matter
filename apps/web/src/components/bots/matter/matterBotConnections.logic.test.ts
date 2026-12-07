import type { MatterBotConnection, MatterBotConnectionServer } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  connectionAccess,
  filterTools,
  mergeStored,
  mergeToolRule,
  modeCounts,
  shownMode,
} from "./matterBotConnections.logic";

const notes: MatterBotConnection = {
  server: "notes",
  tools: [
    { name: "list_notes", title: "List notes", readOnly: true, mode: "allow" },
    { name: "add_note", readOnly: false, mode: "ask" },
    { name: "clear_notes", title: "Delete everything", readOnly: false, mode: "off" },
  ],
  listError: null,
  updatedAt: "2026-12-06T00:00:00.000Z",
};
const on: MatterBotConnectionServer = { name: "notes", summary: "node notes.mjs", enabled: true };

describe("connectionAccess", () => {
  it("puts availability before the saved rules", () => {
    expect(connectionAccess(notes, undefined, true).kind).toBe("missing");
    expect(connectionAccess(notes, { ...on, enabled: false }, false).kind).toBe("disabled");
  });

  it("names the Off rules that leave a whole-server provider without the server", () => {
    const access = connectionAccess(notes, on, false);
    expect(access).toEqual({ kind: "blocked", by: [notes.tools[2]] });
    const noneOff = { ...notes, tools: notes.tools.slice(0, 2) };
    expect(connectionAccess(noneOff, on, false).kind).toBe("whole");
    expect(connectionAccess(notes, on, true).kind).toBe("rules");
  });

  it("reports granted access whose tools could not be listed, on either kind of provider", () => {
    const unlisted = { ...notes, tools: [], listError: "The server did not answer in time." };
    expect(connectionAccess(unlisted, on, true).kind).toBe("unlisted");
    expect(connectionAccess(unlisted, on, false).kind).toBe("unlisted");
    // A stale list still has rules to show.
    expect(connectionAccess({ ...notes, listError: "x" }, on, true).kind).toBe("rules");
  });
});

describe("filterTools", () => {
  const names = (query: string, filter: Parameters<typeof filterTools>[2]) =>
    filterTools(notes.tools, query, filter).map((tool) => tool.name);

  it("matches the title or the tool name, every word, in any case", () => {
    expect(names("NOTE", "all")).toEqual(["list_notes", "add_note", "clear_notes"]);
    expect(names("delete", "all")).toEqual(["clear_notes"]);
    expect(names("clear everything", "all")).toEqual(["clear_notes"]);
    expect(names("saves", "all")).toEqual([]);
  });

  it("narrows to one rule, alone or with a search", () => {
    expect(names("", "off")).toEqual(["clear_notes"]);
    expect(names("note", "ask")).toEqual(["add_note"]);
    expect(modeCounts(notes.tools)).toEqual({ allow: 1, ask: 1, off: 1 });
  });
});

describe("shownMode", () => {
  const tool = notes.tools[1]!;

  it("shows the rule being sent, and the last confirmed one after a failed save", () => {
    expect(shownMode(tool, undefined)).toBe("ask");
    expect(shownMode(tool, { phase: "saving", mode: "off" })).toBe("off");
    expect(shownMode(tool, { phase: "failed", mode: "off", message: "offline" })).toBe("ask");
    expect(shownMode(tool, { phase: "saved", later: true })).toBe("ask");
  });
});

describe("answers that arrive out of order", () => {
  const later = "2026-12-06T00:00:05.000Z";
  // A save confirmed Ask for list_notes after the refresh below was written.
  const saved: MatterBotConnection = {
    ...notes,
    updatedAt: later,
    tools: notes.tools.map((tool) =>
      tool.name === "list_notes" ? { ...tool, mode: "ask" } : tool,
    ),
  };
  const refreshed: MatterBotConnection = {
    ...notes,
    tools: [...notes.tools.slice(0, 2), { name: "pin_note", readOnly: false, mode: "ask" }],
  };

  it("a newer answer replaces what the page holds", () => {
    expect(mergeStored(undefined, notes)).toBe(notes);
    expect(mergeStored(notes, saved)).toBe(saved);
  });

  it("an older refresh brings its tool list without undoing a rule confirmed since", () => {
    const merged = mergeStored(saved, refreshed);
    expect(merged.tools.map((tool) => `${tool.name}:${tool.mode}`)).toEqual([
      "list_notes:ask",
      "add_note:ask",
      "pin_note:ask",
    ]);
    expect(merged.updatedAt).toBe(later);
  });

  it("a save's answer changes only its own tool", () => {
    const answer: MatterBotConnection = {
      ...notes,
      updatedAt: later,
      tools: notes.tools.map((tool) => ({ ...tool, mode: "off" })),
    };
    const merged = mergeToolRule(notes, answer, "add_note");
    expect(merged.tools.map((tool) => tool.mode)).toEqual(["allow", "off", "off"]);
    expect(merged.updatedAt).toBe(later);
    // A tool the answer no longer lists leaves the page as it was.
    expect(mergeToolRule(notes, { ...answer, tools: [] }, "add_note")).toBe(notes);
  });
});
