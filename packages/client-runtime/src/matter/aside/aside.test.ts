import type { AsideSession } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  ASIDE_ACTIVE_POLL_MS,
  ASIDE_DEFAULT_LAUNCH_CHOICES,
  ASIDE_DEFAULT_LAUNCH_OPTIONS,
  ASIDE_IDLE_POLL_MS,
  asideAnswerPrompt,
  asideLaunchBody,
  asideQuestionId,
  asideSendMode,
  asideSessionIdOfThread,
  asideTranscriptChildren,
  asideTranscriptPollDelay,
  groupAsideSessions,
  isAsideMediaPath,
  readAsideLaunchOptions,
} from "./index.ts";

const session = (
  id: string,
  activity: AsideSession["activity"],
  updatedAt: string,
  parentId?: string,
): AsideSession =>
  ({
    id,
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
    ...(parentId === undefined ? {} : { parentId }),
  }) as AsideSession;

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
          asideTranscriptChildren({
            children: [{ id: "b1", title: "Compare", status: "running", startedAt: "t" }],
          }),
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
    expect(isAsideMediaPath("/api/mattr/aside/sessions/s_1/media/shot-2.png")).toBe(true);
    expect(isAsideMediaPath("/api/mattr/tasks/shot.png")).toBe(false);
    expect(isAsideMediaPath("/api/mattr/aside/../tasks.png")).toBe(false);
    expect(isAsideMediaPath("screens/shot.png")).toBe(false);
  });

  it("reads Aside's defaults when the server has no options", () => {
    expect(readAsideLaunchOptions(null)).toBe(ASIDE_DEFAULT_LAUNCH_OPTIONS);
    expect(readAsideLaunchOptions({ models: "nope" }).efforts).toContain("ultrabrowse");
  });

  it("sends only the choices that differ from Aside's defaults and are offered", () => {
    const options = readAsideLaunchOptions({
      models: [{ id: "anthropic/opus", label: "Opus" }, "openai/gpt"],
      speeds: ["fast", "standard"],
      permissions: [{ id: "guard" }, { id: "full", label: "Full access" }],
      profiles: [{ id: "work", name: "Work" }],
      defaults: { model: "anthropic/opus", permission: "guard", effort: "medium" },
    });
    expect(options.models.map((model) => [model.id, model.label])).toEqual([
      ["anthropic/opus", "Opus"],
      ["openai/gpt", null],
    ]);
    expect(
      asideLaunchBody(
        "Find flights",
        {
          ...ASIDE_DEFAULT_LAUNCH_CHOICES,
          model: "anthropic/opus",
          effort: "ultrabrowse",
          permission: "full",
          profile: "personal",
          incognito: true,
        },
        options,
      ),
    ).toEqual({
      prompt: "Find flights",
      effort: "ultrabrowse",
      permission: "full",
      incognito: true,
    });
  });
});
