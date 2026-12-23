import {
  type ClaudeCloudPendingRequest,
  type ClaudeCloudRemoteSession,
  type ClaudeCloudSessionState,
  CommandId,
  type OrchestrationV2TurnItem,
  MessageId,
  type TrackedClaudeCloudSession,
  claudeCloudAllowsPromptsFor,
} from "@t3tools/contracts";
import * as Clock from "effect/Clock";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schedule from "effect/Schedule";

import * as ThreadManagementService from "../orchestration-v2/ThreadManagementService.ts";
import * as ClaudeCloudService from "./ClaudeCloudService.ts";
import * as ClaudeCloudSessionsApi from "./ClaudeCloudSessionsApi.ts";

const POLL_INTERVAL = Duration.seconds(60);
/** How often a live session is read, so a prompt is answered within seconds. */
const LIVE_POLL_INTERVAL = Duration.seconds(5);
// Older runs are left alone; their chat has long moved on.
const WATCH_WINDOW_MS = 3 * 24 * 60 * 60 * 1000;
// The API can report a just-launched session idle before its first turn starts.
const STARTUP_GRACE_MS = 3 * 60 * 1000;
// Sessions not watched for their chat are read for prompts only this long after Matter last
// launched or messaged them; past that, claude.ai is where they're driven.
const PROMPT_WATCH_WINDOW_MS = 24 * 60 * 60 * 1000;
// After Matter answers, the session's state can still read "waiting" for about a pass.
const ANSWER_LAG_MS = 30_000;
// A subagent whose end the transcript never records must not hold back the finish for good.
const IDLE_HOLD_MAX_MS = 30 * 60 * 1000;

const SETTLED: ReadonlySet<ClaudeCloudSessionState | null | undefined> = new Set([
  "idle",
  "failed",
  "archived",
]);

/** Sessions an agent or user started from a chat, not brought back, whose end isn't reported yet. */
export const watchedSessions = (
  sessions: ReadonlyArray<TrackedClaudeCloudSession>,
  now: number,
): ReadonlyArray<TrackedClaudeCloudSession> =>
  sessions.filter(
    (session) =>
      session.sourceThreadId !== null &&
      session.teleportedThreadId === null &&
      !SETTLED.has(session.reportedState) &&
      now - Date.parse(session.lastMessageAt ?? session.createdAt) < WATCH_WINDOW_MS,
  );

const lastActivity = (session: TrackedClaudeCloudSession) =>
  Date.parse(session.lastMessageAt ?? session.createdAt);

/**
 * Sessions read every few seconds: seen running or waiting, or launched or messaged in the last
 * few minutes (the API can still call them idle). Everything else waits for the minute's check.
 */
export const liveSessions = (
  sessions: ReadonlyArray<TrackedClaudeCloudSession>,
  live: ReadonlySet<string>,
  now: number,
): ReadonlyArray<TrackedClaudeCloudSession> =>
  sessions.filter(
    (session) =>
      session.teleportedThreadId === null &&
      (live.has(session.id) || now - lastActivity(session) < STARTUP_GRACE_MS),
  );

/**
 * Sessions whose prompts Matter answers for: recently launched or messaged from Matter, unless
 * seen settled since (`settledAt` holds the activity time a settled read saw).
 */
const promptWatchedSessions = (
  sessions: ReadonlyArray<TrackedClaudeCloudSession>,
  settledAt: ReadonlyMap<string, number>,
  now: number,
): ReadonlyArray<TrackedClaudeCloudSession> =>
  sessions.filter(
    (session) =>
      session.teleportedThreadId === null &&
      now - lastActivity(session) < PROMPT_WATCH_WINDOW_MS &&
      settledAt.get(session.id) !== lastActivity(session),
  );

/** The run's last reply to the user: its newest top-level assistant message. */
export const finalReplyText = (items: ReadonlyArray<OrchestrationV2TurnItem>): string | null => {
  for (let index = items.length - 1; index >= 0; index -= 1) {
    const item = items[index]!;
    if (item.type === "assistant_message" && item.parentItemId === null && item.text.trim() !== "")
      return item.text;
  }
  return null;
};

export type ClaudeCloudReport =
  | { readonly kind: "none" }
  | { readonly kind: "record"; readonly state: ClaudeCloudSessionState | null }
  | { readonly kind: "send"; readonly state: ClaudeCloudSessionState; readonly text: string };

const quote = (title: string) => `"${title.replaceAll('"', "'")}"`;

/** The run's final reply, as much as the parent chat needs to act on it. */
export const FINAL_REPLY_MAX_CHARS = 4_000;

const replyLines = (reply: string | null | undefined) => {
  const text = reply?.trim() ?? "";
  if (text === "") return [];
  const cut =
    text.length > FINAL_REPLY_MAX_CHARS
      ? `${text.slice(0, FINAL_REPLY_MAX_CHARS).trimEnd()}… (cut; read the rest on the session page)`
      : text;
  return ["Its final reply:", "<cloud_reply>", cut, "</cloud_reply>"];
};

const ownership =
  "You launched this run, so you own it like a subagent: act on it yourself, and ask the user only for decisions that are truly theirs (destructive or outward-facing).";

const wrapUp = (remote: ClaudeCloudRemoteSession) =>
  `When it's done, archive it with claude_cloud_archive (sessionId ${remote.id}).`;

const finishedText = (remote: ClaudeCloudRemoteSession, reply: string | null | undefined) => {
  const lines = [
    `[Claude Cloud] ${quote(remote.title)} (sessionId ${remote.id}) finished its turn.`,
  ];
  if (remote.summary !== null) lines.push(remote.summary);
  lines.push(
    ...replyLines(reply),
    "",
    ownership,
    remote.branch === null
      ? "Its work is in the cloud session; check where it pushed."
      : `Its work is on branch \`${remote.branch}\`. Review and land it: \`git fetch origin ${remote.branch}\`, review the diff, then merge it into this checkout (or review its pull request if it opened one), or bring it back as a local thread with claude_cloud_teleport.`,
    `If it ended on a question or needs more, reply with claude_cloud_send (sessionId ${remote.id}). ${wrapUp(remote)} Don't redo its work locally.`,
    `Session: ${remote.url}`,
  );
  return lines.join("\n");
};

const requestLines = (request: ClaudeCloudPendingRequest, sessionId: string) => {
  const respond = `claude_cloud_respond (sessionId ${sessionId}${request.requestId === undefined ? "" : `, requestId ${request.requestId}`})`;
  if (request.kind === "question") {
    const questions = request.questions ?? [];
    return [
      ...(questions.length === 0
        ? [`Question: ${request.title}${request.detail === null ? "" : ` (${request.detail})`}`]
        : questions.map((question) => {
            const options = question.options.map((option) => option.label).join(" · ");
            const several = question.multiSelect ? " (pick one or more)" : "";
            return `Question: ${question.question}${options === "" ? "" : `\nOptions${several}: ${options}`}`;
          })),
      `Answer it with ${respond}, passing \`answers\` keyed by question text. Ask the user only if the choice is theirs to make.`,
    ];
  }
  if (request.kind === "plan") {
    return [
      `Its plan is ready for review${request.detail === null ? "" : `: ${request.detail}`}.`,
      `Approve it with ${respond} and decision allow, or deny it with a message saying what to change.`,
    ];
  }
  return [
    `It asks to use ${request.title}${request.detail === null ? "" : `: ${request.detail}`}.`,
    `Allow or deny it with ${respond}.`,
  ];
};

const needsInputText = (
  remote: ClaudeCloudRemoteSession,
  request: ClaudeCloudPendingRequest | null,
  reply: string | null | undefined,
) =>
  [
    `[Claude Cloud] ${quote(remote.title)} (sessionId ${remote.id}) is waiting for input${request === null ? `: ${remote.needsAction ?? remote.summary ?? "it asked a question"}.` : "."}`,
    ...replyLines(reply),
    ...(request === null
      ? [
          `Answer its open prompt with claude_cloud_respond (sessionId ${remote.id}), or reply with claude_cloud_send.`,
        ]
      : requestLines(request, remote.id)),
    "",
    ownership,
    `To end it instead, stop it with claude_cloud_stop and archive it with claude_cloud_archive. Session: ${remote.url}`,
  ].join("\n");

const failedText = (remote: ClaudeCloudRemoteSession, reply: string | null | undefined) =>
  [
    `[Claude Cloud] ${quote(remote.title)} (sessionId ${remote.id}) stopped with an error${remote.summary === null ? "." : `: ${remote.summary}`}`,
    ...replyLines(reply),
    "",
    ownership,
    `Decide whether to retry it (claude_cloud_send to the same session, or a new claude_cloud_launch) or do it here, then archive it with claude_cloud_archive. Session: ${remote.url}`,
  ].join("\n");

/** What to tell the source thread about a session's latest state, if anything. */
export const claudeCloudReport = (input: {
  readonly session: TrackedClaudeCloudSession;
  readonly remote: ClaudeCloudRemoteSession;
  readonly seenRunning: boolean;
  readonly now: number;
  /** The prompt it waits on, when read. */
  readonly pendingRequest?: ClaudeCloudPendingRequest | null;
  /** The run's last reply text, when read. */
  readonly finalReply?: string | null;
}): ClaudeCloudReport => {
  const { session, remote } = input;
  const reported = session.reportedState ?? null;
  switch (remote.state) {
    case "running":
      // Answered input runs again; its next stop is news.
      return reported === null ? { kind: "none" } : { kind: "record", state: null };
    case "archived":
      return { kind: "record", state: "archived" };
    case "idle":
    case "needs_input":
    case "failed": {
      if (remote.state === reported) return { kind: "none" };
      const age = input.now - Date.parse(session.lastMessageAt ?? session.createdAt);
      if (remote.state === "idle" && !input.seenRunning && age < STARTUP_GRACE_MS) {
        return { kind: "none" };
      }
      const text =
        remote.state === "idle"
          ? finishedText(remote, input.finalReply)
          : remote.state === "needs_input"
            ? needsInputText(remote, input.pendingRequest ?? null, input.finalReply)
            : failedText(remote, input.finalReply);
      return { kind: "send", state: remote.state, text };
    }
  }
};

/**
 * Tells the chat that started a cloud session when it finishes, needs input or fails, through the
 * same thread send scheduled tasks use, so the agent never polls. Reads tracked sessions every
 * minute, and live ones every few seconds so Matter allows their permission prompts at once
 * (`ClaudeCloudSessionsApi.autoAnswer`). Its only writes are those answers.
 */
export const layer = Layer.effectDiscard(
  Effect.gen(function* () {
    const cloud = yield* ClaudeCloudService.ClaudeCloudService;
    const sessionsApi = yield* ClaudeCloudSessionsApi.ClaudeCloudSessionsApi;
    const threads = yield* ThreadManagementService.ThreadManagementService;
    const seenRunning = new Set<string>();
    const live = new Set<string>();
    const settledAt = new Map<string, number>();
    const answeredAt = new Map<string, number>();
    const idleReads = new Map<string, { readonly since: number; readonly rev: number | null }>();

    const tell = Effect.fn("ClaudeCloudWatcher.tell")(function* (
      session: TrackedClaudeCloudSession,
      remote: ClaudeCloudRemoteSession,
      pendingRequest: ClaudeCloudPendingRequest | null | undefined,
    ) {
      if (remote.state === "running") seenRunning.add(session.id);
      if (remote.state !== "idle") idleReads.delete(session.id);
      const facts = {
        session,
        remote,
        seenRunning: seenRunning.has(session.id),
        now: yield* Clock.currentTimeMillis,
      };
      let decision = claudeCloudReport({ ...facts, pendingRequest: pendingRequest ?? null });
      if (decision.kind === "none") return;
      if (decision.kind === "send") {
        // Read the transcript once, so the chat gets the run's reply and what it waits on.
        const transcript = yield* sessionsApi
          .getTranscript({ sessionId: session.id, instanceId: session.instanceId })
          .pipe(Effect.orElseSucceed(() => null));
        if (decision.state === "idle") {
          // The API also reads idle between two turns of a run, and while background subagents
          // work before waking it: a finish is one that the next read, seconds later, still shows.
          const rev = transcript?.rev ?? null;
          const previous = idleReads.get(session.id);
          const since = previous?.since ?? facts.now;
          const working =
            transcript !== null &&
            (transcript.session.state === "running" ||
              transcript.turnItems.some(
                (item) => item.type === "subagent" && item.status === "running",
              ));
          if (
            previous === undefined ||
            previous.rev !== rev ||
            (working && facts.now - since < IDLE_HOLD_MAX_MS)
          ) {
            idleReads.set(session.id, { since, rev });
            live.add(session.id);
            settledAt.delete(session.id);
            return;
          }
          idleReads.delete(session.id);
        }
        decision = claudeCloudReport({
          ...facts,
          pendingRequest: pendingRequest ?? transcript?.pendingRequest ?? null,
          finalReply: transcript === null ? null : finalReplyText(transcript.turnItems),
        });
      }
      if (decision.kind === "send" && session.sourceThreadId !== null) {
        const shell = yield* threads
          .getThreadShell(session.sourceThreadId)
          .pipe(Effect.orElseSucceed(() => null));
        // An archived or hidden chat no longer owns the run: the user does, on its page.
        if (shell !== null && shell.archivedAt === null && shell.settledAt === null) {
          // Only the newest report waits in a busy chat; older ones would be read stale.
          const id = `${ClaudeCloudService.claudeCloudReportIdPrefix(session.id)}${decision.state}:${remote.updatedAt}`;
          yield* ClaudeCloudService.withdrawQueuedReports(threads, shell.id, session.id, id);
          yield* threads.sendToThread({
            projectId: shell.projectId,
            commandId: CommandId.make(id),
            threadId: shell.id,
            messageId: MessageId.make(id),
            text: decision.text,
            attachments: [],
            mode: "queue",
            createdBy: "system",
            creationSource: "server",
          });
        }
      }
      if (decision.kind === "none") return;
      if (decision.state === "archived" && session.sourceThreadId !== null) {
        yield* ClaudeCloudService.withdrawQueuedReports(
          threads,
          session.sourceThreadId,
          session.id,
        );
      }
      yield* cloud.recordReportedState(session.id, decision.state);
      seenRunning.delete(session.id);
    });

    const check = Effect.fn("ClaudeCloudWatcher.check")(function* (
      session: TrackedClaudeCloudSession,
      allowsPrompts: boolean,
      reports: boolean,
    ) {
      let remote: ClaudeCloudRemoteSession | null = null;
      let pendingRequest: ClaudeCloudPendingRequest | null | undefined;
      const now = yield* Clock.currentTimeMillis;
      if (allowsPrompts) {
        // A read or answer that fails must not stop the reports: fall back to a plain read.
        const outcome = yield* sessionsApi.autoAnswer(session).pipe(
          Effect.catch((error) =>
            Effect.logWarning("Claude Cloud automatic answers skipped a session.", {
              sessionId: session.id,
              error: error.message,
            }).pipe(Effect.as(null)),
          ),
        );
        if (outcome !== null) {
          pendingRequest = outcome.pendingRequest;
          if (outcome.answered.length > 0) answeredAt.set(session.id, now);
          // The read predates Matter's answers, and the API can lag them by a pass: a session
          // they unblocked is running again, not waiting.
          const justAnswered = now - (answeredAt.get(session.id) ?? -Infinity) < ANSWER_LAG_MS;
          remote =
            outcome.session.state === "needs_input" && pendingRequest === null && justAnswered
              ? { ...outcome.session, state: "running" }
              : outcome.session;
        }
      }
      if (remote === null) {
        remote = yield* sessionsApi.getSession({
          sessionId: session.id,
          instanceId: session.instanceId,
        });
      }
      if (remote.state === "running" || remote.state === "needs_input") {
        live.add(session.id);
        settledAt.delete(session.id);
      } else {
        live.delete(session.id);
        settledAt.set(session.id, lastActivity(session));
      }
      if (reports) yield* tell(session, remote, pendingRequest);
    });

    const pass = Effect.fn("ClaudeCloudWatcher.pass")(
      function* (fast: boolean) {
        const { enabled, settings } = yield* cloud.currentSettings;
        if (!enabled) return;
        const now = yield* Clock.currentTimeMillis;
        const sessions = yield* cloud.listSessions();
        if (!fast) {
          const tracked = new Set(sessions.map((session) => session.id));
          for (const kept of [seenRunning, live, settledAt, answeredAt, idleReads])
            for (const id of kept.keys()) if (!tracked.has(id)) kept.delete(id);
        }
        const reported = new Set(watchedSessions(sessions, now).map((session) => session.id));
        const liveNow = new Set(liveSessions(sessions, live, now).map((session) => session.id));
        const promptWatched = new Set(
          promptWatchedSessions(sessions, settledAt, now).map((session) => session.id),
        );
        const due = sessions.filter((session) => {
          const allows = claudeCloudAllowsPromptsFor(settings, session);
          if (fast) return liveNow.has(session.id) && (reported.has(session.id) || allows);
          // Live sessions are read by the fast pass.
          if (liveNow.has(session.id)) return false;
          return reported.has(session.id) || (allows && promptWatched.has(session.id));
        });
        yield* Effect.forEach(
          due,
          (session) =>
            check(
              session,
              claudeCloudAllowsPromptsFor(settings, session),
              reported.has(session.id),
            ).pipe(
              Effect.catch((error) =>
                Effect.logDebug("Claude Cloud watcher skipped a session.", {
                  sessionId: session.id,
                  error: String(error),
                }),
              ),
            ),
          { concurrency: 4, discard: true },
        );
      },
      Effect.catch((error) =>
        Effect.logWarning("Claude Cloud watcher pass failed.", { error: String(error) }),
      ),
    );

    // The delay goes outside the repeat, or every pass would wait twice its interval.
    yield* pass(false).pipe(
      Effect.repeat(Schedule.spaced(POLL_INTERVAL)),
      Effect.delay(POLL_INTERVAL),
      Effect.forkScoped,
    );
    yield* pass(true).pipe(
      Effect.repeat(Schedule.spaced(LIVE_POLL_INTERVAL)),
      Effect.delay(LIVE_POLL_INTERVAL),
      Effect.forkScoped,
    );
  }),
);
