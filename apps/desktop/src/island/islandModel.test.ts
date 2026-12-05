import { describe, expect, it } from "vite-plus/test";

import { islandModel as M } from "../../../../matter/island/islandModel.ts";
import {
  ISLAND_SPRINGS,
  sampleSpringEasing,
  springFromDurationBounce,
} from "../../../../matter/island/islandMotion.ts";
import type { IslandRequest } from "../../../../matter/island/types.ts";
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
