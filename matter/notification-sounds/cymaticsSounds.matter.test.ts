import { describe, expect, it, vi } from "vite-plus/test";

import {
  CYMATICS_CANONICAL_SEEDS,
  CYMATICS_MASTER_BUS,
  CYMATICS_RECIPE_NAMES,
  DEFAULT_MATTER_MOBILE_NOTIFICATION_SOUNDS,
  DEFAULT_MATTER_NOTIFICATION_SOUNDS,
  cymaticsInterval,
  cymaticsNoteFreq,
  encodeCymaticsSoundWav,
  mulberry32,
  parseMatterMobileNotificationSoundsConfig,
  parseMatterNotificationSoundsConfig,
  planCymaticsRecipe,
  playCymaticsWebAudio,
  renderCymaticsSoundPcm,
  supportsCymaticsWebAudio,
} from "./cymaticsSounds";
import { createSubagentCompletionTracker } from "./subagentCompletionTracker";

describe("cymaticsSounds exact recipe planning", () => {
  it("matches ui-sound-cymatics.vercel.app/?v=6 ding recipe verbatim for canonical seed", () => {
    const rng = mulberry32(CYMATICS_CANONICAL_SEEDS.ding);
    expect(CYMATICS_RECIPE_NAMES[Math.floor(rng() * CYMATICS_RECIPE_NAMES.length)]).toBe("ding");

    const plan = planCymaticsRecipe("ding");
    expect(plan.recipe).toBe("ding");
    expect(plan.root).toBe(3);
    expect(plan.baseFreq).toBeCloseTo(cymaticsNoteFreq(19), 5); // E5 ≈ 659.26 Hz
    expect(plan.voices).toHaveLength(4);

    const [v0, v1, v2, v3] = plan.voices;
    expect(v0).toMatchObject({
      delaySec: 0,
      type: "sine",
      attack: 0.004,
      decay: 0.45,
      peak: 0.35,
    });
    expect(v0!.freq).toBeCloseTo(659.2551, 3);

    expect(v1).toMatchObject({
      delaySec: 0,
      type: "sine",
      attack: 0.004,
      decay: 0.15,
      peak: 0.06,
    });
    expect(v1!.freq).toBeCloseTo(v0!.freq * 3, 5);

    expect(v2!.delaySec).toBeGreaterThanOrEqual(0.09);
    expect(v2!.delaySec).toBeLessThanOrEqual(0.15);
    expect(v2!.type).toBe("sine");
    expect(v2!.freq).toBeCloseTo(cymaticsInterval(v0!.freq, 7), 5); // B5 ≈ 987.77 Hz
    expect(v2!.attack).toBe(0.004);
    expect(v2!.decay).toBe(0.6);
    expect(v2!.peak).toBe(0.35);

    expect(v3!.delaySec).toBe(v2!.delaySec);
    expect(v3!.type).toBe("sine");
    expect(v3!.freq).toBeCloseTo(v2!.freq * 3, 5);
    expect(v3!.attack).toBe(0.004);
    expect(v3!.decay).toBe(0.2);
    expect(v3!.peak).toBe(0.06);
  });

  it("matches ui-sound-cymatics.vercel.app/?v=6 arp recipe verbatim for canonical seed", () => {
    const rng = mulberry32(CYMATICS_CANONICAL_SEEDS.arp);
    expect(CYMATICS_RECIPE_NAMES[Math.floor(rng() * CYMATICS_RECIPE_NAMES.length)]).toBe("arp");

    const plan = planCymaticsRecipe("arp");
    expect(plan.recipe).toBe("arp");
    expect(plan.root).toBe(2);
    expect(plan.voices).toHaveLength(4);

    // Ascending A-major pentatonic C#5 -> E5 -> F#5 -> A5
    const expectedFreqs = [
      cymaticsNoteFreq(16),
      cymaticsNoteFreq(19),
      cymaticsNoteFreq(21),
      cymaticsNoteFreq(24),
    ];
    for (let i = 0; i < plan.voices.length; i += 1) {
      const voice = plan.voices[i]!;
      expect(voice.type).toBe("triangle");
      expect(voice.freq).toBeCloseTo(expectedFreqs[i]!, 5);
      expect(voice.attack).toBe(0.004);
      expect(voice.decay).toBe(0.12);
      expect(voice.peak).toBe(0.35);
    }
    const gap = plan.voices[1]!.delaySec;
    expect(gap).toBeGreaterThanOrEqual(0.045);
    expect(gap).toBeLessThanOrEqual(0.09);
    expect(plan.voices[2]!.delaySec).toBeCloseTo(gap * 2, 6);
    expect(plan.voices[3]!.delaySec).toBeCloseTo(gap * 3, 6);
  });
});

describe("cymaticsSounds Web Audio graph & offline PCM rendering", () => {
  function createFakeWebAudioContext() {
    const oscillators: Array<{
      type: OscillatorType;
      freqCalls: Array<[number, number]>;
      startAt: number | null;
      stopAt: number | null;
    }> = [];
    const gains: Array<{
      value: number;
      setValueCalls: Array<[number, number]>;
      expRampCalls: Array<[number, number]>;
    }> = [];
    const delays: Array<{ maxDelayTime: number; delayTime: number }> = [];
    const filters: Array<{ type: BiquadFilterType; frequency: number }> = [];
    const compressors: Array<{ threshold: number; ratio: number }> = [];

    const makeConnectable = () => ({
      connect: vi.fn(function (this: unknown, dest: unknown) {
        return dest;
      }),
    });

    const context = {
      state: "running",
      currentTime: 10,
      destination: { kind: "destination" },
      createOscillator() {
        const record = {
          type: "sine" as OscillatorType,
          freqCalls: [] as Array<[number, number]>,
          startAt: null as number | null,
          stopAt: null as number | null,
        };
        oscillators.push(record);
        return {
          ...makeConnectable(),
          get type() {
            return record.type;
          },
          set type(next: OscillatorType) {
            record.type = next;
          },
          frequency: {
            setValueAtTime: (val: number, time: number) => record.freqCalls.push([val, time]),
          },
          start: (time: number) => {
            record.startAt = time;
          },
          stop: (time: number) => {
            record.stopAt = time;
          },
        };
      },
      createGain() {
        const record = {
          value: 1,
          setValueCalls: [] as Array<[number, number]>,
          expRampCalls: [] as Array<[number, number]>,
        };
        gains.push(record);
        return {
          ...makeConnectable(),
          gain: {
            get value() {
              return record.value;
            },
            set value(next: number) {
              record.value = next;
            },
            setValueAtTime: (val: number, time: number) => record.setValueCalls.push([val, time]),
            exponentialRampToValueAtTime: (val: number, time: number) =>
              record.expRampCalls.push([val, time]),
          },
        };
      },
      createDelay(maxDelayTime: number) {
        const record = { maxDelayTime, delayTime: 0 };
        delays.push(record);
        return {
          ...makeConnectable(),
          delayTime: {
            get value() {
              return record.delayTime;
            },
            set value(next: number) {
              record.delayTime = next;
            },
          },
        };
      },
      createBiquadFilter() {
        const record = { type: "lowpass" as BiquadFilterType, frequency: 350 };
        filters.push(record);
        return {
          ...makeConnectable(),
          get type() {
            return record.type;
          },
          set type(next: BiquadFilterType) {
            record.type = next;
          },
          frequency: {
            get value() {
              return record.frequency;
            },
            set value(next: number) {
              record.frequency = next;
            },
          },
        };
      },
      createDynamicsCompressor() {
        const record = { threshold: 0, ratio: 1 };
        compressors.push(record);
        return {
          ...makeConnectable(),
          threshold: {
            get value() {
              return record.threshold;
            },
            set value(next: number) {
              record.threshold = next;
            },
          },
          ratio: {
            get value() {
              return record.ratio;
            },
            set value(next: number) {
              record.ratio = next;
            },
          },
        };
      },
    } as unknown as AudioContext;

    return { context, oscillators, gains, delays, filters, compressors };
  }

  it("constructs the exact Cymatics master bus once per AudioContext and schedules ding + arp voices", () => {
    const fake = createFakeWebAudioContext();
    expect(supportsCymaticsWebAudio(fake.context)).toBe(true);

    playCymaticsWebAudio(fake.context, "ding");
    expect(fake.delays).toEqual([
      { maxDelayTime: CYMATICS_MASTER_BUS.delayMaxTime, delayTime: CYMATICS_MASTER_BUS.delayTime },
    ]);
    expect(fake.filters).toEqual([
      { type: "lowpass", frequency: CYMATICS_MASTER_BUS.toneFrequency },
    ]);
    expect(fake.compressors).toEqual([
      {
        threshold: CYMATICS_MASTER_BUS.compressorThreshold,
        ratio: CYMATICS_MASTER_BUS.compressorRatio,
      },
    ]);
    expect(fake.oscillators).toHaveLength(4);
    expect(fake.oscillators.every((osc) => osc.type === "sine")).toBe(true);

    // Second play reuses the cached master bus and schedules 4 triangle arp oscillators.
    playCymaticsWebAudio(fake.context, "arp");
    expect(fake.delays).toHaveLength(1);
    expect(fake.oscillators).toHaveLength(8);
    expect(fake.oscillators.slice(4).every((osc) => osc.type === "triangle")).toBe(true);
  });

  it("renders non-silent bounded PCM and valid RIFF/WAVE headers for both ding and arp", () => {
    for (const recipe of ["ding", "arp"] as const) {
      const pcm = renderCymaticsSoundPcm(recipe);
      expect(pcm.length).toBeGreaterThan(10_000);
      let peak = 0;
      for (let i = 0; i < pcm.length; i += 1) {
        const sample = pcm[i]!;
        expect(Number.isFinite(sample)).toBe(true);
        peak = Math.max(peak, Math.abs(sample));
      }
      expect(peak).toBeGreaterThan(0.05);
      expect(peak).toBeLessThanOrEqual(0.98);

      const wav = encodeCymaticsSoundWav(recipe);
      expect(String.fromCharCode(wav[0]!, wav[1]!, wav[2]!, wav[3]!)).toBe("RIFF");
      expect(String.fromCharCode(wav[8]!, wav[9]!, wav[10]!, wav[11]!)).toBe("WAVE");
      expect(wav.byteLength).toBe(44 + pcm.length * 2);
    }
  });

  it("parses persisted notification sound settings with safe defaults", () => {
    expect(parseMatterNotificationSoundsConfig(null)).toEqual(DEFAULT_MATTER_NOTIFICATION_SOUNDS);
    expect(
      parseMatterNotificationSoundsConfig({ agentComplete: "ding", subagentComplete: "arp" }),
    ).toEqual({ agentComplete: "ding", subagentComplete: "arp" });
    expect(
      parseMatterNotificationSoundsConfig({ agentComplete: "bogus", subagentComplete: "off" }),
    ).toEqual({ agentComplete: "arp", subagentComplete: "off" });

    expect(parseMatterMobileNotificationSoundsConfig(undefined)).toEqual(
      DEFAULT_MATTER_MOBILE_NOTIFICATION_SOUNDS,
    );
    expect(
      parseMatterMobileNotificationSoundsConfig({
        agentComplete: "classic",
        subagentComplete: "arp",
      }),
    ).toEqual({ agentComplete: "arp", subagentComplete: "arp" });
  });
});

describe("createSubagentCompletionTracker", () => {
  it("skips initial hydration and notifies once when a delegated subagent completes", () => {
    const completed: string[] = [];
    const tracker = createSubagentCompletionTracker((key) => completed.push(key));

    // Initial hydration with an already-done subagent + a running subagent: never fires.
    tracker.observe({
      delegated: [
        { id: "old", completed: true, completedAt: 100, silenced: false },
        { id: "sub-1", completed: false, completedAt: null, silenced: false },
      ],
      nativeParents: [],
    });
    expect(completed).toEqual([]);

    // sub-1 completes -> fires once.
    tracker.observe({
      delegated: [
        { id: "old", completed: true, completedAt: 100, silenced: false },
        { id: "sub-1", completed: true, completedAt: 200, silenced: false },
      ],
      nativeParents: [],
    });
    expect(completed).toEqual(["delegated:sub-1"]);

    // Repeating same snapshot does not fire again.
    tracker.observe({
      delegated: [
        { id: "old", completed: true, completedAt: 100, silenced: false },
        { id: "sub-1", completed: true, completedAt: 200, silenced: false },
      ],
      nativeParents: [],
    });
    expect(completed).toEqual(["delegated:sub-1"]);

    // Silenced/stopped completion never fires, even after silencing clears.
    tracker.observe({
      delegated: [{ id: "sub-1", completed: true, completedAt: 300, silenced: true }],
      nativeParents: [],
    });
    tracker.observe({
      delegated: [{ id: "sub-1", completed: true, completedAt: 300, silenced: false }],
      nativeParents: [],
    });
    expect(completed).toEqual(["delegated:sub-1"]);
  });

  it("notifies when a provider-native subagent task finishes, and ignores pause/silenced parents", () => {
    const completed: string[] = [];
    const tracker = createSubagentCompletionTracker((key) => completed.push(key));

    // Hydrate with one running native subagent.
    tracker.observe({
      delegated: [],
      nativeParents: [
        { parentId: "p1", activeNativeTaskKeys: ["task-a"], silenced: false },
        { parentId: "p2", activeNativeTaskKeys: ["task-b"], silenced: false },
      ],
    });
    expect(completed).toEqual([]);

    // task-a finishes cleanly on p1; task-b vanishes while p2 is silenced (stopped/failed).
    tracker.observe({
      delegated: [],
      nativeParents: [
        { parentId: "p1", activeNativeTaskKeys: [], silenced: false },
        { parentId: "p2", activeNativeTaskKeys: [], silenced: true },
      ],
    });
    expect(completed).toEqual(["native:p1:task-a"]);

    // Disconnect/pause suppresses phantom native completions on reconnect.
    tracker.observe({
      delegated: [],
      nativeParents: [{ parentId: "p1", activeNativeTaskKeys: ["task-c"], silenced: false }],
    });
    tracker.pause();
    tracker.observe({
      delegated: [],
      nativeParents: [{ parentId: "p1", activeNativeTaskKeys: [], silenced: false }],
    });
    expect(completed).toEqual(["native:p1:task-a"]);
  });
});
