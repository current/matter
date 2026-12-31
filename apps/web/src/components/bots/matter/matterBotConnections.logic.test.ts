import type {
  MatterBotConnection,
  MatterBotConnectionServer,
} from "@t3tools/contracts/matterBotConnections";
import { describe, expect, it } from "vite-plus/test";

import {
  connectionAccess,
  connectionChoices,
  excludedOnWholeServer,
  gmailChoices,
  filterTools,
  mergeStored,
  mergeToolRule,
  modeCounts,
  saveEffect,
  saveKey,
  settledLaterSaves,
  shownMode,
  wholeServerChange,
  withSaved,
  type ToolSave,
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

  it("tells a sign-in that only listing needs from the bot's access", () => {
    const signedOut = { ...notes, listError: "401", listErrorKind: "sign_in" as const };
    // Rules from an earlier list still hold; listing again is what needs the sign-in.
    expect(connectionAccess(signedOut, on, true)).toEqual({ kind: "rules", listSignIn: true });
    expect(connectionAccess({ ...signedOut, tools: [] }, on, true)).toEqual({
      kind: "unlisted",
      listSignIn: true,
    });
    // Any other listing failure, or none, is not a sign-in.
    const timedOut = { ...notes, listError: "slow", listErrorKind: "timeout" as const };
    expect(connectionAccess(timedOut, on, true)).toEqual({ kind: "rules", listSignIn: false });
    expect(connectionAccess({ ...timedOut, tools: [] }, on, false)).toEqual({
      kind: "unlisted",
      listSignIn: false,
    });
    expect(connectionAccess(notes, on, true)).toEqual({ kind: "rules", listSignIn: false });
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
    expect(shownMode(tool, { phase: "saved", effect: "later", whole: null })).toBe("ask");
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

describe("wholeServerChange", () => {
  const noneOff: MatterBotConnection = {
    ...notes,
    tools: notes.tools.map((tool) => ({ ...tool, mode: "ask" })),
  };

  it("says which way the write moved a whole-server model's access", () => {
    // The Off rule that leaves the server out, at once or after the working session.
    expect(wholeServerChange(notes, on, false, "now")).toBe("out");
    expect(wholeServerChange(notes, on, false, "later")).toBe("out");
    // The last Off rule lifted.
    expect(wholeServerChange(noneOff, on, false, "later")).toBe("in");
  });

  it("says nothing when the write left that access as it was, or the model takes rules", () => {
    expect(wholeServerChange(notes, on, false, "kept")).toBeNull();
    expect(wholeServerChange(notes, on, true, "now")).toBeNull();
    expect(wholeServerChange(notes, undefined, false, "now")).toBeNull();
  });
});

describe("settledLaterSaves", () => {
  const later: ToolSave = { phase: "saved", effect: "later", whole: "out" };
  const saves = new Map<string, ToolSave>([
    [saveKey("notes", "clear_notes"), later],
    [saveKey("linear", "list_issues"), later],
    [saveKey("notes", "add_note"), { phase: "saved", effect: "now", whole: null }],
    [saveKey("notes", "list_notes"), { phase: "saving", mode: "ask" }],
  ]);

  it("drops the notes of servers a working session no longer holds back", () => {
    // The rule on notes was set back, so that session already runs what is saved.
    expect(settledLaterSaves(saves, ["linear"])).toEqual([saveKey("notes", "clear_notes")]);
    expect(settledLaterSaves(saves, [])).toEqual([
      saveKey("notes", "clear_notes"),
      saveKey("linear", "list_issues"),
    ]);
  });

  it("keeps them while the session still has the older rules, and never matches by prefix", () => {
    expect(settledLaterSaves(saves, ["notes", "linear"])).toEqual([]);
    expect(settledLaterSaves(saves, ["note", "linear"])).toEqual([saveKey("notes", "clear_notes")]);
  });
});

describe("withSaved", () => {
  const cameBack: ToolSave = { phase: "saved", effect: "now", whole: "in" };
  const leftOut: ToolSave = { phase: "saved", effect: "now", whole: "out" };
  const plain: ToolSave = { phase: "saved", effect: "kept", whole: null };

  it("lets only the last write that moved the server say so", () => {
    const saves = new Map<string, ToolSave>([
      [saveKey("notes", "clear_notes"), cameBack],
      [saveKey("notes", "list_notes"), plain],
      [saveKey("notes-archive", "clear_notes"), cameBack],
    ]);
    // Another tool set to Off: "Whole server available" on the first would now be false.
    expect([...withSaved(saves, "notes", "add_note", leftOut)]).toEqual([
      [saveKey("notes", "list_notes"), plain],
      [saveKey("notes-archive", "clear_notes"), cameBack],
      [saveKey("notes", "add_note"), leftOut],
    ]);
  });

  it("leaves the others alone when the write did not move the server", () => {
    const saves = new Map<string, ToolSave>([[saveKey("notes", "clear_notes"), leftOut]]);
    expect([...withSaved(saves, "notes", "add_note", plain)]).toEqual([
      [saveKey("notes", "clear_notes"), leftOut],
      [saveKey("notes", "add_note"), plain],
    ]);
  });
});

describe("connection setup", () => {
  it("keeps the project's disabled server and existing grant distinct from other matching servers", () => {
    const second = { ...on, name: "team", summary: "node notes.mjs", enabled: false };
    expect(connectionChoices([second, on], [notes], "NOTES")).toEqual([
      { server: on, granted: true, match: { kind: "text" } },
      { server: second, granted: false, match: { kind: "text" } },
    ]);
    expect(connectionChoices([second, on], [notes], "Delete notes")).toEqual([
      { server: on, granted: true, match: { kind: "tool", name: "clear_notes" } },
    ]);
  });

  it("distinguishes a possible Workspace server from the specific app tools it has listed", () => {
    const workspace = { name: "team", summary: "google-workspace-mcp", enabled: true };
    const generic = { ...workspace, name: "files", summary: "note storage" };
    const tools = [
      { name: "gcal_list_events", readOnly: true, mode: "off" },
      { name: "readSpreadsheetRange", readOnly: true, mode: "ask" },
      { name: "gdrive_search", readOnly: true, mode: "allow" },
    ] as const;
    const grant = { ...notes, server: "team", tools };
    const find = (q: string) =>
      connectionChoices([workspace, generic], [grant], q).map((row) => row.match);
    expect(connectionChoices([workspace], [], "Google Calendar")).toEqual([
      { server: workspace, granted: false, match: { kind: "workspace" } },
    ]);
    expect(find("Google Calendar")).toEqual([{ kind: "tool", name: "gcal_list_events" }]);
    expect(find("Google Sheets")).toEqual([{ kind: "tool", name: "readSpreadsheetRange" }]);
    expect(find("Google Drive search")).toEqual([{ kind: "tool", name: "gdrive_search" }]);
    expect(find("Google Docs")).toEqual([]);
    expect(find("Gmail")).toEqual([]);
    expect(find("calendar create")).toEqual([]);
    expect(
      connectionChoices([{ ...generic, summary: "Outlook Calendar" }], [], "Google Calendar"),
    ).toEqual([]);
  });

  it("previews exactly the available servers that a switch to whole-server access leaves out", () => {
    const signedOut = {
      ...notes,
      server: "mail",
      tools: [],
      listError: "401",
      listErrorKind: "sign_in" as const,
    };
    expect(
      excludedOnWholeServer(
        [
          notes,
          signedOut,
          { ...notes, server: "disabled" },
          { ...notes, server: "removed" },
          { ...notes, server: "ready", tools: [] },
        ],
        [
          on,
          { ...on, name: "mail" },
          { ...on, name: "disabled", enabled: false },
          { ...on, name: "ready" },
        ],
      ),
    ).toEqual(["notes", "mail"]);
  });

  it("keeps Gmail sources distinct, hides other sessions and never replaces a host binding", () => {
    const host = {
      email: "work@example.com",
      source: "host",
      connector: "Claude Code",
      maxMode: "read",
    } as const;
    const session = { ...host, source: "session", botId: "rex", connector: "Codex · Rex" };
    const other = { ...session, source: "other", botId: "ivy", email: "private@example.com" };
    const found = [other, host, session];
    expect(gmailChoices(found, [], null).choices).toEqual([host]);
    expect(gmailChoices([...found, { ...host }], [], "rex")).toEqual({
      choices: [session],
      alreadyBound: false,
      ambiguous: true,
    });
    expect(gmailChoices(found, [{ email: host.email, grants: [] }], "rex")).toEqual({
      choices: [host, session],
      alreadyBound: false,
      ambiguous: false,
    });
    expect(
      gmailChoices(
        found,
        [{ email: "WORK@example.com", connector: "Codex · Ivy", botId: "ivy", grants: [] }],
        "rex",
      ),
    ).toEqual({
      choices: [],
      alreadyBound: true,
      ambiguous: false,
    });
  });
});
