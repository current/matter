import { describe, expect, it } from "@effect/vitest";

import {
  DEFAULT_PHONE_SETTINGS,
  phoneResultCallId,
  phoneResultMessageId,
  phoneResultUpdateMessageId,
  phoneSetupMissing,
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

describe("phoneSetupMissing", () => {
  const funnel = { available: false, on: false, url: null };
  const configured = {
    settings: {
      ...DEFAULT_PHONE_SETTINGS,
      consentAcceptedAt: "2026-12-01T00:00:00.000Z",
      space: "example.signalwire.com",
      accountId: "project",
      fromNumber: "+15550100100",
    },
    tokenConfigured: true,
    geminiConfigured: true,
    deepgramConfigured: false,
    funnel: { ...funnel, available: true },
  };

  it("names the first missing step until a call could be placed", () => {
    expect(phoneSetupMissing(configured)).toBeNull();
    expect(phoneSetupMissing({ ...configured, settings: DEFAULT_PHONE_SETTINGS })).toBe("consent");
    expect(phoneSetupMissing({ ...configured, tokenConfigured: false })).toBe("token");
    expect(phoneSetupMissing({ ...configured, geminiConfigured: false })).toBe("voice-key");
    expect(phoneSetupMissing({ ...configured, funnel })).toBe("public-url");
  });
});
