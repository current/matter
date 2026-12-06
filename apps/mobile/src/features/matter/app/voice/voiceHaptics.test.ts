import { describe, expect, it } from "vite-plus/test";

import { voiceHapticFor } from "./voiceHaptics";

const frame = (
  state: Parameters<typeof voiceHapticFor>[0]["view"]["state"],
  status = "listening",
  extra: { pendingLaunch?: boolean; open?: boolean } = {},
) => ({
  runtime: { open: extra.open ?? true, status, paused: false },
  view: { state, pendingLaunch: extra.pendingLaunch ?? false },
});

describe("voice haptics", () => {
  it("taps once when the session is ready to hear you", () => {
    expect(voiceHapticFor(frame("listening", "connecting"), frame("listening"))).toBe("connected");
    expect(voiceHapticFor(frame("listening"), frame("listening"))).toBeNull();
  });

  it("taps when your turn ends and it starts answering", () => {
    expect(voiceHapticFor(frame("user-speaking"), frame("thinking", "thinking"))).toBe("heard");
  });

  it("never taps for speaking and listening flips", () => {
    expect(voiceHapticFor(frame("thinking"), frame("speaking", "speaking"))).toBeNull();
    expect(voiceHapticFor(frame("speaking", "speaking"), frame("listening"))).toBeNull();
  });

  it("marks cut-ins, launches and errors", () => {
    expect(voiceHapticFor(frame("speaking"), frame("interrupted"))).toBe("interrupted");
    expect(
      voiceHapticFor(frame("speaking"), frame("tool", "speaking", { pendingLaunch: true })),
    ).toBe("launch");
    expect(voiceHapticFor(frame("listening"), frame("error"))).toBe("error");
  });

  it("stays quiet once Voice Mode has closed", () => {
    expect(voiceHapticFor(frame("listening"), frame("error", "idle", { open: false }))).toBeNull();
  });
});
