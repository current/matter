import { buildMatterReplyRecord } from "@t3tools/client-runtime/matter/message-reply";
import { EnvironmentId, MessageId, ThreadId } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  SWIPE_REPLY_MAX_OFFSET,
  SWIPE_REPLY_THRESHOLD,
  focusedReplyText,
  swipeReplyArmed,
  swipeReplyOffset,
  swipeReplyProgress,
} from "./chatFocusedReplyLogic";

describe("chatFocusedReply", () => {
  it("clamps leftward drags to zero and rubber-bands rightward drags", () => {
    expect(swipeReplyOffset(-20)).toBe(0);
    expect(swipeReplyOffset(0)).toBe(0);
    expect(swipeReplyOffset(18)).toBe(18);

    const atThreshold = swipeReplyOffset(SWIPE_REPLY_THRESHOLD);
    expect(atThreshold).toBeGreaterThan(SWIPE_REPLY_THRESHOLD * 0.5);
    expect(atThreshold).toBeLessThan(SWIPE_REPLY_MAX_OFFSET);

    const far = swipeReplyOffset(600);
    expect(far).toBeLessThanOrEqual(SWIPE_REPLY_MAX_OFFSET);
    expect(far).toBeGreaterThan(atThreshold);
  });

  it("reports normalized progress and armed state across the threshold", () => {
    expect(swipeReplyProgress(-5)).toBe(0);
    expect(swipeReplyProgress(SWIPE_REPLY_THRESHOLD / 2)).toBeCloseTo(0.5);
    expect(swipeReplyProgress(SWIPE_REPLY_THRESHOLD * 2)).toBe(1);

    expect(swipeReplyArmed(SWIPE_REPLY_THRESHOLD - 1)).toBe(false);
    expect(swipeReplyArmed(SWIPE_REPLY_THRESHOLD)).toBe(true);
    expect(swipeReplyArmed(SWIPE_REPLY_THRESHOLD + 20)).toBe(true);
  });

  it("extracts readable plain text for the isolated reply bubble", () => {
    const record = buildMatterReplyRecord({
      role: "assistant",
      environmentId: EnvironmentId.make("env-1"),
      threadId: ThreadId.make("thread-1"),
      messageId: MessageId.make("msg-1"),
      text: "**Hello** from [Matter](https://example.com)\nSecond line",
    });
    expect(record).not.toBeNull();
    expect(focusedReplyText(record!)).toBe("Hello from Matter Second line");
  });
});
