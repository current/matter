import { describe, expect, it } from "@effect/vitest";

import {
  phoneResultCallId,
  phoneResultMessageId,
  phoneResultUpdateMessageId,
} from "./matterPhone.ts";

describe("phone result message ids", () => {
  it("name the call under a result and under each later correction", () => {
    expect(phoneResultCallId(phoneResultMessageId("call-1"))).toBe("call-1");
    const update = phoneResultUpdateMessageId("call-1", "taken-over:answered");
    expect(phoneResultCallId(update)).toBe("call-1");
    // One id per change, so a repeat is dropped and a second correction is not.
    expect(update).not.toBe(phoneResultUpdateMessageId("call-1", "taken-over:failed"));
    expect(update).not.toBe(phoneResultMessageId("call-1"));
  });

  it("name no call under any other message", () => {
    expect(phoneResultCallId("message-1")).toBeNull();
    expect(phoneResultCallId("matter-phone:update:")).toBeNull();
  });
});
