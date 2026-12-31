import { MessageId, ThreadId, TurnItemId } from "@t3tools/contracts/baseSchemas";
import type { AsideSession } from "@t3tools/contracts/matterAside";
import type { OrchestrationV2TurnItem } from "@t3tools/contracts/orchestrationV2";
import * as DateTime from "effect/DateTime";
import { describe, expect, it } from "vite-plus/test";

import {
  ASIDE_ACTIVE_POLL_MS,
  ASIDE_DEFAULT_LAUNCH_CHOICES,
  ASIDE_DEFAULT_LAUNCH_OPTIONS,
  ASIDE_IDLE_POLL_MS,
  asideAnswerPrompt,
  asideLiveDetails,
  mergeAsideList,
  updateAsideList,
  asideLaunchBody,
  asideQuestionId,
  asideLaunchOptions,
  asideMediaPathOfViewed,
  asideSendMode,
  asideSessionIdOfThread,
  asideTranscriptPollDelay,
  asideFileNameOfPath,
  isAsideFilePath,
  formatAsideModelLabel,
  formatAsideModelName,
  isAsideUnread,
  parseAsideSeen,
  withAsideSeen,
  groupAsideSessions,
  isAsideMediaPath,
  mergeAsideRows,
  withAsideImages,
} from "./index.ts";

const session = (
  id: string,
  activity: AsideSession["activity"],
  updatedAt: string,
  parentId?: string,
): AsideSession => ({
  id,
  parentId: parentId ?? null,
  title: id,
  status: "idle",
  activity,
  model: null,
  source: null,
  startedInMatter: false,
  onAsideChatList: true,
  createdAt: updatedAt,
  updatedAt,
  readAt: null,
});

describe("asideSendMode", () => {
  it("starts a turn on an idle or failed chat", () => {
    expect(asideSendMode("idle", false)).toBe("resume");
    expect(asideSendMode("failed", true)).toBe("resume");
  });

  it("queues while running unless the user interrupts", () => {
    expect(asideSendMode("running", false)).toBe("queue");
    expect(asideSendMode("running", true)).toBe("steer");
  });

  it("answers a waiting question by steering", () => {
    expect(asideSendMode("needs_input", false)).toBe("steer");
  });
});

describe("isAsideUnread", () => {
  const at = (minute: number) => `2026-01-01T00:${String(minute).padStart(2, "0")}:00.000Z`;
  const chat = (updatedAt: string, readAt: string | null) => ({
    ...session("a", "idle", updatedAt),
    readAt,
  });

  it("reads as unread until opened in Aside or in Matter after its last update", () => {
    expect(isAsideUnread(chat(at(5), null), null)).toBe(true);
    expect(isAsideUnread(chat(at(5), at(3)), null)).toBe(true);
    expect(isAsideUnread(chat(at(5), at(5)), null)).toBe(false);
    // Opened in Matter: Aside's own readAt stays behind.
    expect(isAsideUnread(chat(at(5), at(3)), at(5))).toBe(false);
    expect(isAsideUnread(chat(at(5), null), at(5))).toBe(false);
    // New activity since either open.
    expect(isAsideUnread(chat(at(8), at(3)), at(5))).toBe(true);
  });

  it("keeps a chat that waits on the user unread", () => {
    expect(isAsideUnread({ ...chat(at(5), at(5)), activity: "needs_input" }, at(5))).toBe(true);
  });
});

describe("asideTranscriptPollDelay", () => {
  it("polls fast while a turn runs, waits on the user, or just after a send", () => {
    expect(asideTranscriptPollDelay("running", false)).toBe(ASIDE_ACTIVE_POLL_MS);
    expect(asideTranscriptPollDelay("needs_input", false)).toBe(ASIDE_ACTIVE_POLL_MS);
    expect(asideTranscriptPollDelay("idle", true)).toBe(ASIDE_ACTIVE_POLL_MS);
    expect(asideTranscriptPollDelay("idle", false)).toBe(ASIDE_IDLE_POLL_MS);
  });
});

describe("asideAnswerPrompt", () => {
  const pending = {
    toolCallId: "call_1",
    questions: [
      {
        header: "Store",
        question: "Which store?",
        options: [
          { label: "Target", description: null },
          { label: "Costco", description: "Cheaper in bulk" },
        ],
      },
      { header: null, question: "Delivery date?", options: [] },
    ],
  };
  const store = asideQuestionId("call_1", 0);
  const date = asideQuestionId("call_1", 1);

  it("waits until every question is answered", () => {
    expect(asideAnswerPrompt(pending, { [store]: { selectedOptionValues: ["Costco"] } })).toBe(
      null,
    );
  });

  it("joins one line per question with the chosen label or typed text", () => {
    expect(
      asideAnswerPrompt(pending, {
        [store]: { selectedOptionValues: ["Costco"] },
        [date]: { customAnswer: " Friday " },
      }),
    ).toBe("Which store?: Costco\nDelivery date?: Friday");
  });

  it("sends the bare answer to a single question", () => {
    const single = {
      toolCallId: "call_2",
      questions: [
        { header: null, question: "Go?", options: [{ label: "Yes", description: null }] },
      ],
    };
    expect(
      asideAnswerPrompt(single, {
        [asideQuestionId("call_2", 0)]: { selectedOptionValues: ["Yes"] },
      }),
    ).toBe("Yes");
  });
});

describe("groupAsideSessions", () => {
  it("nests live subagents under their chat, which then counts as working", () => {
    const groups = groupAsideSessions(
      [
        session("a", "idle", "2026-12-09T09:00:00Z"),
        session("b", "idle", "2026-12-09T10:00:00Z"),
        session("a1", "running", "2026-12-09T09:01:00Z", "a"),
        session("a2", "idle", "2026-12-09T09:02:00Z", "a"),
        session("x1", "running", "2026-12-09T09:03:00Z", "gone"),
      ],
      new Map([
        [
          "b",
          [
            {
              id: "b1",
              title: "Compare",
              status: "running",
              activity: "running",
              model: null,
              startedAt: "2026-12-09T10:01:00Z",
              finishedAt: null,
            },
          ],
        ],
      ]),
    );
    expect(groups.map((group) => [group.session.id, group.activity])).toEqual([
      ["b", "running"],
      ["a", "running"],
    ]);
    expect(groups[1]?.liveChildren.map((child) => child.id)).toEqual(["a1"]);
    expect(groups[0]?.liveChildren.map((child) => child.title)).toEqual(["Compare"]);
  });

  it("lifts a chat whose subagent waits on the user", () => {
    const [group] = groupAsideSessions([
      session("a", "running", "2026-12-09T09:00:00Z"),
      session("a1", "needs_input", "2026-12-09T09:01:00Z", "a"),
    ]);
    expect(group?.activity).toBe("needs_input");
  });
});

describe("adapter", () => {
  it("names the chat a subagent row opens", () => {
    expect(asideSessionIdOfThread("aside:s_child")).toBe("s_child");
    expect(asideSessionIdOfThread("thread-1")).toBe(null);
    expect(asideSessionIdOfThread(null)).toBe(null);
  });

  it("fetches only screenshots behind the Aside routes", () => {
    expect(isAsideMediaPath("/api/mattr/aside/sessions/s_1/media/ab12")).toBe(true);
    expect(isAsideMediaPath("/api/mattr/tasks/shot.png")).toBe(false);
    expect(isAsideMediaPath("/api/mattr/aside/../tasks.png")).toBe(false);
    expect(isAsideMediaPath("screens/shot.png")).toBe(false);
  });

  it("knows the files an answer links by the route the server wrote", () => {
    const path = `/api/mattr/aside/sessions/s_1/files/${"a".repeat(64)}/sent%20mail.jpg`;
    expect(isAsideFilePath(path)).toBe(true);
    expect(asideFileNameOfPath(path)).toBe("sent mail.jpg");
    expect(isAsideFilePath("/api/mattr/aside/sessions/s_1/media/ab12")).toBe(false);
    expect(isAsideFilePath("/Users/me/.aside/u/0/sessions/x/.internal/a.jpg")).toBe(false);
  });

  it("puts a tool row's first screenshot on it for the timeline", () => {
    const time = DateTime.makeUnsafe("2026-12-09T09:00:00.000Z");
    const base = {
      threadId: ThreadId.make("aside:s_1"),
      runId: null,
      nodeId: null,
      providerThreadId: null,
      providerTurnId: null,
      nativeItemRef: null,
      parentItemId: null,
      ordinal: 0,
      status: "completed",
      title: null,
      startedAt: time,
      completedAt: time,
      updatedAt: time,
    } as const;
    const items: Array<OrchestrationV2TurnItem> = [
      { ...base, id: TurnItemId.make("tool"), type: "dynamic_tool", toolName: "repl", input: "" },
      {
        ...base,
        id: TurnItemId.make("reply"),
        type: "assistant_message",
        messageId: MessageId.make("m"),
        text: "Done",
        streaming: false,
      },
    ];
    const [tool, reply] = withAsideImages(items, [
      { itemId: "tool", path: "/api/mattr/aside/sessions/s_1/media/aa", mimeType: "image/jpeg" },
      { itemId: "tool", path: "/api/mattr/aside/sessions/s_1/media/bb", mimeType: "image/png" },
    ]);
    const viewed = tool?.type === "dynamic_tool" ? tool.viewedImagePath : undefined;
    expect(viewed).toBe("/api/mattr/aside/sessions/s_1/media/aa#image.jpg");
    expect(asideMediaPathOfViewed(viewed ?? "")).toBe("/api/mattr/aside/sessions/s_1/media/aa");
    expect(reply).toBe(items[1]);
  });

  it("keeps only Aside's defaults without an options route", () => {
    expect(asideLaunchOptions(null)).toBe(ASIDE_DEFAULT_LAUNCH_OPTIONS);
  });

  it("sends only the choices that differ from Aside's defaults and are offered", () => {
    const options = asideLaunchOptions({
      defaultModel: {
        id: "anthropic/opus",
        provider: "anthropic",
        modelId: "opus",
        thinkingLevel: "medium",
        speed: null,
      },
      models: ["openai/gpt", "anthropic/opus"],
      efforts: ["low", "medium", "ultrabrowse"],
      speeds: ["default", "fast"],
      permissions: ["guard", "full-access"],
      defaultPermission: "full-access",
      profiles: [
        { id: "work", label: "Work", connected: true },
        { id: "home", label: "Home", connected: false },
      ],
    });
    expect(options.models.map((model) => model.id)).toEqual(["anthropic/opus", "openai/gpt"]);
    expect(options.defaults).toMatchObject({
      model: "anthropic/opus",
      effort: "medium",
      speed: "default",
      permission: "full-access",
    });
    expect(
      asideLaunchBody(
        "Find flights",
        {
          ...ASIDE_DEFAULT_LAUNCH_CHOICES,
          model: "anthropic/opus",
          effort: "ultrabrowse",
          speed: "fast",
          permission: "guard",
          profile: "home",
          incognito: true,
        },
        options,
      ),
    ).toEqual({
      prompt: "Find flights",
      effort: "ultrabrowse",
      speed: "fast",
      permission: "guard",
      incognito: true,
    });
  });
});

describe("mergeAsideRows", () => {
  const time = DateTime.makeUnsafe("2026-12-09T09:00:00.000Z");
  const reply = (id: string, text: string): OrchestrationV2TurnItem => ({
    threadId: ThreadId.make("aside:s_1"),
    runId: null,
    nodeId: null,
    providerThreadId: null,
    providerTurnId: null,
    nativeItemRef: null,
    parentItemId: null,
    ordinal: 0,
    status: "completed",
    title: null,
    startedAt: time,
    completedAt: time,
    updatedAt: time,
    id: TurnItemId.make(id),
    type: "assistant_message",
    messageId: MessageId.make(id),
    text,
    streaming: false,
  });

  it("keeps the rows of items that read the same, and the list when nothing moved", () => {
    const first = mergeAsideRows(null, { unchanged: false, turnItems: [reply("a", "Hi")] });
    expect(mergeAsideRows(first, { unchanged: true, turnItems: [] })).toBe(first);
    expect(mergeAsideRows(first, { unchanged: false, turnItems: [reply("a", "Hi")] })).toBe(first);
    const grown = mergeAsideRows(first, {
      unchanged: false,
      turnItems: [reply("a", "Hi"), reply("b", "There")],
    });
    expect(grown[0]).toBe(first[0]);
    expect(grown[1]?.position).toBe(1);
    const edited = mergeAsideRows(grown, {
      unchanged: false,
      turnItems: [reply("a", "Hello"), reply("b", "There")],
    });
    expect(edited[0]).not.toBe(grown[0]);
    expect(edited[1]).toBe(grown[1]);
  });
});

describe("formatAsideModelName", () => {
  it("words Aside's model ids as people say them", () => {
    expect(formatAsideModelName("openai/gpt-6.2-sol")).toBe("GPT-6.2 Sol");
    expect(formatAsideModelName("anthropic/claude-opus-5-5")).toBe("Claude Opus 5.5");
    expect(formatAsideModelName("gpt-6-luna")).toBe("GPT-6 Luna");
    expect(formatAsideModelName("gpt-4o")).toBe("GPT-4o");
    expect(formatAsideModelName("o4-mini")).toBe("o4 Mini");
    expect(formatAsideModelLabel("gpt-6.2-sol", "High")).toBe("GPT-6.2 Sol · High");
  });
});

describe("withAsideSeen", () => {
  it("keeps the newest showing and returns the same record when nothing is newer", () => {
    const seen = withAsideSeen({}, "a", "2026-12-09T09:00:00Z");
    expect(withAsideSeen(seen, "a", "2026-12-09T08:00:00Z")).toBe(seen);
    expect(withAsideSeen(seen, "a", "2026-12-09T10:00:00Z")).toEqual({ a: "2026-12-09T10:00:00Z" });
    expect(parseAsideSeen({ a: "x", b: 1 })).toEqual({ a: "x" });
  });
});

describe("Aside session updates", () => {
  it("keeps the question and timer across unchanged reads until the turn ends", () => {
    const previous = {
      pendingQuestion: { toolCallId: "ask", questions: [] },
      workStartedAt: "2026-12-11T12:00:00Z",
    };
    const read = {
      unchanged: true,
      pendingQuestion: null,
      workStartedAt: null,
      session: session("a", "needs_input", previous.workStartedAt),
    };
    expect(asideLiveDetails(previous, read)).toEqual(previous);
    expect(
      asideLiveDetails(previous, {
        ...read,
        session: session("a", "idle", previous.workStartedAt),
      }),
    ).toEqual({ pendingQuestion: null, workStartedAt: null });
  });

  it("publishes a launch once, follows completion and never re-inserts an archived chat from a late transcript", () => {
    const chat = session("a", "running", "2026-12-11T12:00:00Z");
    const done = session("a", "idle", "2026-12-11T12:01:00Z");
    const launched = updateAsideList(null, chat, true);
    expect(launched).toEqual([chat]);
    expect(updateAsideList(launched, chat, true)).toBe(launched);
    expect(updateAsideList(launched, done)).toEqual([done]);
    expect(updateAsideList([done], chat)).toEqual([done]);
    expect(updateAsideList([], done)).toEqual([]);
    const older = { ...chat, updatedAt: "2026-12-11T13:00:00+02:00" };
    expect(updateAsideList([done], older)).toEqual([done]);
    const remote = { ...done, id: "new" };
    const launching = { ...chat, id: "launch" };
    const removed = { ...done, id: "archived" };
    const before = [chat, removed];
    const current = [done, launching];
    expect(
      mergeAsideList(before, current, [removed, remote, chat], (id) => id === launching.id),
    ).toEqual([launching, remote, done]);
    expect(mergeAsideList(current, current, [remote], () => false)).toEqual([remote]);
  });
});
