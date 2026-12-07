import { describe, expect, it } from "vite-plus/test";

import { talkApprovalStage } from "./useVoiceOverlaySnapshot";

describe("talkApprovalStage", () => {
  const reading = { requestId: "req-1", stage: "reading" } as const;
  const ready = { requestId: "req-1", stage: "ready" } as const;
  const idle = { approvalBriefing: null, pendingBriefingCount: 0 };

  it("says one thing at a time: reading, then ready, for the request itself", () => {
    expect(talkApprovalStage({ ...idle, approvalBriefing: reading }, ["req-1"])).toBe("reading");
    expect(talkApprovalStage({ ...idle, approvalBriefing: ready }, ["req-1"])).toBe("ready");
  });

  it("points to the chat for a request that was never read out to its end", () => {
    expect(talkApprovalStage(idle, ["req-1"])).toBe("chat");
  });

  it("stops counting a request answered on its card before the next one is read", () => {
    // req-1 was approved on its card and req-2 arrived: nothing was read out for req-2 yet.
    expect(talkApprovalStage({ ...idle, approvalBriefing: ready }, ["req-2"])).toBe("chat");
    expect(talkApprovalStage({ ...idle, approvalBriefing: ready }, [])).toBeNull();
  });

  it("never points to the chat for a request about to be read or just answered", () => {
    // Its briefing waits for Talk to finish speaking.
    expect(talkApprovalStage({ approvalBriefing: null, pendingBriefingCount: 1 }, ["req-2"])).toBe(
      "reading",
    );
    // Answered by voice: the line holds until the request itself is gone.
    expect(talkApprovalStage({ ...idle, approvalBriefing: ready }, ["req-1"])).toBe("ready");
    expect(talkApprovalStage(idle, [])).toBeNull();
  });
});
