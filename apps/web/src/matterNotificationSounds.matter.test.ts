import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { MATTER_NOTIFICATION_SOUNDS_STORAGE_KEY } from "../../../matter/notification-sounds/cymaticsSounds";

const SOUND_SECONDS = 0.6;
const storage = new Map<string, string>();

interface SynthSpy {
  currentTime: number;
  bufferStarts: number;
  oscillators: Array<{ type: OscillatorType; startAt: number | null }>;
  delays: number;
}

const spy: SynthSpy = {
  currentTime: 10,
  bufferStarts: 0,
  oscillators: [],
  delays: 0,
};

class FullFakeAudioContext {
  state: AudioContextState = "running";
  destination = {};
  get currentTime() {
    return spy.currentTime;
  }
  resume() {
    this.state = "running";
    return Promise.resolve();
  }
  decodeAudioData() {
    return Promise.resolve({ duration: SOUND_SECONDS });
  }
  createBufferSource() {
    return {
      buffer: null,
      connect() {},
      start() {
        spy.bufferStarts += 1;
      },
    };
  }
  createOscillator() {
    const record = { type: "sine" as OscillatorType, startAt: null as number | null };
    spy.oscillators.push(record);
    return {
      get type() {
        return record.type;
      },
      set type(next: OscillatorType) {
        record.type = next;
      },
      frequency: { setValueAtTime() {} },
      connect(dest: unknown) {
        return dest;
      },
      start(time: number) {
        record.startAt = time;
      },
      stop() {},
    };
  }
  createGain() {
    return {
      gain: {
        value: 1,
        setValueAtTime() {},
        exponentialRampToValueAtTime() {},
      },
      connect(dest: unknown) {
        return dest;
      },
    };
  }
  createDelay() {
    spy.delays += 1;
    return {
      delayTime: { value: 0 },
      connect(dest: unknown) {
        return dest;
      },
    };
  }
  createBiquadFilter() {
    return {
      type: "lowpass",
      frequency: { value: 0 },
      connect(dest: unknown) {
        return dest;
      },
    };
  }
  createDynamicsCompressor() {
    return {
      threshold: { value: 0 },
      ratio: { value: 1 },
      connect(dest: unknown) {
        return dest;
      },
    };
  }
}

async function loadUnlocked() {
  const notifications = await import("./threadNotifications");
  notifications.unlockNotificationAudio();
  return notifications;
}

beforeEach(() => {
  vi.resetModules();
  spy.currentTime = 10;
  spy.bufferStarts = 0;
  spy.oscillators = [];
  spy.delays = 0;
  storage.clear();
  vi.stubGlobal("window", {
    localStorage: {
      getItem: (key: string) => storage.get(key) ?? null,
      setItem: (key: string, value: string) => storage.set(key, value),
      removeItem: (key: string) => storage.delete(key),
      clear: () => storage.clear(),
    },
  });
  vi.stubGlobal("AudioContext", FullFakeAudioContext);
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => ({ arrayBuffer: async () => new ArrayBuffer(0) })),
  );
});

afterEach(() => {
  storage.clear();
  vi.unstubAllGlobals();
});

describe("Matter Cymatics completion sounds", () => {
  it("plays Arp for main agent completion and Ding for subagent completion by default", async () => {
    const { playNotificationSound } = await loadUnlocked();

    await playNotificationSound("completion", () => true);
    expect(spy.delays).toBe(1);
    expect(spy.oscillators).toHaveLength(4);
    expect(spy.oscillators.every((osc) => osc.type === "triangle")).toBe(true);

    // Subagent completion uses its own coalescing slot and plays 4-voice sine Ding.
    await playNotificationSound("subagent-completion", () => true);
    expect(spy.delays).toBe(1);
    expect(spy.oscillators).toHaveLength(8);
    expect(spy.oscillators.slice(4).every((osc) => osc.type === "sine")).toBe(true);
    expect(spy.bufferStarts).toBe(0);

    // Coalesces an immediate duplicate burst of the same kind.
    await playNotificationSound("subagent-completion", () => true);
    expect(spy.oscillators).toHaveLength(8);

    // After the duration elapses, a new completion plays again.
    spy.currentTime += 1.0;
    await playNotificationSound("subagent-completion", () => true);
    expect(spy.oscillators).toHaveLength(12);
  });

  it("honors configured sound swaps, off, classic MP3 fallback, and mute predicate", async () => {
    const { playNotificationSound } = await loadUnlocked();

    storage.set(
      MATTER_NOTIFICATION_SOUNDS_STORAGE_KEY,
      JSON.stringify({ agentComplete: "ding", subagentComplete: "off" }),
    );
    await playNotificationSound("completion", () => false);
    expect(spy.oscillators).toHaveLength(0);

    await playNotificationSound("subagent-completion", () => true);
    expect(spy.oscillators).toHaveLength(0);

    await playNotificationSound("completion", () => true);
    expect(spy.oscillators).toHaveLength(4);
    expect(spy.oscillators.every((osc) => osc.type === "sine")).toBe(true);

    spy.currentTime += 1.0;
    storage.set(
      MATTER_NOTIFICATION_SOUNDS_STORAGE_KEY,
      JSON.stringify({ agentComplete: "classic", subagentComplete: "arp" }),
    );
    await playNotificationSound("completion", () => true);
    expect(spy.bufferStarts).toBe(1);

    await playNotificationSound("subagent-completion", () => true);
    expect(spy.oscillators).toHaveLength(8);
    expect(spy.oscillators.slice(4).every((osc) => osc.type === "triangle")).toBe(true);
  });
});
