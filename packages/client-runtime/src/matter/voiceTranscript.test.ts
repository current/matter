import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import { matterVoiceActionId } from "@t3tools/contracts/matterVoice";
import {
  createVoiceTranscriptStore,
  landedVoiceRows,
  type VoiceTranscriptSession,
} from "./voiceTranscript.ts";

const quiet: VoiceTranscriptSession = {
  threadId: "chat",
  liveText: "",
  userMessageIds: () => [],
  sending: null,
  unsent: [],
  failed: false,
};

const own = (id: string, turn: number) => `global-voice:${matterVoiceActionId(id, turn)}`;
const words = (id: string, text: string, turn?: number) => ({ id, text, turn });

afterEach(() => {
  vi.useRealTimers();
});

describe("what Voice Mode adds to a chat", () => {
  it("shows words in one row until the machine drops them", () => {
    const store = createVoiceTranscriptStore();
    store.update({ ...quiet, liveText: "How is" });
    const [live] = store.messages("chat");
    store.update({ ...quiet, sending: words("1", "How is the build?") });
    expect(store.messages("chat")).toMatchObject([
      { rowId: live!.rowId, text: "How is the build?" },
    ]);
    store.update(quiet);
    expect(store.messages("chat")).toEqual([]);
  });

  it("gives each sentence's row to the chat's message for its turn, whatever the words", () => {
    vi.useFakeTimers();
    const store = createVoiceTranscriptStore();
    let chat = [own("old", 1), "0b6f7c1e-0d9a-4f6e-9a51-2f8f4d2c7a10"];
    const session = { ...quiet, userMessageIds: () => chat };
    const landed = () => [...landedVoiceRows(store.messages("chat"), chat).values()];
    store.update({ ...session, liveText: "Yes" });
    store.update({ ...session, sending: words("1", "Yes.", 1) });
    store.update({ ...session, sending: words("1", "Yes.", 1), liveText: "Yes" });
    store.update({ ...session, sending: words("2", "Yes.", 2) });
    const rows = store.messages("chat").map((message) => message.rowId);
    expect(new Set(rows).size).toBe(2);
    expect(landed()).toEqual([]);

    // The second one's message first, then the voice's answer, then the first one's.
    chat = [...chat, own("b", 2)];
    expect(landedVoiceRows(store.messages("chat"), chat)).toEqual(
      new Map([[rows[1], own("b", 2)]]),
    );
    store.update(session);
    chat = [...chat, own("a", 1)];
    expect(landed()).toEqual([own("a", 1), own("b", 2)]);
    vi.advanceTimersByTime(5_000);
    // Known for good: the rows stay theirs even once the page lets go of the messages.
    expect([...landedVoiceRows(store.messages("chat"), []).values()]).toEqual([
      own("a", 1),
      own("b", 2),
    ]);
  });

  it("takes the first message after the words from a machine that names no turn", () => {
    const store = createVoiceTranscriptStore();
    store.update({
      ...quiet,
      userMessageIds: () => ["global-voice:before"],
      sending: words("1", "Go on", 4),
    });
    const landed = (...ids: string[]) => [
      ...landedVoiceRows(store.messages("chat"), ["global-voice:before", ...ids]).values(),
    ];
    // One typed meanwhile, or another turn's, is not it.
    expect(landed("0b6f7c1e-0d9a-4f6e-9a51-2f8f4d2c7a10", own("a", 3))).toEqual([]);
    expect(landed("global-voice:a", "global-voice:b")).toEqual(["global-voice:a"]);
  });

  it("lets go of words that went elsewhere", () => {
    vi.useFakeTimers();
    const store = createVoiceTranscriptStore();
    store.update({ ...quiet, sending: words("1", "Start a thread to add dark mode", 1) });
    store.update(quiet);
    expect(store.messages("chat")).toHaveLength(1);
    vi.advanceTimersByTime(5_000);
    expect(store.messages("chat")).toEqual([]);
  });

  it("keeps words that reached nobody, in the row they grew in", () => {
    const store = createVoiceTranscriptStore();
    store.update({ ...quiet, sending: words("u1", "Ship it", 1) });
    const [live] = store.messages("chat");
    const unsent = [{ id: "u1", text: "Ship it", at: 1_000 }];
    store.update({ ...quiet, unsent, sending: words("u1", "Ship it", 1) });
    store.update({ ...quiet, unsent, liveText: "And on Windows" });
    store.update({ ...quiet, unsent, failed: true });
    expect(store.messages("chat")).toMatchObject([
      { rowId: live!.rowId, text: "Ship it", lost: true },
      // Only this one broke off mid-sentence.
      { text: "And on Windows…", lost: true },
    ]);
    // Words already on their way may have arrived, so an error doesn't call them unsent.
    store.update({ ...quiet, unsent, sending: words("u3", "Try again") });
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
