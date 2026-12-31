import { EnvironmentId, RunId, ThreadId, TurnItemId } from "@t3tools/contracts/baseSchemas";
import type {
  OrchestrationV2ProjectedTurnItem,
  OrchestrationV2RuntimeRequest,
  OrchestrationV2TurnItem,
} from "@t3tools/contracts/orchestrationV2";
import * as DateTime from "effect/DateTime";
import { describe, expect, it } from "vite-plus/test";

import { mSource as m } from "gt-react-native";
import { sendRequestAnswer } from "./answeredRequests";
import {
  afterUnanswered,
  approvalLayout,
  approvalOptions,
  approvalOutcome,
} from "./approvalOptions";
import {
  chatAiStatusChangesAtOnce,
  chatAiStatusPhase,
  chatRequestWaitSpans,
  chatUserWaitMs,
} from "./chatAiStatus";
import {
  isViewedImagePathArgument,
  resolveWorkStepViewedImage,
  workStepHasImages,
  workStepOutputImages,
  workStepOutputNoteKind,
  workStepViewedImagePath,
} from "./workStepImages";

it("keeps a single answer in flight across card replacements and allows retry after failure", async () => {
  const thread = { environmentId: EnvironmentId.make("host"), threadId: ThreadId.make("chat") };
  const other = { ...thread, environmentId: EnvironmentId.make("another-host") };
  const first = Promise.withResolvers<{ _tag: "Failure" }>();
  const success = async () => ({ _tag: "Success" }) as const;
  const pending = sendRequestAnswer(thread, "approval", "accept", () => first.promise);
  expect(sendRequestAnswer(thread, "approval", "decline", success)).toBeNull();
  expect(await sendRequestAnswer(other, "approval", "accept", success)).toEqual({
    _tag: "Success",
  });
  first.resolve({ _tag: "Failure" });
  await pending;
  expect(await sendRequestAnswer(thread, "approval", "decline", success)).toEqual({
    _tag: "Success",
  });
  expect(sendRequestAnswer(thread, "approval", "accept", success)).toBeNull();
  expect(await sendRequestAnswer(thread, "question", "answered", success)).toEqual({
    _tag: "Success",
  });
});

const at = DateTime.makeUnsafe("2026-12-02T10:00:00.000Z");
const threadId = ThreadId.make("thread");
const base = (id: string, status: OrchestrationV2TurnItem["status"] = "completed") => ({
  id: TurnItemId.make(id),
  threadId,
  runId: RunId.make("run"),
  nodeId: null,
  providerThreadId: null,
  providerTurnId: null,
  nativeItemRef: null,
  parentItemId: null,
  ordinal: 1,
  status,
  title: null,
  startedAt: at,
  completedAt: at,
  updatedAt: at,
});

const entries = (items: ReadonlyArray<OrchestrationV2TurnItem>) =>
  items.map((item, position): OrchestrationV2ProjectedTurnItem => ({
    position,
    visibility: "local",
    sourceThreadId: threadId,
    sourceItemId: item.id,
    item,
  }));

// Only the type matters to these rules.
const user = (id: string) =>
  ({ ...base(id), type: "user_message", text: "Go" }) as unknown as OrchestrationV2TurnItem;

const command = (
  id: string,
  status: OrchestrationV2TurnItem["status"],
): OrchestrationV2TurnItem => ({
  ...base(id, status),
  type: "command_execution",
  input: "vp test run",
});

const reply = (id: string, streaming: boolean) =>
  ({
    ...base(id, streaming ? "running" : "completed"),
    type: "assistant_message",
    text: "Done",
    streaming,
  }) as unknown as OrchestrationV2TurnItem;

const resolve = m;

describe("approvalOptions", () => {
  it("offers the Mac's four answers when the provider names none", () => {
    expect(approvalOptions(undefined, resolve).map((option) => option.decision)).toEqual([
      "accept",
      "acceptForSession",
      "decline",
      "cancel",
    ]);
  });

  it("lays Decline and Approve side by side with the rest behind them, and stacks other answers", () => {
    expect(
      approvalLayout([
        { decision: "accept", label: "Yes" },
        { decision: "decline", label: "No" },
      ]).kind,
    ).toBe("pair");
    const own = approvalLayout(approvalOptions(undefined, resolve));
    expect(own).toMatchObject({
      kind: "pair",
      deny: { decision: "decline" },
      allow: { decision: "accept" },
      more: [{ decision: "acceptForSession" }, { decision: "cancel" }],
    });
    const stack = approvalLayout([
      { decision: "cancel", label: "No" },
      { decision: "decline", label: "Not now" },
    ]);
    expect(stack.kind === "stack" && stack.options.at(-1)?.decision).toBe("decline");
  });

  it("reads a settled request's outcome", () => {
    expect(approvalOutcome({ status: "resolved", decision: "acceptForSession" })).toBe("allowed");
    expect(approvalOutcome({ status: "resolved", decision: "cancel" })).toBe("denied");
    expect(approvalOutcome({ status: "expired" })).toBe("expired");
    expect(approvalOutcome({ status: "cancelled" })).toBe("cancelled");
    expect(approvalOutcome(null)).toBe("closed");
  });

  it("tells a request the agent carried on without from one that stopped its turn", () => {
    const request = { id: "ask", type: "approval_request", runId: "run" };
    const reply = { id: "reply", type: "assistant_message", runId: "run" };
    const message = { id: "next", type: "user_message", runId: "later" };
    expect(afterUnanswered([request], request)).toBe("last");
    expect(afterUnanswered([request, reply, message], request)).toBe("wentOn");
    expect(afterUnanswered([request, message, reply], request)).toBe("movedOn");
    expect(afterUnanswered([request, { ...reply, runId: "other" }], request)).toBe("last");
  });
});

describe("chatAiStatusPhase", () => {
  const nowMs = DateTime.toEpochMillis(at);

  it("names the running tool of the live turn", () => {
    expect(
      chatAiStatusPhase(entries([user("u"), command("c", "running")]), {
        awaitingUser: false,
        nowMs,
      }),
    ).toBe("running");
  });

  it("thinks when nothing runs, and asks for input while a request waits", () => {
    const turn = entries([command("old", "running"), user("u"), command("c", "completed")]);
    expect(chatAiStatusPhase(turn, { awaitingUser: false, nowMs })).toBe("thinking");
    expect(chatAiStatusPhase(turn, { awaitingUser: true, nowMs })).toBe("input");
  });

  it("keeps Writing between a turn's last reply and its end, not Thinking", () => {
    const turn = entries([user("u"), reply("r", false)]);
    expect(chatAiStatusPhase(turn, { awaitingUser: false, nowMs: nowMs + 500 })).toBe("writing");
    expect(chatAiStatusPhase(turn, { awaitingUser: false, nowMs: nowMs + 60_000 })).toBe(
      "thinking",
    );
    expect(chatAiStatusPhase(entries([user("u")]), { awaitingUser: false, nowMs })).toBe(
      "thinking",
    );
  });
});

describe("chatUserWaitMs", () => {
  const ms = (offset: number) => DateTime.makeUnsafe(DateTime.toEpochMillis(at) + offset);
  const ask = (
    id: string,
    from: number,
    to: number | null,
    status: OrchestrationV2TurnItem["status"] = to === null ? "waiting" : "completed",
  ) =>
    ({
      ...base(id, status),
      type: "user_input_request",
      requestId: id,
      questions: [],
      startedAt: ms(from),
      completedAt: to === null ? null : ms(to),
      updatedAt: ms(to ?? from),
    }) as unknown as OrchestrationV2TurnItem;
  const start = DateTime.toEpochMillis(at);

  it("leaves out the time a question waited on the reader", () => {
    const turn = entries([user("u"), ask("q", 10_000, 70_000), command("c", "running")]);
    expect(chatUserWaitMs(turn, start, start + 90_000)).toBe(60_000);
  });

  it("counts an open question up to now, so the time holds while it waits", () => {
    const turn = entries([user("u"), ask("q", 10_000, null)]);
    expect(chatUserWaitMs(turn, start, start + 40_000)).toBe(30_000);
    expect(chatUserWaitMs(turn, start, start + 50_000)).toBe(40_000);
  });

  it("counts overlapping requests once and ignores waits before the turn", () => {
    const approval = {
      ...ask("a", 20_000, 80_000),
      type: "approval_request",
    } as unknown as OrchestrationV2TurnItem;
    const turn = entries([ask("old", -30_000, -10_000), ask("q", 10_000, 50_000), approval]);
    expect(chatUserWaitMs(turn, start, start + 100_000)).toBe(70_000);
  });

  it("ends an answered request without a completion at its last update", () => {
    const answered = { ...ask("q", 10_000, null, "completed"), updatedAt: ms(25_000) };
    expect(chatUserWaitMs(entries([answered]), start, start + 60_000)).toBe(15_000);
  });

  it("stops the clock for a request shown as a card, with no turn item", () => {
    const request = (
      kind: OrchestrationV2RuntimeRequest["kind"],
      from: number,
      to: number | null,
      status: OrchestrationV2RuntimeRequest["status"] = to === null ? "pending" : "resolved",
    ) => ({ kind, status, createdAt: ms(from), resolvedAt: to === null ? null : ms(to) });
    const spans = chatRequestWaitSpans([
      request("user_input", 10_000, 40_000),
      request("command", 30_000, 60_000),
      request("auth_refresh", 70_000, 90_000),
      request("dynamic_tool_call", 70_000, 90_000),
      request("permission", 70_000, null, "expired"),
      request("file-change", 80_000, null),
    ]);
    const turn = entries([user("u"), command("c", "running")]);
    // 10–60 s answered, then 80 s to now still open; auth and tool calls never wait on the reader.
    expect(chatUserWaitMs(turn, start, start + 100_000, spans)).toBe(70_000);
  });

  it("counts a card's wait and the same question's turn item once", () => {
    const turn = entries([user("u"), ask("q", 10_000, 70_000)]);
    const spans = chatRequestWaitSpans([
      { kind: "user_input", status: "resolved", createdAt: ms(10_000), resolvedAt: ms(70_000) },
    ]);
    expect(chatUserWaitMs(turn, start, start + 90_000, spans)).toBe(60_000);
  });
});

describe("chatAiStatusChangesAtOnce", () => {
  it("shows a request, its answer and a reply starting at once, and holds the other phases", () => {
    expect(chatAiStatusChangesAtOnce("thinking", "input")).toBe(true);
    expect(chatAiStatusChangesAtOnce("input", "thinking")).toBe(true);
    expect(chatAiStatusChangesAtOnce("thinking", "writing")).toBe(true);
    expect(chatAiStatusChangesAtOnce("writing", "thinking")).toBe(false);
    expect(chatAiStatusChangesAtOnce("thinking", "running")).toBe(false);
  });
});

describe("workStepImages", () => {
  const childThreadId = ThreadId.make("subagent-thread");
  const tool = (
    overrides: Partial<Extract<OrchestrationV2TurnItem, { type: "dynamic_tool" }>>,
  ): Extract<OrchestrationV2TurnItem, { type: "dynamic_tool" }> => ({
    ...base("tool-1"),
    type: "dynamic_tool",
    toolName: "Read",
    input: undefined,
    output: undefined,
    ...overrides,
  });

  it("extracts viewedImagePath explicitly or from a read tool's image path input, skipping live, failed, and Aside steps", () => {
    expect(
      workStepViewedImagePath(
        tool({ toolName: "view_image", viewedImagePath: ".t3/proof/old-landscape-open.jpg" }),
      ),
    ).toBe(".t3/proof/old-landscape-open.jpg");
    expect(
      workStepViewedImagePath(
        tool({ toolName: "Read", input: { file_path: ".t3/proof/old-landscape-open.jpg" } }),
      ),
    ).toBe(".t3/proof/old-landscape-open.jpg");
    expect(workStepViewedImagePath(tool({ input: { path: "src/index.ts" } }))).toBeNull();
    expect(
      workStepViewedImagePath(
        tool({ toolName: "Write", input: { path: ".t3/proof/old-landscape-open.jpg" } }),
      ),
    ).toBeNull();
    expect(
      workStepViewedImagePath(
        tool({ status: "running", viewedImagePath: ".t3/proof/old-landscape-open.jpg" }),
      ),
    ).toBeNull();
    expect(
      workStepViewedImagePath(
        tool({ status: "failed", viewedImagePath: ".t3/proof/old-landscape-open.jpg" }),
      ),
    ).toBeNull();
    expect(
      workStepViewedImagePath(tool({ viewedImagePath: "/aside/shot.png" }), { external: true }),
    ).toBeNull();
  });

  it("keeps relative viewed paths relative on foreign threads with unknown worktrees and binds sourceThreadId", () => {
    const resolved = resolveWorkStepViewedImage(
      tool({ viewedImagePath: ".t3/proof/old-landscape-open.jpg" }),
      { external: false, threadId: childThreadId, workspaceRoot: null },
    );
    expect(resolved?.asset.resource).toEqual({
      _tag: "media-file",
      threadId: childThreadId,
      path: ".t3/proof/old-landscape-open.jpg",
    });
    expect(resolved?.asset.alt).toBe("old-landscape-open.jpg");
  });

  it("resolves tool-output-image resources for screenshot/MCP tools and marks steps expandable", () => {
    const screenshot = tool({
      toolName: "device_screenshot",
      input: undefined,
      output: [{ type: "image", mimeType: "image/jpeg", data: "AAAA" }],
    });
    const sourceItemId = TurnItemId.make("child-item-1");
    expect(
      workStepOutputImages(screenshot, { threadId: childThreadId, itemId: sourceItemId }),
    ).toEqual([
      {
        resource: {
          _tag: "tool-output-image",
          threadId: childThreadId,
          itemId: sourceItemId,
          index: 0,
        },
        name: "image-1.jpg",
        mimeType: "image/jpeg",
      },
    ]);
    expect(
      workStepOutputImages(
        screenshot,
        { threadId: childThreadId, itemId: sourceItemId },
        { hasViewedImage: true },
      ),
    ).toEqual([]);
    expect(
      workStepHasImages(screenshot, {
        external: false,
        threadId: childThreadId,
        itemId: sourceItemId,
        workspaceRoot: "/repo",
      }),
    ).toBe(true);
    expect(
      workStepHasImages(
        tool({ toolName: "view_image", input: undefined, viewedImagePath: "shot.png" }),
        {
          external: false,
          threadId,
          itemId: TurnItemId.make("view-1"),
          workspaceRoot: "/repo",
        },
      ),
    ).toBe(true);
  });

  it("matches tappable path arguments and suppresses 'No output.' when images are present", () => {
    expect(
      isViewedImagePathArgument(
        "path",
        ".t3/proof/old-landscape-open.jpg",
        "/worktree/.t3/proof/old-landscape-open.jpg",
      ),
    ).toBe(true);
    expect(
      isViewedImagePathArgument(
        "prompt",
        ".t3/proof/old-landscape-open.jpg",
        ".t3/proof/old-landscape-open.jpg",
      ),
    ).toBe(false);
    expect(
      workStepOutputNoteKind({
        text: null,
        hasMedia: true,
        fetches: false,
        fetched: false,
        hasResponse: false,
        error: null,
        live: false,
      }),
    ).toBeNull();
    expect(
      workStepOutputNoteKind({
        text: null,
        hasMedia: false,
        fetches: false,
        fetched: false,
        hasResponse: false,
        error: null,
        live: false,
      }),
    ).toBe("no-output");
    expect(
      workStepOutputNoteKind({
        text: null,
        hasMedia: false,
        fetches: true,
        fetched: false,
        hasResponse: false,
        error: null,
        live: false,
      }),
    ).toBe("loading");
  });
});
