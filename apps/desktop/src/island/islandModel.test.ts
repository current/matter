import { describe, expect, it } from "vite-plus/test";

import { islandModel as M } from "../../../../matter/island/islandModel.ts";
import {
  ISLAND_SPRINGS,
  sampleSpringEasing,
  springFromDurationBounce,
} from "../../../../matter/island/islandMotion.ts";
import type { IslandRequest, IslandVoiceSession } from "../../../../matter/island/types.ts";
import { VOICE_SESSION_SAMPLES } from "../../../../matter/voice-assistant/voiceSessionView.fixtures.ts";
import {
  deriveVoiceSessionView,
  VOICE_SESSION_STATE_HOLD_MS,
  type VoiceSessionState,
} from "../../../../matter/voice-assistant/voiceSessionView.ts";
import {
  makeIslandApproval,
  makeIslandApprovalRequest,
  makeIslandSnapshot,
  makeIslandThread,
} from "./islandTestFixtures.ts";

const NOTCH = { hasNotch: true, notchWidth: 200, notchHeight: 32, windowWidth: 520 };

const question: IslandRequest = {
  kind: "question",
  environmentId: "env",
  threadId: "child",
  threadTitle: "Subagent",
  requestId: "question-1",
  dismissible: true,
  canRespond: true,
  questions: [],
};

function easingValues(easing: string): number[] {
  return easing
    .replace(/^linear\(|\)$/g, "")
    .split(",")
    .map((value) => Number(value.trim()));
}

describe("spring easings", () => {
  it("converts SwiftUI springs and samples a step response that ends exactly at 1", () => {
    const expand = springFromDurationBounce(0.6, 0.35);
    expect(expand.stiffness).toBeCloseTo(((2 * Math.PI) / 0.6) ** 2);
    for (const spring of Object.values(ISLAND_SPRINGS)) {
      const { easing, durationMs } = sampleSpringEasing(spring);
      const values = easingValues(easing);
      expect(values[0]).toBe(0);
      expect(values.at(-1)).toBe(1);
      expect(durationMs).toBeGreaterThan(100);
      expect(durationMs).toBeLessThan(2000);
    }
  });

  it("samples at least one point per 120 Hz frame, so ProMotion shows no velocity steps", () => {
    for (const spring of Object.values(ISLAND_SPRINGS)) {
      const { easing, durationMs } = sampleSpringEasing(spring);
      const segments = easingValues(easing).length - 1;
      expect(durationMs / segments).toBeLessThanOrEqual(1000 / 120);
    }
  });

  it("overshoots on bouncy springs and never on the overdamped collapse", () => {
    expect(
      Math.max(...easingValues(sampleSpringEasing(ISLAND_SPRINGS.expand).easing)),
    ).toBeGreaterThan(1);
    expect(
      Math.max(...easingValues(sampleSpringEasing(ISLAND_SPRINGS.collapse).easing)),
    ).toBeLessThanOrEqual(1);
    expect(
      Math.max(...easingValues(sampleSpringEasing(ISLAND_SPRINGS.settle).easing)),
    ).toBeLessThanOrEqual(1);
  });
});

describe("compact notch", () => {
  it("hides when nothing is going on", () => {
    expect(M.deriveCompact(makeIslandSnapshot(), 0)).toMatchObject({ kind: "idle", lead: null });
    expect(M.deriveCompact(null, 0).kind).toBe("idle");
  });

  it("shows one runner's plan ring, its phase without a plan, and a count for several", () => {
    const planned = makeIslandThread({
      key: "env:a",
      plan: { completed: 2, total: 5, currentStep: "Wire it" },
    });
    expect(M.deriveCompact(makeIslandSnapshot({ threads: [planned] }), 0)).toMatchObject({
      kind: "running",
      count: 1,
      progress: { completed: 2, total: 5 },
    });
    const plain = makeIslandThread({ key: "env:b", phase: "editing" });
    expect(M.deriveCompact(makeIslandSnapshot({ threads: [plain] }), 0)).toMatchObject({
      kind: "running",
      phase: "editing",
      progress: null,
    });
    const many = M.deriveCompact(
      makeIslandSnapshot({
        threads: [
          makeIslandThread({ key: "env:old", startedAt: 1 }),
          makeIslandThread({ key: "env:new", startedAt: 2 }),
          planned,
        ],
      }),
      0,
    );
    expect(many).toMatchObject({ kind: "running", count: 3, progress: null });
    expect(many.lead?.key).toBe("env:new");
  });

  it("counts every thread that needs the user, including a subagent's request", () => {
    const snapshot = makeIslandSnapshot({
      threads: [
        makeIslandThread({ key: "env:a", status: "needs-you", requests: [question] }),
        makeIslandThread({
          key: "env:b",
          status: "needs-you",
          requests: [makeIslandApprovalRequest({ threadId: "b", requestId: "r-b" })],
        }),
        makeIslandThread({
          key: "env:c",
          status: "needs-you",
          requests: [makeIslandApprovalRequest({ threadId: "c", requestId: "r-c" })],
        }),
        makeIslandThread({ key: "env:d" }),
      ],
    });
    expect(M.deriveCompact(snapshot, 0)).toMatchObject({ kind: "needs-you", count: 3 });
    // Answered from the island: the thread reads as running until the snapshot agrees.
    const answered = new Map([
      ["question-1", 0],
      ["r-b", 0],
      ["r-c", 0],
    ]);
    expect(M.deriveCompact(snapshot, 0, answered).kind).toBe("running");
  });

  it("shows a failure ahead of running work, and a ✓ for 4 s after a run ends", () => {
    const failed = makeIslandSnapshot({
      threads: [
        makeIslandThread({ key: "env:a" }),
        makeIslandThread({ key: "env:f", status: "limited", finishedAt: 0 }),
      ],
    });
    expect(M.deriveCompact(failed, 999_999).kind).toBe("failed");
    const done = makeIslandSnapshot({
      threads: [makeIslandThread({ key: "env:d", status: "done", finishedAt: 10_000 })],
    });
    expect(M.deriveCompact(done, 13_999)).toMatchObject({ kind: "done", expiresAt: 14_000 });
    expect(M.deriveCompact(done, 14_000).kind).toBe("idle");
  });

  it("shows the wave while listening, even with notch status turned off", () => {
    const base = makeIslandSnapshot();
    const listening = makeIslandSnapshot({
      settings: { ...base.settings, showNotifications: false },
      voice: { ...base.voice, phase: "recording" },
      threads: [makeIslandThread()],
    });
    expect(M.deriveCompact(listening, 0)).toMatchObject({ kind: "listening", wingWidth: 64 });
    expect(M.deriveCompact({ ...listening, voice: base.voice }, 0).kind).toBe("idle");
  });
});

describe("open rows", () => {
  it("orders needs-you, then running newest first, then finished newest first", () => {
    const snapshot = makeIslandSnapshot({
      threads: [
        makeIslandThread({ key: "env:d1", status: "done", finishedAt: 5 }),
        makeIslandThread({ key: "env:r1", startedAt: 1 }),
        makeIslandThread({ key: "env:d2", status: "failed", finishedAt: 9 }),
        makeIslandThread({ key: "env:r2", startedAt: 2 }),
        makeIslandThread({ key: "env:n", status: "needs-you", requests: [question] }),
      ],
    });
    expect(M.rows(snapshot).map((row) => row.thread.key)).toEqual([
      "env:n",
      "env:r2",
      "env:r1",
      "env:d2",
      "env:d1",
    ]);
    expect(M.openRequests(snapshot).map((entry) => entry.id)).toEqual(["question-1"]);
  });

  it("formats elapsed time so it never reads as a clock", () => {
    expect(M.formatElapsed(42_000)).toBe("42s");
    expect(M.formatElapsed(252_000)).toBe("4m");
    expect(M.formatElapsed(3_900_000)).toBe("1h 5m");
  });
});

describe("HUD", () => {
  const running = makeIslandSnapshot({
    threads: [
      makeIslandThread({ key: "env:a", plan: { completed: 1, total: 4, currentStep: null } }),
    ],
  });
  const primed = M.stepHud(
    { primed: false, seen: [], planDone: {}, current: null },
    running,
    0,
    true,
  );

  it("never announces what is already there at launch", () => {
    expect(primed.current).toBeNull();
    expect(primed.primed).toBe(true);
  });

  it("announces a new request over a finished run, once, for 3 s", () => {
    const next = makeIslandSnapshot({
      threads: [
        makeIslandThread({ key: "env:a", status: "needs-you", requests: [question] }),
        makeIslandThread({ key: "env:b", status: "done", finishedAt: 1 }),
      ],
    });
    const state = M.stepHud(primed, next, 1000, true);
    expect(state.current).toMatchObject({ kind: "needs-you", threadKey: "env:a", until: 4000 });
    expect(M.activeHud(state, 3999)).not.toBeNull();
    expect(M.activeHud(state, 4000)).toBeNull();
    const again = M.stepHud({ ...state, current: null }, next, 5000, true);
    expect(again.current).toBeNull();
  });

  it("announces a finished plan step, and stays quiet while it can't show", () => {
    const stepped = makeIslandSnapshot({
      threads: [
        makeIslandThread({ key: "env:a", plan: { completed: 2, total: 4, currentStep: null } }),
      ],
    });
    expect(M.stepHud(primed, stepped, 10, true).current).toMatchObject({ kind: "progress" });
    const quiet = M.stepHud(primed, stepped, 10, false);
    expect(quiet.current).toBeNull();
    // Seen while hidden: it doesn't replay once the island can show again.
    expect(M.stepHud(quiet, stepped, 20, true).current).toBeNull();
  });
});

describe("mode and shell", () => {
  it("opens over everything, announces with the HUD, else shows the wings", () => {
    const base = {
      open: false,
      dropActive: false,
      hover: false,
      hud: false,
      compactKind: "running" as const,
    };
    expect(M.resolveMode(base)).toBe("compact");
    expect(M.resolveMode({ ...base, compactKind: "idle" })).toBe("hidden");
    expect(M.resolveMode({ ...base, hud: true })).toBe("hud");
    expect(M.resolveMode({ ...base, hud: true, hover: true })).toBe("open");
    expect(M.resolveMode({ ...base, compactKind: "idle", dropActive: true })).toBe("open");
  });

  it("sizes the shell on Alcove's radii: housing, wings, HUD, open", () => {
    const c = M.deriveCompact(makeIslandSnapshot({ threads: [makeIslandThread()] }), 0);
    expect(M.shellGeometry("hidden", c, NOTCH, 0)).toMatchObject({ width: 200, height: 32 });
    expect(M.shellGeometry("compact", c, NOTCH, 0)).toMatchObject({
      width: 280,
      topRadius: 10,
      bottomRadius: 12,
    });
    expect(M.shellGeometry("hud", c, NOTCH, 0)).toMatchObject({
      width: 372,
      height: 66,
      topRadius: 12,
      bottomRadius: 20,
    });
    expect(M.shellGeometry("open", c, NOTCH, 200.4)).toMatchObject({
      width: 408,
      height: 232,
      topRadius: 18,
      bottomRadius: 28,
    });
  });

  it("draws every state with the same path commands, so CSS can morph between them", () => {
    const c = M.deriveCompact(makeIslandSnapshot({ threads: [makeIslandThread()] }), 0);
    const commands = (mode: "hidden" | "compact" | "hud" | "open") =>
      M.shellPath(M.shellGeometry(mode, c, NOTCH, 120), 520, 0).replace(/[^A-Z]/g, "");
    expect(
      new Set([commands("hidden"), commands("compact"), commands("hud"), commands("open")]),
    ).toEqual(new Set(["MLALCLCLAZ"]));
  });
});

describe("quick capture", () => {
  it("cycles → thread, New thread, Task with Tab", () => {
    const snapshot = makeIslandSnapshot({
      selectedThread: { environmentId: "env", threadId: "b", title: "B" },
      threads: [makeIslandThread({ key: "env:a" }), makeIslandThread({ key: "env:b" })],
    });
    const targets = M.captureTargets(snapshot);
    expect(targets).toEqual([
      { kind: "thread", environmentId: "env", threadId: "b" },
      { kind: "new-thread" },
      { kind: "task" },
    ]);
    expect(M.nextTarget(targets, targets[0]!)).toEqual({ kind: "new-thread" });
    expect(M.nextTarget(targets, { kind: "task" })).toEqual(targets[0]);
    expect(M.nextTarget(targets, null)).toEqual(targets[0]);
    expect(
      M.captureTargets(makeIslandSnapshot({ canStartThread: false, canCreateTask: false })),
    ).toEqual([]);
  });

  it("reads /plan and /goal prefixes", () => {
    expect(M.parseCapturePrefix("/plan refactor auth")).toEqual({
      interactionMode: "plan",
      text: "refactor auth",
    });
    expect(M.parseCapturePrefix("  /GOAL ship it ")).toEqual({
      interactionMode: "goal",
      text: "ship it",
    });
    expect(M.parseCapturePrefix("/planner is a word")).toEqual({
      interactionMode: "default",
      text: "/planner is a word",
    });
    expect(M.parseCapturePrefix("fix the bug")).toEqual({
      interactionMode: "default",
      text: "fix the bug",
    });
  });
});

describe("capture target", () => {
  const plan: IslandRequest = {
    kind: "plan",
    environmentId: "env",
    threadId: "bg",
    threadTitle: "Background thread",
    planId: "plan-1",
    title: "Plan",
    steps: [],
    stepCount: 0,
    canApprove: true,
  };

  it("keeps Revise…'s plan thread even when it is not the selected thread", () => {
    const snapshot = makeIslandSnapshot({
      selectedThread: { environmentId: "env", threadId: "a", title: "A" },
      threads: [
        makeIslandThread({ key: "env:a" }),
        makeIslandThread({
          key: "env:bg",
          title: "Background thread",
          status: "needs-you",
          requests: [plan],
        }),
      ],
    });
    const revise = { kind: "thread" as const, environmentId: "env", threadId: "bg" };
    expect(M.reconcileTarget(snapshot, revise)).toEqual(revise);
    expect(M.threadTitle(snapshot, "env:bg")).toBe("Background thread");
  });

  it("holds a chosen thread while another becomes the selected one, until it disappears", () => {
    const chosen = { kind: "thread" as const, environmentId: "env", threadId: "a" };
    const busier = makeIslandSnapshot({
      selectedThread: { environmentId: "env", threadId: "b", title: "B" },
      threads: [makeIslandThread({ key: "env:b" }), makeIslandThread({ key: "env:a" })],
    });
    expect(M.captureTargets(busier)[0]).toEqual({
      kind: "thread",
      environmentId: "env",
      threadId: "b",
    });
    expect(M.reconcileTarget(busier, chosen)).toEqual(chosen);
    const gone = makeIslandSnapshot({
      selectedThread: { environmentId: "env", threadId: "b", title: "B" },
      threads: [makeIslandThread({ key: "env:b" })],
    });
    expect(M.reconcileTarget(gone, chosen)).toEqual({
      kind: "thread",
      environmentId: "env",
      threadId: "b",
    });
  });

  it("picks the first target when none is set, and drops New thread once it can't start", () => {
    const snapshot = makeIslandSnapshot({ canStartThread: false });
    expect(M.reconcileTarget(snapshot, null)).toEqual({ kind: "task" });
    expect(M.reconcileTarget(snapshot, { kind: "new-thread" })).toEqual({ kind: "task" });
  });

  it("sends local paths only to threads on this Mac", () => {
    const snapshot = makeIslandSnapshot({
      localEnvironmentId: "env",
      selectedThread: { environmentId: "remote", threadId: "r", title: "R" },
      threads: [makeIslandThread({ key: "remote:r" }), makeIslandThread({ key: "env:a" })],
    });
    expect(
      M.capturePathsAllowed(snapshot, { kind: "thread", environmentId: "env", threadId: "a" }),
    ).toBe(true);
    expect(
      M.capturePathsAllowed(snapshot, { kind: "thread", environmentId: "remote", threadId: "r" }),
    ).toBe(false);
    // New thread starts beside the selected thread, here on the remote environment.
    expect(M.capturePathsAllowed(snapshot, { kind: "new-thread" })).toBe(false);
    expect(M.capturePathsAllowed(snapshot, { kind: "task" })).toBe(true);
    expect(
      M.capturePathsAllowed(makeIslandSnapshot({ localEnvironmentId: null }), {
        kind: "thread",
        environmentId: "env",
        threadId: "a",
      }),
    ).toBe(false);
  });

  it("keeps only http(s) and file links and strips control characters from names", () => {
    expect(
      M.acceptedDropLinks(
        "# comment\nhttps://x.dev/a\njavascript:alert(1)\nfile:///Users/me/a.txt\nmailto:a@b.c\n",
      ),
    ).toEqual(["https://x.dev/a", "file:///Users/me/a.txt"]);
    expect(M.stripControlCharacters("re\nport\u0007.pdf\u009b")).toBe("report.pdf");
    expect(M.hasControlCharacters("/tmp/a\nb")).toBe(true);
    expect(M.hasControlCharacters("/tmp/ünïcode ok.png")).toBe(false);
  });
});

describe("answering safely", () => {
  it("ignores presses for 300 ms after the item under them changes", () => {
    let guard = M.stepInputGuard({ key: "", since: 0 }, "request-1", 1000);
    expect(M.isInputGuarded(guard, 1000 + M.INPUT_GUARD_MS - 1)).toBe(true);
    expect(M.isInputGuarded(guard, 1000 + M.INPUT_GUARD_MS)).toBe(false);
    // The same item on later renders keeps its original time.
    expect(M.stepInputGuard(guard, "request-1", 5000)).toBe(guard);
    // A request answered elsewhere: the next one slides in and is guarded again.
    guard = M.stepInputGuard(guard, "request-2", 5000);
    expect(M.isInputGuarded(guard, 5100)).toBe(true);
    // Nothing actionable on screen guards nothing.
    expect(M.isInputGuarded(M.stepInputGuard(guard, "", 6000), 6000)).toBe(false);
  });

  it("shows an answered request again if it is still live after the timeout", () => {
    const answered = new Map([
      ["cleared", 0],
      ["pending", 1000],
    ]);
    const live = new Set(["pending"]);
    expect([...M.pruneAnswered(answered, live, 2000).keys()]).toEqual(["pending"]);
    expect(M.pruneAnswered(answered, live, 1000 + M.ANSWER_TIMEOUT_MS).size).toBe(0);
    const snapshot = makeIslandSnapshot({
      threads: [makeIslandThread({ status: "needs-you", requests: [makeIslandApprovalRequest()] })],
    });
    expect(M.openRequests(snapshot, new Map([["request-1", 0]]))).toEqual([]);
  });

  it("numbers Deny first, standing permissions next and allow-once last", () => {
    const ordered = M.orderedApprovalOptions(
      makeIslandApproval({
        options: [
          { decision: "accept", label: "Allow once" },
          { decision: "acceptForSession", label: "Always allow" },
          { decision: "decline", label: "Deny" },
        ],
      }),
    );
    expect(ordered.map((option) => option.decision)).toEqual([
      "decline",
      "acceptForSession",
      "accept",
    ]);
  });

  it("offers inline Approve / Deny only for a real accept and decline", () => {
    expect(M.inlineApprovalChoices(makeIslandApproval())).toEqual({
      accept: { decision: "accept", label: "Allow once" },
      decline: { decision: "decline", label: "Deny" },
    });
    // Antigravity without allow-once: no fallback to "always allow" or to cancel.
    expect(
      M.inlineApprovalChoices(
        makeIslandApproval({
          options: [
            { decision: "acceptForSession", label: "Always allow" },
            { decision: "decline", label: "Deny" },
          ],
        }),
      ),
    ).toBeNull();
    expect(
      M.inlineApprovalChoices(
        makeIslandApproval({
          options: [
            { decision: "accept", label: "Allow" },
            { decision: "cancel", label: "Stop" },
          ],
        }),
      ),
    ).toBeNull();
  });
});

function voiceSession(state: VoiceSessionState): IslandVoiceSession {
  return {
    view: VOICE_SESSION_SAMPLES[state],
    label: state,
    labels: {
      mute: "Mute",
      unmute: "Unmute",
      openChat: "Open in chat",
      end: "End",
      allow: "Allow",
      deny: "Deny",
      cancel: "Cancel",
      retry: "Retry",
      interrupted: "Interrupted",
      openSettings: "Open Settings",
      micBlockedHelp: "Allow the microphone in System Settings.",
      launchHint: "Say stop, or Cancel",
      keyReturn: "Return",
      keyEscape: "Escape",
      keyEndGesture: "Double-tap Right Option",
    },
  };
}

describe("Voice Mode layout", () => {
  const away = { hover: false, pinned: false, mainWindowFocused: false };

  it("never hides while a session is open, and beats everything but an opened island", () => {
    const snapshot = makeIslandSnapshot({ voiceSession: voiceSession("listening") });
    expect(M.deriveCompact(snapshot, 0).kind).toBe("listening");
    const base = {
      open: false,
      dropActive: false,
      hover: true,
      hud: true,
      compactKind: "idle" as const,
    };
    expect(M.resolveMode({ ...base, voice: "compact" })).toBe("voice");
    expect(M.resolveMode({ ...base, voice: "expanded" })).toBe("voice-open");
    expect(M.resolveMode({ ...base, voice: "compact", open: true })).toBe("open");
  });

  it("stays compact until someone speaks, then open through every turn, and for buttons and hover", () => {
    const size = (state: VoiceSessionState, input = away) =>
      M.voiceSize(VOICE_SESSION_SAMPLES[state], input);
    const silent = { ...VOICE_SESSION_SAMPLES.listening, userCaption: "", assistantCaption: "" };
    expect(M.voiceSize(silent, away)).toBe("compact");
    // No bounce: thinking and the listen after a reply keep the panel and its words.
    expect(size("listening")).toBe("expanded");
    expect(size("thinking")).toBe("expanded");
    expect(size("speaking")).toBe("expanded");
    expect(size("user-speaking")).toBe("expanded");
    expect(size("interrupted")).toBe("expanded");
    for (const state of ["approval", "tool", "error", "no-permission"] as const) {
      expect(size(state, { ...away, mainWindowFocused: true })).toBe("expanded");
    }
    // Matter's own Voice Mode bar shows the captions while it is in front.
    expect(size("speaking", { ...away, mainWindowFocused: true })).toBe("compact");
    expect(M.voiceSize(silent, { ...away, hover: true })).toBe("expanded");
    expect(M.voiceSize(silent, { ...away, pinned: true })).toBe("expanded");
  });

  it("stays compact over other apps while the orb panel carries the session", () => {
    const orb = { ...away, orbPanel: true };
    for (const state of ["speaking", "approval", "tool", "error", "no-permission"] as const) {
      expect(M.voiceSize(VOICE_SESSION_SAMPLES[state], orb)).toBe("compact");
    }
    // With Matter in front the panel hides, so the Island keeps its own behaviour.
    expect(M.voiceSize(VOICE_SESSION_SAMPLES.approval, { ...orb, mainWindowFocused: true })).toBe(
      "expanded",
    );
    expect(M.voiceSize(VOICE_SESSION_SAMPLES.speaking, { ...orb, hover: true })).toBe("expanded");
  });

  it("holds a state for the shared hold time before a quiet one replaces it", () => {
    expect(M.VOICE_HOLD_MS).toBe(VOICE_SESSION_STATE_HOLD_MS);
    const first = M.stepVoiceHold(null, voiceSession("speaking"), 1000);
    expect(first.hold?.since).toBe(1000);
    const early = M.stepVoiceHold(first.hold, voiceSession("thinking"), 1200);
    expect(early.hold?.session.view.state).toBe("speaking");
    expect(early.wakeAt).toBe(1700);
    const later = M.stepVoiceHold(early.hold, voiceSession("thinking"), 1700);
    expect(later.hold?.session.view.state).toBe("thinking");
    expect(later.hold?.since).toBe(1700);
    // New captions in the same state show at once and keep the clock.
    const same = M.stepVoiceHold(later.hold, voiceSession("thinking"), 1750);
    expect(same.hold?.since).toBe(1700);
    expect(M.stepVoiceHold(same.hold, null, 1760).hold).toBeNull();
  });

  it("shows what you hear, say or must act on at once, never behind the hold", () => {
    const thinking = M.stepVoiceHold(null, voiceSession("thinking"), 1000);
    for (const state of [
      "speaking",
      "user-speaking",
      "interrupted",
      "approval",
      "tool",
      "error",
    ] as const) {
      const next = M.stepVoiceHold(thinking.hold, voiceSession(state), 1050);
      expect(next.hold?.session.view.state).toBe(state);
      expect(next.wakeAt).toBeNull();
    }
  });

  it("skips a Listening blip between a turn's final words and its Thinking state", () => {
    const hearing = M.stepVoiceHold(null, voiceSession("user-speaking"), 1000);
    const blip = M.stepVoiceHold(hearing.hold, voiceSession("listening"), 3000);
    expect(blip.hold?.session.view.state).toBe("user-speaking");
    expect(blip.wakeAt).toBe(3250);
    const thinking = M.stepVoiceHold(blip.hold, voiceSession("thinking"), 3010);
    expect(thinking.hold?.session.view.state).toBe("thinking");
    // A Listening that lasts still shows once it has settled.
    const quiet = M.stepVoiceHold(hearing.hold, voiceSession("listening"), 3000);
    expect(
      M.stepVoiceHold(quiet.hold, voiceSession("listening"), 3250).hold?.session.view.state,
    ).toBe("listening");
  });

  it("moves the wave only while someone talks, and never under Reduce Motion", () => {
    const live = (state: VoiceSessionState, muted = false, reduced = false) =>
      M.voiceWaveLive({ ...VOICE_SESSION_SAMPLES[state], muted }, reduced);
    expect(live("listening")).toBe(false);
    expect(live("user-speaking")).toBe(true);
    expect(live("speaking")).toBe(true);
    for (const state of [
      "thinking",
      "interrupted",
      "tool",
      "approval",
      "error",
      "no-permission",
    ] as const) {
      expect(live(state)).toBe(false);
    }
    // Muted, the mic hears nothing; the reply still plays.
    expect(live("listening", true)).toBe(false);
    expect(live("speaking", true)).toBe(true);
    expect(live("speaking", false, true)).toBe(false);
  });

  it("gives every voice state its own wave", () => {
    const wave = (state: VoiceSessionState, muted = false, reduced = false) =>
      M.voiceWave(null, { ...VOICE_SESSION_SAMPLES[state], muted }, reduced);
    expect(wave("listening")).toMatchObject({ state: "listening", rest: true });
    expect(wave("user-speaking")).toMatchObject({ state: "listening", level: 0.55, rest: false });
    expect(wave("speaking")).toMatchObject({ state: "speaking", level: 0.6, rest: false });
    expect(wave("thinking")).toMatchObject({ state: "thinking", rest: true });
    expect(wave("error").state).toBe("error");
    expect(wave("no-permission").state).toBe("error");
    expect(wave("listening", true).state).toBe("idle");
    expect(wave("speaking", true).state).toBe("speaking");
    expect(wave("speaking", false, true).still).toBe(true);

    const base = makeIslandSnapshot();
    const dictation = (phase: (typeof base)["voice"]["phase"], level = 0) =>
      M.voiceWave({ ...base, voice: { ...base.voice, phase, level } }, null, false);
    expect(dictation("preparing").state).toBe("connecting");
    expect(dictation("recording", 0.4)).toMatchObject({ state: "listening", level: 0.4 });
    expect(dictation("transcribing").state).toBe("thinking");
  });

  it("shows only the keys that work: M, Return and Esc need the key window", () => {
    expect(M.voiceControlKeys(true)).toEqual({ mute: "m", openChat: "return", end: "escape" });
    expect(M.voiceControlKeys(false)).toEqual({
      mute: null,
      openChat: null,
      end: "right-option",
    });
    // The helper that hears Right Option may be what failed.
    expect(M.voiceControlKeys(false, true)).toEqual({ mute: null, openChat: null, end: null });
    expect(M.voiceControlKeys(true, true).end).toBe("escape");
  });

  it("sizes the voice shell: 300pt with the label and wave, then the 420pt panel", () => {
    const c = M.deriveCompact(makeIslandSnapshot({ voiceSession: voiceSession("listening") }), 0);
    expect(M.shellGeometry("voice", c, NOTCH, 28)).toMatchObject({ width: 300, height: 60 });
    expect(M.shellGeometry("voice-open", c, NOTCH, 78.2)).toMatchObject({
      width: 420,
      height: 110,
      topRadius: 18,
      bottomRadius: 28,
    });
    const commands = (mode: "voice" | "voice-open") =>
      M.shellPath(M.shellGeometry(mode, c, NOTCH, 80), 520, 0).replace(/[^A-Z]/g, "");
    expect(commands("voice")).toBe("MLALCLCLAZ");
    expect(commands("voice-open")).toBe("MLALCLCLAZ");
    // A pill has no camera band above the content.
    const pill = { ...NOTCH, hasNotch: false, notchWidth: 168, notchHeight: 34 };
    expect(M.shellGeometry("voice", c, pill, 44)).toMatchObject({ width: 300, height: 44 });
  });
});

describe("deriveVoiceSessionView", () => {
  it("keeps a launch cancellable while its confirmation line plays", () => {
    const view = deriveVoiceSessionView({
      phase: "speaking",
      speaking: true,
      muted: false,
      inputLevel: 0,
      outputLevel: 0.4,
      liveTranscript: "",
      lastUserText: "Start a thread to add dark mode.",
      lastReply: "Starting a Claude thread. Say stop to cancel.",
      statusLabel: null,
      error: null,
      micBlocked: false,
      interrupted: false,
      pendingLaunch: true,
      approval: null,
      mode: "handsfree",
    });
    expect(view.state).toBe("tool");
    expect(view.pendingLaunch).toBe(true);
    expect(view.level).toBe(0.4);
  });

  it("shows a cut reply's last words ending in a dash, and a launch line without repeating its label", () => {
    const base = {
      phase: "listening",
      speaking: false,
      muted: false,
      inputLevel: 0,
      outputLevel: 0,
      liveTranscript: "Wait. Stop",
      lastUserText: "",
      lastReply: "Cut the preamble. ".repeat(8),
      statusLabel: null,
      error: null,
      micBlocked: false,
      interrupted: true,
      pendingLaunch: false,
      approval: null,
      mode: "handsfree" as const,
    };
    const cut = deriveVoiceSessionView(base).assistantCaption;
    expect(cut).toMatch(/^…/u);
    expect(cut).toMatch(/preamble—$/u);
    expect(cut.length).toBeLessThanOrEqual(92);
    expect(deriveVoiceSessionView({ ...base, lastReply: "Two files." }).assistantCaption).toBe(
      "Two files—",
    );
    const launch = deriveVoiceSessionView({
      ...base,
      interrupted: false,
      liveTranscript: "",
      pendingLaunch: true,
      statusLabel: "Starting a Claude thread to fix it. Say stop to cancel.",
    });
    expect(launch.detail).toBe("Fix it");
    expect(launch.launchTarget).toBe("Claude");
  });

  it("drops the last reply once the user starts a new turn", () => {
    const base = {
      phase: "listening",
      speaking: false,
      muted: false,
      inputLevel: 0.2,
      outputLevel: 0,
      liveTranscript: "And another",
      lastUserText: "What changed?",
      lastReply: "Two files.",
      statusLabel: null,
      error: null,
      micBlocked: false,
      interrupted: false,
      pendingLaunch: false,
      approval: null,
      mode: "handsfree" as const,
    };
    expect(deriveVoiceSessionView(base).assistantCaption).toBe("");
    expect(
      deriveVoiceSessionView({ ...base, liveTranscript: "", phase: "thinking" }).assistantCaption,
    ).toBe("");
    expect(deriveVoiceSessionView({ ...base, liveTranscript: "" }).assistantCaption).toBe(
      "Two files.",
    );
  });
});
