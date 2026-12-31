import { describe, expect, it } from "@effect/vitest";
import { ThreadId } from "@t3tools/contracts/baseSchemas";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";

import { claudeCloudHistoryEvents, splitClaudeCloudHistory } from "./claudeCloudHistory.ts";

const at = (second: number) => `2026-01-01T00:00:${String(second).padStart(2, "0")}.000Z`;
const user = (uuid: string, second: number, content: unknown) => ({
  type: "user",
  uuid,
  created_at: at(second),
  parent_tool_use_id: null,
  message: { role: "user", content },
});
const assistant = (uuid: string, second: number, block: unknown) => ({
  type: "assistant",
  uuid,
  created_at: at(second),
  parent_tool_use_id: null,
  message: { id: `msg_${uuid}`, role: "assistant", content: [block] },
});
const result = (uuid: string, second: number) => ({
  type: "result",
  subtype: "success",
  is_error: false,
  uuid,
  created_at: at(second),
});

const finished = [
  user("u1", 1, "First question"),
  assistant("a1", 2, { type: "text", text: "First answer" }),
  result("r1", 3),
];
const going = [
  user("u2", 4, "Second question"),
  assistant("a2", 5, { type: "tool_use", id: "t1", name: "Bash", input: { command: "ls" } }),
];

describe("importing a session's history", () => {
  it("leaves the turn that is going to the live thread, and only that one", () => {
    const live = splitClaudeCloudHistory([...finished, ...going], true);
    expect(live.history).toEqual(finished);
    expect(live.prompt).toEqual({ uuid: "u2", text: "Second question" });

    const settled = splitClaudeCloudHistory([...finished, ...going], false);
    expect(settled.history).toHaveLength(5);
    expect(settled.prompt).toBeNull();
  });

  it("shows the user's words without what Matter added around them for the session", () => {
    const added = [
      "<matter_note>Pull first.</matter_note>",
      "[Matter: this message came through Matter's tools, not from the user typing in this chat.]",
      "Read it",
      '<attached_file name="a.txt">\nline\n</attached_file>',
      "<matter_note>Author commits as me.</matter_note>",
    ].join("\n\n");
    const live = splitClaudeCloudHistory([...finished, user("u2", 4, added)], true);
    expect(live.prompt).toEqual({ uuid: "u2", text: "Read it" });
  });

  it("reads a turn woken by background work from the message before it", () => {
    const woken = splitClaudeCloudHistory(
      [...finished, assistant("a2", 5, { type: "text", text: "It finished." })],
      true,
    );
    expect(woken.prompt).toEqual({ uuid: "u1", text: "First question" });
    expect(woken.history).toEqual([]);
  });

  it("gives every item the same id each time, no run, and an end", () => {
    const events = () =>
      claudeCloudHistoryEvents({
        sessionId: "session_1",
        threadId: ThreadId.make("claude-cloud:session_1"),
        providerInstanceId: ProviderInstanceId.make("claudeCloud"),
        events: [...finished, ...going],
      });
    const first = events();
    expect(events().map((event) => event.id)).toEqual(first.map((event) => event.id));
    expect(new Set(first.map((event) => event.id)).size).toBe(first.length);

    const items = first.flatMap((event) =>
      event.type === "turn-item.updated" ? [event.payload] : [],
    );
    expect(items.map((item) => item.type)).toEqual(
      expect.arrayContaining(["user_message", "assistant_message", "command_execution"]),
    );
    expect(items.every((item) => item.runId === null)).toBe(true);
    expect(items.some((item) => ["running", "pending", "waiting"].includes(item.status))).toBe(
      false,
    );
  });
});
