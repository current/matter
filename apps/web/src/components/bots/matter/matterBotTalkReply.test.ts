import type { OrchestrationV2ProjectedTurnItem } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  botChatActivity,
  botTalkBaseline,
  botTalkProgress,
  botTalkReply,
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
  const baseline = { position: 1, runId: "run-1", busy: true };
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

describe("botTalkReply", () => {
  const before = [said(0, "earlier"), answer(1, "earlier answer")];
  const baseline = botTalkBaseline(before, shell({ runId: "run-1" }));

  it("records where the chat stood before the words were sent", () => {
    expect(baseline).toEqual({ position: 1, runId: "run-1", busy: false });
    expect(botTalkBaseline([], null)).toEqual({ position: -1, runId: null, busy: false });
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
