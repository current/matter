import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import { createFluxTurnGate, createVoiceTtsPlayer } from "./voiceModeAudio";

/** A browser whose speech synthesis the test ends by hand. */
function stubBrowserSpeech() {
  const utterances: Array<{
    onend: (() => void) | null;
    onerror: ((event: { error: string }) => void) | null;
  }> = [];
  class Utterance {
    onend: (() => void) | null = null;
    onerror: ((event: { error: string }) => void) | null = null;
    onboundary: (() => void) | null = null;
    voice = null;
    rate = 1;
    constructor(readonly text: string) {}
  }
  vi.stubGlobal("SpeechSynthesisUtterance", Utterance);
  vi.stubGlobal("window", {
    speechSynthesis: {
      getVoices: () => [],
      cancel: vi.fn(),
      speak: (utterance: Utterance) => utterances.push(utterance),
    },
  });
  return utterances;
}

function player() {
  return createVoiceTtsPlayer({
    getApiConfig: () => ({ baseUrl: "", headers: {} }),
    onOutputLevel: () => {},
  });
}

describe("createVoiceTtsPlayer playback result", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("reports ended only when the browser's speech played through", async () => {
    const utterances = stubBrowserSpeech();
    const playback = player().speak({ text: "Rex wants to deploy.", provider: "browser" });
    await vi.waitFor(() => expect(utterances).toHaveLength(1));
    utterances[0]!.onend?.();
    await expect(playback).resolves.toBe("ended");
  });

  it("reports failed, not ended, when the browser's speech errors", async () => {
    const utterances = stubBrowserSpeech();
    const playback = player().speak({ text: "Rex wants to deploy.", provider: "browser" });
    await vi.waitFor(() => expect(utterances).toHaveLength(1));
    utterances[0]!.onerror?.({ error: "synthesis-failed" });
    await expect(playback).resolves.toBe("failed");
  });

  it("reports stopped when the clip is cut off", async () => {
    const utterances = stubBrowserSpeech();
    const tts = player();
    const playback = tts.speak({ text: "Rex wants to deploy.", provider: "browser" });
    await vi.waitFor(() => expect(utterances).toHaveLength(1));
    tts.stop();
    await expect(playback).resolves.toBe("stopped");
    // The browser's own cancel event arrives afterwards and changes nothing.
    utterances[0]!.onerror?.({ error: "interrupted" });
  });

  it("reports failed when nothing here can speak", async () => {
    await expect(player().speak({ text: "Hello.", provider: "browser" })).resolves.toBe("failed");
    await expect(player().speak({ text: "  ", provider: "browser" })).resolves.toBe("failed");
  });
});

describe("createFluxTurnGate", () => {
  it("drops the turn that was being heard when you muted, however soon you unmute", () => {
    const gate = createFluxTurnGate();
    expect(gate.accepts("StartOfTurn")).toBe(true);
    expect(gate.accepts("Update")).toBe(true);
    // "Approve" is said, Mute is clicked to take it back, then Unmute before Flux ends the turn.
    gate.setMuted(true);
    expect(gate.accepts("EndOfTurn")).toBe(false);
    gate.setMuted(false);
    expect(gate.accepts("Update")).toBe(false);
    expect(gate.accepts("EndOfTurn")).toBe(false);
    // What you say next is a new turn and counts.
    expect(gate.accepts("StartOfTurn")).toBe(true);
    expect(gate.accepts("EndOfTurn")).toBe(true);
  });

  it("hears nothing while muted", () => {
    const gate = createFluxTurnGate();
    gate.setMuted(true);
    expect(gate.accepts("StartOfTurn")).toBe(false);
    expect(gate.accepts("EndOfTurn")).toBe(false);
  });
});
