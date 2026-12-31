import { describe, expect, it } from "vite-plus/test";

import { GuestMessageId, ScheduledTaskId } from "@t3tools/contracts/baseSchemas";
import { ComposerContextId } from "@t3tools/contracts/composerContext";

import { resolveUserMessageFileCards, resolveUserMessagePresentation } from "./userMessage.ts";

describe("resolveUserMessageFileCards", () => {
  const file = {
    type: "file" as const,
    id: "report",
    name: "report.pdf",
    mimeType: "application/pdf",
    sizeBytes: 1024,
  };
  const record = {
    ...file,
    version: 1 as const,
    kind: "file" as const,
    contextId: ComposerContextId.make("report"),
    label: file.name,
    attachmentId: file.id,
  };
  const context = { version: 1 as const, records: [record] };
  const reference = "[report.pdf](t3-context://v1/file/report)";

  it("shows file cards for bare attachments and bound file references", () => {
    for (const text of ["", " \n", reference]) {
      expect(resolveUserMessageFileCards({ text, attachments: [file], context })).toEqual([file]);
    }
    expect(
      resolveUserMessageFileCards({
        text: `${reference}\n${reference}`,
        attachments: [file],
        context,
      }),
    ).toEqual([file]);
  });

  it("keeps words and unavailable or non-file references in the bubble", () => {
    for (const text of [
      `read ${reference}`,
      "[missing.pdf](t3-context://v1/file/missing)",
      "[report.pdf](t3-context://v1/mention/report)",
    ]) {
      expect(resolveUserMessageFileCards({ text, attachments: [file], context })).toBeNull();
    }
    expect(resolveUserMessageFileCards({ text: reference, attachments: [file] })).toBeNull();
    expect(
      resolveUserMessageFileCards({
        text: reference,
        attachments: [file],
        context: {
          version: 1,
          records: [
            {
              version: 1,
              kind: "file",
              contextId: record.contextId,
              label: file.name,
              payload: {},
            },
          ],
        },
      }),
    ).toBeNull();
    expect(
      resolveUserMessageFileCards({
        text: reference,
        attachments: [{ ...file, id: "other" }],
        context,
      }),
    ).toBeNull();
  });
});

describe("resolveUserMessagePresentation", () => {
  it("identifies a watch retry only within its own scheduled task", () => {
    const original = { role: "user", text: "retry", scheduledTaskId: ScheduledTaskId.make("rain") };
    const id = "scheduled-task-message:rain:200:retry:100:scheduled";
    expect(resolveUserMessagePresentation({ ...original, id })).toMatchObject({
      attribution: "automation",
      watchRetry: true,
      text: original.text,
    });
    for (const other of [id.replace("rain", "wind"), id.replace("200:retry:", ""), id + ":retry"]) {
      expect(resolveUserMessagePresentation({ ...original, id: other }).watchRetry).toBeUndefined();
    }
    expect(resolveUserMessagePresentation({ role: "user", text: id, id }).attribution).toBeNull();
  });

  it("shows a bot assignment’s sender and brief only for a direct agent delivery", () => {
    const value = {
      role: "user",
      id: "matter-assignment:f0d38f15-7301-4f0c-bc05-455a8f9abdd5",
      text: "From @teal\n\nPlease reply here with your final answer to this assignment.\n\nAdd the counts.\nKeep both dates.",
      senderThreadId: "origin",
      creationSource: "mcp",
      createdBy: "agent",
    } as const;
    expect(resolveUserMessagePresentation(value)).toMatchObject({
      text: "Add the counts.\nKeep both dates.",
      attribution: "agent",
      assignmentFrom: "@teal",
    });
    for (const different of [
      { id: "other" },
      { senderThreadId: undefined },
      { createdBy: "user" as const },
      { creationSource: "server" as const },
      { text: "From @teal\n\nA regular message" },
    ]) {
      const message = { ...value, ...different };
      const shown = resolveUserMessagePresentation(message);
      expect(shown.assignmentFrom).toBeUndefined();
      expect(shown.text).toBe(message.text);
    }
  });

  it("shows a guest's own words and name, not the attributed text the agent reads", () => {
    expect(
      resolveUserMessagePresentation({
        role: "user",
        createdBy: "user",
        text: "Message from guest Sam, sent by the owner:\n\nWhy?",
        context: {
          guest: {
            guestMessageId: GuestMessageId.make("guest-message:one"),
            name: "Sam",
            text: "Why?",
          },
        },
      }),
    ).toEqual({ text: "Why?", attribution: "guest", scheduledTaskId: undefined, guestName: "Sam" });
  });
});
