import { describe, expect, it } from "vite-plus/test";

import { newestWords, voiceActivityContent, voiceActivityUrgent } from "./voiceActivity";

type Runtime = Parameters<typeof voiceActivityContent>[0];
type View = Parameters<typeof voiceActivityContent>[1];

const content = (
  state: View["state"],
  extra: {
    status?: string;
    paused?: boolean;
    reconnecting?: boolean;
    muted?: boolean;
    detail?: string | null;
    userCaption?: string;
    assistantCaption?: string;
  } = {},
) =>
  voiceActivityContent(
    {
      status: extra.status ?? "listening",
      paused: extra.paused ?? false,
      reconnecting: extra.reconnecting ?? false,
    } as Runtime,
    {
      state,
      muted: extra.muted ?? false,
      detail: extra.detail ?? null,
      userCaption: extra.userCaption ?? "",
      assistantCaption: extra.assistantCaption ?? "",
    } as View,
  );

describe("voice Live Activity content", () => {
  it("names the phase the island shows including reconnecting and approval", () => {
    expect(content("listening", { status: "connecting" }).phase).toBe("connecting");
    expect(content("listening", { reconnecting: true }).phase).toBe("connecting");
    expect(content("user-speaking").phase).toBe("hearing");
    expect(content("thinking").phase).toBe("thinking");
    expect(content("speaking").phase).toBe("speaking");
    expect(content("tool").phase).toBe("working");
    expect(content("approval", { detail: "Approve deploy?" })).toMatchObject({
      phase: "working",
      caption: "Approve deploy?",
      captionIsYours: false,
    });
    expect(content("no-permission").phase).toBe("error");
    expect(content("speaking", { paused: true }).phase).toBe("paused");
  });

  it("shows your words while you speak and it thinks, then the reply", () => {
    const words = { userCaption: "What's running?", assistantCaption: "Two threads." };
    expect(content("thinking", words)).toMatchObject({
      caption: "What's running?",
      captionIsYours: true,
    });
    expect(content("speaking", words)).toMatchObject({
      caption: "Two threads.",
      captionIsYours: false,
    });
  });

  it("keeps the newest sentences that fit, else the newest words", () => {
    expect(newestWords("First one. Second one. Third one.", 26)).toBe("Second one. Third one.");
    const words = newestWords("word ".repeat(40).trim(), 20);
    expect(words.startsWith("…word")).toBe(true);
    expect(words.length).toBeLessThanOrEqual(21);
  });

  it("sends phase and mute changes at once, caption changes later", () => {
    const listening = content("listening");
    expect(voiceActivityUrgent(null, listening)).toBe(true);
    expect(voiceActivityUrgent(listening, content("listening", { muted: true }))).toBe(true);
    const speaking = content("speaking", { assistantCaption: "Two" });
    expect(
      voiceActivityUrgent(speaking, content("speaking", { assistantCaption: "Two threads" })),
    ).toBe(false);
  });
});
