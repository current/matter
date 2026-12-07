import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import { createVoiceTtsPlayer } from "./voiceModeAudio";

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
