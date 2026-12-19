import {
  MATTER_BOT_UPKEEP_PROMPT,
  type OrchestrationV2ProjectedTurnItem,
} from "@t3tools/contracts";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import type { VoiceRelayOutcome } from "../../../island/voiceThreadRelay";
import {
  askBotTalkHost,
  BOT_TALK_HOST_ASK_MS,
  BOT_TALK_HOST_WAITING_POLL_MS,
  BOT_TALK_HOST_WAIT_POLL_MS,
  BOT_TALK_LATE_ANSWER_MS,
  BOT_TALK_STOPPED_WAIT_MS,
  botChatActivity,
  botTalkBaseline,
  botTalkProgress,
  botTalkRefusal,
  botTalkRefusedRequest,
  botTalkReply,
  botTalkRequests,
  botTalkSawResolved,
  botTalkUpkeepRuns,
  botTalkWaiting,
  botTalkWaitingNamed,
  type BotTalkRuns,
  followBotTalkHostWait,
  BOT_TALK_HOST_HELD_GAP_MS,
  followBotTalkReply,
  matterBotTalkVoice,
  noteBotTalkRequestsResolved,
  readBotTalkWaiting,
  readBotTalkWaitingIds,
  beginBotTalkHostRead,
  watchBotTalkWaiting,
} from "./matterBotTalkReply";

type Shell = Parameters<typeof botTalkReply>[1];

function item(position: number, fields: Record<string, unknown>): OrchestrationV2ProjectedTurnItem {
  return { position, item: fields } as unknown as OrchestrationV2ProjectedTurnItem;
}
const said = (position: number, text: string) => item(position, { type: "user_message", text });
const answer = (position: number, text: string, extra: Record<string, unknown> = {}) =>
  item(position, { type: "assistant_message", text, streaming: false, ...extra });

function shell(input: {
  runId?: string | null;
  status?: string;
  active?: boolean;
  approvals?: boolean;
}): Shell {
  return {
    latestRun:
      input.runId === null
        ? null
        : { runId: input.runId ?? "run-2", status: input.status ?? "completed" },
    runtime: { activeRunId: input.active ? (input.runId ?? "run-2") : null },
    hasPendingApprovals: input.approvals ?? false,
    hasPendingUserInput: false,
  } as unknown as Shell;
}

/** The chat's own run records once it has caught up with the shell: every run it names, ended. */
function caughtUp(items: ReadonlyArray<OrchestrationV2ProjectedTurnItem>, of: Shell): BotTalkRuns {
  const latest = of?.latestRun ?? null;
  const active = of?.runtime?.activeRunId ?? null;
  const named = items.flatMap((entry) => {
    const runId = (entry.item as { runId?: string | null }).runId;
    return runId ? [runId] : [];
  });
  return [...new Set([...named, ...(latest ? [latest.runId as string] : [])])].map((id) => ({
    id,
    status: id === active ? "running" : id === latest?.runId ? latest.status : "completed",
  }));
}
const reply = (
  items: ReadonlyArray<OrchestrationV2ProjectedTurnItem>,
  of: Shell,
  baseline: Parameters<typeof botTalkReply>[2],
  runs: BotTalkRuns | null = caughtUp(items, of),
) => botTalkReply(items, of, baseline, runs);

describe("botChatActivity", () => {
  it("follows the bot's chat while it works or waits on you", () => {
    expect(botChatActivity(shell({ active: true }), "idle")).toBe("working");
    expect(botChatActivity(shell({ active: true, approvals: true }), "working")).toBe("needs-you");
    expect(botChatActivity(shell({}), "working")).toBe("idle");
    expect(botChatActivity(shell({}), "failed")).toBe("failed");
    expect(botChatActivity(null, "working")).toBe("working");
    expect(botChatActivity(shell({ active: true }), "offline")).toBe("offline");
  });
});

describe("botTalkWaiting", () => {
  const at = (requestId: string, createdAt: string) => ({ requestId, createdAt });
  it("names the newest request of either kind, its subagents' included", () => {
    expect(botTalkWaiting({ approvals: [], questions: [], summary: [] })).toBeNull();
    expect(
      botTalkWaiting({
        approvals: [at("own", "2026-12-07T10:00:00Z"), at("child", "2026-12-07T10:05:00Z")],
        questions: [at("ask", "2026-12-07T10:01:00Z")],
        summary: ["approval"],
      }),
    ).toMatchObject({ kind: "approval", id: "child" });
    // A question asked after an older approval is the one to answer now.
    expect(
      botTalkWaiting({
        approvals: [at("own", "2026-12-07T10:00:00Z")],
        questions: [at("ask", "2026-12-07T10:09:00Z")],
        summary: ["approval"],
      }),
    ).toMatchObject({ kind: "question", id: "ask" });
    expect(
      botTalkWaiting({
        approvals: [],
        questions: [at("ask", "2026-12-07T10:09:00Z")],
        summary: [],
      }),
    ).toMatchObject({ kind: "question", id: "ask" });
    // Of the questions, the one the composer shows first: the oldest.
    expect(
      botTalkWaiting({
        approvals: [],
        questions: [at("later", "2026-12-07T10:09:00Z"), at("first", "2026-12-07T10:02:00Z")],
        summary: ["question"],
      }),
    ).toMatchObject({ kind: "question", id: "first" });
  });

  it("names the chat that asks, when it is not the bot's own", () => {
    const asker = { environmentId: "env-1", threadId: "child-thread" } as never;
    expect(
      botTalkWaiting({
        approvals: [{ ...at("child", "2026-12-07T10:05:00Z"), asker }],
        questions: [],
        summary: [],
      }),
    ).toEqual({ kind: "approval", id: "child", asker });
    expect(
      botTalkWaiting({
        approvals: [at("own", "2026-12-07T10:05:00Z")],
        questions: [],
        summary: [],
      }),
    ).toEqual({ kind: "approval", id: "own", asker: null });
  });

  it("counts a request the summaries know of before it loads", () => {
    expect(
      botTalkWaiting({
        approvals: [],
        questions: [at("ask", "2026-12-07T10:09:00Z")],
        summary: ["approval"],
      }),
    ).toMatchObject({ kind: "approval", id: null });
    // A question not loaded yet is newer than a loaded approval.
    expect(
      botTalkWaiting({
        approvals: [at("own", "2026-12-07T10:00:00Z")],
        questions: [],
        summary: ["approval", "question"],
      }),
    ).toMatchObject({ kind: "question", id: null });
    expect(botTalkWaiting({ approvals: [], questions: [], summary: ["question"] })).toEqual({
      kind: "question",
      id: null,
      asker: null,
    });
  });
});

describe("botTalkRequests", () => {
  type Chat = Parameters<typeof botTalkRequests>[0];
  const thread = { environmentId: "env-1", threadId: "child" } as never;
  /** A subagent's chat: what its summary says, and when the run it works in began. */
  const child = (fields: {
    approvals?: boolean;
    /** When the approval its summary names was raised. */
    approvalAt?: string;
    question?: string;
    started?: string | null;
    /** No run goes in the chat, as its host says. */
    idle?: true;
  }): Chat["children"][number] =>
    ({
      environmentId: "env-1",
      id: "child",
      hasPendingApprovals: fields.approvals ?? false,
      pendingApprovalAt: fields.approvalAt ?? null,
      hasPendingUserInput: fields.question !== undefined,
      pendingUserInputAt: fields.question ?? null,
      runtime: fields.idle
        ? { activityStartedAt: null }
        : fields.started === null
          ? null
          : { activityStartedAt: fields.started },
    }) as never;
  const approval = (requestId: string, createdAt: string) => ({
    thread,
    approval: { requestId, createdAt },
  });
  const question = (requestId: string, createdAt: string) => ({
    thread,
    userInput: { requestId, createdAt },
  });
  const read = (chat: Partial<Chat>) =>
    botTalkWaiting(
      botTalkRequests({
        own: null,
        shell: null,
        children: [],
        childApprovals: [],
        childQuestions: [],
        ...chat,
      }),
    );

  it("counts a subagent's request only for the run that raised it", () => {
    const stale = approval("req-old", "2026-01-01T10:00:00.000Z");
    // Its run still goes: the approval waits, as its summary alone already said.
    const first = child({ approvals: true, started: "2026-01-01T09:59:00.000Z" });
    expect(read({ children: [first] })).toEqual({ kind: "approval", id: null, asker: null });
    expect(read({ children: [first], childApprovals: [stale] })?.id).toBe("req-old");
    // That run failed and a new one goes in the chat: what it left behind waits on nobody.
    const second = child({ approvals: true, started: "2026-01-01T10:05:00.000Z" });
    expect(read({ children: [second], childApprovals: [stale] })).toBeNull();
    // Nor does the roll-up on the bot's chat, which names no chat, bring it back.
    expect(
      read({
        shell: { pendingSubagentRequest: "approval" } as never,
        children: [second],
        childApprovals: [stale],
      }),
    ).toBeNull();
    // One the new run raised does, beside the stale one.
    expect(
      read({
        children: [second],
        childApprovals: [stale, approval("req-new", "2026-01-01T10:06:00.000Z")],
      }),
    ).toEqual({ kind: "approval", id: "req-new", asker: thread });
  });

  it("takes an approval an ended run left behind for stale from the summary alone", () => {
    // Reopening the chat: the child's approvals have not loaded, only its summary is here.
    const left = child({
      approvals: true,
      approvalAt: "2026-01-01T10:00:00.000Z",
      started: "2026-01-01T10:05:00.000Z",
    });
    expect(read({ children: [left] })).toBeNull();
    // No run goes there at all: the same.
    expect(
      read({
        children: [child({ approvals: true, approvalAt: "2026-01-01T10:00:00.000Z", idle: true })],
      }),
    ).toBeNull();
    // One the run that goes there raised waits, before it loads too.
    const live = child({
      approvals: true,
      approvalAt: "2026-01-01T10:06:00.000Z",
      started: "2026-01-01T10:05:00.000Z",
    });
    expect(read({ children: [live] })).toEqual({ kind: "approval", id: null, asker: null });
  });

  it("counts no approval of the chat's own while memory upkeep runs unsteered", () => {
    const own = {
      approvals: [{ requestId: "req-upkeep", createdAt: "2026-01-01T10:00:00.000Z" }],
      userInputs: [],
    } as never;
    const asking = { hasPendingApprovals: true } as never;
    expect(read({ own, shell: asking })?.id).toBe("req-upkeep");
    // Upkeep's own run: its host declines that approval; it is no card to answer.
    expect(read({ upkeep: true, own, shell: asking })).toBeNull();
    // A question, and a subagent's approval, still wait on you.
    const asked = {
      approvals: [],
      userInputs: [{ requestId: "ask", createdAt: "2026-01-01T10:00:00.000Z" }],
    } as never;
    expect(
      read({ upkeep: true, own: asked, shell: { hasPendingUserInput: true } as never })?.id,
    ).toBe("ask");
    const sub = child({ approvals: true, started: "2026-01-01T09:59:00.000Z" });
    expect(read({ upkeep: true, own, shell: asking, children: [sub] })?.kind).toBe("approval");
  });

  it("judges a subagent's question the same way, and counts what it cannot date", () => {
    const old = "2026-01-01T10:00:00.000Z";
    const again = child({ question: old, started: "2026-01-01T10:05:00.000Z" });
    expect(read({ children: [again], childQuestions: [question("ask-old", old)] })).toBeNull();
    const live = child({ question: old, started: "2026-01-01T09:00:00.000Z" });
    expect(read({ children: [live], childQuestions: [question("ask-old", old)] })?.id).toBe(
      "ask-old",
    );
    // A run whose start the app doesn't know, and a roll-up with no asking chat known.
    const undated = child({ approvals: true, started: null });
    expect(read({ children: [undated], childApprovals: [approval("req", old)] })?.id).toBe("req");
    expect(read({ shell: { pendingSubagentRequest: "approval" } as never })?.kind).toBe("approval");
  });
});

describe("botTalkRequests in a chat no run goes in", () => {
  it("counts nothing a side chat still holds once its run ended, as the bot's host judges", () => {
    const thread = { environmentId: "env-1", threadId: "side" } as never;
    const side = (activityStartedAt: string | null | undefined, question = false) =>
      ({
        environmentId: "env-1",
        id: "side",
        hasPendingApprovals: !question,
        hasPendingUserInput: question,
        pendingUserInputAt: question ? "2026-01-01T10:00:00.000Z" : null,
        runtime: { activityStartedAt },
      }) as never;
    const read = (child: never, loaded: boolean) =>
      botTalkWaiting(
        botTalkRequests({
          own: null,
          shell: null,
          children: [child],
          childApprovals: loaded
            ? [{ thread, approval: { requestId: "req", createdAt: "2026-01-01T10:00:00.000Z" } }]
            : [],
          childQuestions: [],
        } as never),
      );
    // Its run ended with the card unanswered: nothing waits there, loaded or only summarised.
    expect(read(side(null), true)).toBeNull();
    expect(read(side(null), false)).toBeNull();
    expect(read(side(null, true), false)).toBeNull();
    expect(read(side(undefined, true), false)?.kind).toBe("question");
    // A host too old to say when a run began leaves it counted.
    expect(read(side(undefined), true)?.id).toBe("req");
    expect(read(side(undefined), false)?.kind).toBe("approval");
  });
});

describe("botTalkUpkeepRuns", () => {
  const runs = [
    { id: "run-ask", userMessageId: "matter-bot:bot-1:voice:abc" },
    { id: "run-upkeep", userMessageId: "matter-bot:bot-1:upkeep:run-ask" },
  ];
  const message = (
    runId: string,
    messageId: string,
    text = MATTER_BOT_UPKEEP_PROMPT,
    extra: Record<string, unknown> = {},
  ) =>
    item(1, {
      type: "user_message",
      runId,
      messageId,
      text,
      createdBy: "system",
      attachments: [],
      ...extra,
    });
  it("is the run memory upkeep started, until anyone steers or edits it", () => {
    const own = message("run-upkeep", "matter-bot:bot-1:upkeep:run-ask");
    expect(botTalkUpkeepRuns("run-upkeep", runs, [own])).toBe(true);
    // Its message not loaded yet, or edited into other work while it queued: the user's.
    expect(botTalkUpkeepRuns("run-upkeep", runs, [])).toBe(false);
    const edited = message("run-upkeep", "matter-bot:bot-1:upkeep:run-ask", "Deploy to prod.");
    expect(botTalkUpkeepRuns("run-upkeep", runs, [edited])).toBe(false);
    // A file added to it, or upkeep's id and words sent by a client.
    const id = "matter-bot:bot-1:upkeep:run-ask";
    const attached = message("run-upkeep", id, undefined, { attachments: [{ id: "f" }] });
    expect(botTalkUpkeepRuns("run-upkeep", runs, [attached])).toBe(false);
    const forged = message("run-upkeep", id, undefined, { createdBy: "user" });
    expect(botTalkUpkeepRuns("run-upkeep", runs, [forged])).toBe(false);
    // A run someone asked for, no run, and a chat whose runs are not here yet.
    expect(botTalkUpkeepRuns("run-ask", runs, [])).toBe(false);
    expect(botTalkUpkeepRuns(null, runs, [])).toBe(false);
    expect(botTalkUpkeepRuns("run-upkeep", null, [])).toBe(false);
    // Words steered into it make it the user's: what it asks then waits on them.
    const steered = message("run-upkeep", "message-typed");
    expect(botTalkUpkeepRuns("run-upkeep", runs, [own, steered])).toBe(false);
  });
});

describe("botTalkRefusedRequest", () => {
  const refused = { kind: "approval", id: "req-refused", asker: null } as const;
  it("names the request a refusal named for as long as it waits", () => {
    // Shown beside a newer card, or known only by the host's word: still the one named.
    expect(botTalkRefusedRequest(refused, ["req-refused", "req-newer"], false, false)).toBe(
      refused,
    );
    expect(botTalkRefusedRequest(refused, [], true, false)).toBe(refused);
    // A later check names another: that is not word this one was answered.
    expect(botTalkRefusedRequest(refused, [], true, false)).toBe(refused);
    // Answered, or nothing waits: what else waits is named in its turn.
    expect(botTalkRefusedRequest(refused, ["req-refused"], true, true)).toBeNull();
    expect(botTalkRefusedRequest(refused, ["req-newer"], false, false)).toBeNull();
    expect(botTalkRefusedRequest(null, ["req-newer"], false, false)).toBeNull();
    expect(botTalkRefusedRequest({ ...refused, id: null }, [], false, false)).toBeNull();
  });
});

describe("botTalkWaitingNamed", () => {
  const held = { kind: "approval", id: "req-refused", asker: null } as const;
  it("names the request the host refused words for where the app knows only its kind", () => {
    const summary = { kind: "approval", id: null, asker: null } as const;
    expect(botTalkWaitingNamed(summary, held)).toBe(held);
    // Another kind, or a card the app has loaded, is the app's to name.
    const question = { kind: "question", id: null, asker: null } as const;
    expect(botTalkWaitingNamed(question, held)).toBe(question);
    const loaded = { kind: "approval", id: "req-loaded", asker: null } as const;
    expect(botTalkWaitingNamed(loaded, held)).toBe(loaded);
    expect(botTalkWaitingNamed(null, held)).toBe(held);
    expect(botTalkWaitingNamed(null, null)).toBeNull();
  });
});

describe("followBotTalkHostWait", () => {
  const ref = { environmentId: "env-1", threadId: "host-wait-thread" } as never;
  const there = {
    error: "request_waiting",
    detail: "approval",
    request: { id: "req-there", environmentId: "env-2", threadId: "thread-there", label: "Studio" },
  } as const;
  const cleanups: Array<() => void> = [];
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => {
    for (const cleanup of cleanups.splice(0)) cleanup();
    vi.useRealTimers();
  });

  it("holds what the host says waits on a linked machine until the host says it cleared", async () => {
    let answer: Parameters<typeof followBotTalkHostWait>[1] = async () => ({ waiting: null });
    const read = vi.fn(() => answer());
    const stop = followBotTalkHostWait(ref, read);
    await vi.advanceTimersByTimeAsync(0);
    expect(readBotTalkWaiting(ref)).toBeNull();
    // A request there shows in no thread this app holds: the host's word is the card.
    answer = async () => ({ waiting: there });
    await vi.advanceTimersByTimeAsync(BOT_TALK_HOST_WAIT_POLL_MS);
    expect(readBotTalkWaiting(ref)).toEqual({
      kind: "approval",
      id: "req-there",
      asker: { environmentId: "env-2", threadId: "thread-there", label: "Studio" },
    });
    expect(readBotTalkWaitingIds(ref)).toEqual(["req-there"]);
    // A host that cannot tell, or cannot be asked, changes nothing; it is asked sooner meanwhile.
    answer = async () => ({ waiting: { error: "request_unknown" } });
    await vi.advanceTimersByTimeAsync(BOT_TALK_HOST_WAITING_POLL_MS);
    answer = async () => Promise.reject(new Error("offline"));
    await vi.advanceTimersByTimeAsync(BOT_TALK_HOST_WAITING_POLL_MS);
    expect(read).toHaveBeenCalledTimes(4);
    expect(readBotTalkWaiting(ref)?.id).toBe("req-there");
    // A request on the bot's own host is one this app shows itself: none is kept for it.
    answer = async () => ({
      waiting: {
        error: "request_waiting",
        detail: "approval",
        request: { id: "req-here", environmentId: null, threadId: "child-thread" },
      },
    });
    await vi.advanceTimersByTimeAsync(BOT_TALK_HOST_WAITING_POLL_MS);
    expect(readBotTalkWaiting(ref)).toBeNull();
    // A send the host refuses says so too. One that began before a newer answer was applied
    // comes back too late to undo it.
    const slow = beginBotTalkHostRead(ref);
    beginBotTalkHostRead(ref)(there);
    expect(readBotTalkWaiting(ref)?.id).toBe("req-there");
    slow(null);
    expect(readBotTalkWaiting(ref)?.id).toBe("req-there");
    // Talk ending ends the asking, and what was held; an answer still out then is not heard,
    // nor is it by a Talk opened on the bot again.
    const late = beginBotTalkHostRead(ref);
    stop();
    expect(readBotTalkWaiting(ref)).toBeNull();
    late(there);
    expect(readBotTalkWaiting(ref)).toBeNull();
    const again = followBotTalkHostWait(ref, read);
    late(there);
    expect(readBotTalkWaiting(ref)).toBeNull();
    again();
    await vi.advanceTimersByTimeAsync(BOT_TALK_HOST_WAIT_POLL_MS * 3);
    expect(read).toHaveBeenCalledTimes(6);
  });

  it("asks a host that names its answers again at once, and hears a change as the host sends it", async () => {
    const held: Array<{
      after: string | undefined;
      signal: AbortSignal | undefined;
      answer: (value: { waiting: typeof there | null; version: string } | Error) => void;
    }> = [];
    const read = vi.fn(
      (after?: string, signal?: AbortSignal) =>
        new Promise<{ waiting: typeof there | null; version: string }>((resolve, reject) =>
          held.push({
            after,
            signal,
            answer: (value) => (value instanceof Error ? reject(value) : resolve(value)),
          }),
        ),
    );
    const stop = followBotTalkHostWait(ref, read);
    await vi.advanceTimersByTimeAsync(0);
    held[0]!.answer({ waiting: null, version: "v1" });
    await vi.advanceTimersByTimeAsync(BOT_TALK_HOST_HELD_GAP_MS);
    // The next read names the answer it has; the host holds it until that changes.
    expect(held[1]!.after).toBe("v1");
    await vi.advanceTimersByTimeAsync(BOT_TALK_HOST_WAIT_POLL_MS * 4);
    expect(read).toHaveBeenCalledTimes(2);
    held[1]!.answer({ waiting: there, version: "v2" });
    await vi.advanceTimersByTimeAsync(0);
    expect(readBotTalkWaiting(ref)?.id).toBe("req-there");
    await vi.advanceTimersByTimeAsync(BOT_TALK_HOST_HELD_GAP_MS);
    expect(held[2]!.after).toBe("v2");
    // A held read that fails is not retried at once.
    held[2]!.answer(new Error("offline"));
    await vi.advanceTimersByTimeAsync(BOT_TALK_HOST_HELD_GAP_MS);
    expect(read).toHaveBeenCalledTimes(3);
    expect(readBotTalkWaiting(ref)?.id).toBe("req-there");
    await vi.advanceTimersByTimeAsync(BOT_TALK_HOST_WAITING_POLL_MS);
    expect(held[3]!.after).toBe("v2");
    // Talk ending lets go of the read still held.
    stop();
    expect(held[3]!.signal?.aborted).toBe(true);
  });

  it("does not let a held answer from before a newer read bring back an answered card", async () => {
    const held: Array<{
      after: string | undefined;
      answer: (value: { waiting: typeof there | null; version: string }) => void;
    }> = [];
    const read = vi.fn(
      (after?: string) =>
        new Promise<{ waiting: typeof there | null; version: string }>((resolve) =>
          held.push({ after, answer: resolve }),
        ),
    );
    cleanups.push(followBotTalkHostWait(ref, read));
    await vi.advanceTimersByTimeAsync(0);
    held[0]!.answer({ waiting: there, version: "v1" });
    await vi.advanceTimersByTimeAsync(BOT_TALK_HOST_HELD_GAP_MS);
    expect(held[1]!.after).toBe("v1");
    // The card is answered on another device, and a plain read (a send) sees it gone first.
    beginBotTalkHostRead(ref)(null);
    expect(readBotTalkWaiting(ref)).toBeNull();
    // The held answer the host gave before that arrives late, still naming the card.
    held[1]!.answer({ waiting: there, version: "v1b" });
    await vi.advanceTimersByTimeAsync(0);
    expect(readBotTalkWaiting(ref)).toBeNull();
    expect(held[2]!.after).toBeUndefined();
    held[2]!.answer({ waiting: null, version: "v3" });
    await vi.advanceTimersByTimeAsync(0);
    expect(readBotTalkWaiting(ref)).toBeNull();
  });

  it("drops a confirming read that a refusal arriving meanwhile may postdate", async () => {
    const held: Array<{
      after: string | undefined;
      answer: (value: { waiting: typeof there | null; version: string }) => void;
    }> = [];
    const read = vi.fn(
      (after?: string) =>
        new Promise<{ waiting: typeof there | null; version: string }>((resolve) =>
          held.push({ after, answer: resolve }),
        ),
    );
    cleanups.push(followBotTalkHostWait(ref, read));
    await vi.advanceTimersByTimeAsync(0);
    held[0]!.answer({ waiting: there, version: "v1" });
    await vi.advanceTimersByTimeAsync(BOT_TALK_HOST_HELD_GAP_MS);
    // Words go out; the old card clears, and the held clear is confirmed by a plain read.
    const send = beginBotTalkHostRead(ref);
    held[1]!.answer({ waiting: null, version: "v2" });
    await vi.advanceTimersByTimeAsync(0);
    expect(held[2]!.after).toBeUndefined();
    // The send is refused for a new card before the confirming read comes back clear.
    const next = { ...there, request: { ...there.request, id: "req-next" } };
    send(next, true);
    held[2]!.answer({ waiting: null, version: "v2" });
    await vi.advanceTimersByTimeAsync(0);
    expect(readBotTalkWaiting(ref)?.id).toBe("req-next");
    // The next read asks plainly, so the host's word on the new card is heard at once.
    await vi.advanceTimersByTimeAsync(BOT_TALK_HOST_WAITING_POLL_MS);
    expect(held[3]!.after).toBeUndefined();
  });

  it("asks again before a held all clear erases a refusal that came after it", async () => {
    const held: Array<{
      after: string | undefined;
      answer: (value: { waiting: typeof there | null; version: string }) => void;
    }> = [];
    const read = vi.fn(
      (after?: string) =>
        new Promise<{ waiting: typeof there | null; version: string }>((resolve) =>
          held.push({ after, answer: resolve }),
        ),
    );
    cleanups.push(followBotTalkHostWait(ref, read));
    await vi.advanceTimersByTimeAsync(0);
    held[0]!.answer({ waiting: null, version: "v1" });
    await vi.advanceTimersByTimeAsync(BOT_TALK_HOST_HELD_GAP_MS);
    expect(held[1]!.after).toBe("v1");
    // Words are refused for a request there; the host's all clear from before is still on its way.
    beginBotTalkHostRead(ref)(there, true);
    expect(readBotTalkWaiting(ref)?.id).toBe("req-there");
    held[1]!.answer({ waiting: null, version: "v2" });
    await vi.advanceTimersByTimeAsync(0);
    // It is not taken for the host's word: a read begun now is.
    expect(readBotTalkWaiting(ref)?.id).toBe("req-there");
    expect(held[2]!.after).toBeUndefined();
    held[2]!.answer({ waiting: there, version: "v3" });
    await vi.advanceTimersByTimeAsync(0);
    expect(readBotTalkWaiting(ref)?.id).toBe("req-there");
    await vi.advanceTimersByTimeAsync(BOT_TALK_HOST_HELD_GAP_MS);
    expect(held[3]!.after).toBe("v3");
    // A clear the host gives once asked now does let go.
    held[3]!.answer({ waiting: null, version: "v4" });
    await vi.advanceTimersByTimeAsync(0);
    held[4]!.answer({ waiting: null, version: "v4" });
    await vi.advanceTimersByTimeAsync(0);
    expect(readBotTalkWaiting(ref)).toBeNull();
  });

  it("holds a request its own host refused words for until the app shows it or the host says it is gone", async () => {
    const here = {
      error: "request_waiting",
      detail: "question",
      request: { id: "ask-here", environmentId: null, threadId: "host-wait-thread" },
    } as const;
    let answer: Parameters<typeof followBotTalkHostWait>[1] = async () => ({ waiting: here });
    cleanups.push(followBotTalkHostWait(ref, () => answer()));
    await vi.advanceTimersByTimeAsync(0);
    // A poll alone holds nothing for the bot's own host: the app shows that card itself.
    expect(readBotTalkWaiting(ref)).toBeNull();
    // Words the host refused are ahead of the app: the request is known at once, by its id.
    const changed = vi.fn();
    const off = watchBotTalkWaiting(ref, changed);
    beginBotTalkHostRead(ref)(here, true);
    expect(changed).toHaveBeenCalledTimes(1);
    expect(readBotTalkWaiting(ref)).toEqual({ kind: "question", id: "ask-here", asker: null });
    expect(readBotTalkWaitingIds(ref)).toEqual(["ask-here"]);
    // The host still names it: it stays. Once the host names nothing, it is gone.
    await vi.advanceTimersByTimeAsync(BOT_TALK_HOST_WAIT_POLL_MS);
    expect(readBotTalkWaiting(ref)?.id).toBe("ask-here");
    answer = async () => ({ waiting: null });
    await vi.advanceTimersByTimeAsync(BOT_TALK_HOST_WAITING_POLL_MS);
    expect(readBotTalkWaiting(ref)).toBeNull();
    off();
  });

  it("keeps Show on the request a refusal named though a later check names another", async () => {
    const another = {
      error: "request_waiting",
      detail: "question",
      request: { id: "req-later", environmentId: "env-3", threadId: "thread-later" },
    } as const;
    let answer: Parameters<typeof followBotTalkHostWait>[1] = async () => ({ waiting: null });
    cleanups.push(followBotTalkHostWait(ref, () => answer()));
    await vi.advanceTimersByTimeAsync(0);
    beginBotTalkHostRead(ref)(there, true);
    expect(readBotTalkWaiting(ref)?.id).toBe("req-there");
    // The host names another first now: the refused one was not said to be answered.
    answer = async () => ({ waiting: another });
    await vi.advanceTimersByTimeAsync(BOT_TALK_HOST_WAIT_POLL_MS);
    expect(readBotTalkWaiting(ref)?.id).toBe("req-there");
    expect(readBotTalkWaitingIds(ref)).toEqual(["req-later", "req-there"]);
    // Seen answered: the other is named in its turn.
    noteBotTalkRequestsResolved({
      environmentId: "env-2",
      threadId: "thread-there",
      pendingRequestIds: ["req-there"],
      unansweredRequestIds: [],
    } as never);
    noteBotTalkRequestsResolved({
      environmentId: "env-2",
      threadId: "thread-there",
      pendingRequestIds: [],
      unansweredRequestIds: [],
    } as never);
    expect(readBotTalkWaiting(ref)?.id).toBe("req-later");
  });

  it("keeps Show on the refused request though the host then names one on its own machine", async () => {
    let answer: Parameters<typeof followBotTalkHostWait>[1] = async () => ({ waiting: null });
    cleanups.push(followBotTalkHostWait(ref, () => answer()));
    await vi.advanceTimersByTimeAsync(0);
    beginBotTalkHostRead(ref)(there, true);
    // A card here, which the app shows itself, is not word that the refused one was answered.
    answer = async () => ({
      waiting: {
        error: "request_waiting",
        detail: "approval",
        request: { id: "req-here", environmentId: null, threadId: "child-thread" },
      },
    });
    await vi.advanceTimersByTimeAsync(BOT_TALK_HOST_WAIT_POLL_MS);
    expect(readBotTalkWaiting(ref)?.id).toBe("req-there");
    // The host says nothing waits: the refused one is gone too, and Talk hears so at once.
    const changed = vi.fn();
    const off = watchBotTalkWaiting(ref, changed);
    answer = async () => ({ waiting: null });
    await vi.advanceTimersByTimeAsync(BOT_TALK_HOST_WAIT_POLL_MS);
    expect(readBotTalkWaiting(ref)).toBeNull();
    expect(changed).toHaveBeenCalled();
    off();
  });

  it("lets go of a linked request the moment this app sees it answered", async () => {
    let answer: Parameters<typeof followBotTalkHostWait>[1] = async () => ({ waiting: there });
    cleanups.push(followBotTalkHostWait(ref, () => answer()));
    await vi.advanceTimersByTimeAsync(0);
    expect(readBotTalkWaiting(ref)?.id).toBe("req-there");
    const resolved = (threadId: string, pending: string[]) =>
      noteBotTalkRequestsResolved({
        environmentId: "env-2",
        threadId,
        pendingRequestIds: pending,
        unansweredRequestIds: [],
      } as never);
    // Another chat there, and the asking chat while the request still waits, change nothing.
    resolved("thread-other", []);
    resolved("thread-there", ["req-there"]);
    expect(readBotTalkWaiting(ref)?.id).toBe("req-there");
    // A read of the host is out as the card is answered in this app: the card is gone at once,
    // and what the host says of it, then or later, is older than the answer.
    const slow = beginBotTalkHostRead(ref);
    resolved("thread-there", []);
    expect(readBotTalkWaiting(ref)).toBeNull();
    slow(there);
    expect(readBotTalkWaiting(ref)).toBeNull();
    await vi.advanceTimersByTimeAsync(BOT_TALK_HOST_WAITING_POLL_MS);
    expect(readBotTalkWaiting(ref)).toBeNull();
    // Another request there is news.
    answer = async () => ({
      waiting: { ...there, request: { ...there.request, id: "req-next" } },
    });
    await vi.advanceTimersByTimeAsync(BOT_TALK_HOST_WAIT_POLL_MS);
    expect(readBotTalkWaiting(ref)?.id).toBe("req-next");
  });

  it("hears a refusal though a poll begun after the send came back clear first", async () => {
    cleanups.push(followBotTalkHostWait(ref, async () => ({ waiting: null })));
    await vi.advanceTimersByTimeAsync(0);
    // The send is out while the host reads the linked machines a second time; a poll begun
    // meanwhile says clear, then the send's refusal names the card: Show has it.
    const send = beginBotTalkHostRead(ref);
    const poll = beginBotTalkHostRead(ref);
    poll(null);
    send(there, true);
    expect(readBotTalkWaiting(ref)?.id).toBe("req-there");
    // A slow poll that names it is still too late, and the next poll corrects a refusal.
    await vi.advanceTimersByTimeAsync(BOT_TALK_HOST_WAIT_POLL_MS);
    expect(readBotTalkWaiting(ref)).toBeNull();
    const slow = beginBotTalkHostRead(ref);
    beginBotTalkHostRead(ref)(null);
    slow(there);
    expect(readBotTalkWaiting(ref)).toBeNull();
  });

  it("drops the host's word of a card this app saw answered before Talk held it", async () => {
    let answer: Parameters<typeof followBotTalkHostWait>[1] = async () => ({ waiting: null });
    cleanups.push(followBotTalkHostWait(ref, () => answer()));
    await vi.advanceTimersByTimeAsync(0);
    const announce = (pending: string[]) =>
      noteBotTalkRequestsResolved({
        environmentId: "env-2",
        threadId: "thread-early",
        pendingRequestIds: pending,
        unansweredRequestIds: [],
      } as never);
    const early = (id: string) => ({
      ...there,
      request: { ...there.request, id, threadId: "thread-early" },
    });
    // The app shows the card; Talk holds nothing yet. The refusal that names it is out as the
    // card is answered here: it was resolved, so that word and the host's later ones are old.
    announce(["req-early"]);
    const send = beginBotTalkHostRead(ref);
    announce([]);
    send(early("req-early"), true);
    expect(readBotTalkWaiting(ref)).toBeNull();
    answer = async () => ({ waiting: early("req-early") });
    await vi.advanceTimersByTimeAsync(BOT_TALK_HOST_WAIT_POLL_MS);
    expect(readBotTalkWaiting(ref)).toBeNull();
    // One raised there after that answer, which a read begun before it then finds, is not
    // taken for answered: it waits, and Show has it.
    const slow = beginBotTalkHostRead(ref);
    announce([]);
    slow(early("req-raised-since"), true);
    expect(readBotTalkWaiting(ref)?.id).toBe("req-raised-since");
  });

  it("asks the host at once when the wait on an answer is about to give up", async () => {
    let answer: Parameters<typeof followBotTalkHostWait>[1] = async () => ({ waiting: null });
    const read = vi.fn(() => answer());
    cleanups.push(followBotTalkHostWait(ref, read));
    await vi.advanceTimersByTimeAsync(0);
    answer = async () => ({ waiting: there });
    await askBotTalkHost(ref);
    expect(read).toHaveBeenCalledTimes(2);
    expect(readBotTalkWaiting(ref)?.id).toBe("req-there");
    // A host that does not answer is not waited on for long.
    answer = () => new Promise(() => {});
    let asked = false;
    void askBotTalkHost(ref).then(() => (asked = true));
    await vi.advanceTimersByTimeAsync(BOT_TALK_HOST_ASK_MS);
    expect(asked).toBe(true);
  });

  it("holds a card on the host's own machine when asked by name, as the wait gives up", async () => {
    const here = {
      error: "request_waiting",
      detail: "approval",
      request: { id: "req-late", environmentId: null, threadId: "host-wait-thread" },
    } as const;
    let answer: Parameters<typeof followBotTalkHostWait>[1] = async () => ({ waiting: null });
    cleanups.push(followBotTalkHostWait(ref, () => answer()));
    await vi.advanceTimersByTimeAsync(0);
    // Raised a moment ago: its card has not reached the app. A poll alone holds nothing for it.
    answer = async () => ({ waiting: here });
    await vi.advanceTimersByTimeAsync(BOT_TALK_HOST_WAIT_POLL_MS);
    expect(readBotTalkWaiting(ref)).toBeNull();
    // The last ask before "Still working" does: Talk says the bot waits on you instead.
    await askBotTalkHost(ref);
    expect(readBotTalkWaiting(ref)).toEqual({ kind: "approval", id: "req-late", asker: null });
  });

  it("knows a request this app saw answered, so its refusal is not announced", async () => {
    cleanups.push(followBotTalkHostWait(ref, async () => ({ waiting: null })));
    await vi.advanceTimersByTimeAsync(0);
    const announce = (pending: string[]) =>
      noteBotTalkRequestsResolved({
        environmentId: "env-1",
        threadId: "host-wait-thread",
        pendingRequestIds: pending,
        unansweredRequestIds: [],
      } as never);
    announce(["req-answered"]);
    expect(botTalkSawResolved(ref, "req-answered")).toBe(false);
    announce([]);
    expect(botTalkSawResolved(ref, "req-answered")).toBe(true);
    expect(botTalkSawResolved(ref, "req-other")).toBe(false);
    expect(botTalkSawResolved(ref, null)).toBe(false);
  });

  it("stops asking a host too old to say", async () => {
    const read = vi.fn(async () => undefined);
    cleanups.push(followBotTalkHostWait(ref, read));
    await vi.advanceTimersByTimeAsync(BOT_TALK_HOST_WAIT_POLL_MS * 3);
    expect(read).toHaveBeenCalledTimes(1);
  });
});

describe("botTalkRefusal", () => {
  const ref = { environmentId: "env-1", threadId: "bot-thread" } as never;
  it("names the request the host refused words for, and the chat that asks", () => {
    // The bot's own chat asks: its card is in the chat Talk is in.
    expect(
      botTalkRefusal(
        {
          error: "request_waiting",
          detail: "question",
          request: { id: "ask-1", environmentId: null, threadId: "bot-thread" },
        },
        ref,
      ),
    ).toEqual({ kind: "question", id: "ask-1", asker: null });
    // A subagent on the bot's host, and one on a linked machine.
    expect(
      botTalkRefusal(
        {
          error: "request_waiting",
          detail: "approval",
          request: { id: "req-1", environmentId: null, threadId: "child-thread" },
        },
        ref,
      ),
    ).toEqual({
      kind: "approval",
      id: "req-1",
      asker: { environmentId: "env-1", threadId: "child-thread" },
    });
    expect(
      botTalkRefusal(
        {
          error: "request_waiting",
          detail: "approval",
          request: { id: null, environmentId: "env-2", threadId: "thread-there", label: "Studio" },
        },
        ref,
      ),
    ).toEqual({
      kind: "approval",
      id: null,
      asker: { environmentId: "env-2", threadId: "thread-there", label: "Studio" },
    });
  });

  it("names a chat two machines away, and the task on the machine between", () => {
    const via = { environmentId: "env-2", threadId: "task-there", label: "Studio" };
    expect(
      botTalkRefusal(
        {
          error: "request_waiting",
          detail: "question",
          request: { id: "ask-far", environmentId: "env-3", threadId: "far", label: "Lab", via },
        },
        ref,
      ),
    ).toEqual({
      kind: "question",
      id: "ask-far",
      asker: { environmentId: "env-3", threadId: "far", label: "Lab", via },
    });
  });

  it("takes a host too old to name the request, and one that could not tell", () => {
    expect(botTalkRefusal({ error: "request_waiting", detail: "question" }, ref)).toEqual({
      kind: "question",
      id: null,
      asker: null,
    });
    expect(botTalkRefusal({ error: "request_unknown" }, ref)).toEqual({ kind: "unreachable" });
  });
});

describe("matterBotTalkVoice", () => {
  const list = (available: boolean) => ({ voices: [], selectedVoiceId: "v", available });
  it("keeps the bot's voice only where its host can speak it", () => {
    expect(matterBotTalkVoice("BotVoice", list(true))).toEqual({
      voice: "BotVoice",
      unavailable: false,
    });
    expect(matterBotTalkVoice("BotVoice", list(false))).toEqual({ voice: null, unavailable: true });
    expect(matterBotTalkVoice(null, list(false))).toEqual({ voice: null, unavailable: false });
  });
});

describe("botTalkReply with run ids", () => {
  const baseline = { position: 1, runId: "run-1", busy: true, messageId: null };
  const own = (position: number, text: string, runId = "run-2") =>
    answer(position, text, { runId });
  const sent = item(2, { type: "user_message", text: "status?", runId: "run-2" });

  it("waits while its own run is queued behind another", () => {
    const busy = shell({ runId: "run-1", active: true });
    expect(reply([sent, answer(3, "older run", { runId: "run-1" })], busy, baseline)).toBe(
      undefined,
    );
  });

  it("speaks its own run's answer even when a routine has started since", () => {
    const routine = shell({ runId: "run-3", active: true });
    const items = [
      sent,
      own(3, "All green."),
      item(4, { type: "user_message", text: "routine", runId: "run-3" }),
      answer(5, "Routine report", { runId: "run-3" }),
    ];
    expect(reply(items, routine, baseline)).toBe("All green.");
  });

  it("speaks its own run's answer though the routine that started since waits on a card", () => {
    const routine = shell({ runId: "run-3", active: true, approvals: true });
    const items = [
      sent,
      own(3, "All green."),
      item(4, { type: "user_message", text: "routine", runId: "run-3" }),
    ];
    expect(reply(items, routine, baseline)).toBe("All green.");
    // Until its own run's record says it ended, the card may be that run's: keep waiting.
    expect(reply(items, routine, baseline, [{ id: "run-3", status: "running" }])).toBe(undefined);
  });

  it("waits while its own run waits on a card", () => {
    const waiting = shell({ runId: "run-2", status: "waiting", active: true, approvals: true });
    expect(reply([sent, own(3, "I'll check that.")], waiting, baseline)).toBe(undefined);
  });

  it("never speaks a failed run's progress note once a routine has started since", () => {
    const routine = shell({ runId: "run-3", active: true });
    const items = [
      sent,
      own(3, "I'll check that."),
      item(4, { type: "user_message", text: "routine", runId: "run-3" }),
    ];
    const runs: BotTalkRuns = [
      { id: "run-2", status: "failed" },
      { id: "run-3", status: "running" },
    ] as BotTalkRuns;
    expect(reply(items, routine, baseline, runs)).toBeNull();
  });

  it("waits while its own run is the active one", () => {
    expect(
      reply([sent, own(3, "Looking")], shell({ runId: "run-2", active: true }), baseline),
    ).toBeUndefined();
    expect(reply([sent, own(3, "Done.")], shell({ runId: "run-2" }), baseline)).toBe("Done.");
  });
});

describe("botTalkReply with the sent message's id", () => {
  const baseline = { position: 1, runId: "run-1", busy: false, messageId: "msg-talk" };
  // Someone else's message landed between the snapshot and the send, and started its own run.
  const other = item(2, { type: "user_message", messageId: "msg-other", runId: "run-2" });
  const otherAnswer = answer(3, "Answer to the other message.", { runId: "run-2" });
  const talk = item(4, { type: "user_message", messageId: "msg-talk", runId: "run-3" });

  it("waits for its own message instead of following the one that landed first", () => {
    expect(reply([other, otherAnswer], shell({ runId: "run-2" }), baseline)).toBeUndefined();
    expect(
      reply([other, otherAnswer, talk], shell({ runId: "run-3", active: true }), baseline),
    ).toBeUndefined();
  });

  it("speaks the answer to its own message, not the other one's", () => {
    const items = [other, otherAnswer, talk, answer(5, "Answer to Talk.", { runId: "run-3" })];
    expect(reply(items, shell({ runId: "run-3" }), baseline)).toBe("Answer to Talk.");
  });

  it("finds its message even when the chat had already moved past the snapshot", () => {
    // The message's position is at the snapshot's: only its id tells it apart.
    const early = item(1, { type: "user_message", messageId: "msg-talk", runId: "run-3" });
    const items = [early, answer(2, "Answer to Talk.", { runId: "run-3" })];
    expect(reply(items, shell({ runId: "run-3" }), baseline)).toBe("Answer to Talk.");
  });
});

describe("botTalkReply", () => {
  const before = [said(0, "earlier"), answer(1, "earlier answer")];
  const baseline = botTalkBaseline(before, shell({ runId: "run-1" }));

  it("records where the chat stood before the words were sent", () => {
    expect(baseline).toEqual({ position: 1, runId: "run-1", busy: false, messageId: null });
    expect(botTalkBaseline([], null)).toEqual({
      position: -1,
      runId: null,
      busy: false,
      messageId: null,
    });
  });

  it("waits while the bot's run is going or has not started", () => {
    const items = [...before, said(2, "how is it going")];
    // The run from before is still the latest one: the message has not started a run yet.
    expect(reply(items, shell({ runId: "run-1" }), baseline)).toBeUndefined();
    expect(
      reply([...items, answer(3, "Looking")], shell({ active: true }), baseline),
    ).toBeUndefined();
  });

  it("speaks the final answer once the run ends, not its commentary", () => {
    const items = [
      ...before,
      said(2, "how is it going"),
      answer(3, "Let me look.", { phase: "commentary" }),
      answer(4, "All green.", { phase: "final_answer" }),
      answer(5, "Background note", { delivery: "async" }),
    ];
    expect(reply(items, shell({}), baseline)).toBe("All green.");
  });

  it("has no answer yet while a reply is still streaming", () => {
    const items = [...before, said(2, "hi"), answer(3, "Hel", { streaming: true })];
    expect(reply(items, shell({}), baseline)).toBeNull();
  });

  it("doesn't take unmarked words for the answer before the chat holds the whole run", () => {
    // The shell says the run ended; the chat is behind, and work may still follow these words.
    const items = [...before, said(2, "how is it going"), answer(3, "Let me check.")];
    expect(reply(items, shell({}), baseline, [{ id: "run-2", status: "running" }])).toBeNull();
    expect(reply(items, shell({}), baseline, [])).toBeNull();
    expect(reply(items, shell({}), baseline, null)).toBeNull();
    expect(reply(items, shell({}), baseline, [{ id: "run-2", status: "completed" }])).toBe(
      "Let me check.",
    );
    // Words marked final by their model are the answer wherever the chat stands.
    const marked = [...items.slice(0, 3), answer(3, "All green.", { phase: "final_answer" })];
    expect(reply(marked, shell({}), baseline, [])).toBe("All green.");
  });

  it("says nothing for a run with no text", () => {
    expect(reply([...before, said(2, "hi")], shell({}), baseline)).toBeNull();
  });

  it("never takes a progress note for the answer", () => {
    const asked = [...before, said(2, "how is it going")];
    // Marked as commentary by its model.
    const commentary = [...asked, answer(3, "Let me look.", { phase: "commentary" })];
    expect(reply(commentary, shell({}), baseline)).toBeNull();
    // Unmarked, but the run went on working after it.
    const worked = [...asked, answer(3, "Let me look."), item(4, { type: "command_execution" })];
    expect(reply(worked, shell({}), baseline)).toBeNull();
    // The last words of a run that failed or was interrupted.
    const cut = [...asked, answer(3, "I'll deploy it now.")];
    expect(reply(cut, shell({ status: "failed" }), baseline)).toBeNull();
    expect(reply(cut, shell({ status: "interrupted" }), baseline)).toBeNull();
    // What follows an answer without being work leaves it the answer.
    const closed = [...asked, answer(3, "All green."), item(4, { type: "checkpoint" })];
    expect(reply(closed, shell({}), baseline)).toBe("All green.");
  });

  it("keeps waiting across an approval, then speaks the run's answer", () => {
    const items = [...before, said(2, "deploy it")];
    const waiting = shell({ active: true, approvals: true });
    expect(reply(items, waiting, baseline)).toBeUndefined();
    expect(botTalkProgress(waiting)).toBe("approval");
    const resumed = shell({ active: true });
    expect(botTalkProgress(resumed)).toBe("working");
    expect(reply([...items, answer(3, "Deployed.")], shell({}), baseline)).toBe("Deployed.");
  });

  it("follows a message that steered a running turn", () => {
    const busy = botTalkBaseline(before, shell({ runId: "run-1", active: true }));
    const items = [...before, said(2, "also check lint"), answer(3, "Lint is clean too.")];
    expect(reply(items, shell({ runId: "run-1", active: true }), busy)).toBeUndefined();
    expect(reply(items, shell({ runId: "run-1" }), busy)).toBe("Lint is clean too.");
  });

  it("waits for a message queued behind a run that just ended", () => {
    const busy = botTalkBaseline(before, shell({ runId: "run-1", active: true }));
    expect(reply(before, shell({ runId: "run-1" }), busy)).toBeUndefined();
  });
});

describe("followBotTalkReply", () => {
  const baseline = { position: 1, runId: "run-1", busy: false, messageId: "msg-talk" };
  const sent = item(2, { type: "user_message", messageId: "msg-talk", runId: "run-2" });
  const own = (position: number, text: string, extra: Record<string, unknown> = {}) =>
    answer(position, text, { runId: "run-2", ...extra });
  const work = (position: number) => item(position, { type: "command_execution", runId: "run-2" });

  /** A bot's chat the test moves along by hand. */
  function chat(items: OrchestrationV2ProjectedTurnItem[], initial: Shell) {
    const listeners = new Set<() => void>();
    let now: {
      items: OrchestrationV2ProjectedTurnItem[];
      shell: Shell;
      runs: BotTalkRuns;
      waiting?: "approval" | "question" | null;
    } = { items, shell: initial, runs: caughtUp(items, initial) };
    return {
      /** What the chat's subagents wait on you for. */
      wait: (waiting: "approval" | "question" | null) => {
        now = { ...now, waiting };
        for (const listener of listeners) listener();
      },
      read: () => now,
      subscribe: (listener: () => void) => {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
      set: (
        next: OrchestrationV2ProjectedTurnItem[],
        nextShell: Shell = now.shell,
        runs: BotTalkRuns = caughtUp(next, nextShell),
      ) => {
        now = { ...now, items: next, shell: nextShell, runs };
        for (const listener of listeners) listener();
      },
      listeners,
    };
  }

  function follow(source: ReturnType<typeof chat>, signal = new AbortController().signal) {
    const progress: string[] = [];
    let outcome: VoiceRelayOutcome | null | undefined;
    void followBotTalkReply(source, baseline, signal, (next) => progress.push(next)).then(
      (result) => {
        outcome = result;
      },
    );
    return { progress, outcome: () => outcome };
  }

  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("prefetches one final section from the right run without committing streaming text", async () => {
    const source = chat([sent], shell({ active: true }));
    const first = vi.fn();
    const controller = new AbortController();
    const done = followBotTalkReply(
      source,
      baseline,
      controller.signal,
      undefined,
      undefined,
      first,
    );
    const long = "A stable sentence. ".repeat(24);
    source.set([sent, own(3, long, { phase: "commentary", streaming: true })]);
    expect(first).not.toHaveBeenCalled();
    source.set([sent, own(3, long, { phase: "final_answer", streaming: true })]);
    source.set([sent, own(3, long + "More.", { phase: "final_answer", streaming: true })]);
    expect(first).toHaveBeenCalledTimes(1);
    controller.abort();
    expect(await done).toBeNull();
  });

  it("keeps another observer attached when the first caller leaves", async () => {
    const source = chat([sent], shell({ active: true }));
    const left = new AbortController();
    const first = follow(source, left.signal);
    const second = follow(source);
    left.abort();
    source.set([sent, own(3, "Done.", { phase: "final_answer" })], shell({}));
    await vi.advanceTimersByTimeAsync(0);
    expect(first.outcome()).toBeNull();
    expect(second.outcome()).toEqual({ kind: "reply", text: "Done." });
    expect(source.listeners.size).toBe(0);
  });

  it("speaks a final answer that lands long after the run was reported ended", async () => {
    const source = chat(
      [sent, own(3, "Let me look.", { phase: "commentary" })],
      shell({ active: true }),
    );
    const wait = follow(source);
    expect(wait.progress).toEqual(["working"]);
    // The run is reported ended, and its answer has not reached the chat.
    source.set(source.read().items, shell({}));
    expect(wait.progress).toEqual(["working", "answer"]);
    await vi.advanceTimersByTimeAsync(12_000);
    expect(wait.outcome()).toBeUndefined();
    source.set([...source.read().items, own(4, "All green.", { phase: "final_answer" })]);
    await vi.advanceTimersByTimeAsync(0);
    expect(wait.outcome()).toEqual({ kind: "reply", text: "All green." });
    expect(source.listeners.size).toBe(0);
  });

  it("waits for the late answer of a model that marks none, not its progress note", async () => {
    const source = chat([sent, own(3, "Let me look."), work(4)], shell({}));
    const wait = follow(source);
    expect(wait.progress).toEqual(["answer"]);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(wait.outcome()).toBeUndefined();
    source.set([...source.read().items, own(5, "All green.")]);
    await vi.advanceTimersByTimeAsync(600);
    expect(wait.outcome()).toEqual({ kind: "reply", text: "All green." });
  });

  it("waits out a reply still streaming in after the run ended, however long it streams", async () => {
    const source = chat([sent, own(3, "All", { streaming: true })], shell({}));
    const wait = follow(source);
    expect(wait.progress).toEqual(["answer"]);
    // Each new piece puts the bound off, so a long answer is never cut short.
    for (const text of ["All gr", "All gre", "All gree"]) {
      await vi.advanceTimersByTimeAsync(BOT_TALK_LATE_ANSWER_MS - 1000);
      source.set([sent, own(3, text, { streaming: true })]);
    }
    expect(wait.outcome()).toBeUndefined();
    source.set([sent, own(3, "All green.")]);
    await vi.advanceTimersByTimeAsync(600);
    expect(wait.outcome()).toEqual({ kind: "reply", text: "All green." });
  });

  it("stops waiting on a reply whose stream stalled after the run ended", async () => {
    const stalled = own(3, "All gr", { streaming: true });
    const source = chat([sent, stalled], shell({}));
    const wait = follow(source);
    // Another run writing into the chat meanwhile doesn't keep the wait for this reply open.
    for (let position = 4; position < 8; position += 1) {
      await vi.advanceTimersByTimeAsync(BOT_TALK_LATE_ANSWER_MS / 4 - 1);
      source.set([...source.read().items, answer(position, "routine", { runId: "run-3" })]);
    }
    expect(wait.outcome()).toBeUndefined();
    await vi.advanceTimersByTimeAsync(4);
    expect(wait.outcome()).toEqual({ kind: "missing", stopped: false });
  });

  it("doesn't read a progress note while the chat is behind the run's end", async () => {
    // The run is reported ended while the chat still shows only its first unmarked words.
    const behind = [{ id: "run-2", status: "running" }];
    const source = chat([sent], shell({ active: true }));
    const wait = follow(source);
    source.set([sent, own(3, "Let me check.")], shell({}), behind);
    await vi.advanceTimersByTimeAsync(5000);
    expect(wait.outcome()).toBeUndefined();
    expect(wait.progress).toEqual(["working", "answer"]);
    // The rest of the run lands: the note was a note, and the answer is the last words.
    source.set([sent, own(3, "Let me check."), work(4), own(5, "All green.")], shell({}));
    await vi.advanceTimersByTimeAsync(600);
    expect(wait.outcome()).toEqual({ kind: "reply", text: "All green." });
  });

  it("lets an answer that lands just before the wait is over settle and be spoken", async () => {
    const source = chat([sent, own(3, "Let me look."), work(4)], shell({}));
    const wait = follow(source);
    await vi.advanceTimersByTimeAsync(BOT_TALK_LATE_ANSWER_MS - 200);
    source.set([...source.read().items, own(5, "All green.")]);
    await vi.advanceTimersByTimeAsync(600);
    expect(wait.outcome()).toEqual({ kind: "reply", text: "All green." });
  });

  it("says no answer came once the wait for one is over, never the progress note", async () => {
    const source = chat([sent, own(3, "Let me look."), work(4)], shell({}));
    const wait = follow(source);
    await vi.advanceTimersByTimeAsync(BOT_TALK_LATE_ANSWER_MS - 1);
    expect(wait.outcome()).toBeUndefined();
    await vi.advanceTimersByTimeAsync(1);
    expect(wait.outcome()).toEqual({ kind: "missing", stopped: false });
    expect(source.listeners.size).toBe(0);
  });

  it("gives a run that stopped only a short wait, then says it stopped", async () => {
    const source = chat([sent, own(3, "I'll deploy it now.")], shell({ status: "failed" }));
    const wait = follow(source);
    expect(wait.progress).toEqual(["answer"]);
    await vi.advanceTimersByTimeAsync(BOT_TALK_STOPPED_WAIT_MS);
    expect(wait.outcome()).toEqual({ kind: "missing", stopped: true });
  });

  it("cuts the wait short when a run first seen finished turns out to have stopped", async () => {
    // The run's end is seen before its record says it failed.
    const source = chat([sent, own(3, "Let me look.", { phase: "commentary" })], shell({}));
    const wait = follow(source);
    await vi.advanceTimersByTimeAsync(1000);
    source.set(source.read().items, shell({ status: "failed" }));
    // The short wait counts from the run's end, not from when its record came.
    await vi.advanceTimersByTimeAsync(BOT_TALK_STOPPED_WAIT_MS - 1001);
    expect(wait.outcome()).toBeUndefined();
    await vi.advanceTimersByTimeAsync(1);
    expect(wait.outcome()).toEqual({ kind: "missing", stopped: true });
  });

  it("stops waiting on the answer when the run goes on after all", async () => {
    const source = chat([sent, own(3, "Let me look.", { phase: "commentary" })], shell({}));
    const wait = follow(source);
    await vi.advanceTimersByTimeAsync(BOT_TALK_LATE_ANSWER_MS - 1000);
    // An approval was asked for: the bound on a late answer no longer runs.
    source.set(source.read().items, shell({ active: true, approvals: true }));
    expect(wait.progress).toEqual(["answer", "approval"]);
    await vi.advanceTimersByTimeAsync(BOT_TALK_LATE_ANSWER_MS);
    expect(wait.outcome()).toBeUndefined();
  });

  it("ends without an outcome when aborted, and lets go of the chat", async () => {
    const source = chat([sent], shell({ active: true }));
    const abort = new AbortController();
    const wait = follow(source, abort.signal);
    abort.abort();
    await vi.advanceTimersByTimeAsync(0);
    expect(wait.outcome()).toBeNull();
    expect(source.listeners.size).toBe(0);
  });

  it("times out on a bot still working, then says when that run ended", async () => {
    const source = chat([sent], shell({ active: true }));
    const wait = follow(source);
    await vi.advanceTimersByTimeAsync(5 * 60_000);
    const outcome = wait.outcome();
    expect(outcome?.kind).toBe("timeout");
    let settled = false;
    if (outcome?.kind === "timeout") void outcome.settled.then(() => (settled = true));
    source.set([sent, own(3, "Done.", { phase: "final_answer" })], shell({}));
    await vi.advanceTimersByTimeAsync(0);
    expect(settled).toBe(true);
    // Nothing more is reported of a wait that already gave up.
    expect(wait.progress).toEqual(["working"]);
  });

  it("asks what waits out of sight before it gives up, and waits on a request raised since", async () => {
    const source = chat([sent], shell({ active: true }));
    // A linked machine's request reaches the chat only when its host is asked.
    let raised = false;
    const recheck = vi.fn(async () => {
      if (raised) source.wait("approval");
    });
    const progress: string[] = [];
    let outcome: VoiceRelayOutcome | null | undefined;
    void followBotTalkReply(
      { ...source, recheck },
      baseline,
      new AbortController().signal,
      (next) => progress.push(next),
    ).then((result) => (outcome = result));
    raised = true;
    await vi.advanceTimersByTimeAsync(5 * 60_000);
    // The cutoff asked, heard of the request, and did not say the bot still works.
    expect(recheck).toHaveBeenCalledTimes(1);
    expect(outcome).toBeUndefined();
    expect(progress).toEqual(["working", "approval"]);
    await vi.advanceTimersByTimeAsync(30 * 60_000);
    expect(outcome).toBeUndefined();
    // Answered: the bot's time was already up, so it is asked again and the wait ends.
    raised = false;
    source.wait(null);
    await vi.advanceTimersByTimeAsync(0);
    expect(recheck).toHaveBeenCalledTimes(2);
    expect(outcome?.kind).toBe("timeout");
  });

  it("gives up as before when asking fails, and not at all once the run ended meanwhile", async () => {
    const source = chat([sent], shell({ active: true }));
    let outcome: VoiceRelayOutcome | null | undefined;
    const follow = (recheck: () => Promise<void>) =>
      void followBotTalkReply({ ...source, recheck }, baseline, new AbortController().signal).then(
        (result) => (outcome = result),
      );
    follow(() => Promise.reject(new Error("offline")));
    await vi.advanceTimersByTimeAsync(5 * 60_000);
    expect(outcome?.kind).toBe("timeout");

    outcome = undefined;
    const ended = chat([sent], shell({ active: true }));
    void followBotTalkReply(
      {
        ...ended,
        recheck: async () =>
          ended.set([sent, own(3, "Done.", { phase: "final_answer" })], shell({})),
      },
      baseline,
      new AbortController().signal,
    ).then((result) => (outcome = result));
    await vi.advanceTimersByTimeAsync(5 * 60_000);
    expect(outcome).toEqual({ kind: "reply", text: "Done." });
  });

  it("stops the clock while a subagent's card waits, and runs it on from there after", async () => {
    const source = chat([sent], shell({ active: true }));
    const wait = follow(source);
    await vi.advanceTimersByTimeAsync(4 * 60_000);
    // The bot's own shell still says it works: its subagent is the one that asks.
    source.wait("approval");
    await vi.advanceTimersByTimeAsync(30 * 60_000);
    expect(wait.outcome()).toBeUndefined();
    expect(wait.progress).toEqual(["working", "approval"]);
    source.wait(null);
    // Four of its five minutes were spent before the card: one is left.
    await vi.advanceTimersByTimeAsync(60_000 - 1);
    expect(wait.outcome()).toBeUndefined();
    await vi.advanceTimersByTimeAsync(1);
    expect(wait.outcome()?.kind).toBe("timeout");
    expect(wait.progress).toEqual(["working", "approval", "working"]);
  });
});
