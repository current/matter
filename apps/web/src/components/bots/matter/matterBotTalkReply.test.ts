import type { OrchestrationV2ProjectedTurnItem } from "@t3tools/contracts";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import type { VoiceRelayOutcome } from "../../../island/voiceThreadRelay";
import {
  BOT_TALK_LATE_ANSWER_MS,
  BOT_TALK_STOPPED_WAIT_MS,
  botChatActivity,
  botTalkBaseline,
  botTalkProgress,
  botTalkReply,
  followBotTalkReply,
  matterBotTalkVoice,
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
    expect(botTalkReply([sent, answer(3, "older run", { runId: "run-1" })], busy, baseline)).toBe(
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
    expect(botTalkReply(items, routine, baseline)).toBe("All green.");
  });

  it("waits while its own run is the active one", () => {
    expect(
      botTalkReply([sent, own(3, "Looking")], shell({ runId: "run-2", active: true }), baseline),
    ).toBeUndefined();
    expect(botTalkReply([sent, own(3, "Done.")], shell({ runId: "run-2" }), baseline)).toBe(
      "Done.",
    );
  });
});

describe("botTalkReply with the sent message's id", () => {
  const baseline = { position: 1, runId: "run-1", busy: false, messageId: "msg-talk" };
  // Someone else's message landed between the snapshot and the send, and started its own run.
  const other = item(2, { type: "user_message", messageId: "msg-other", runId: "run-2" });
  const otherAnswer = answer(3, "Answer to the other message.", { runId: "run-2" });
  const talk = item(4, { type: "user_message", messageId: "msg-talk", runId: "run-3" });

  it("waits for its own message instead of following the one that landed first", () => {
    expect(botTalkReply([other, otherAnswer], shell({ runId: "run-2" }), baseline)).toBeUndefined();
    expect(
      botTalkReply([other, otherAnswer, talk], shell({ runId: "run-3", active: true }), baseline),
    ).toBeUndefined();
  });

  it("speaks the answer to its own message, not the other one's", () => {
    const items = [other, otherAnswer, talk, answer(5, "Answer to Talk.", { runId: "run-3" })];
    expect(botTalkReply(items, shell({ runId: "run-3" }), baseline)).toBe("Answer to Talk.");
  });

  it("finds its message even when the chat had already moved past the snapshot", () => {
    // The message's position is at the snapshot's: only its id tells it apart.
    const early = item(1, { type: "user_message", messageId: "msg-talk", runId: "run-3" });
    const items = [early, answer(2, "Answer to Talk.", { runId: "run-3" })];
    expect(botTalkReply(items, shell({ runId: "run-3" }), baseline)).toBe("Answer to Talk.");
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
    expect(botTalkReply(items, shell({ runId: "run-1" }), baseline)).toBeUndefined();
    expect(
      botTalkReply([...items, answer(3, "Looking")], shell({ active: true }), baseline),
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
    expect(botTalkReply(items, shell({}), baseline)).toBe("All green.");
  });

  it("waits for a reply still streaming", () => {
    const items = [...before, said(2, "hi"), answer(3, "Hel", { streaming: true })];
    expect(botTalkReply(items, shell({}), baseline)).toBeUndefined();
  });

  it("says nothing for a run with no text", () => {
    expect(botTalkReply([...before, said(2, "hi")], shell({}), baseline)).toBeNull();
  });

  it("never takes a progress note for the answer", () => {
    const asked = [...before, said(2, "how is it going")];
    // Marked as commentary by its model.
    const commentary = [...asked, answer(3, "Let me look.", { phase: "commentary" })];
    expect(botTalkReply(commentary, shell({}), baseline)).toBeNull();
    // Unmarked, but the run went on working after it.
    const worked = [...asked, answer(3, "Let me look."), item(4, { type: "command_execution" })];
    expect(botTalkReply(worked, shell({}), baseline)).toBeNull();
    // The last words of a run that failed or was interrupted.
    const cut = [...asked, answer(3, "I'll deploy it now.")];
    expect(botTalkReply(cut, shell({ status: "failed" }), baseline)).toBeNull();
    expect(botTalkReply(cut, shell({ status: "interrupted" }), baseline)).toBeNull();
    // What follows an answer without being work leaves it the answer.
    const closed = [...asked, answer(3, "All green."), item(4, { type: "checkpoint" })];
    expect(botTalkReply(closed, shell({}), baseline)).toBe("All green.");
  });

  it("keeps waiting across an approval, then speaks the run's answer", () => {
    const items = [...before, said(2, "deploy it")];
    const waiting = shell({ active: true, approvals: true });
    expect(botTalkReply(items, waiting, baseline)).toBeUndefined();
    expect(botTalkProgress(waiting)).toBe("approval");
    const resumed = shell({ active: true });
    expect(botTalkProgress(resumed)).toBe("working");
    expect(botTalkReply([...items, answer(3, "Deployed.")], shell({}), baseline)).toBe("Deployed.");
  });

  it("follows a message that steered a running turn", () => {
    const busy = botTalkBaseline(before, shell({ runId: "run-1", active: true }));
    const items = [...before, said(2, "also check lint"), answer(3, "Lint is clean too.")];
    expect(botTalkReply(items, shell({ runId: "run-1", active: true }), busy)).toBeUndefined();
    expect(botTalkReply(items, shell({ runId: "run-1" }), busy)).toBe("Lint is clean too.");
  });

  it("waits for a message queued behind a run that just ended", () => {
    const busy = botTalkBaseline(before, shell({ runId: "run-1", active: true }));
    expect(botTalkReply(before, shell({ runId: "run-1" }), busy)).toBeUndefined();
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
    let now = { items, shell: initial };
    return {
      read: () => now,
      subscribe: (listener: () => void) => {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
      set: (next: OrchestrationV2ProjectedTurnItem[], nextShell: Shell = now.shell) => {
        now = { items: next, shell: nextShell };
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

  it("waits out a reply that is still streaming in after the run ended", async () => {
    const source = chat([sent, own(3, "All gr", { streaming: true })], shell({}));
    const wait = follow(source);
    await vi.advanceTimersByTimeAsync(BOT_TALK_LATE_ANSWER_MS * 2);
    expect(wait.outcome()).toBeUndefined();
    source.set([sent, own(3, "All green.")]);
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
});
