import { afterEach, expect, it, vi } from "vite-plus/test";

import {
  encodeMatterCompletionSoundWav,
  parseMatterMobileNotificationSoundsConfig,
} from "../../../matter/notification-sounds/completionSounds";

afterEach(() => {
  vi.unstubAllGlobals();
});

// What devices already hold in localStorage and in the mobile file. Never rename these values.
it.each([
  { stored: null, plays: ["finished", "subagent"] },
  { stored: { agentComplete: "arp", subagentComplete: "ding" }, plays: ["finished", "subagent"] },
  { stored: { agentComplete: "ding", subagentComplete: "arp" }, plays: ["subagent", "finished"] },
  { stored: { agentComplete: "off", subagentComplete: "classic" }, plays: ["classic"] },
])("plays the sound a device already chose: $stored", async ({ stored, plays }) => {
  const names = new Map([
    [encodeMatterCompletionSoundWav("arp").length, "finished"],
    [encodeMatterCompletionSoundWav("ding").length, "subagent"],
    [1, "classic"],
  ]);
  const played: Array<string | undefined> = [];
  class FakeAudioContext {
    state = "running";
    currentTime = 0;
    async resume() {}
    async decodeAudioData(data: ArrayBuffer) {
      return { duration: 1, name: names.get(data.byteLength) };
    }
    createBufferSource() {
      return {
        buffer: undefined as { name?: string } | undefined,
        connect() {},
        start() {
          played.push(this.buffer?.name);
        },
      };
    }
  }
  vi.resetModules();
  vi.stubGlobal("AudioContext", FakeAudioContext);
  vi.stubGlobal("fetch", async () => ({ arrayBuffer: async () => new ArrayBuffer(1) }));
  vi.stubGlobal("window", {
    localStorage: {
      getItem: (key: string) =>
        key === "mattr:notification-sounds:v1" && stored ? JSON.stringify(stored) : null,
    },
  });
  const { playNotificationSound, unlockNotificationAudio } = await import("./threadNotifications");
  unlockNotificationAudio();
  await playNotificationSound("completion", () => true);
  await playNotificationSound("subagent-completion", () => true);
  expect(played).toEqual(plays);

  if (stored && stored.subagentComplete !== "classic") {
    expect(parseMatterMobileNotificationSoundsConfig(stored)).toEqual(stored);
  }
});
