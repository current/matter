import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import { createDeepgramFluxCapture, createVoiceTtsPlayer } from "./voiceModeAudio";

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

/** A Flux socket the test drives by hand. */
class FakeFluxSocket {
  static all: FakeFluxSocket[] = [];
  binaryType = "blob";
  readyState = 0;
  onopen: (() => void) | null = null;
  onmessage: ((event: { readonly data: unknown }) => void) | null = null;
  onerror: (() => void) | null = null;
  onclose: ((event: { readonly code: number; readonly reason: string }) => void) | null = null;
  constructor(readonly url: string) {
    FakeFluxSocket.all.push(this);
    queueMicrotask(() => {
      this.readyState = 1;
      this.onopen?.();
    });
  }
  send(): void {}
  close(): void {
    this.readyState = 3;
  }
  turn(event: string, transcript: string) {
    this.onmessage?.({ data: JSON.stringify({ type: "TurnInfo", event, transcript }) });
  }
}

/** A microphone and audio graph that open and do nothing else. */
function stubMicrophone() {
  const node = { connect: () => undefined, disconnect: () => undefined };
  vi.stubGlobal("navigator", {
    mediaDevices: {
      getUserMedia: async () => ({
        getTracks: () => [{ stop: () => undefined, addEventListener: () => undefined }],
      }),
    },
  });
  vi.stubGlobal(
    "AudioContext",
    class {
      sampleRate = 16000;
      destination = {};
      createMediaStreamSource = () => node;
      createScriptProcessor = () => ({ ...node, onaudioprocess: null });
      createGain = () => ({ ...node, gain: { value: 1 } });
      resume = async () => undefined;
      close = async () => undefined;
    },
  );
}

describe("createDeepgramFluxCapture", () => {
  afterEach(() => {
    FakeFluxSocket.all = [];
    vi.unstubAllGlobals();
  });

  it("closes its stream on Mute, so a turn heard before it can't end after Unmute", async () => {
    stubMicrophone();
    const finals: string[] = [];
    const capture = createDeepgramFluxCapture({
      getApiConfig: () => ({ baseUrl: "http://localhost:3773" }),
      webSocketImpl: FakeFluxSocket as unknown as typeof WebSocket,
      onLevel: () => undefined,
      onSpeechStart: () => undefined,
      onLiveTranscript: () => undefined,
      onFinalTranscript: (text) => finals.push(text),
      onFallbackToVad: () => undefined,
      onError: () => undefined,
    });
    await capture.start();
    const [before] = FakeFluxSocket.all;
    // "Approve" is said, then Mute is clicked before Flux has even started the turn.
    capture.setMuted(true);
    expect(before!.readyState).toBe(3);
    expect(before!.onmessage).toBeNull();
    expect(capture.isActive()).toBe(false);

    capture.setMuted(false);
    await vi.waitFor(() => expect(capture.isActive()).toBe(true));
    const after = FakeFluxSocket.all[1]!;
    expect(FakeFluxSocket.all).toHaveLength(2);
    // What you say after Unmute is heard on the new stream.
    after.turn("StartOfTurn", "");
    after.turn("EndOfTurn", "status");
    expect(finals).toEqual(["status"]);
    capture.stop();
  });
});
