import { INITIAL_THREAD_HISTORY_AUTO_LOAD_STATE } from "@t3tools/client-runtime/state/threads";
import { describe, expect, it } from "vite-plus/test";

import { advanceChatHistory, chatHistoryScroll, chatHistoryViewport } from "./chatHistoryPrefetch";

describe("Matter transcript history", () => {
  it("uses the clipped page and starts each drag afresh after a jump", () => {
    // A 700pt page in the 1400pt list, with another 100pt covered by the keyboard.
    const page = (offset: number, ms: number) =>
      chatHistoryViewport(offset, 5400, 1400, 700, 100, ms);
    const initial = advanceChatHistory(
      INITIAL_THREAD_HISTORY_AUTO_LOAD_STATE,
      "begin",
      page(4000, 0),
      "row",
      false,
    );
    const jumped = advanceChatHistory(initial.state, "begin", page(1000, 50), "row", false);
    expect(jumped.effect).toBeNull();
    const nudge = advanceChatHistory(jumped.state, "scroll", page(950, 350), "row", false);
    expect(nudge.effect).toBeNull();
    const up = advanceChatHistory(nudge.state, "scroll", page(700, 650), "row", false);
    expect(up.effect?.target.kind).toBe("top");
  });

  it("accepts a deliberate pull on a short page once, ignoring bounce and a second drag while pending", () => {
    expect(chatHistoryScroll(null, -40, true, 2400)).toBeNull();
    expect(chatHistoryScroll(0, -40, false, 2400)).toBeNull();
    expect(chatHistoryScroll(0, -40, true, 2400)).toBe("intent-up");
    const page = chatHistoryViewport(-40, 1400, 1400, 700, 0, 10);
    const pull = advanceChatHistory(
      INITIAL_THREAD_HISTORY_AUTO_LOAD_STATE,
      "intent-up",
      page,
      "cursor",
      false,
    );
    expect(pull.effect?.target.kind).toBe("top");
    const again = advanceChatHistory(pull.state, "begin", page, "cursor", false);
    expect(advanceChatHistory(again.state, "intent-up", page, "cursor", false).effect).toBeNull();
  });
});
