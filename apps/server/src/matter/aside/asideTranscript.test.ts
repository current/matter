import { describe, expect, it } from "@effect/vitest";
import { OrchestrationV2TurnItem } from "@t3tools/contracts/orchestrationV2";
import * as DateTime from "effect/DateTime";
import * as Schema from "effect/Schema";

import type { AsideEventRow } from "./asideStore.ts";
import { asideAnswerFileTargets, mapAsideEvents } from "./asideTranscript.ts";

const SESSION = "TestSession00001";
const encodeItems = Schema.encodeUnknownSync(Schema.Array(OrchestrationV2TurnItem));
const T0 = Date.UTC(2026, 0, 1);

/** Builds an event log shaped like Aside's `bayside_events`, one second apart. */
function log() {
  const events: Array<AsideEventRow> = [];
  const add = (kind: string, body: Record<string, unknown>) => {
    const seq = events.length + 1;
    events.push({ seq, at: T0 + seq * 1_000, kind, body: { kind, ...body } });
  };
  return {
    events,
    input: (requestId: string, text: string, mode = "prompt") =>
      add("input", {
        requestId,
        mode,
        message: { role: "user", content: [{ type: "text", text }], timestamp: 0 },
      }),
    turnStart: (turnId: string, requestId?: string) =>
      add("turnStart", { turnId, ...(requestId === undefined ? {} : { requestId }) }),
    place: (turnId: string, requestId: string) => add("place", { turnId, requestId }),
    turnEnd: (turnId: string, status = "done", extra: Record<string, unknown> = {}) =>
      add("turnEnd", { turnId, status, ...extra }),
    assistant: (turnId: string, content: ReadonlyArray<unknown>) =>
      add("message", { turnId, message: { role: "assistant", content, stopReason: "stop" } }),
    result: (turnId: string, toolCallId: string, toolName: string, text: string, isError = false) =>
      add("message", {
        turnId,
        message: {
          role: "toolResult",
          toolCallId,
          toolName,
          content: [{ type: "text", text }],
          isError,
        },
      }),
    custom: (data: Record<string, unknown>) => add("custom", { type: "aside.message", data }),
    /** A tool result with Aside's `details` and an image block shown in the chat. */
    richResult: (
      turnId: string,
      toolCallId: string,
      toolName: string,
      details: Record<string, unknown>,
      imageRef?: string,
    ) =>
      add("message", {
        turnId,
        message: {
          role: "toolResult",
          toolCallId,
          toolName,
          content: [{ type: "text", text: "ok" }],
          details:
            imageRef === undefined
              ? details
              : {
                  ...details,
                  display: [{ type: "image", mimeType: "image/jpeg", data: "", ref: imageRef }],
                },
          isError: false,
        },
      }),
  };
}

const call = (id: string, name: string, args: unknown) => ({
  type: "toolCall",
  id,
  name,
  arguments: args,
});

const map = (events: ReadonlyArray<AsideEventRow>) =>
  mapAsideEvents({ sessionId: SESSION, events });

describe("mapAsideEvents", () => {
  it("maps a finished turn to timeline items with a run id", () => {
    const l = log();
    l.custom({ role: "turn-lifecycle", event: "started", turnId: "t1" });
    l.input("r1", "Find my order");
    l.turnStart("t1", "r1");
    l.custom({ role: "system-message", content: "Relevant skill docs are available." });
    l.assistant("t1", [
      { type: "thinking", thinking: "" },
      { type: "thinking", thinking: "**Checking the inbox**" },
      { type: "text", text: "Looking in Gmail." },
      call("c1", "repl", { title: "Search Gmail", code: "await gmail.search('order')" }),
    ]);
    l.result("t1", "c1", "repl", "1 thread found");
    l.assistant("t1", [{ type: "text", text: "It shipped." }]);
    l.turnEnd("t1");

    const mapping = map(l.events);
    expect(() => encodeItems(mapping.turnItems)).not.toThrow();
    expect(mapping.turnItems.map((item) => item.type)).toEqual([
      "user_message",
      "reasoning",
      "assistant_message",
      "dynamic_tool",
      "assistant_message",
    ]);
    // Aside logs no thinking time, so a thought gets no duration rather than a made-up one.
    expect(mapping.turnItems[1]).toMatchObject({ status: "completed", completedAt: null });
    const tool = mapping.turnItems[3]!;
    expect(tool).toMatchObject({
      type: "dynamic_tool",
      toolName: "repl",
      title: "Search Gmail",
      input: "await gmail.search('order')",
      output: "1 thread found",
      status: "completed",
    });
    expect(mapping.turnItems.every((item) => item.threadId === `aside:${SESSION}`)).toBe(true);
    expect(mapping.turnItems.every((item) => item.runId === `aside:${SESSION}:run:0`)).toBe(true);
    expect(mapping).toMatchObject({ activity: "idle", pendingQuestion: null, workStartedAt: null });
  });

  it("shows steers where Aside places them and queued follow-ups at their turn", () => {
    const l = log();
    l.input("r1", "Count to forty");
    l.turnStart("t1", "r1");
    l.input("q1", "Then say done", "followUp");
    l.input("s1", "Stop at ten", "steer");
    l.assistant("t1", [{ type: "text", text: "1 2 3" }]);
    l.place("t1", "s1");
    l.assistant("t1", [{ type: "text", text: "Stopped at ten." }]);
    l.turnEnd("t1");
    l.turnStart("t2", "q1");
    l.assistant("t2", [{ type: "text", text: "done" }]);
    l.input("s2", "Not placed yet", "steer");

    const texts = map(l.events).turnItems.map((item) =>
      item.type === "user_message"
        ? `user:${item.text}:${item.inputIntent}`
        : item.type === "assistant_message"
          ? item.text
          : item.type,
    );
    expect(texts).toEqual([
      "user:Count to forty:turn_start",
      "1 2 3",
      "user:Stop at ten:steer",
      "Stopped at ten.",
      "user:Then say done:queued_turn",
      "done",
      "user:Not placed yet:steer",
    ]);
  });

  it("reports a question the open turn waits on", () => {
    const l = log();
    l.input("r1", "Submit the homework");
    l.turnStart("t1", "r1");
    l.assistant("t1", [
      call("ask1", "ask_user_question", {
        questions: [
          {
            question: "Submit now?",
            header: "Submit",
            options: [
              { label: "Submit now", description: "Before the deadline" },
              { label: "Wait" },
            ],
          },
        ],
      }),
    ]);

    const mapping = map(l.events);
    expect(mapping.activity).toBe("needs_input");
    expect(mapping.pendingQuestion).toEqual({
      toolCallId: "ask1",
      questions: [
        {
          header: "Submit",
          question: "Submit now?",
          options: [
            { label: "Submit now", description: "Before the deadline" },
            { label: "Wait", description: null },
          ],
        },
      ],
    });
    expect(mapping.workStartedAt).toBe(DateTime.formatIso(DateTime.makeUnsafe(T0 + 2_000)));
    expect(mapping.turnItems.every((item) => item.runId === null)).toBe(true);

    l.result("t1", "ask1", "ask_user_question", "User responses: Submit now");
    expect(map(l.events)).toMatchObject({ activity: "running", pendingQuestion: null });
  });

  it("ends failed and stopped turns with their own rows", () => {
    const l = log();
    l.input("r1", "Check the account");
    l.turnStart("t1", "r1");
    l.assistant("t1", [call("b1", "bash", { title: "Listing files", command: "ls" })]);
    l.turnEnd("t1", "stopped", { reason: "stopped by the user" });
    l.input("r2", "Try again");
    l.turnStart("t2", "r2");
    l.turnEnd("t2", "failed", { providerErrorMessage: "You have hit your usage limit." });

    const mapping = map(l.events);
    expect(mapping.activity).toBe("failed");
    const [, bash, stopped, , failed] = mapping.turnItems;
    expect(bash).toMatchObject({
      type: "command_execution",
      title: "Listing files",
      input: "ls",
      status: "interrupted",
    });
    expect(stopped).toMatchObject({ type: "run_interrupt_result", message: "Stopped" });
    expect(failed).toMatchObject({
      type: "error",
      failure: { class: "usage_limit", message: "You have hit your usage limit." },
    });
  });

  it("merges write_todos into a plan and shows web tools as searches", () => {
    const l = log();
    l.input("r1", "Compare prices");
    l.turnStart("t1", "r1");
    l.assistant("t1", [
      call("w1", "write_todos", {
        todos: [
          { id: "a", content: "Search stores", status: "in_progress" },
          { id: "b", content: "Compare", status: "pending" },
        ],
      }),
      call("s1", "websearch", { objective: "prices", search_queries: ["oil price", "oil sale"] }),
      call("f1", "webfetch", { url: "https://example.com/item" }),
    ]);
    l.result("t1", "f1", "webfetch", "Item page text");
    l.assistant("t1", [
      call("w2", "write_todos", { merge: true, todos: [{ id: "a", status: "completed" }] }),
    ]);

    const items = map(l.events).turnItems;
    expect(() => encodeItems(items)).not.toThrow();
    const plans = items.filter((item) => item.type === "todo_list");
    expect(plans.at(-1)).toMatchObject({
      steps: [
        { id: "todo-a", text: "Search stores", status: "completed" },
        { id: "todo-b", text: "Compare", status: "pending" },
      ],
    });
    expect(items.find((item) => item.id.endsWith(":s1"))).toMatchObject({
      type: "web_search",
      patterns: ["oil price", "oil sale"],
      status: "running",
    });
    expect(items.find((item) => item.id.endsWith(":f1"))).toMatchObject({
      type: "web_search",
      patterns: ["https://example.com/item"],
      results: [{ url: "https://example.com/item", snippet: "Item page text" }],
    });
  });

  it("shows subagents with their child chat and live status", () => {
    const l = log();
    l.input("r1", "Sweep two stores");
    l.turnStart("t1", "r1");
    l.assistant("t1", [
      call("sa", "subagent", { action: "spawn", description: "Store A", prompt: "Sweep A" }),
      call("sb", "subagent", { action: "spawn", description: "Store B", prompt: "Sweep B" }),
    ]);
    l.richResult("t1", "sa", "subagent", { taskId: "ChildA0000000001", status: "running" });
    l.richResult("t1", "sb", "subagent", { taskId: "ChildB0000000001", status: "running" });
    l.assistant("t1", [call("w", "subagent_wait", { task_ids: ["ChildA0000000001"] })]);
    l.richResult("t1", "w", "subagent_wait", {
      results: [{ taskId: "ChildA0000000001", status: "idle", result: "A is done." }],
    });
    l.assistant("t1", [
      call("ra", "subagent", { action: "resume", task_id: "ChildA0000000001", prompt: "Add more" }),
    ]);
    l.richResult("t1", "ra", "subagent", { taskId: "ChildA0000000001", status: "running" });
    l.turnEnd("t1");

    const children = new Map([
      [
        "ChildA0000000001",
        { title: "Store A", activity: "running" as const, status: "running", finishedAt: null },
      ],
      [
        "ChildB0000000001",
        { title: "Store B", activity: "idle" as const, status: "interrupted", finishedAt: null },
      ],
    ]);
    const items = mapAsideEvents({ sessionId: SESSION, events: l.events, children }).turnItems;
    expect(() => encodeItems(items)).not.toThrow();
    const subagents = items.filter((item) => item.type === "subagent");
    expect(
      subagents.map((item) => [item.title, item.childThreadId, item.status, item.result]),
    ).toEqual([
      ["Store A", "aside:ChildA0000000001", "completed", "A is done."],
      ["Store B", "aside:ChildB0000000001", "interrupted", null],
      ["Store A", "aside:ChildA0000000001", "running", null],
    ]);
    expect(subagents[0]).toMatchObject({ driver: "aside", origin: "provider_native" });
  });

  it("lists the images tool results showed", () => {
    const l = log();
    l.input("r1", "Screenshot it");
    l.turnStart("t1", "r1");
    l.assistant("t1", [
      call("c1", "repl", { title: "Take a screenshot", code: "await page.screenshot()" }),
    ]);
    l.richResult("t1", "c1", "repl", {}, `media/${"a".repeat(64)}`);
    expect(map(l.events).images).toEqual([
      {
        itemId: `aside:${SESSION}:c1`,
        ref: `media/${"a".repeat(64)}`,
        mimeType: "image/jpeg",
      },
    ]);
  });

  it("points an answer's local images and files at the files route", () => {
    const folder = "/home/u/.aside/u/0/sessions/2026-01-01_TestSession00001";
    const served = new Map([
      [`${folder}/.internal/sent mail.jpg`, "/served/1"],
      [`${folder}/artifacts/report.csv`, "/served/2"],
    ]);
    const l = log();
    l.input("r1", "Send it");
    l.turnStart("t1", "r1");
    l.assistant("t1", [
      {
        type: "text",
        text: [
          `Done.\n\n![Sent mail](${folder}/.internal/sent%20mail.jpg "Gmail")`,
          `Export: [report.csv](<file://${folder}/artifacts/report.csv>)`,
          `Elsewhere: ![x](/etc/hosts) and [site](https://example.com/a.png)`,
        ].join("\n"),
      },
    ]);
    l.turnEnd("t1");
    const asked: Array<string> = [];
    const mapping = mapAsideEvents({
      sessionId: SESSION,
      events: l.events,
      resolveFile: (path) => {
        asked.push(path);
        return served.get(path) ?? null;
      },
    });
    const answer = mapping.turnItems.find((item) => item.type === "assistant_message");
    expect(answer).toMatchObject({
      text: [
        `Done.\n\n![Sent mail](/served/1 "Gmail")`,
        "Export: [report.csv](/served/2)",
        "Elsewhere: ![x](/etc/hosts) and [site](https://example.com/a.png)",
      ].join("\n"),
    });
    expect(asked).toEqual([...served.keys(), "/etc/hosts"]);
    expect([...asideAnswerFileTargets(l.events)]).toEqual(asked);
  });

  it("keeps earlier ids and ordinals as the log grows", () => {
    const l = log();
    l.input("r1", "Hello");
    l.turnStart("t1", "r1");
    l.assistant("t1", [{ type: "text", text: "Hi" }]);
    const before = map(l.events).turnItems.map((item) => [item.id, item.ordinal]);
    l.turnEnd("t1");
    l.input("r2", "Again");
    l.turnStart("t2", "r2");
    const after = map(l.events).turnItems.map((item) => [item.id, item.ordinal]);
    expect(after.slice(0, before.length)).toEqual(before);
  });
});
