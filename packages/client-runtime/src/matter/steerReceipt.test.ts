import { describe, expect, it } from "vite-plus/test";

import {
  steerReceipt,
  steerReceiptIndex,
  wasSentAsSteer,
  type SteerReceiptItem,
} from "./steerReceipt.ts";

const steer = (overrides: Partial<SteerReceiptItem> = {}): SteerReceiptItem => ({
  inputIntent: "steer",
  status: "completed",
  startedAtMs: 1_000,
  completedAtMs: 1_000,
  ...overrides,
});

describe("steerReceipt", () => {
  it("leaves messages that were never steers alone", () => {
    expect(steerReceipt(steer({ inputIntent: "turn_start" }))).toBeNull();
    expect(steerReceipt(steer({ inputIntent: "queued_turn" }))).toBeNull();
  });

  it("calls a steer the server just handed over delivered, not read", () => {
    expect(steerReceipt(steer())).toEqual({ kind: "delivered" });
  });

  it("calls a steer the provider holds unread delivered", () => {
    expect(steerReceipt(steer({ status: "pending", completedAtMs: null }))).toEqual({
      kind: "delivered",
    });
  });

  it("calls a steer the provider reported reading read, at that moment", () => {
    expect(steerReceipt(steer({ completedAtMs: 4_200 }))).toEqual({ kind: "read", atMs: 4_200 });
    expect(
      steerReceipt(steer({ inputIntent: "promoted_queued_to_steer", completedAtMs: 4_200 })),
    ).toEqual({ kind: "read", atMs: 4_200 });
  });

  it("calls a steer Stop dropped not delivered", () => {
    expect(steerReceipt(steer({ status: "cancelled", completedAtMs: 4_200 }))).toEqual({
      kind: "not-delivered",
    });
  });

  it("calls a steer that opened the next turn sent next", () => {
    const fellThrough = steer({ inputIntent: "queued_turn", steerUnread: true });
    expect(steerReceipt(fellThrough)).toEqual({ kind: "sent-next" });
    expect(wasSentAsSteer(fellThrough)).toBe(true);
  });
});

describe("steerReceiptIndex", () => {
  it("marks only the newest message, and only when it was a steer", () => {
    const opener = steer({ inputIntent: "turn_start" });
    expect(steerReceiptIndex([opener, steer(), steer()])).toBe(2);
    expect(steerReceiptIndex([steer(), opener])).toBe(-1);
    expect(
      steerReceiptIndex([opener, steer({ inputIntent: "queued_turn", steerUnread: true })]),
    ).toBe(1);
    expect(steerReceiptIndex([])).toBe(-1);
  });
});
