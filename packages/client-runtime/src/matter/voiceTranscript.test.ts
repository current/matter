import { describe, expect, it } from "vite-plus/test";

import { createVoiceTranscriptStore, type VoiceTranscriptSession } from "./voiceTranscript.ts";

const quiet: VoiceTranscriptSession = {
  threadId: "chat",
  liveText: "",
  sendingText: "",
  unsent: [],
  failed: false,
};

describe("what Voice Mode adds to a chat", () => {
  it("shows words in one row until the chat's own message has them", () => {
    const store = createVoiceTranscriptStore();
    store.update({ ...quiet, liveText: "How is" });
    const [live] = store.messages("chat");
    store.update({ ...quiet, sendingText: "How is the build?" });
    expect(store.messages("chat")).toMatchObject([
      { rowId: live!.rowId, text: "How is the build?" },
    ]);
    store.update(quiet);
    expect(store.messages("chat")).toEqual([]);
  });

  it("keeps words that reached nobody, in the row they grew in", () => {
    const store = createVoiceTranscriptStore();
    store.update({ ...quiet, sendingText: "Ship it" });
    const [live] = store.messages("chat");
    const unsent = [{ id: "u1", text: "Ship it", at: 1_000 }];
    store.update({ ...quiet, unsent });
    store.update({ ...quiet, unsent, liveText: "And on Windows" });
    store.update({ ...quiet, unsent, failed: true });
    expect(store.messages("chat")).toMatchObject([
      { rowId: live!.rowId, text: "Ship it", lost: true },
      { text: "And on Windows", lost: true },
    ]);
    // Words already on their way may have arrived, so an error doesn't call them unsent.
    store.update({ ...quiet, unsent, sendingText: "Try again" });
    store.update({ ...quiet, unsent, failed: true });
    expect(store.messages("chat")).toHaveLength(2);
  });

  it("adds saved turns once, without the cues meant for the voice", () => {
    const store = createVoiceTranscriptStore();
    const saved = [
      {
        id: "a1",
        role: "assistant",
        text: "[softly, almost whispering] It's done: arr[index] on the [main] branch.",
        at: "2026-12-23T20:00:01.000Z",
      },
      { id: "u1", role: "user", text: "Rename [draft] files", at: "2026-12-23T20:00:00.000Z" },
    ] as const;
    store.add("chat", saved);
    store.add("chat", saved);
    expect(store.messages("chat").map((message) => message.text)).toEqual([
      "Rename [draft] files",
      "It's done: arr[index] on the [main] branch.",
    ]);
  });
});
