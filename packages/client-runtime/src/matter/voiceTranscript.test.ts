import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { createVoiceTranscriptStore, type VoiceTranscriptSession } from "./voiceTranscript.ts";

const REPLY = "The release build is ready, and two tests still fail on Windows.";
const quiet: VoiceTranscriptSession = {
  threadId: "chat",
  turns: [],
  replying: false,
  speaking: false,
  interrupted: false,
  liveText: "",
  failed: false,
};
const asked = { id: "u1", role: "user", text: "How is the build?", at: 1_000 } as const;
const reply = { id: "a1", role: "assistant", text: REPLY, at: 2_000 } as const;

describe("a chat's voice messages", () => {
  let now = 0;
  const makeStore = () => createVoiceTranscriptStore({ now: () => now, keepsLiveRow: true });
  const pass = (ms: number) => {
    for (let left = ms; left > 0; left -= 100) {
      now += 100;
      vi.advanceTimersByTime(100);
    }
  };
  const texts = (store: ReturnType<typeof makeStore>, thread = "chat") =>
    store.messages(thread).map((message) => message.text);

  beforeEach(() => {
    now = 0;
    vi.useFakeTimers();
  });
  afterEach(() => vi.useRealTimers());

  it("keeps one row from the first word heard to the message it becomes", () => {
    const store = makeStore();
    store.update({ ...quiet, liveText: "How is" });
    const [live] = store.messages("chat");
    store.update({ ...quiet, turns: [asked] });
    expect(store.messages("chat")).toMatchObject([
      { id: "u1", rowId: live!.rowId, text: "How is the build?" },
    ]);
  });

  it("shows a reply as it is spoken, and a cut one only as far as it was heard", () => {
    const store = makeStore();
    const turns = [asked, reply];
    store.update({ ...quiet, turns, replying: true });
    expect(texts(store)).toEqual(["How is the build?"]);
    store.update({ ...quiet, turns, replying: true, speaking: true });
    pass(1_000);
    const heard = texts(store)[1]!;
    expect(REPLY.startsWith(heard)).toBe(true);
    expect(heard.length).toBeLessThan(REPLY.length / 2);
    store.update({ ...quiet, turns: [asked, { ...reply, cut: true }], interrupted: true });
    pass(1_000);
    expect(store.message("chat", "a1")).toMatchObject({ text: heard, cut: true });
  });

  it("keeps the whole reply when Voice Mode ends on it, in the chat it was said in", () => {
    const store = makeStore();
    store.update({ ...quiet, turns: [asked, reply], replying: true, speaking: true });
    pass(500);
    store.update({ ...quiet, threadId: null });
    expect(texts(store)).toEqual(["How is the build?", REPLY]);
    store.update({ ...quiet, threadId: "other", turns: [asked, reply] });
    expect(texts(store, "other")).toEqual([]);
  });

  it("keeps words lost to an error on this device, and adds saved turns once", () => {
    const store = makeStore();
    store.update({ ...quiet, turns: [asked] });
    store.update({ ...quiet, turns: [asked], liveText: "And on Windows" });
    store.update({ ...quiet, turns: [asked], failed: true });
    expect(store.messages("chat").at(-1)).toMatchObject({ text: "And on Windows", lost: true });
    store.add("chat", [
      { id: "u1", role: "user", text: "stale", at: "1970-01-01T00:00:01.000Z" },
      { id: "u0", role: "user", text: "Earlier", at: "1970-01-01T00:00:00.000Z" },
    ]);
    expect(texts(store)).toEqual(["Earlier", "How is the build?", "And on Windows"]);
  });
});
