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

  it("retries a failed prefetch once before falling back to browser speech", async () => {
    const fetchImpl = vi.fn(async () => new Response(null, { status: 503 }));
    const tts = createVoiceTtsPlayer({
      getApiConfig: () => ({ baseUrl: "" }),
      fetchImpl,
      onOutputLevel: vi.fn(),
    });
    const request = { text: "Next.", provider: "elevenlabs" } as const;
    tts.prefetch?.(request);
    await expect(tts.speak(request)).resolves.toBe("failed");
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });

  it("reports failed when nothing here can speak", async () => {
    await expect(player().speak({ text: "Hello.", provider: "browser" })).resolves.toBe("failed");
    await expect(player().speak({ text: "  ", provider: "browser" })).resolves.toBe("failed");
  });
});

/** A Flux socket the test drives by hand. */
class FakeFluxSocket {
  static all: FakeFluxSocket[] = [];
  /** Whether Flux, behind this host, says Connected once the socket opens. */
  static connects = true;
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
      if (FakeFluxSocket.connects)
        this.onmessage?.({ data: JSON.stringify({ type: "Connected" }) });
    });
  }
  readonly sent: Uint8Array[] = [];
  send(data: Uint8Array): void {
    this.sent.push(data);
  }
  close(): void {
    this.readyState = 3;
  }
  turn(event: string, transcript: string) {
    this.onmessage?.({ data: JSON.stringify({ type: "TurnInfo", event, transcript }) });
  }
}

type FakeProcessor = { onaudioprocess: ((event: unknown) => void) | null };

/** A microphone and audio graph that open and do nothing else; `hear` feeds the microphone. */
function stubMicrophone() {
  const node = { connect: () => undefined, disconnect: () => undefined };
  const processors: FakeProcessor[] = [];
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
      createScriptProcessor = () => {
        const processor: FakeProcessor = { ...node, onaudioprocess: null };
        processors.push(processor);
        return processor;
      };
      createGain = () => ({ ...node, gain: { value: 1 } });
      resume = async () => undefined;
      close = async () => undefined;
    },
  );
  return {
    /** One 2048-sample buffer (128 ms) at this level. */
    hear: (level: number) => {
      const samples = new Float32Array(2048).fill(level);
      processors.at(-1)?.onaudioprocess?.({
        inputBuffer: { getChannelData: () => samples },
        outputBuffer: { getChannelData: () => new Float32Array(2048) },
      });
    },
  };
}

describe("createDeepgramFluxCapture", () => {
  afterEach(() => {
    FakeFluxSocket.all = [];
    FakeFluxSocket.connects = true;
    vi.unstubAllGlobals();
  });

  it("replaces a lost input without reopening Flux or unmuting a stopped device", async () => {
    const mic = stubMicrophone();
    const released = Promise.withResolvers<void>();
    const first = Object.assign(new EventTarget(), {
      readyState: "live",
      stop: () => released.resolve(),
    });
    const second = Object.assign(new EventTarget(), { readyState: "live", stop: vi.fn() });
    const devices = Object.assign(new EventTarget(), {
      getUserMedia: vi
        .fn()
        .mockResolvedValueOnce({ getTracks: () => [first] })
        .mockResolvedValueOnce({ getTracks: () => [second] }),
    });
    vi.stubGlobal("navigator", { mediaDevices: devices });
    const capture = createDeepgramFluxCapture({
      getApiConfig: () => ({ baseUrl: "http://localhost:3773" }),
      webSocketImpl: FakeFluxSocket as unknown as typeof WebSocket,
      onLevel: vi.fn(),
      onSpeechStart: vi.fn(),
      onLiveTranscript: vi.fn(),
      onFinalTranscript: vi.fn(),
      onFallbackToVad: vi.fn(),
      onError: vi.fn(),
    });
    await capture.start();
    first.readyState = "ended";
    first.dispatchEvent(new Event("ended"));
    await released.promise;
    mic.hear(0.1);
    expect(FakeFluxSocket.all).toHaveLength(1);
    capture.stop();
    expect(second.stop).toHaveBeenCalledOnce();
    devices.dispatchEvent(new Event("devicechange"));
    expect(devices.getUserMedia).toHaveBeenCalledTimes(2);
  });

  it.each(["fast", "balanced", "patient"] as const)(
    "streams silence under speaker echo with the %s endpoint preset",
    async (preset) => {
      const mic = stubMicrophone();
      const onLevel = vi.fn();
      const capture = createDeepgramFluxCapture({
        getEndpointPreset: () => preset,
        getApiConfig: () => ({ baseUrl: "https://example.com" }),
        webSocketImpl: FakeFluxSocket as unknown as typeof WebSocket,
        onLevel,
        onSpeechStart: vi.fn(),
        onLiveTranscript: vi.fn(),
        onFinalTranscript: vi.fn(),
        onFallbackToVad: vi.fn(),
        onError: vi.fn(),
      });
      await capture.start();
      const socket = FakeFluxSocket.all[0]!;
      expect(new URL(socket.url).searchParams.get("endpointPreset")).toBe(preset);
      mic.hear(0.2);
      expect(socket.sent.pop()?.some(Boolean)).toBe(true);
      capture.setSpeakingDuck(true);
      for (let n = 0; n < 100; n++) mic.hear(0.4);
      expect(socket.sent).toHaveLength(160);
      expect(socket.sent.every((frame) => frame.length === 2560 && !frame.some(Boolean))).toBe(
        true,
      );
      expect(onLevel).toHaveBeenLastCalledWith(0);
      capture.stop();
    },
  );

  it("lets go of the microphone at once when stopped while Flux still connects", async () => {
    FakeFluxSocket.connects = false;
    const track = { stop: vi.fn() };
    vi.stubGlobal("navigator", {
      mediaDevices: { getUserMedia: async () => ({ getTracks: () => [track] }) },
    });
    const capture = createDeepgramFluxCapture({
      getApiConfig: () => ({ baseUrl: "https://example.com" }),
      webSocketImpl: FakeFluxSocket as unknown as typeof WebSocket,
      onLevel: vi.fn(),
      onSpeechStart: vi.fn(),
      onLiveTranscript: vi.fn(),
      onFinalTranscript: vi.fn(),
      onFallbackToVad: vi.fn(),
      onError: vi.fn(),
    });
    void capture.start();
    await vi.waitFor(() => expect(FakeFluxSocket.all).toHaveLength(1));
    capture.stop();
    await Promise.resolve();
    await Promise.resolve();
    expect(track.stop).toHaveBeenCalled();
  });

  it("retries a concurrent ended event and ignores frames from a dead replacement", async () => {
    vi.useFakeTimers();
    try {
      const mic = stubMicrophone();
      const first = Object.assign(new EventTarget(), { readyState: "live", stop: vi.fn() });
      const next = Object.assign(new EventTarget(), { readyState: "ended", stop: vi.fn() });
      const enumerating = Promise.withResolvers<never[]>();
      const devices = Object.assign(new EventTarget(), {
        enumerateDevices: vi.fn(() => enumerating.promise),
        getUserMedia: vi
          .fn()
          .mockResolvedValueOnce({ getTracks: () => [first], getAudioTracks: () => [first] })
          .mockResolvedValueOnce({ getTracks: () => [next], getAudioTracks: () => [next] }),
      });
      vi.stubGlobal("navigator", { mediaDevices: devices });
      const onError = vi.fn();
      const capture = createDeepgramFluxCapture({
        getMicrophoneId: () => "preferred",
        getApiConfig: () => ({ baseUrl: "https://example.com" }),
        webSocketImpl: FakeFluxSocket as unknown as typeof WebSocket,
        onLevel: vi.fn(),
        onSpeechStart: vi.fn(),
        onLiveTranscript: vi.fn(),
        onFinalTranscript: vi.fn(),
        onFallbackToVad: vi.fn(),
        onError,
      });
      await capture.start();
      devices.dispatchEvent(new Event("devicechange"));
      await Promise.resolve();
      expect(devices.enumerateDevices).toHaveBeenCalledOnce();
      first.readyState = "ended";
      first.dispatchEvent(new Event("ended"));
      enumerating.resolve([]);
      await vi.advanceTimersByTimeAsync(0);
      expect(devices.getUserMedia).toHaveBeenCalledTimes(2);
      mic.hear(0);
      await vi.advanceTimersByTimeAsync(3000);
      expect(onError).toHaveBeenCalledOnce();
      capture.stop();
    } finally {
      vi.useRealTimers();
    }
  });

  it("drops the assistant saying stop during playback and the echo tail without verified AEC", async () => {
    stubMicrophone();
    const finals: string[] = [];
    const capture = createDeepgramFluxCapture({
      allowOverlap: () => true,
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
    capture.setSpeakingDuck(true);
    before!.turn("EndOfTurn", "stop");
    capture.setSpeakingDuck(false);
    before!.turn("EndOfTurn", "stop");
    expect(finals).toEqual([]);
    capture.stop();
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

    // Unmute resolves once the new stream is open and the microphone heard again.
    await capture.setMuted(false);
    expect(capture.isActive()).toBe(true);
    const after = FakeFluxSocket.all[1]!;
    expect(FakeFluxSocket.all).toHaveLength(2);
    // What you say after Unmute is heard on the new stream.
    after.turn("StartOfTurn", "");
    after.turn("EndOfTurn", "status");
    expect(finals).toEqual(["status"]);
    capture.stop();
  });

  it("is live only once Flux says Connected, and falls back if the stream closes before", async () => {
    stubMicrophone();
    const fallbacks: string[] = [];
    // Opened to this host, which then never hears from Flux.
    FakeFluxSocket.connects = false;
    const capture = createDeepgramFluxCapture({
      getApiConfig: () => ({ baseUrl: "http://localhost:3773" }),
      webSocketImpl: FakeFluxSocket as unknown as typeof WebSocket,
      connectTimeoutMs: 50,
      onLevel: () => undefined,
      onSpeechStart: () => undefined,
      onLiveTranscript: () => undefined,
      onFinalTranscript: () => undefined,
      onFallbackToVad: (reason) => fallbacks.push(reason),
      onError: () => undefined,
    });
    await capture.start();
    expect(capture.isActive()).toBe(false);
    expect(fallbacks).toEqual(["flux_connect_timeout"]);
  });

  it("dates a turn from the microphone's first sign of a voice, not Flux's later StartOfTurn", async () => {
    const mic = stubMicrophone();
    let now = 1_000_000;
    vi.spyOn(Date, "now").mockImplementation(() => now);
    const finals: Array<[string, number, number?]> = [];
    let ended = 0;
    const capture = createDeepgramFluxCapture({
      getApiConfig: () => ({ baseUrl: "http://localhost:3773" }),
      webSocketImpl: FakeFluxSocket as unknown as typeof WebSocket,
      onLevel: () => undefined,
      onSpeechStart: () => undefined,
      onSpeechEnd: () => (ended += 1),
      onLiveTranscript: () => undefined,
      onFinalTranscript: (text, startedAt, earliest) =>
        finals.push(earliest === undefined ? [text, startedAt] : [text, startedAt, earliest]),
      onFallbackToVad: () => undefined,
      onError: () => undefined,
    });
    await capture.start();
    const socket = FakeFluxSocket.all[0]!;
    // Quiet, then a voice from 1,000,128 on; Flux says StartOfTurn a second later.
    mic.hear(0);
    for (let frame = 1; frame <= 4; frame += 1) {
      now = 1_000_000 + frame * 128;
      mic.hear(0.2);
    }
    now += 1000;
    socket.turn("StartOfTurn", "");
    now += 1500;
    socket.turn("EndOfTurn", "approve");
    expect(finals).toHaveLength(1);
    const [, startedAt, earliest] = finals[0]!;
    expect(startedAt).toBeLessThanOrEqual(1_000_256);
    expect(startedAt).toBeGreaterThanOrEqual(1_000_000);
    // The microphone heard it begin, so that start stands: no earlier one is allowed for.
    expect(earliest).toBeUndefined();
    // A turn with no local sign of it (a quiet voice) dates from StartOfTurn, and may have begun
    // before Flux said so.
    now += 5000;
    socket.turn("StartOfTurn", "");
    const flux = now;
    now += 800;
    socket.turn("EndOfTurn", "status");
    expect(finals[1]).toEqual(["status", flux, flux - 1500]);
    // A level that rose too long before StartOfTurn (noise that never paused) is not this turn's
    // voice: the turn dates from Flux's event, not from as far back as Flux could ever trail.
    mic.hear(0.2);
    now += 6000;
    socket.turn("StartOfTurn", "");
    const late = now;
    now += 800;
    socket.turn("EndOfTurn", "deploy");
    expect(finals[2]).toEqual(["deploy", late, late - 1500]);
    // A turn with no words in it ends all the same, so what waited for it can go on.
    socket.turn("StartOfTurn", "");
    socket.turn("EndOfTurn", "");
    expect(finals).toHaveLength(3);
    expect(ended).toBe(1);
    capture.stop();
    vi.restoreAllMocks();
  });
});
