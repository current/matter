import type { MatterBotConnection, MatterBotConnectionServer } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  connectionAccess,
  filterTools,
  mergeStored,
  mergeToolRule,
  modeCounts,
  saveEffect,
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

  it("puts a sign-in a whole-server model can't do before the tools listed earlier", () => {
    const signedOut = { ...notes, listError: "401", listErrorKind: "sign_in" as const };
    expect(connectionAccess(signedOut, on, false).kind).toBe("signIn");
    expect(connectionAccess({ ...signedOut, tools: [] }, on, false).kind).toBe("signIn");
    // Claude and Codex sign in from a chat and keep the rules.
    expect(connectionAccess(signedOut, on, true).kind).toBe("rules");
    expect(saveEffect(signedOut, "add_note", "allow", on, false, false)).toBe("kept");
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
    expect(shownMode(tool, { phase: "saved", effect: "later" })).toBe("ask");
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

describe("saveEffect", () => {
  const withRule = (tool: string, mode: "allow" | "ask" | "off"): MatterBotConnection => ({
    ...notes,
    tools: notes.tools.map((entry) => (entry.name === tool ? { ...entry, mode } : entry)),
  });

  it("a per-tool model gets every rule, at once or once its working session ends", () => {
    expect(saveEffect(withRule("add_note", "allow"), "add_note", "ask", on, true, false)).toBe(
      "now",
    );
    expect(saveEffect(withRule("add_note", "allow"), "add_note", "ask", on, true, true)).toBe(
      "later",
    );
  });

  it("a whole-server model only keeps Allow and Ask, even while it is working", () => {
    const noneOff = withRule("clear_notes", "ask");
    expect(saveEffect(noneOff, "add_note", "allow", on, false, true)).toBe("kept");
    // The server is already left out by another Off rule: one more changes nothing.
    expect(saveEffect(withRule("add_note", "off"), "add_note", "ask", on, false, true)).toBe(
      "kept",
    );
  });

  it("a whole-server model's access changes with the Off rule that leaves the server out", () => {
    expect(saveEffect(notes, "clear_notes", "ask", on, false, false)).toBe("now");
    expect(saveEffect(notes, "clear_notes", "ask", on, false, true)).toBe("later");
    // The last Off rule is lifted: the server is back.
    expect(saveEffect(withRule("clear_notes", "ask"), "clear_notes", "off", on, false, true)).toBe(
      "later",
    );
  });

  it("a rule for a server that is off or gone is only kept", () => {
    expect(saveEffect(notes, "add_note", "allow", { ...on, enabled: false }, true, true)).toBe(
      "kept",
    );
    expect(saveEffect(notes, "add_note", "allow", undefined, false, false)).toBe("kept");
  });
});
