// Test fixtures: every Voice Mode state with believable captions. Tests only, never shipped UI.
import type { VoiceSessionState, VoiceSessionView } from "./voiceSessionView.ts";

export const VOICE_SESSION_SAMPLES: Record<VoiceSessionState, VoiceSessionView> = (() => {
  const base = {
    userCaption: "",
    assistantCaption: "",
    detail: null,
    approval: null,
    pendingLaunch: false,
    launchTarget: null,
    speaking: false,
    muted: false,
    mode: "handsfree" as const,
    level: 0,
  };
  return {
    listening: { ...base, state: "listening", assistantCaption: "Anything else on the build?" },
    "user-speaking": {
      ...base,
      state: "user-speaking",
      userCaption: "Which threads are still running in matter",
      level: 0.55,
    },
    thinking: {
      ...base,
      state: "thinking",
      userCaption: "Which threads are still running in matter?",
    },
    speaking: {
      ...base,
      state: "speaking",
      userCaption: "Which threads are still running in matter?",
      assistantCaption:
        "Two are running: the voice benchmark, and the iOS chat fix, which is waiting on its tests.",
      speaking: true,
      level: 0.6,
    },
    interrupted: {
      ...base,
      state: "interrupted",
      userCaption: "Wait, which one is waiting",
      assistantCaption: "Two are running: the voice benchmark, and the iOS chat fix, which is—",
    },
    tool: {
      ...base,
      state: "tool",
      userCaption: "Start a Claude thread to fix the flaky login test.",
      assistantCaption: "Starting a Claude thread to fix the flaky login test.",
      detail: "Fix the flaky login test",
      pendingLaunch: true,
      launchTarget: "Claude",
    },
    approval: {
      ...base,
      state: "approval",
      userCaption: "What does the iOS thread need?",
      assistantCaption: "It wants to run the test suite. Allow it on screen.",
      detail: "Run vp test run apps/mobile in t3code",
      approval: {
        environmentId: "local",
        threadId: "demo",
        requestId: "demo",
        threadTitle: "iOS chat keeps the keyboard up",
        text: "Run vp test run apps/mobile in t3code",
      },
    },
    error: { ...base, state: "error", detail: "Lost connection to the voice service." },
    "no-permission": {
      ...base,
      state: "no-permission",
      detail: "Matter can't use the microphone.",
    },
  };
})();
