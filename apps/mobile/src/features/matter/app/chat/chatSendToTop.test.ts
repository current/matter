import { describe, expect, it, vi } from "vite-plus/test";

vi.mock("react-native-reanimated", () => ({ makeMutable: (value: unknown) => ({ value }) }));

import { sentRowToPin } from "./chatSendToTop";
import type { ChatPendingMessage, ChatRow } from "./chatTranscriptRows";

const NOW = 1_000_000;

function pending(id: string, createdAtMs = NOW - 100): ChatRow {
  const message: ChatPendingMessage = {
    messageId: id,
    text: id,
    context: undefined as ChatPendingMessage["context"],
    attachmentCount: 0,
    createdAtMs,
    acknowledged: false,
    queued: false,
  };
  return { kind: "pending", key: `msg:${id}`, message };
}

const group = (key: string): ChatRow => ({
  kind: "work-group",
  key,
  group: { key, count: 1, startedAtMs: 0, endedAtMs: 0, live: false, open: false },
});

describe("sentRowToPin", () => {
  it("pins the message this device just sent", () => {
    const before = [group("a")];
    expect(sentRowToPin(before, [...before, pending("m1")], NOW)).toBe("msg:m1");
  });

  it("pins the newest of several sent at once", () => {
    expect(sentRowToPin([group("a")], [group("a"), pending("m1"), pending("m2")], NOW)).toBe(
      "msg:m2",
    );
  });

  it("leaves a message that was already showing alone", () => {
    const rows = [group("a"), pending("m1")];
    expect(sentRowToPin(rows, [...rows, group("b")], NOW)).toBeNull();
  });

  it("pins the message a chat opens on when it was just sent from Home", () => {
    expect(sentRowToPin([], [pending("m1")], NOW)).toBe("msg:m1");
  });

  it("leaves a restored outbox message alone", () => {
    expect(sentRowToPin([], [pending("old", NOW - 60_000)], NOW)).toBeNull();
  });

  it("pins nothing without a waiting message", () => {
    expect(sentRowToPin([], [group("a")], NOW)).toBeNull();
  });
});
