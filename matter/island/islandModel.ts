import type {
  IslandCaptureTarget,
  IslandDisplayMetrics,
  IslandPendingApproval,
  IslandPhase,
  IslandRequest,
  IslandSnapshot,
  IslandThread,
  IslandVoiceSession,
} from "./types.ts";
import type { VoiceSessionView } from "../voice-assistant/voiceSessionView.ts";
import type { VoiceWaveInput, VoiceWaveState } from "./voiceWave.ts";

/** What the notch shows while nobody is looking at it. */
export type IslandCompactKind = "idle" | "listening" | "needs-you" | "failed" | "running" | "done";

export interface IslandCompact {
  readonly kind: IslandCompactKind;
  /** The thread whose project icon sits in the left wing; null draws nothing (or the mic). */
  readonly lead: IslandThread | null;
  /** Threads behind the state: waiting on the user, or running. */
  readonly count: number;
  readonly phase: IslandPhase | null;
  readonly progress: { readonly completed: number; readonly total: number } | null;
  readonly wingWidth: number;
  /** When this state stops being true without a new snapshot (the ✓ of a finished run). */
  readonly expiresAt: number | null;
}

export type IslandHudKind = "needs-you" | "done" | "failed" | "progress";

/** A short single-row notice the notch grows into, then settles back from. */
export interface IslandHud {
  readonly id: string;
  readonly kind: IslandHudKind;
  readonly threadKey: string;
  readonly until: number;
}

export interface IslandHudState {
  /** False until the first snapshot, which marks everything already there as seen. */
  readonly primed: boolean;
  readonly seen: ReadonlyArray<string>;
  /** Plan steps done per thread, so only a step finishing announces progress. */
  readonly planDone: Readonly<Record<string, number>>;
  readonly current: IslandHud | null;
}

export type IslandMode = "hidden" | "compact" | "hud" | "open" | "voice" | "voice-open";

/** How big the Voice Mode layout is: wings with the label, or the full panel. */
export type IslandVoiceSize = "compact" | "expanded";

/** The voice session the island shows, held so each state stays up long enough to read. */
export interface IslandVoiceHold {
  readonly session: IslandVoiceSession;
  readonly since: number;
  /** When Listening first came in while another state showed; it must last before it shows. */
  readonly listeningSince?: number;
}

export interface IslandModifierGestureState {
  readonly lastTapAt: number | null;
}

/** When the actionable item on screen last changed, so a stale press can't answer the next one. */
export interface IslandInputGuardState {
  readonly key: string;
  readonly since: number;
}

/** Request ids answered from the island; anything with `has` (a Set or an id → time Map). */
export interface IslandAnsweredIds {
  readonly has: (id: string) => boolean;
}

export interface IslandShellGeometry {
  readonly width: number;
  readonly height: number;
  /** Radius of the concave ears that blend the top corners into the menu bar. */
  readonly topRadius: number;
  readonly bottomRadius: number;
  readonly pill: boolean;
}

/** One row of the open island: a main thread and what it still waits on the user for. */
export interface IslandRow {
  readonly thread: IslandThread;
  readonly requests: ReadonlyArray<IslandRequest>;
  readonly state: "needs-you" | "running" | "done" | "failed" | "limited" | "blocked";
}

/**
 * The island's pure logic. Everything lives inside this one function so the notch renderer can
 * embed `islandModelRuntime.toString()` in its data: URL document; keep it free of imports and
 * module-level references.
 */
export function islandModelRuntime() {
  const JUST_FINISHED_MS = 4000;
  const HUD_MS = 3000;
  const HOVER_DWELL_MS = 90;
  const HOVER_LEAVE_MS = 200;
  const DOUBLE_TAP_MS = 400;
  const WING = 40;
  const WING_ALERT = 46;
  const WING_VOICE = 64;
  // Alcove's two-row quick peek: the notch row, then a row for the thread's title.
  const HUD_WIDTH = 372;
  const HUD_ROW = 34;
  const OPEN_WIDTH = 408;
  // Voice Mode over other apps: wings with the label under the camera, then the full panel.
  const VOICE_WIDTH = 300;
  const VOICE_OPEN_WIDTH = 420;
  // VOICE_SESSION_STATE_HOLD_MS, copied so the notch needs no imports.
  const VOICE_HOLD_MS = 700;
  // A turn's final words land a moment before its Thinking state; Listening between them is noise.
  const VOICE_LISTENING_SETTLE_MS = 250;
  const PILL_TOP = 6;
  const INPUT_GUARD_MS = 300;
  // A response that hasn't cleared the request by then probably failed: show it again.
  const ANSWER_TIMEOUT_MS = 8000;
  const MAX_SEEN = 200;

  function keyOf(environmentId: string, threadId: string): string {
    return environmentId + ":" + threadId;
  }

  function requestId(request: IslandRequest): string {
    return request.kind === "plan" ? request.planId : request.requestId;
  }

  function isListening(snapshot: IslandSnapshot): boolean {
    if (snapshot.voiceSession) return true;
    const phase = snapshot.voice ? snapshot.voice.phase : "idle";
    if (phase === "preparing" || phase === "recording" || phase === "transcribing") return true;
    const assistant = snapshot.assistant;
    if (!assistant) return false;
    return (
      assistant.handsFreeActive ||
      assistant.phase === "listening" ||
      assistant.phase === "speaking" ||
      assistant.phase === "thinking" ||
      assistant.phase === "acting" ||
      assistant.phase === "transcribing"
    );
  }

  /**
   * The open island's rows: threads waiting on the user, then running, then finished. A thread
   * whose every request was just answered from here reads as running until the snapshot agrees.
   */
  function rows(snapshot: IslandSnapshot, answered?: IslandAnsweredIds): IslandRow[] {
    const needs: IslandRow[] = [];
    const running: IslandRow[] = [];
    const finished: IslandRow[] = [];
    for (const thread of snapshot.threads) {
      const requests = thread.requests.filter(
        (request) => !(answered && answered.has(requestId(request))),
      );
      if (thread.status === "done" || endedBadly(thread.status)) {
        finished.push({ thread, requests: [], state: thread.status });
      } else if (requests.length > 0) {
        needs.push({ thread, requests, state: "needs-you" });
      } else if (thread.status === "needs-you" && thread.requests.length === 0) {
        // Waiting on something the island can't show (a request the app hasn't loaded yet).
        needs.push({ thread, requests, state: "needs-you" });
      } else {
        running.push({ thread, requests: [], state: "running" });
      }
    }
    const started = (row: IslandRow) => row.thread.startedAt || 0;
    const ended = (row: IslandRow) => row.thread.finishedAt || 0;
    return [
      ...needs,
      ...running.toSorted((a, b) => started(b) - started(a)),
      ...finished.toSorted((a, b) => ended(b) - ended(a)),
    ];
  }

  /** Every request still open, in row order. */
  function openRequests(
    snapshot: IslandSnapshot,
    answered?: IslandAnsweredIds,
  ): Array<{ readonly row: IslandRow; readonly request: IslandRequest; readonly id: string }> {
    const out: Array<{ row: IslandRow; request: IslandRequest; id: string }> = [];
    for (const row of rows(snapshot, answered)) {
      for (const request of row.requests) out.push({ row, request, id: requestId(request) });
    }
    return out;
  }

  function compact(
    kind: IslandCompactKind,
    lead: IslandThread | null,
    extra?: Partial<IslandCompact>,
  ): IslandCompact {
    return {
      kind,
      lead,
      count: 0,
      phase: null,
      progress: null,
      wingWidth: kind === "needs-you" ? WING_ALERT : kind === "listening" ? WING_VOICE : WING,
      expiresAt: null,
      ...extra,
    };
  }

  function endedBadly(status: IslandRow["state"]): boolean {
    return status === "failed" || status === "limited" || status === "blocked";
  }

  /**
   * One glance at the notch: the user talking beats everything, then whatever needs the user,
   * then a failure not yet seen, then running work, then a ✓ for 4 s after a run finishes.
   */
  function deriveCompact(
    snapshot: IslandSnapshot | null,
    nowMs: number,
    answered?: IslandAnsweredIds,
  ): IslandCompact {
    if (!snapshot || !snapshot.settings.enabled) return compact("idle", null);
    if (isListening(snapshot)) return compact("listening", null);
    if (!snapshot.settings.showNotifications) return compact("idle", null);
    const all = rows(snapshot, answered);
    const needs = all.filter((row) => row.state === "needs-you");
    if (needs.length > 0) {
      return compact("needs-you", needs[0]!.thread, { count: needs.length, phase: "input" });
    }
    const failed = all.find((row) => endedBadly(row.state));
    if (failed) return compact("failed", failed.thread, { count: 1 });
    const running = all.filter((row) => row.state === "running");
    if (running.length > 0) {
      const lead = running[0]!.thread;
      const plan = lead.plan && lead.plan.total > 0 ? lead.plan : null;
      return compact("running", lead, {
        count: running.length,
        phase: lead.phase,
        progress:
          running.length === 1 && plan ? { completed: plan.completed, total: plan.total } : null,
      });
    }
    const done = all.find((row) => row.state === "done");
    if (done && done.thread.finishedAt !== null) {
      const expiresAt = done.thread.finishedAt + JUST_FINISHED_MS;
      if (nowMs < expiresAt) return compact("done", done.thread, { count: 1, expiresAt });
    }
    return compact("idle", null);
  }

  const HUD_RANK: Record<IslandHudKind, number> = {
    "needs-you": 3,
    failed: 2,
    done: 1,
    progress: 0,
  };

  /**
   * Announces what just happened with a short HUD: a new request, a run that finished or failed,
   * a plan step done. Each event shows once; what is already there at launch never shows.
   * Nothing announces while the island is open or the app is in front.
   */
  function stepHud(
    state: IslandHudState,
    snapshot: IslandSnapshot,
    nowMs: number,
    canShow: boolean,
  ): IslandHudState {
    const seen = new Set(state.seen);
    const planDone: Record<string, number> = {};
    const pick: { hud: IslandHud | null } = { hud: null };
    const offer = (id: string, kind: IslandHudKind, threadKey: string) => {
      if (seen.has(id)) return;
      seen.add(id);
      if (!state.primed || !canShow) return;
      if (pick.hud && HUD_RANK[pick.hud.kind] >= HUD_RANK[kind]) return;
      pick.hud = { id, kind, threadKey, until: nowMs + HUD_MS };
    };
    for (const thread of snapshot.threads) {
      for (const request of thread.requests) {
        offer("req:" + requestId(request), "needs-you", thread.key);
      }
      if (thread.status === "done" || endedBadly(thread.status)) {
        offer(
          "end:" + thread.key + ":" + (thread.finishedAt || 0),
          thread.status === "done" ? "done" : "failed",
          thread.key,
        );
      }
      if (thread.status === "running" && thread.plan && thread.plan.total > 0) {
        const before = state.planDone[thread.key];
        planDone[thread.key] = thread.plan.completed;
        if (before !== undefined && thread.plan.completed > before) {
          offer("plan:" + thread.key + ":" + thread.plan.completed, "progress", thread.key);
        }
      }
    }
    const kept = [...seen].slice(-MAX_SEEN);
    const current =
      pick.hud || (state.current && state.current.until > nowMs ? state.current : null);
    return { primed: true, seen: kept, planDone, current };
  }

  function activeHud(state: IslandHudState, nowMs: number): IslandHud | null {
    return state.current && state.current.until > nowMs ? state.current : null;
  }

  function resolveMode(input: {
    readonly open: boolean;
    readonly dropActive: boolean;
    readonly hover: boolean;
    readonly hud: boolean;
    readonly compactKind: IslandCompactKind;
    /** Set while a Voice Mode session is open: it beats everything but an opened island or a drop. */
    readonly voice?: IslandVoiceSize | null;
  }): IslandMode {
    if (input.open || input.dropActive) return "open";
    if (input.voice) return input.voice === "expanded" ? "voice-open" : "voice";
    if (input.hover) return "open";
    if (input.hud) return "hud";
    return input.compactKind === "idle" ? "hidden" : "compact";
  }

  /**
   * Compact (level, label, mute) unless something needs room: an approval, a tool step, an error
   * always expand, since they carry buttons; captions expand from the first words on while Matter
   * isn't in front (its own Voice Mode bar shows them there). Listening before anyone has spoken
   * stays compact; hovering or a click on the island opens the panel for the controls.
   */
  function voiceSize(
    view: VoiceSessionView,
    input: {
      readonly hover: boolean;
      readonly pinned: boolean;
      readonly mainWindowFocused: boolean;
      /** The floating orb panel carries the session over other apps; the notch stays compact. */
      readonly orbPanel?: boolean;
    },
  ): IslandVoiceSize {
    if (view.origin === "global" || input.hover || input.pinned) return "expanded";
    if (input.orbPanel && !input.mainWindowFocused) return "compact";
    const state = view.state;
    if (
      state === "approval" ||
      state === "tool" ||
      state === "error" ||
      state === "no-permission"
    ) {
      return "expanded";
    }
    if (input.mainWindowFocused) return "compact";
    // Once the conversation has words it stays open through thinking, the reply and the next
    // listen, so the panel grows once instead of on every turn.
    return view.userCaption.length > 0 || view.assistantCaption.length > 0 ? "expanded" : "compact";
  }

  /**
   * A quiet state (listening, thinking) waits until the one on screen has had VOICE_HOLD_MS, so
   * gaps between turns don't flicker; every other state shows at once, so the label never lags.
   * `wakeAt` is when to look again.
   */
  function stepVoiceHold(
    hold: IslandVoiceHold | null,
    next: IslandVoiceSession | null,
    nowMs: number,
  ): { readonly hold: IslandVoiceHold | null; readonly wakeAt: number | null } {
    if (!next) return { hold: null, wakeAt: null };
    if (!hold || next.global || hold.session.global)
      return { hold: { session: next, since: nowMs }, wakeAt: null };
    if (hold.session.view.state === next.view.state) {
      return { hold: { session: next, since: hold.since }, wakeAt: null };
    }
    const quiet = next.view.state === "listening" || next.view.state === "thinking";
    if (!quiet) return { hold: { session: next, since: nowMs }, wakeAt: null };
    const held = { session: hold.session, since: hold.since };
    if (next.view.state === "listening") {
      const listeningSince = hold.listeningSince ?? nowMs;
      const settledAt = Math.max(
        listeningSince + VOICE_LISTENING_SETTLE_MS,
        hold.since + VOICE_HOLD_MS,
      );
      if (nowMs < settledAt) return { hold: { ...held, listeningSince }, wakeAt: settledAt };
      return { hold: { session: next, since: nowMs }, wakeAt: null };
    }
    if (nowMs - hold.since >= VOICE_HOLD_MS) {
      return { hold: { session: next, since: nowMs }, wakeAt: null };
    }
    return { hold: held, wakeAt: hold.since + VOICE_HOLD_MS };
  }

  /**
   * The wave moves only while someone is talking: hearing you (unless muted) and speaking. A quiet
   * Listening and every other state come to rest, and Reduce Motion shows one still frame, so an
   * idle session draws nothing, as the in-chat strip's resting meter doesn't.
   */
  function voiceWaveLive(view: VoiceSessionView, reducedMotion: boolean): boolean {
    if (reducedMotion || (view.origin === "global" && (view.muted || view.level <= 0)))
      return false;
    if (view.state === "speaking") return true;
    return view.state === "user-speaking" && !view.muted;
  }

  /** What the wave draws: the open session's state, else dictation's and the assistant's. */
  function voiceWave(
    snapshot: IslandSnapshot | null,
    view: VoiceSessionView | null,
    reducedMotion: boolean,
  ): Omit<VoiceWaveInput, "dark"> {
    const show = (state: VoiceWaveState, level = 0, rest = false) => ({
      state,
      level,
      rest,
      still: reducedMotion,
    });
    if (view) {
      const rest = !voiceWaveLive(view, reducedMotion);
      switch (view.state) {
        case "error":
        case "no-permission":
          return show("error");
        case "speaking":
          return show("speaking", view.level, rest);
        case "thinking":
          return show("thinking", 0, rest);
        case "tool":
          return show(view.speaking ? "speaking" : "thinking", 0, rest);
        case "user-speaking":
          return view.muted ? show("idle") : show("listening", view.level, rest);
        default:
          return show(view.muted ? "idle" : "listening", 0, rest);
      }
    }
    const assistant = snapshot?.assistant;
    if (assistant && (assistant.phase === "speaking" || assistant.speaking))
      return show("speaking", assistant.outputLevel);
    if (
      assistant?.phase === "thinking" ||
      assistant?.phase === "acting" ||
      assistant?.phase === "transcribing"
    )
      return show("thinking");
    if (snapshot?.voice.phase === "preparing") return show("connecting");
    if (snapshot?.voice.phase === "transcribing") return show("thinking");
    return show("listening", snapshot?.voice.level ?? 0);
  }

  /**
   * Key hints the Voice Mode actions show: only keys that work right now. M, Return and Esc reach
   * the notch only while it is the key window; double-tapping Right Option ends the session from
   * anywhere, through the voice helper, so not once the session has stopped on an error.
   */
  function voiceControlKeys(
    windowKey: boolean,
    stopped = false,
  ): {
    readonly mute: "m" | null;
    readonly openChat: "return" | null;
    readonly end: "escape" | "right-option" | null;
  } {
    if (windowKey) return { mute: "m", openChat: "return", end: "escape" };
    return { mute: null, openChat: null, end: stopped ? null : "right-option" };
  }

  /** "42s", "4m", "1h 5m": short enough for a row's time column, never mistaken for a clock. */
  function formatElapsed(ms: number): string {
    const total = Math.max(0, Math.floor(ms / 1000));
    if (total < 60) return total + "s";
    const minutes = Math.floor(total / 60);
    if (minutes < 60) return minutes + "m";
    return Math.floor(minutes / 60) + "h " + (minutes % 60) + "m";
  }

  function captureTargets(snapshot: IslandSnapshot): IslandCaptureTarget[] {
    const targets: IslandCaptureTarget[] = [];
    const selected = snapshot.selectedThread;
    if (selected) {
      targets.push({
        kind: "thread",
        environmentId: selected.environmentId,
        threadId: selected.threadId,
      });
    }
    if (snapshot.canStartThread) targets.push({ kind: "new-thread" });
    if (snapshot.canCreateTask) targets.push({ kind: "task" });
    return targets;
  }

  function sameTarget(a: IslandCaptureTarget | null, b: IslandCaptureTarget | null): boolean {
    if (!a || !b || a.kind !== b.kind) return false;
    if (a.kind === "thread" && b.kind === "thread") {
      return a.environmentId === b.environmentId && a.threadId === b.threadId;
    }
    return true;
  }

  /** A thread's title from the island's rows, else the selected thread's. */
  function threadTitle(snapshot: IslandSnapshot, key: string): string | null {
    const thread = snapshot.threads.find((candidate) => candidate.key === key);
    if (thread) return thread.title;
    const selected = snapshot.selectedThread;
    return selected && keyOf(selected.environmentId, selected.threadId) === key
      ? selected.title
      : null;
  }

  /**
   * The composer's target stays put once chosen (on open, by a drop, Tab or Revise…): a thread
   * target holds until that thread is gone, New thread / Task until they become unavailable.
   */
  function reconcileTarget(
    snapshot: IslandSnapshot,
    current: IslandCaptureTarget | null,
  ): IslandCaptureTarget | null {
    const targets = captureTargets(snapshot);
    if (current && current.kind === "thread") {
      if (threadTitle(snapshot, keyOf(current.environmentId, current.threadId)) !== null) {
        return current;
      }
    } else if (current && targets.some((candidate) => sameTarget(candidate, current))) {
      return current;
    }
    return targets[0] || null;
  }

  /** Local absolute paths only go to threads on this Mac; a task just keeps them as a note. */
  function capturePathsAllowed(
    snapshot: IslandSnapshot,
    target: IslandCaptureTarget | null,
  ): boolean {
    if (!target) return false;
    if (target.kind === "task") return true;
    const local = snapshot.localEnvironmentId;
    if (!local) return false;
    if (target.kind === "thread") return target.environmentId === local;
    const reference = captureTargets(snapshot).find((candidate) => candidate.kind === "thread");
    return Boolean(reference && reference.kind === "thread" && reference.environmentId === local);
  }

  function stripControlCharacters(text: string): string {
    let out = "";
    for (const char of text) {
      const code = char.charCodeAt(0);
      if (code >= 0x20 && (code < 0x7f || code > 0x9f)) out += char;
    }
    return out;
  }

  function hasControlCharacters(text: string): boolean {
    return stripControlCharacters(text) !== text;
  }

  /** `text/uri-list` links worth keeping: http(s) and file only, comments dropped. */
  function acceptedDropLinks(uriList: string): string[] {
    return uriList
      .split("\n")
      .map((line) => line.trim())
      .filter((line) => line && !line.startsWith("#") && /^(https?|file):/i.test(line))
      .filter((line) => !hasControlCharacters(line));
  }

  /** Inline Approve / Deny only when the request really offers a plain accept and decline. */
  function inlineApprovalChoices(approval: IslandPendingApproval): {
    readonly accept: IslandPendingApproval["options"][number];
    readonly decline: IslandPendingApproval["options"][number];
  } | null {
    const accept = approval.options.find((option) => option.decision === "accept");
    const decline = approval.options.find((option) => option.decision === "decline");
    return accept && decline ? { accept, decline } : null;
  }

  /** Deny first, standing permissions next, allow-once last; shortcuts number them left to right. */
  function orderedApprovalOptions(
    approval: IslandPendingApproval,
  ): Array<IslandPendingApproval["options"][number]> {
    const rank = (decision: string) =>
      decision === "accept" ? 2 : decision === "decline" || decision === "cancel" ? 0 : 1;
    return [...approval.options].sort((a, b) => rank(a.decision) - rank(b.decision));
  }

  function stepInputGuard(
    state: IslandInputGuardState,
    key: string,
    nowMs: number,
  ): IslandInputGuardState {
    return key === state.key ? state : { key, since: nowMs };
  }

  /** Blocks presses for a moment after the item under them changed (double clicks, key repeat). */
  function isInputGuarded(state: IslandInputGuardState, nowMs: number): boolean {
    return state.key !== "" && nowMs - state.since < INPUT_GUARD_MS;
  }

  /** Forgets answers whose request cleared, and ones still live after the timeout. */
  function pruneAnswered(
    answered: ReadonlyMap<string, number>,
    liveIds: ReadonlySet<string>,
    nowMs: number,
  ): Map<string, number> {
    const kept = new Map<string, number>();
    for (const [id, at] of answered) {
      if (liveIds.has(id) && nowMs - at < ANSWER_TIMEOUT_MS) kept.set(id, at);
    }
    return kept;
  }

  /** Tab order: → thread, New thread, Task, back to the thread. */
  function nextTarget(
    targets: ReadonlyArray<IslandCaptureTarget>,
    current: IslandCaptureTarget | null,
  ): IslandCaptureTarget | null {
    if (targets.length === 0) return null;
    const index = targets.findIndex((target) => sameTarget(target, current));
    return targets[(index + 1) % targets.length] || null;
  }

  /** `/plan …` and `/goal …` pick the turn's interaction mode; the prefix is not sent. */
  function parseCapturePrefix(text: string): {
    readonly interactionMode: "default" | "plan" | "goal";
    readonly text: string;
  } {
    const match = /^\s*\/(plan|goal)(?:\s+|$)/i.exec(text);
    if (!match) return { interactionMode: "default", text: text.trim() };
    return {
      interactionMode: match[1]!.toLowerCase() === "plan" ? "plan" : "goal",
      text: text.slice(match[0].length).trim(),
    };
  }

  /**
   * Modifier taps: a second clean tap within 400 ms opens or closes the island; a lone tap does
   * nothing, so tapping ⌃ for other apps stays harmless.
   */
  function stepModifierGesture(
    state: IslandModifierGestureState,
    event: "tap" | "hold-start" | "hold-end" | "hold-cancel",
    nowMs: number,
  ): { readonly state: IslandModifierGestureState; readonly toggle: boolean } {
    if (event !== "tap") {
      return { state: event === "hold-end" ? { lastTapAt: null } : state, toggle: false };
    }
    if (state.lastTapAt !== null && nowMs - state.lastTapAt <= DOUBLE_TAP_MS) {
      return { state: { lastTapAt: null }, toggle: true };
    }
    return { state: { lastTapAt: nowMs }, toggle: false };
  }

  /**
   * Shell size per mode, on Alcove's measured radii: 10/12 around the compact wings, 12/20 for
   * the two-row HUD, 18/28 open. Hidden is exactly the camera housing.
   */
  function shellGeometry(
    mode: IslandMode,
    current: IslandCompact,
    metrics: IslandDisplayMetrics,
    contentHeight: number,
  ): IslandShellGeometry {
    const notchW = metrics.notchWidth;
    const notchH = metrics.notchHeight;
    const pill = !metrics.hasNotch;
    if (mode === "hidden") {
      return { width: notchW, height: notchH, topRadius: 0, bottomRadius: 12, pill };
    }
    if (mode === "compact") {
      return {
        width: Math.round(notchW + current.wingWidth * 2),
        height: notchH,
        topRadius: 10,
        bottomRadius: 12,
        pill,
      };
    }
    if (mode === "hud") {
      return {
        width: Math.round(Math.max(HUD_WIDTH, notchW + 2 * 86)),
        height: notchH + HUD_ROW,
        topRadius: 12,
        bottomRadius: 20,
        pill,
      };
    }
    if (mode === "voice" || mode === "voice-open") {
      const expanded = mode === "voice-open";
      return {
        width: Math.round(Math.max(expanded ? VOICE_OPEN_WIDTH : VOICE_WIDTH, notchW + 100)),
        // Under a notch the content starts below the camera band; a pill has no band to clear.
        height: Math.round((pill ? 0 : notchH) + Math.max(0, contentHeight)),
        topRadius: expanded ? 18 : 12,
        bottomRadius: expanded ? 28 : 18,
        pill,
      };
    }
    return {
      // Whole points, so the ears meet the body edge without a half-pixel kink.
      width: Math.round(Math.max(OPEN_WIDTH, notchW + current.wingWidth * 2)),
      height: Math.round(notchH + Math.max(0, contentHeight)),
      topRadius: 18,
      bottomRadius: 28,
      pill,
    };
  }

  /**
   * Alcove's notch outline as an SVG path, centred in a window `frameWidth` wide: concave
   * circular ears at the top corners and continuous (squircle-like) bottom corners. Every state
   * uses the same commands, so CSS can interpolate `d` between them.
   */
  function shellPath(geometry: IslandShellGeometry, frameWidth: number, top: number): string {
    const w = Math.max(40, geometry.width);
    const h = Math.max(20, geometry.height);
    const left = (frameWidth - w) / 2;
    const right = left + w;
    const f = (value: number) => (Math.round(value * 100) / 100).toString();
    if (geometry.pill) {
      const r = Math.min(geometry.bottomRadius, h / 2, w / 2);
      const c = r * 0.6;
      const y0 = top;
      const y1 = top + h;
      return [
        "M",
        f(left + r),
        f(y0),
        "L",
        f(right - r),
        f(y0),
        "C",
        f(right - r + c),
        f(y0),
        f(right),
        f(y0 + r - c),
        f(right),
        f(y0 + r),
        "L",
        f(right),
        f(y1 - r),
        "C",
        f(right),
        f(y1 - r + c),
        f(right - r + c),
        f(y1),
        f(right - r),
        f(y1),
        "L",
        f(left + r),
        f(y1),
        "C",
        f(left + r - c),
        f(y1),
        f(left),
        f(y1 - r + c),
        f(left),
        f(y1 - r),
        "L",
        f(left),
        f(y0 + r),
        "C",
        f(left),
        f(y0 + r - c),
        f(left + r - c),
        f(y0),
        f(left + r),
        f(y0),
        "Z",
      ].join(" ");
    }
    const tr = Math.min(geometry.topRadius, h * 0.48);
    const br = Math.min(geometry.bottomRadius, h - tr, w * 0.48);
    const k = br * 0.6;
    return [
      "M",
      f(left - tr),
      "0",
      "L",
      f(right + tr),
      "0",
      "A",
      f(tr),
      f(tr),
      "0 0 0",
      f(right),
      f(tr),
      "L",
      f(right),
      f(h - br),
      "C",
      f(right),
      f(h - br + k),
      f(right - br + k),
      f(h),
      f(right - br),
      f(h),
      "L",
      f(left + br),
      f(h),
      "C",
      f(left + br - k),
      f(h),
      f(left),
      f(h - br + k),
      f(left),
      f(h - br),
      "L",
      f(left),
      f(tr),
      "A",
      f(tr),
      f(tr),
      "0 0 0",
      f(left - tr),
      "0",
      "Z",
    ].join(" ");
  }

  return {
    JUST_FINISHED_MS,
    HUD_MS,
    HOVER_DWELL_MS,
    HOVER_LEAVE_MS,
    DOUBLE_TAP_MS,
    PILL_TOP,
    INPUT_GUARD_MS,
    ANSWER_TIMEOUT_MS,
    OPEN_WIDTH,
    VOICE_HOLD_MS,
    keyOf,
    requestId,
    isListening,
    rows,
    openRequests,
    deriveCompact,
    stepHud,
    activeHud,
    resolveMode,
    voiceSize,
    stepVoiceHold,
    voiceWaveLive,
    voiceWave,
    voiceControlKeys,
    formatElapsed,
    captureTargets,
    sameTarget,
    threadTitle,
    reconcileTarget,
    capturePathsAllowed,
    stripControlCharacters,
    hasControlCharacters,
    acceptedDropLinks,
    inlineApprovalChoices,
    orderedApprovalOptions,
    stepInputGuard,
    isInputGuarded,
    pruneAnswered,
    nextTarget,
    parseCapturePrefix,
    stepModifierGesture,
    shellGeometry,
    shellPath,
  };
}

export const islandModel = islandModelRuntime();
