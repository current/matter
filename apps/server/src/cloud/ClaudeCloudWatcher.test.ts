import {
  type ClaudeCloudRemoteSession,
  type ClaudeCloudTranscriptResponse,
  type OrchestrationV2ServerCommand,
  type OrchestrationV2ThreadShell,
  type OrchestrationV2TurnItem,
  ProjectId,
  ProviderInstanceId,
  ThreadId,
  type TrackedClaudeCloudSession,
  claudeCloudSettingsFromConfig,
} from "@t3tools/contracts";
import { describe, expect, it } from "@effect/vitest";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { TestClock } from "effect/testing";

import * as ThreadManagementService from "../orchestration-v2/ThreadManagementService.ts";
import * as ClaudeCloudService from "./ClaudeCloudService.ts";
import * as ClaudeCloudSessionsApi from "./ClaudeCloudSessionsApi.ts";
import * as ClaudeCloudWatcher from "./ClaudeCloudWatcher.ts";
import {
  claudeCloudReport,
  FINAL_REPLY_MAX_CHARS,
  finalReplyText,
  liveSessions,
  watchedSessions,
} from "./ClaudeCloudWatcher.ts";

const CREATED_ISO = "2026-11-27T12:00:00.000Z";
const CREATED = Date.parse(CREATED_ISO);
const iso = (ms: number) => DateTime.formatIso(DateTime.makeUnsafe(ms));
const MINUTE = 60_000;

const tracked = (patch: Partial<TrackedClaudeCloudSession> = {}): TrackedClaudeCloudSession => ({
  id: "cse_abc",
  url: "https://claude.ai/code/cse_abc",
  title: "Run the e2e suite",
  promptPreview: "Run the e2e suite",
  instanceId: ProviderInstanceId.make("claudeAgent"),
  projectId: null,
  cwd: "/repo",
  branch: "feature",
  createdBy: "agent",
  sourceThreadId: ThreadId.make("thread:chat"),
  reason: null,
  createdAt: CREATED_ISO,
  lastMessageAt: null,
  lastReplyPreview: null,
  teleportedThreadId: null,
  teleportedWorktreePath: null,
  ...patch,
});

const remote = (patch: Partial<ClaudeCloudRemoteSession> = {}): ClaudeCloudRemoteSession => ({
  id: "cse_abc",
  url: "https://claude.ai/code/cse_abc",
  title: "Run the e2e suite",
  instanceId: ProviderInstanceId.make("claudeAgent"),
  state: "idle",
  unread: false,
  origin: "cli",
  repository: null,
  branch: "claude/e2e-fixes",
  model: null,
  createdAt: CREATED_ISO,
  updatedAt: iso(CREATED + 20 * MINUTE),
  summary: "All 412 tests pass after fixing two flaky waits.",
  needsAction: null,
  contextUsage: null,
  tracked: null,
  ...patch,
});

const report = (
  session: TrackedClaudeCloudSession,
  state: Partial<ClaudeCloudRemoteSession>,
  options: { seenRunning?: boolean; now?: number } = {},
) =>
  claudeCloudReport({
    session,
    remote: remote(state),
    seenRunning: options.seenRunning ?? true,
    now: options.now ?? CREATED + 30 * MINUTE,
  });

describe("watchedSessions", () => {
  it("watches chat-started runs until their end is reported, for three days", () => {
    const now = CREATED + 60 * MINUTE;
    const sessions = [
      tracked({ id: "cse_watch" }),
      tracked({ id: "cse_waiting", reportedState: "needs_input" }),
      tracked({ id: "cse_done", reportedState: "idle" }),
      tracked({ id: "cse_orphan", sourceThreadId: null }),
      tracked({ id: "cse_back", teleportedThreadId: ThreadId.make("thread:local") }),
      tracked({ id: "cse_old", createdAt: iso(CREATED - 4 * 24 * 60 * MINUTE) }),
    ];
    expect(watchedSessions(sessions, now).map((session) => session.id)).toEqual([
      "cse_watch",
      "cse_waiting",
    ]);
  });
});

describe("liveSessions", () => {
  it("reads sessions seen live, or launched or messaged in the last minutes, every few seconds", () => {
    const now = CREATED + 60 * MINUTE;
    const sessions = [
      tracked({ id: "cse_live" }),
      tracked({ id: "cse_new", createdAt: iso(now - MINUTE) }),
      tracked({ id: "cse_messaged", lastMessageAt: iso(now - 2 * MINUTE) }),
      tracked({ id: "cse_quiet" }),
      tracked({ id: "cse_back", teleportedThreadId: ThreadId.make("thread:local") }),
    ];
    expect(
      liveSessions(sessions, new Set(["cse_live", "cse_back"]), now).map((session) => session.id),
    ).toEqual(["cse_live", "cse_new", "cse_messaged"]);
  });
});

describe("claudeCloudReport", () => {
  it("wakes the launching chat with the run's reply, branch, and the tools to act and wrap up", () => {
    const decision = claudeCloudReport({
      session: tracked(),
      remote: remote({ state: "idle" }),
      seenRunning: true,
      now: CREATED + 30 * MINUTE,
      finalReply: `Fixed both waits. ${"x".repeat(FINAL_REPLY_MAX_CHARS)}`,
    });
    expect(decision.kind).toBe("send");
    if (decision.kind !== "send") return;
    expect(decision.state).toBe("idle");
    expect(decision.text).toContain('"Run the e2e suite" (sessionId cse_abc) finished its turn.');
    expect(decision.text).toContain("<cloud_reply>\nFixed both waits.");
    expect(decision.text).toContain("(cut; read the rest on the session page)");
    expect(decision.text.length).toBeLessThan(FINAL_REPLY_MAX_CHARS + 1_500);
    for (const tool of ["claude_cloud_send", "claude_cloud_teleport", "claude_cloud_archive"]) {
      expect(decision.text).toContain(tool);
    }
    expect(decision.text).toContain("you own it like a subagent");
    expect(decision.text).toContain("All 412 tests pass");
    expect(decision.text).toContain("git fetch origin claude/e2e-fixes");
    expect(decision.text).toContain("https://claude.ai/code/cse_abc");
  });

  it("reports needs input and failures once each, and re-arms when the run resumes", () => {
    const waiting = report(tracked(), { state: "needs_input", needsAction: "Pick a database" });
    expect(waiting.kind === "send" && waiting.text).toContain("Pick a database");
    expect(waiting.kind === "send" && waiting.text).toContain("claude_cloud_send");
    expect(report(tracked({ reportedState: "needs_input" }), { state: "needs_input" })).toEqual({
      kind: "none",
    });
    expect(report(tracked({ reportedState: "needs_input" }), { state: "running" })).toEqual({
      kind: "record",
      state: null,
    });
    expect(report(tracked(), { state: "running" })).toEqual({ kind: "none" });
    const failed = report(tracked(), { state: "failed", summary: "Docker ran out of disk" });
    expect(failed.kind === "send" && failed.text).toContain("Docker ran out of disk");
  });

  it("gives the chat's agent the question and its options to answer with claude_cloud_respond", () => {
    const decision = claudeCloudReport({
      session: tracked(),
      remote: remote({ state: "needs_input" }),
      seenRunning: true,
      now: CREATED + 30 * MINUTE,
      pendingRequest: {
        kind: "question",
        title: "Which database?",
        detail: null,
        requestId: "req-q",
        questions: [
          {
            question: "Which database?",
            header: null,
            multiSelect: false,
            options: [
              { label: "Postgres", description: null },
              { label: "SQLite", description: null },
            ],
          },
        ],
      },
    });
    expect(decision.kind === "send" && decision.text).toContain("Question: Which database?");
    expect(decision.kind === "send" && decision.text).toContain("Options: Postgres · SQLite");
    expect(decision.kind === "send" && decision.text).toContain(
      "claude_cloud_respond (sessionId cse_abc, requestId req-q)",
    );
    expect(decision.kind === "send" && decision.text).toContain("claude_cloud_stop");
  });

  it("takes the run's newest top-level reply as its final reply", () => {
    const message = (text: string, parentItemId: string | null = null) =>
      ({ type: "assistant_message", text, parentItemId }) as never;
    expect(finalReplyText([message("first"), message("last"), message("sub", "tool-1")])).toBe(
      "last",
    );
    expect(finalReplyText([])).toBeNull();
  });

  it("doesn't call a just-launched run finished before it was seen running", () => {
    const early = { seenRunning: false, now: CREATED + MINUTE };
    expect(report(tracked(), { state: "idle" }, early)).toEqual({ kind: "none" });
    expect(report(tracked(), { state: "idle" }, { seenRunning: false }).kind).toBe("send");
  });

  it("stops watching an archived run without messaging the chat", () => {
    expect(report(tracked(), { state: "archived" })).toEqual({ kind: "record", state: "archived" });
  });
});

describe("ClaudeCloudWatcher.layer", () => {
  it.effect("reports a finish once the run stays idle, replacing its report in a busy chat", () =>
    Effect.gen(function* () {
      yield* TestClock.setTime(CREATED + 30 * MINUTE);
      let session = tracked();
      let current = remote({ state: "needs_input", updatedAt: iso(CREATED + 29 * MINUTE) });
      let transcript: ClaudeCloudTranscriptResponse | null = null;
      // The chat is busy, so each report waits in its queue as a run of its own.
      const runs: Array<{ id: string; status: string; userMessageId: string }> = [];
      const commands: Array<OrchestrationV2ServerCommand> = [];
      const chat = {
        id: ThreadId.make("thread:chat"),
        projectId: ProjectId.make("project"),
        archivedAt: null,
        settledAt: null,
      } as unknown as OrchestrationV2ThreadShell;

      yield* Layer.build(ClaudeCloudWatcher.layer).pipe(
        Effect.provide(
          Layer.mergeAll(
            Layer.mock(ClaudeCloudService.ClaudeCloudService)({
              currentSettings: Effect.sync(() => ({
                enabled: true,
                settings: claudeCloudSettingsFromConfig({ promptAnswering: "ask" }),
              })),
              listSessions: () => Effect.sync(() => [session]),
              recordReportedState: (_id, state) =>
                Effect.sync(() => {
                  session = { ...session, reportedState: state };
                }),
            }),
            Layer.mock(ClaudeCloudSessionsApi.ClaudeCloudSessionsApi)({
              getSession: () => Effect.sync(() => current),
              getTranscript: () =>
                Effect.suspend(() =>
                  transcript === null
                    ? Effect.fail(
                        new ClaudeCloudService.ClaudeCloudError({
                          code: "cli_failed",
                          message: "offline",
                        }),
                      )
                    : Effect.succeed(transcript),
                ),
            }),
            Layer.mock(ThreadManagementService.ThreadManagementService)({
              getThreadShell: () => Effect.succeed(chat),
              sendToThread: (input) =>
                Effect.sync(() => {
                  runs.push({
                    id: `run-${runs.length + 1}`,
                    status: "queued",
                    userMessageId: input.messageId,
                  });
                  return { delivery: "queued" } as never;
                }),
              getThreadRecords: () => Effect.sync(() => ({ runs }) as never),
              dispatch: (command) =>
                Effect.sync(() => {
                  commands.push(command);
                  const run = runs.find(
                    (entry) => command.type === "queued-run.cancel" && entry.id === command.runId,
                  );
                  if (run !== undefined) run.status = "cancelled";
                  return {} as never;
                }),
            }),
          ),
        ),
      );

      // The minute's check reports the question; the run is then read every few seconds.
      yield* TestClock.adjust("60 seconds");
      expect(runs.map((run) => run.status)).toEqual(["queued"]);
      expect(session.reportedState).toBe("needs_input");

      // The chat's agent answers elsewhere. One idle read between two turns is not a finish.
      const idle = remote({ state: "idle", updatedAt: iso(CREATED + 30 * MINUTE) });
      current = idle;
      yield* TestClock.adjust("5 seconds");
      current = remote({ state: "running" });
      yield* TestClock.adjust("5 seconds");
      expect(runs).toHaveLength(1);

      // Nor is idling while a background subagent works.
      current = idle;
      transcript = {
        session: idle,
        rev: 1,
        full: true,
        turnItems: [{ type: "subagent", status: "running" } as OrchestrationV2TurnItem],
        pendingRequest: null,
        canInterrupt: false,
      };
      yield* TestClock.adjust("30 seconds");
      expect(runs).toHaveLength(1);

      // The run finishes before the chat reads the question.
      transcript = { ...transcript, rev: 2, turnItems: [] };
      yield* TestClock.adjust("10 seconds");

      expect(runs).toEqual([
        {
          id: "run-1",
          status: "cancelled",
          userMessageId: `claude-cloud-report:cse_abc:needs_input:${iso(CREATED + 29 * MINUTE)}`,
        },
        {
          id: "run-2",
          status: "queued",
          userMessageId: `claude-cloud-report:cse_abc:idle:${iso(CREATED + 30 * MINUTE)}`,
        },
      ]);
      expect(commands.map((command) => command.type)).toEqual(["queued-run.cancel"]);
      expect(session.reportedState).toBe("idle");
    }).pipe(Effect.scoped),
  );
});
