import type { PermissionResult, SDKMessage, SDKUserMessage } from "@anthropic-ai/claude-agent-sdk";
import type { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Cause from "effect/Cause";
import * as Clock from "effect/Clock";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Latch from "effect/Latch";
import * as Queue from "effect/Queue";
import * as Scope from "effect/Scope";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";

import {
  ClaudeAgentSdkQueryRunner,
  ClaudeAgentSdkQueryRunnerError,
  type ClaudeAgentSdkQueryOpenInput,
  type ClaudeAgentSdkQueryRunnerShape,
  type ClaudeAgentSdkQuerySession,
} from "../../orchestration-v2/Adapters/ClaudeAdapterSupport.ts";
import { CONTINUE_PROMPT } from "../../orchestration-v2/restartContinuePrompt.ts";
import { claudeSideReply } from "../../matter/sideAnswers/claudeSideQuestion.ts";
import type { ClaudeCloudError } from "../ClaudeCloudService.ts";
import { CLAUDE_CLOUD_REPEATS } from "../claudeCloudTranscript.ts";
import {
  applyEffortEvent,
  askRulesEvent,
  attributionEvent,
  controlResponseEvent,
  interruptEvent,
  isAutoAllowable,
  isOwnCommitCommand,
  isReadOnlyBashCommand,
  openToolRequests,
  setModelEvent,
  sideQuestionEvent,
} from "../claudeCloudControl.ts";
import { carryAttachments, filesEvent, leftOutFilesNote } from "./claudeCloudAttachments.ts";
import { claudeCloudAuthorNote } from "./claudeCloudCommits.ts";
import {
  advanceCursor,
  claudeCloudSdkMessage,
  eventMark,
  eventUuid,
  isLaunchPrompt,
  isStopHookFeedback,
  sessionEnded,
  splitPrompt,
  typedPromptText,
  wordsFirst,
  type EventMark,
} from "./claudeCloudEvents.ts";
import {
  claudeCloudReaders,
  type ClaudeCloudEvent,
  type ClaudeCloudThreadBackend,
  type ClaudeCloudThreadBinding,
  typedPromptOf,
} from "./claudeCloudThreadBackend.ts";
import { makeClaudeCloudTurns, makeOpenToolCalls } from "./claudeCloudTurns.ts";

/** Reads slow down while a turn is quiet, and stop once it is settled. */
const LIVE_POLL_MS = 1_500;
/** How soon a turn's end is looked for once its reply is in, and an answer beside the turn. */
const CLOSING_POLL_MS = 500;
const CLOSING_MS = 10_000;
const QUIET_POLL_MS = 5_000;
const QUIET_AFTER_MS = 60_000;
/** The API reads idle between a run's turns, so a finished turn is read again before stopping. */
const SETTLED_READS = 3;
/** A read that keeps failing is tried again this often, for as long as the session may run. */
const RETRY_MAX_MS = 30_000;
/** A question beside the turn goes through the session's log both ways. */
const SIDE_ANSWER_TIMEOUT = "9 seconds";
/** After this long without an answer the thread says so, and again every minute. */
const UNREACHABLE_AFTER_MS = 5_000;
const UNREACHABLE_REPEAT_MS = 60_000;
/** The API can show an event moments after taking it. */
const ARRIVAL_MS = 3_000;
/** How long a Stop waits for the end of a turn the session has begun. */
const STOP_WAIT_MS = 3_000;
/** A steer the session never read goes back to the thread, which sends it as the next turn. */
const UNREAD_PROMPT_MS = 120_000;
/** How long a turn left open waits for the thread to take it up again before it is read anyway. */
const ADOPT_WAIT_MS = 10_000;
/** How long reading stops at a message typed elsewhere while the thread takes it in. */
const TAKE_PROMPT_MS = 30_000;

/** The launch takes its prompt as one argument, which Linux caps at 128 KB. */
const MAX_LAUNCH_TEXT_BYTES = 120 * 1024;

/** No later try can get past these. */
const FINAL_ERRORS: ReadonlySet<string> = new Set([
  "account_not_ready",
  "addon_disabled",
  "invalid_request",
  "not_found",
]);
const retryDelay = (failures: number) =>
  Math.min(RETRY_MAX_MS, LIVE_POLL_MS * 2 ** Math.min(failures, 5));

/** Launches still under way, which outlive the query that asked for them, by native thread id. */
const launches = new Map<string, Deferred.Deferred<void>>();

/** The CLI and the sessions API name Supervised differently. */
const cliPermissionMode = (mode: string): string => (mode === "default" ? "manual" : mode);
/** A cloud launch can't start in bypass: Auto runs, and Matter answers what stays in the sandbox. */
const remotePermissionMode = (mode: string): string =>
  mode === "bypassPermissions" || mode === "dontAsk" ? "auto" : mode;

const EDIT_TOOLS: ReadonlySet<string> = new Set(["Edit", "MultiEdit", "Write", "NotebookEdit"]);
/** Allowing one way to edit files for the session allows the others, as Claude Code does. */
const grantOf = (toolName: string): string => (EDIT_TOOLS.has(toolName) ? "Edit" : toolName);

/** Tools that can't have pushed anything. */
const LOCAL_TOOLS: ReadonlySet<string> = new Set([
  ...EDIT_TOOLS,
  "Read",
  "Glob",
  "Grep",
  "WebFetch",
  "WebSearch",
  "TodoWrite",
  "WrapUp",
  "SubagentHandback",
  "Agent",
  "Task",
]);

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const str = (value: unknown): string | undefined =>
  typeof value === "string" && value.length > 0 ? value : undefined;

const runnerError = (method: string, message: string) =>
  new ClaudeAgentSdkQueryRunnerError({
    method,
    // The adapter shows this shape's status to the user.
    cause: { errorClass: "process_exited_nonzero", telemetryMessage: message.replace(/\.$/, "") },
  });

const toRunnerError = (method: string) => (error: ClaudeCloudError) =>
  runnerError(method, error.message);

const unsupported = (method: string, message: string) => Effect.fail(runnerError(method, message));

export interface ClaudeCloudQueryRunnerOptions {
  /** The signed-in Claude account the sessions belong to. */
  readonly accountInstanceId: ProviderInstanceId;
  readonly backend: Effect.Effect<ClaudeCloudThreadBackend, ClaudeCloudError>;
}

/**
 * Runs a Claude thread in a Claude Cloud session. The session's event log is the CLI's own
 * stream-json, so the Claude adapter reads it as it reads a local CLI; closing the query only stops
 * reading, and the session keeps working.
 */
export const makeClaudeCloudQueryRunner = Effect.fn("ClaudeCloudQueryRunner.make")(function* (
  options: ClaudeCloudQueryRunnerOptions,
) {
  const random = yield* SecureRandom.SecureRandom;
  const uuid = random.uuidV4().pipe(Effect.orDie);
  const runnerScope = yield* Effect.scope;

  const open = Effect.fn("ClaudeCloudQueryRunner.open")(function* (
    input: ClaudeAgentSdkQueryOpenInput,
  ) {
    const backend = yield* options.backend.pipe(Effect.mapError(toRunnerError("open")));
    const instanceId = options.accountInstanceId;
    const nativeThreadId = input.options.resume ?? input.options.sessionId!;
    const launching = launches.get(nativeThreadId);
    if (launching !== undefined) yield* Deferred.await(launching);
    const stored = yield* backend.readBinding(nativeThreadId);
    if (stored === null && input.options.resume !== undefined) {
      return yield* unsupported("open", "This chat's cloud session is no longer known here.");
    }
    let binding: ClaudeCloudThreadBinding = stored ?? {
      version: 1,
      nativeThreadId,
      sessionId: null,
      instanceId,
      threadId: input.threadId,
      cursor: null,
      seen: [],
      permissionMode: remotePermissionMode(input.options.permissionMode),
      model: input.options.model,
      effort: str(input.options.effort) ?? null,
      launchPrompt: null,
      skipToResult: false,
    };
    let fullAccess = input.options.permissionMode === "bypassPermissions";
    /** Tools the user allowed for the rest of the session: an ask rule outranks the CLI's own. */
    const granted = new Set<string>();

    const scope = yield* Scope.make();
    const messages = yield* Queue.unbounded<
      SDKMessage,
      ClaudeAgentSdkQueryRunnerError | Cause.Done
    >();
    const awake = yield* Latch.make(false);
    const reading = yield* Semaphore.make(1);

    const seen = new Set(binding.seen);
    const turns = makeClaudeCloudTurns(binding.turn);
    const prompts = new Map<string, Fiber.Fiber<void>>();
    const runningTasks = new Set<string>(binding.turn?.tasks);
    const openCalls = makeOpenToolCalls(binding.turn?.calls);
    /** Set once a Stop hook has sent the turn on: a cloud machine's own asks for a commit. */
    let hookAsked = false;
    const sideQuestions = new Map<string, Deferred.Deferred<string | null>>();
    /** When the thread's own reply last came in with nothing after it, which often ends the turn. */
    let repliedAt = Number.NEGATIVE_INFINITY;
    /** Whether the session may have pushed since the worktree was last brought up to date. */
    let mayHavePushed = true;
    let syncing: Fiber.Fiber<void> | null = null;
    let marks: ReadonlyArray<EventMark> = [];
    let turnActive = binding.turn?.active ?? false;
    /** The session is at work on it: a prompt waits for the cloud machine before that. */
    let turnBegun = turnActive;
    let settledReads = 0;
    let lastEventAt = 0;
    let closed = false;
    let ownBranch: string | null = null;
    let firstRead = true;
    let delivering = false;
    /** Whether the session may have the message being delivered, and so a turn to stop. */
    let handedOver = false;
    let checkedOut = false;
    let stopRequested = false;
    let stops = 0;
    /** A Stop the session hasn't confirmed; closing the reader waits for it once. */
    let owedStop: "wait" | "close" | "none" = "none";
    let mayDeferClose = false;
    let troubleSince: number | null = null;
    let troubleShownAt = Number.NEGATIVE_INFINITY;
    let troubleShown = 0;
    /** A message typed on claude.ai: what follows it is read once the thread has it as its own. */
    let typedElsewhere: { uuid: string; text: string; since: number } | null = null;
    const passed = new Set<string>();

    const save = Effect.suspend(() =>
      backend.writeBinding({
        ...binding,
        seen: [...seen],
        turn: {
          active: turnActive,
          tasks: [...runningTasks],
          calls: openCalls.events(),
          ...turns.state(),
        },
      }),
    );

    const sessionOf = (method: string) =>
      Effect.suspend((): Effect.Effect<string, ClaudeAgentSdkQueryRunnerError> =>
        binding.sessionId === null
          ? Effect.fail(runnerError(method, "The cloud session hasn't started yet."))
          : Effect.succeed(binding.sessionId),
      );

    const post = (method: string, events: ReadonlyArray<Record<string, unknown>>) =>
      sessionOf(method).pipe(
        Effect.flatMap((sessionId) =>
          backend
            .postEvents({ sessionId, instanceId, events })
            .pipe(Effect.mapError(toRunnerError(method))),
        ),
      );

    const trying = Effect.gen(function* () {
      troubleSince ??= yield* Clock.currentTimeMillis;
    });

    /** Shows the lost connection on the working row; `attempt: 0` tells the adapter it is over. */
    const showReach = Effect.fnUntraced(function* (attempt: number) {
      yield* Queue.offer(messages, {
        type: "system",
        subtype: "api_retry",
        attempt,
        max_retries: attempt,
        retry_delay_ms: 0,
        error_status: null,
        error: owedStop === "none" ? "claude_cloud_unreachable" : "claude_cloud_stop_pending",
        uuid: yield* uuid,
        session_id: nativeThreadId,
      } as unknown as SDKMessage);
    });

    const reached = Effect.gen(function* () {
      troubleSince = null;
      if (troubleShown === 0) return;
      troubleShown = 0;
      troubleShownAt = Number.NEGATIVE_INFINITY;
      yield* showReach(0);
    });

    const watchReach = Effect.gen(function* () {
      while (true) {
        yield* awake.await;
        yield* Effect.sleep("1 second");
        const now = yield* Clock.currentTimeMillis;
        if (troubleSince === null || now - troubleSince < UNREACHABLE_AFTER_MS) continue;
        if (!turnActive && !delivering && owedStop === "none") continue;
        if (now - troubleShownAt < UNREACHABLE_REPEAT_MS) continue;
        troubleShownAt = now;
        troubleShown += 1;
        yield* showReach(troubleShown);
      }
    });

    const isArchived = Effect.suspend(() =>
      binding.sessionId === null
        ? Effect.succeed(false)
        : backend
            .isArchived({ sessionId: binding.sessionId, instanceId })
            .pipe(Effect.orElseSucceed(() => false)),
    );

    /**
     * For events whose own id keeps a repeat from doing anything twice. Answers why the session
     * didn't take them, or null.
     */
    const postUntilTaken = Effect.fnUntraced(function* (
      events: ReadonlyArray<Record<string, unknown>>,
    ) {
      const sessionId = binding.sessionId;
      if (sessionId === null) return null;
      for (let failures = 1; ; failures += 1) {
        const posted = yield* backend
          .postEvents({ sessionId, instanceId, events })
          .pipe(Effect.result);
        if (posted._tag === "Success") return null;
        if (yield* isArchived) return null;
        if (FINAL_ERRORS.has(posted.failure.code)) {
          yield* warn(posted.failure.message);
          return posted.failure;
        }
        yield* Effect.sleep(Math.min(QUIET_POLL_MS, retryDelay(failures)));
      }
    });

    const answer = Effect.fnUntraced(function* (requestId: string, result: PermissionResult) {
      yield* postUntilTaken([
        controlResponseEvent({
          requestId,
          result: result as unknown as Record<string, unknown>,
          uuid: yield* uuid,
        }),
      ]);
    });

    const findOwnBranch = Effect.gen(function* () {
      if (ownBranch !== null || binding.sessionId === null) return;
      ownBranch = yield* backend
        .ownBranch({ sessionId: binding.sessionId, instanceId })
        .pipe(Effect.orElseSucceed(() => null));
    });

    const answerRequest = Effect.fnUntraced(function* (
      requestId: string,
      request: Record<string, unknown>,
    ) {
      const toolName = str(request.tool_name) ?? "a tool";
      const toolInput = isRecord(request.input) ? request.input : {};
      const toolUseID = str(request.tool_use_id) ?? requestId;
      const asks = asksFirst();
      const ours = fullAccess || binding.asksUser !== true;
      if (
        granted.has(grantOf(toolName)) ||
        (ours &&
          asks &&
          toolName === "Bash" &&
          isReadOnlyBashCommand(str(toolInput.command) ?? ">"))
      ) {
        return yield* answer(requestId, { behavior: "allow", updatedInput: toolInput, toolUseID });
      }
      const commits = ours && hookAsked && toolName === "Bash";
      const mayAnswer = fullAccess || (!asks && ours && (yield* backend.answersPrompts));
      if ((mayAnswer || commits) && toolName === "Bash") yield* findOwnBranch;
      if (
        isAutoAllowable(request, ownBranch) &&
        (mayAnswer || (commits && isOwnCommitCommand(str(toolInput.command) ?? "", ownBranch)))
      ) {
        return yield* answer(requestId, { behavior: "allow", updatedInput: toolInput, toolUseID });
      }
      const canUseTool = input.options.canUseTool;
      if (canUseTool === undefined) return;
      const result = yield* Effect.tryPromise({
        // The signal fires when the prompt was answered on claude.ai or withdrawn.
        try: (signal) =>
          canUseTool(toolName, toolInput, {
            signal,
            toolUseID,
            requestId,
            ...(Array.isArray(request.permission_suggestions)
              ? { suggestions: request.permission_suggestions }
              : {}),
            ...(str(request.title) === undefined ? {} : { title: str(request.title) }),
            ...(str(request.display_name) === undefined
              ? {}
              : { displayName: str(request.display_name) }),
            ...(str(request.description) === undefined
              ? {}
              : { description: str(request.description) }),
            ...(str(request.decision_reason) === undefined
              ? {}
              : { decisionReason: str(request.decision_reason) }),
            ...(str(request.blocked_path) === undefined
              ? {}
              : { blockedPath: str(request.blocked_path) }),
            ...(str(request.agent_id) === undefined ? {} : { agentID: str(request.agent_id) }),
          } as Parameters<typeof canUseTool>[2]),
        catch: (cause) => new ClaudeAgentSdkQueryRunnerError({ method: "canUseTool", cause }),
      });
      if (result === null) return;
      if (result.behavior === "allow") {
        for (const update of result.updatedPermissions ?? []) {
          if (update.type !== "addRules" || update.behavior !== "allow") continue;
          for (const rule of update.rules) {
            if (rule.ruleContent === undefined) granted.add(grantOf(rule.toolName));
          }
        }
      }
      yield* answer(requestId, result);
    });

    /** Shows what the session waits on and withdraws what was answered somewhere else. */
    const followRequests = Effect.fnUntraced(function* (events: ReadonlyArray<ClaudeCloudEvent>) {
      for (const event of events) {
        if (event.type !== "control_response" && event.type !== "control_cancel_request") continue;
        const response = isRecord(event.response) ? event.response : {};
        const requestId = str(response.request_id) ?? str(event.request_id);
        const prompt = requestId === undefined ? undefined : prompts.get(requestId);
        if (prompt !== undefined) yield* Fiber.interrupt(prompt);
      }
      if (events.some((event) => event.type === "result")) {
        yield* Fiber.interruptAll(prompts.values());
      }
      for (const { requestId, request } of openToolRequests(events)) {
        if (prompts.has(requestId)) continue;
        const prompt = yield* answerRequest(requestId, request).pipe(
          Effect.tapCause((cause) =>
            Effect.logWarning("claude-cloud.thread-answer-failed", {
              threadId: input.threadId,
              cause,
            }),
          ),
          Effect.ignoreCause,
          Effect.forkIn(scope),
        );
        prompts.set(requestId, prompt);
      }
    });

    /** A result the session itself never logged. */
    const resultOf = (fields: Record<string, unknown>) =>
      ({
        type: "result",
        subtype: "error_during_execution",
        is_error: true,
        duration_ms: 0,
        duration_api_ms: 0,
        num_turns: 0,
        stop_reason: null,
        total_cost_usd: 0,
        usage: {
          input_tokens: 0,
          output_tokens: 0,
          cache_creation_input_tokens: 0,
          cache_read_input_tokens: 0,
        },
        modelUsage: {},
        permission_denials: [],
        session_id: nativeThreadId,
        ...fields,
      }) as unknown as SDKMessage;

    /** Brings the worktree to what the session pushed, unless nothing can have been. */
    const syncPushed = Effect.gen(function* () {
      const sessionId = binding.sessionId;
      if (!mayHavePushed || sessionId === null) return;
      mayHavePushed = runningTasks.size > 0;
      yield* backend.syncWorkspace({ threadId: input.threadId, sessionId, instanceId });
    });

    /** Whether the event is the thread's own reply, after which a turn has seconds left at most. */
    const replies = (event: ClaudeCloudEvent): boolean => {
      const content = isRecord(event.message) ? event.message.content : undefined;
      if (!Array.isArray(content)) return false;
      const blocks = content.filter(isRecord);
      if (
        blocks.some(
          ({ type, name, input: call }) =>
            type === "tool_use" &&
            !LOCAL_TOOLS.has(String(name)) &&
            !(isRecord(call) && isReadOnlyBashCommand(str(call.command) ?? ">")),
        )
      ) {
        mayHavePushed = true;
      }
      return (
        event.type === "assistant" &&
        event.parent_tool_use_id == null &&
        blocks.some(({ type }) => type === "text") &&
        !blocks.some(({ type }) => type === "tool_use")
      );
    };

    const answerSideQuestions = (event: ClaudeCloudEvent) => {
      const response = event.type === "control_response" ? event.response : undefined;
      if (!isRecord(response)) return;
      const waiting = sideQuestions.get(String(response.request_id));
      if (waiting === undefined) return;
      const reply = isRecord(response.response) ? response.response : {};
      // A synthetic reply is Claude Code's placeholder for "no answer", not the model's.
      Deferred.doneUnsafe(
        waiting,
        Effect.succeed(
          reply.synthetic === true || str(reply.response) === undefined
            ? null
            : claudeSideReply(str(reply.response)!),
        ),
      );
    };

    const track = (event: ClaudeCloudEvent) => {
      if (isStopHookFeedback(event)) hookAsked = true;
      else if (event.type === "result" || event.subtype === "init") hookAsked = false;
      if (event.subtype === "init") turnBegun = true;
      else if (event.type === "result") turnBegun = false;
      if (event.type === "result") turnActive = false;
      else if (event.type === "assistant" || event.type === "user") turnActive = true;
      if (event.type !== "system") return;
      const taskId = str(event.task_id);
      if (event.subtype === "init") turnActive = true;
      else if (event.subtype === "task_started" && taskId !== undefined) runningTasks.add(taskId);
      else if (event.subtype === "task_notification" && taskId !== undefined)
        runningTasks.delete(taskId);
    };

    const read = Effect.fnUntraced(function* () {
      const sessionId = binding.sessionId;
      if (sessionId === null) return 0;
      const page = yield* backend.listEventsAfter({
        sessionId,
        instanceId,
        afterId: binding.cursor,
      });
      // What follows, such as fetching what the session pushed, takes its own time.
      yield* reached;
      const fresh = page.filter((event) => {
        const id = eventUuid(event);
        return id !== null && !seen.has(id);
      });
      if (firstRead) {
        firstRead = false;
        // A prompt that was already waiting when this query opened shows again.
        if (!binding.skipToResult) {
          for (const event of openCalls.events()) {
            const call = claudeCloudSdkMessage(event, {
              nativeThreadId,
              cwd: input.options.cwd,
              launchPrompt: null,
            });
            if (call !== null) yield* Queue.offer(messages, call);
          }
          yield* followRequests(page.filter((event) => !fresh.includes(event)));
        }
      }
      if (fresh.length === 0) return 0;
      const deliver: Array<SDKMessage> = [];
      const added: Array<EventMark> = [];
      let { skipToResult, launchPrompt } = binding;
      const now = yield* Clock.currentTimeMillis;
      const consumed: Array<ClaudeCloudEvent> = [];
      for (const event of fresh) {
        const id = eventUuid(event)!;
        const isLaunch = launchPrompt?.remote === null && isLaunchPrompt(event);
        const typed =
          isLaunch || passed.has(id) || turns.knows(event) ? null : typedPromptText(event);
        if (typed !== null) {
          if (typedElsewhere?.uuid !== id) typedElsewhere = { uuid: id, text: typed, since: now };
          if (now - typedElsewhere.since < TAKE_PROMPT_MS) break;
          passed.add(id);
          typedElsewhere = null;
        }
        consumed.push(event);
        seen.add(id);
        const mark = eventMark(event);
        if (mark !== null) added.push(mark);
        const ended = sessionEnded(event);
        if (event.subtype === "init" && !checkedOut) {
          checkedOut = true;
          yield* backend.noteCheckout(input.threadId).pipe(Effect.forkIn(scope));
        }
        if (skipToResult) {
          if (isLaunch && launchPrompt !== null) {
            launchPrompt = { offered: launchPrompt.offered, remote: id };
            continue;
          }
          if (turns.knows(event)) {
            turns.read(event, null);
            continue;
          }
          const over = event.type === "result" || ended;
          const resumes =
            (event.type === "result" || event.subtype === "init") && turns.resumes(event);
          if (over || resumes) {
            skipToResult = false;
            turns.stopped();
            if (turns.waiting().length === 0) turnActive = false;
          }
          if (!resumes) continue;
        }
        if (ended) {
          // Archiving a session cuts its turn off with no result and no word on its tasks.
          for (const task_id of runningTasks) {
            deliver.push({
              type: "system",
              subtype: "task_notification",
              task_id,
              status: "stopped",
              output_file: "",
              summary: "The cloud session was archived.",
              uuid: yield* uuid,
              session_id: nativeThreadId,
            } as unknown as SDKMessage);
          }
          if (turnActive) {
            const cut = turns.cutOff();
            // A prompt sent but not logged yet is lost too, unless its send brings the session back.
            if (!delivering && turns.waiting().length > 0 && (yield* isArchived)) {
              cut.push(...turns.abandon());
            }
            // The session's own result would name a launch prompt; nothing else here does.
            const named =
              cut.length > 0 ? cut : launchPrompt === null ? [] : [launchPrompt.offered];
            deliver.push(
              resultOf({
                user_message_uuids: named,
                origin: { kind: "human" },
                terminal_reason: "aborted_tools",
                errors: ["The cloud session was archived."],
                uuid: yield* uuid,
              }),
            );
          }
          runningTasks.clear();
          openCalls.follow({ type: "result" });
          turnActive = false;
          continue;
        }
        if (isLaunch && launchPrompt !== null) {
          launchPrompt = { offered: launchPrompt.offered, remote: id };
        }
        track(event);
        openCalls.follow(event);
        answerSideQuestions(event);
        if (event.type === "assistant" || event.type === "user" || event.type === "result") {
          repliedAt = replies(event) ? now : Number.NEGATIVE_INFINITY;
        }
        const replyBefore = event.type === "result" ? turns.replyBefore() : null;
        let message = turns.read(
          event,
          claudeCloudSdkMessage(event, {
            nativeThreadId,
            cwd: input.options.cwd,
            launchPrompt,
          }),
          launchPrompt?.remote === id,
        );
        if (
          replyBefore !== null &&
          message?.type === "result" &&
          message.subtype === "success" &&
          !message.is_error &&
          (yield* backend.keptReply(input.threadId, replyBefore))
        ) {
          // The adapter shows the result's copy of a reply it didn't see being given.
          message = { ...message, result: "" };
        }
        if (message !== null) deliver.push(message);
      }
      marks = [...marks, ...added].toSorted((a, b) => a.at - b.at);
      binding = { ...binding, skipToResult, launchPrompt };
      const advanced = advanceCursor(marks);
      if (advanced.cursor !== null) {
        binding = { ...binding, cursor: advanced.cursor };
        marks = advanced.marks;
        // Reads start after the cursor now, so only what follows it can come back.
        const kept = new Set(marks.map((mark) => mark.id));
        for (const id of seen) if (!kept.has(id)) seen.delete(id);
      }
      // The turn's diff is taken as it ends, so what the session pushed is here first.
      const end = deliver.findIndex((message) => message.type === "result");
      if (end !== -1) {
        yield* Queue.offerAll(messages, deliver.splice(0, end));
        if (syncing !== null) yield* Fiber.await(syncing);
        syncing = null;
        yield* syncPushed;
      } else if (repliedAt === now && mayHavePushed && syncing === null) {
        // The session takes seconds to end a turn after its reply; the worktree catches up then.
        syncing = yield* syncPushed.pipe(Effect.forkIn(scope));
      }
      yield* Queue.offerAll(messages, deliver);
      yield* followRequests(consumed);
      if (consumed.length > 0) yield* save;
      if (typedElsewhere !== null) {
        yield* backend.takePrompt({ threadId: input.threadId, nativeThreadId, ...typedElsewhere });
      }
      return consumed.length;
    });

    const readOnce = trying.pipe(
      Effect.andThen(reading.withPermit(Effect.suspend(read))),
      Effect.tap(() => reached),
    );

    const poll = Effect.gen(function* () {
      let failures = 0;
      while (true) {
        yield* awake.await;
        const outcome = yield* readOnce.pipe(Effect.result);
        const now = yield* Clock.currentTimeMillis;
        if (outcome._tag === "Failure") {
          failures += 1;
          const { code } = outcome.failure;
          // The session works on whatever a read is told, so only one that is gone ends the turn.
          const mayPass = code === "invalid_request" || (code === "not_found" && failures <= 3);
          if (FINAL_ERRORS.has(code) && !mayPass) {
            yield* save;
            yield* Queue.fail(messages, toRunnerError("read")(outcome.failure));
            return;
          }
          yield* Effect.sleep(retryDelay(failures));
          continue;
        }
        failures = 0;
        if (outcome.success > 0) {
          lastEventAt = now;
          settledReads = 0;
        }
        if (turnActive || runningTasks.size > 0 || outcome.success > 0 || typedElsewhere !== null) {
          const closing = now - repliedAt < CLOSING_MS || sideQuestions.size > 0;
          yield* Effect.sleep(
            closing
              ? CLOSING_POLL_MS
              : now - lastEventAt > QUIET_AFTER_MS
                ? QUIET_POLL_MS
                : LIVE_POLL_MS,
          );
          continue;
        }
        if (turns.waiting().length > 0) {
          if (now - lastEventAt < UNREAD_PROMPT_MS) {
            yield* Effect.sleep(QUIET_POLL_MS);
            continue;
          }
          for (const command_uuid of turns.abandon()) {
            yield* Queue.offer(messages, {
              type: "command_lifecycle",
              command_uuid,
              state: "discarded",
              session_id: nativeThreadId,
            } as unknown as SDKMessage);
          }
        }
        settledReads += 1;
        if (settledReads < SETTLED_READS) {
          yield* Effect.sleep(QUIET_POLL_MS);
          continue;
        }
        yield* save;
        yield* awake.close;
      }
    });

    const wake = Effect.fnUntraced(function* (turn: boolean) {
      turnActive = turn;
      settledReads = 0;
      lastEventAt = yield* Clock.currentTimeMillis;
      yield* awake.open;
    });

    /** A launch that never started ends the turn with its reason; the next message tries again. */
    const failLaunch = Effect.fnUntraced(function* (error: ClaudeCloudError, offered: string) {
      binding = { ...binding, launchPrompt: null };
      yield* save;
      yield* Queue.offer(
        messages,
        resultOf({
          errors: [error.message],
          user_message_uuid: offered,
          user_message_uuids: [offered],
          uuid: yield* uuid,
        }),
      );
    });

    const warn = Effect.fnUntraced(function* (content: string) {
      yield* Queue.offer(messages, {
        type: "system",
        subtype: "informational",
        level: "warning",
        content,
        uuid: yield* uuid,
        session_id: nativeThreadId,
      } as unknown as SDKMessage);
    });

    /**
     * Sends what must arrive once. When that fails, the log tells whether it arrived anyway, so
     * nothing is sent again before it could be read.
     */
    const surely = Effect.fnUntraced(function* (
      attempt: Effect.Effect<void, ClaudeCloudError>,
      unseen: () => boolean,
    ) {
      let refused = 0;
      while (true) {
        const sent = yield* attempt.pipe(Effect.result);
        if (sent._tag === "Success") return;
        if (refused === 0 && (yield* isArchived)) {
          yield* backend.unarchive(binding.sessionId!);
          refused += 1;
          continue;
        }
        if (FINAL_ERRORS.has(sent.failure.code)) return yield* sent.failure;
        yield* trying;
        for (let reads = 0, failures = 0; reads < 2 && unseen();) {
          const outcome = yield* readOnce.pipe(Effect.result);
          if (stopRequested) return yield* sent.failure;
          if (outcome._tag === "Success") {
            reads += 1;
            if (reads < 2 && unseen()) yield* Effect.sleep(ARRIVAL_MS);
            continue;
          }
          if (FINAL_ERRORS.has(outcome.failure.code)) return yield* sent.failure;
          failures += 1;
          refused = 0;
          yield* Effect.sleep(retryDelay(failures));
        }
        if (!unseen()) return;
        refused += 1;
        if (refused > 1) return yield* sent.failure;
      }
    });

    /** A file waits for the connection as the words after it do, until a Stop. */
    const uploadSurely = Effect.fnUntraced(function* (path: string, name: string) {
      const since = yield* Clock.currentTimeMillis;
      let shownAt = Number.NEGATIVE_INFINITY;
      for (let failures = 1; ; failures += 1) {
        const sent = yield* backend
          .uploadAttachment({ instanceId, path, name })
          .pipe(Effect.result);
        if (sent._tag === "Success") {
          if (shownAt > since) yield* showReach(0);
          return sent.success;
        }
        if (stopRequested) return yield* sent.failure;
        yield* trying;
        const now = yield* Clock.currentTimeMillis;
        // Only a session that exists is watched for this.
        if (
          binding.sessionId === null &&
          now - since >= UNREACHABLE_AFTER_MS &&
          now - shownAt >= UNREACHABLE_REPEAT_MS
        ) {
          shownAt = now;
          yield* showReach(failures);
        }
        yield* Effect.sleep(retryDelay(failures));
      }
    });

    const carry = Effect.fnUntraced(function* (message: SDKUserMessage) {
      const prompt = splitPrompt(message);
      const { uploads, ...carried } = yield* carryAttachments(prompt, {
        upload: uploadSurely,
        read: backend.readAttachment,
      });
      const ahead = filesEvent({ uuid: yield* uuid, blocks: prompt.attachments, uploads });
      return { ...carried, ahead };
    });

    const together = (...parts: ReadonlyArray<string | null>) =>
      parts.filter((part) => part !== null && part !== "").join("\n\n");

    /** A stopped message may never be read, so what it said of the author is said again. */
    const forgetAuthor = () => {
      if (binding.author !== undefined) binding = { ...binding, author: "" };
    };

    /** Stops a prompt whose Stop came while it was still on its way to the session. */
    const haltDelivered = Effect.fnUntraced(function* (
      settings: ReadonlyArray<Record<string, unknown>> = [],
    ) {
      const { sessionId } = binding;
      if (!stopRequested || !handedOver || sessionId === null) return;
      handedOver = false;
      turns.stop();
      forgetAuthor();
      binding = { ...binding, skipToResult: true };
      yield* save;
      const stop = interruptEvent({ requestId: yield* uuid, uuid: yield* uuid });
      yield* backend.postEvents({ sessionId, instanceId, events: [...settings, stop] }).pipe(
        Effect.retry({ times: 2 }),
        Effect.catch(() => backend.stopLater({ sessionId, instanceId })),
      );
    });

    /** Lets what waited for the session to start go on. */
    const settleLaunch = Effect.suspend(() => {
      const starting = launches.get(nativeThreadId);
      launches.delete(nativeThreadId);
      return starting === undefined
        ? Effect.void
        : Deferred.succeed(starting, undefined).pipe(Effect.asVoid);
    });

    const launch = Effect.fnUntraced(function* (message: SDKUserMessage, offered: string) {
      const cwd = input.options.cwd;
      if (cwd === undefined) {
        return yield* unsupported("launch", "Claude Cloud needs a project with a GitHub remote.");
      }
      const carried = yield* carry(message).pipe(Effect.result);
      if (stopRequested) return;
      if (carried._tag === "Failure") return yield* failLaunch(carried.failure, offered);
      const { files, left, ahead } = carried.success;
      // Claude names the session's branch from how its first message opens.
      const text = wordsFirst(carried.success.text);
      const { author } = yield* backend.commitStyle({ cwd, instanceId });
      const told = author !== null && !text.startsWith("/");
      binding = {
        ...binding,
        launchPrompt: { offered, remote: null },
        author: told ? `${author.name} <${author.email}>` : "",
      };
      yield* save;
      const whole = together(text, files, told ? claudeCloudAuthorNote(author) : null);
      const fits = Buffer.byteLength(whole, "utf8") <= MAX_LAUNCH_TEXT_BYTES;
      // A Stop doesn't undo a launch, so the session it starts is always known, and stopped.
      const launched = yield* Effect.uninterruptible(
        backend
          .launch({
            threadId: input.threadId,
            instanceId,
            cwd,
            title: str(input.options.title),
            prompt: fits && ahead === null ? whole : together(text, CLAUDE_CLOUD_REPEATS),
            permissionMode: cliPermissionMode(binding.permissionMode),
            model: binding.model ?? undefined,
            effort: binding.effort ?? undefined,
          })
          .pipe(
            Effect.tap(({ sessionId }) =>
              Effect.suspend(() => {
                binding = { ...binding, sessionId };
                handedOver = true;
                return save;
              }),
            ),
            Effect.result,
          ),
      );
      if (launched._tag === "Failure") {
        return yield* failLaunch(launched.failure, offered);
      }
      // Settings that come after the session has started don't reach what it already told Claude.
      if (stopRequested) return yield* haltDelivered(yield* standingSettings());
      const { sessionId, note } = launched.success;
      // The session's computer takes seconds to start, so the rules are there before the first tool.
      const standing = yield* standingSettings();
      if (standing.length > 0) {
        // Without the ask rules it would run commands unasked, so it stops instead.
        const stop = interruptEvent({ requestId: yield* uuid, uuid: yield* uuid });
        yield* post("launch", standing).pipe(
          Effect.catch((error) =>
            asksFirst()
              ? post("launch", [stop]).pipe(Effect.ignore, Effect.andThen(Effect.fail(error)))
              : Effect.void,
          ),
        );
      }
      if (note !== null) yield* warn(note);
      const leftOut = leftOutFilesNote(left);
      if (leftOut !== null) yield* warn(leftOut);
      if (!fits || ahead !== null) {
        // The launch's own turn would answer without the files, so it ends before it starts and the
        // whole message follows as one.
        binding = { ...binding, skipToResult: true };
        yield* save;
        const stop = interruptEvent({ requestId: yield* uuid, uuid: yield* uuid });
        yield* post("launch", [stop]);
        yield* surely(put(sessionId, offered, whole, ahead), () => turns.unseen(offered)).pipe(
          Effect.mapError(toRunnerError("offer")),
        );
      }
    });

    /** The CLI carries text alone, so the files of a message go ahead of it. */
    const put = Effect.fnUntraced(function* (
      sessionId: string,
      offered: string,
      text: string,
      ahead: Record<string, unknown> | null,
    ) {
      if (ahead !== null) yield* backend.postEvents({ sessionId, instanceId, events: [ahead] });
      turns.sent(offered, text);
      handedOver = true;
      yield* backend.sendPrompt({ sessionId, instanceId, prompt: text });
    });

    const configure = Effect.fnUntraced(function* () {
      if (binding.sessionId === null) return;
      const mode = remotePermissionMode(input.options.permissionMode);
      const model = input.options.model;
      const effort = str(input.options.effort) ?? null;
      const events: Array<Record<string, unknown>> = [];
      if (mode !== binding.permissionMode) {
        events.push(yield* permissionEvent(mode));
        events.push(askRulesEvent({ mode, requestId: yield* uuid, uuid: yield* uuid }));
      }
      if (model !== binding.model) {
        events.push(setModelEvent({ model, requestId: yield* uuid, uuid: yield* uuid }));
      }
      if (effort !== null && effort !== binding.effort) {
        events.push(applyEffortEvent({ effort, requestId: yield* uuid, uuid: yield* uuid }));
      }
      if (events.length === 0) return;
      yield* backend.postEvents({ sessionId: binding.sessionId, instanceId, events });
      binding = { ...binding, permissionMode: mode, model, effort: effort ?? binding.effort };
      yield* save;
    });

    const asksFirst = () =>
      binding.permissionMode === "default" || binding.permissionMode === "acceptEdits";

    /** What the session must know before each prompt: a paused one forgets. */
    const standingSettings = Effect.fnUntraced(function* () {
      const events: Array<Record<string, unknown>> = [];
      if (asksFirst()) {
        const mode = binding.permissionMode;
        events.push(askRulesEvent({ mode, requestId: yield* uuid, uuid: yield* uuid }));
      }
      const cwd = input.options.cwd;
      const { attribution } =
        cwd === undefined ? { attribution: null } : yield* backend.commitStyle({ cwd, instanceId });
      if (attribution !== null) {
        events.push(attributionEvent({ attribution, requestId: yield* uuid, uuid: yield* uuid }));
      }
      return events;
    });

    const permissionEvent = Effect.fnUntraced(function* (mode: string) {
      return {
        type: "control_request",
        request_id: `set-mode-${yield* uuid}`,
        request: { subtype: "set_permission_mode", mode },
        uuid: yield* uuid,
      };
    });

    /**
     * The session takes only what the CLI sends as the user's own words, and runs slash commands
     * only from there.
     */
    const send = Effect.fnUntraced(function* (message: SDKUserMessage, offered: string) {
      const sessionId = binding.sessionId!;
      const {
        text: words,
        files,
        left,
        ahead,
      } = yield* carry(message).pipe(Effect.mapError(toRunnerError("offer")));
      if (stopRequested) return;
      // A slash command goes alone, and a turn under way keeps the files it is working on.
      const alone = (turnActive && !binding.skipToResult) || words.startsWith("/");
      const shared = alone
        ? { forSession: null, forUser: null }
        : yield* backend.shareWorkspace({ threadId: input.threadId, sessionId, instanceId });
      if (shared.forUser !== null) yield* warn(shared.forUser);
      const leftOut = leftOutFilesNote(left);
      if (leftOut !== null) yield* warn(leftOut);
      const cwd = input.options.cwd;
      const { author } =
        alone || cwd === undefined || binding.author === undefined
          ? { author: null }
          : yield* backend.commitStyle({ cwd, instanceId });
      const signature = author === null ? null : `${author.name} <${author.email}>`;
      const introduces = author !== null && signature !== binding.author;
      const text = together(
        shared.forSession,
        words,
        files,
        introduces ? claudeCloudAuthorNote(author) : null,
      );
      let tried = false;
      yield* surely(
        Effect.gen(function* () {
          yield* backend.settleStop(sessionId);
          yield* configure();
          const standing = yield* standingSettings();
          if (standing.length > 0) {
            yield* backend.postEvents({ sessionId, instanceId, events: standing });
          }
          tried = true;
          yield* put(sessionId, offered, text, ahead);
        }),
        () => !tried || turns.unseen(offered),
      ).pipe(Effect.mapError(toRunnerError("offer")));
      if (introduces) binding = { ...binding, author: signature! };
    });

    const offering = yield* Semaphore.make(1);

    /** The thread's own copy of a message typed on claude.ai, which the session already has. */
    const takesTyped = (offered: string): boolean => {
      if (typedElsewhere === null || typedPromptOf(offered) !== typedElsewhere.uuid) return false;
      turns.posted(typedElsewhere.uuid, offered);
      typedElsewhere = null;
      return true;
    };

    const lookAgain = Effect.suspend(() => {
      settledReads = 0;
      return awake.open.pipe(Effect.asVoid);
    });
    claudeCloudReaders.add(nativeThreadId, lookAgain);

    const end = Effect.gen(function* () {
      if (closed) return;
      closed = true;
      claudeCloudReaders.remove(nativeThreadId, lookAgain);
      const { sessionId } = binding;
      if (owedStop !== "none" && sessionId !== null) {
        turns.stop();
        binding = { ...binding, skipToResult: true };
        yield* backend.stopLater({ sessionId, instanceId });
      }
      yield* save;
      yield* Scope.close(scope, Exit.void);
      yield* Queue.end(messages);
    });

    let stopping: Fiber.Fiber<void> | null = null;
    /** Keeps at a Stop until the session takes it, however long Claude can't be reached. */
    const halt = Effect.fnUntraced(function* (event: Record<string, unknown>) {
      forgetAuthor();
      yield* trying;
      troubleShownAt = Number.NEGATIVE_INFINITY;
      const failure = yield* postUntilTaken([event]);
      if (failure !== null && failure.refused !== true && binding.sessionId !== null) {
        yield* backend.stopLater({ sessionId: binding.sessionId, instanceId });
      }
      yield* reached;
      if (yield* isArchived) turnActive = false;
      // The adapter closes right after this. A turn the session has begun ends in a moment, and is
      // read to its end; one still waiting for its machine is skipped by the next reader.
      const deadline = (yield* Clock.currentTimeMillis) + STOP_WAIT_MS;
      while (turnActive && turnBegun && (yield* Clock.currentTimeMillis) < deadline) {
        yield* readOnce.pipe(Effect.ignore);
        if (turnActive) yield* Effect.sleep("500 millis");
      }
      if (turnActive) {
        turns.stop();
        binding = { ...binding, skipToResult: true };
      }
      const closes = owedStop === "close";
      owedStop = "none";
      // It closes the scope this runs in.
      if (closes) yield* end.pipe(Effect.forkDetach);
    });

    yield* poll.pipe(Effect.forkIn(scope));
    yield* watchReach.pipe(Effect.forkIn(scope));
    // Work the session did while nobody was reading, such as across a restart, arrives first.
    let adoptable =
      binding.sessionId !== null &&
      !binding.skipToResult &&
      (turnActive || turns.waiting().length > 0);
    if (binding.sessionId !== null) {
      yield* adoptable
        ? Effect.sleep(ADOPT_WAIT_MS).pipe(
            Effect.andThen(Effect.suspend(() => (adoptable ? wake(turnActive) : Effect.void))),
            Effect.forkIn(scope),
          )
        : wake(turnActive);
    }

    return {
      messages: Stream.fromQueue(messages),
      offer: Effect.fnUntraced(function* (message, onQueued) {
        const stopsBefore = stops;
        yield* offering.withPermit(
          Effect.gen(function* () {
            const offered = str(message.uuid) ?? (yield* uuid);
            // A message that comes in while the session starts goes to that session, once a Stop
            // pressed before it has reached the prompt it was for.
            const starting = launches.get(nativeThreadId);
            if (starting !== undefined) yield* Deferred.await(starting);
            if (stops !== stopsBefore) return onQueued?.();
            stopRequested = false;
            handedOver = false;
            if (binding.sessionId === null) {
              // The turn is on once the launch is: a Stop doesn't wait for the CLI.
              launches.set(nativeThreadId, yield* Deferred.make<void>());
              yield* launch(message, offered).pipe(
                Effect.catch((error) => Queue.fail(messages, error).pipe(Effect.asVoid)),
                Effect.andThen(
                  Effect.suspend(() =>
                    binding.sessionId === null || stopRequested || closed
                      ? Effect.void
                      : wake(true).pipe(Effect.andThen(save)),
                  ),
                ),
                Effect.ensuring(haltDelivered().pipe(Effect.andThen(settleLaunch))),
                Effect.forkIn(runnerScope, { startImmediately: true }),
              );
              adoptable = false;
              return onQueued?.();
            } else if (adoptable && splitPrompt(message).text.includes(CONTINUE_PROMPT)) {
              // The session never stopped, so the thread goes back to reading the same turn.
              turns.adopt(offered);
              if (binding.launchPrompt !== null) {
                binding = { ...binding, launchPrompt: { ...binding.launchPrompt, offered } };
              }
            } else {
              // Someone may have written on claude.ai since the last read.
              if (!turnActive && typedElsewhere === null) yield* readOnce.pipe(Effect.ignore);
              if (takesTyped(offered)) {
                adoptable = false;
                onQueued?.();
                yield* wake(true);
                return yield* save;
              }
              delivering = true;
              // Nothing reads the session yet, and the thread should say when it can't be reached.
              yield* awake.open;
              yield* send(message, offered).pipe(
                // One that was stopped may still arrive, and is known by its words then.
                Effect.onError(() =>
                  Effect.sync(() => {
                    if (!stopRequested) turns.withdrawn(offered);
                  }),
                ),
                Effect.ensuring(
                  Effect.sync(() => {
                    delivering = false;
                  }),
                ),
                Effect.ensuring(haltDelivered()),
              );
            }
            adoptable = false;
            onQueued?.();
            if (binding.sessionId === null || stopRequested) return;
            yield* wake(true);
            yield* save;
          }),
        );
      }),
      setModel: Effect.fnUntraced(function* (model) {
        if (binding.sessionId !== null) {
          yield* post("setModel", [
            setModelEvent({ model, requestId: yield* uuid, uuid: yield* uuid }),
          ]);
        }
        binding = { ...binding, model };
        yield* save;
      }),
      applyFlagSettings: Effect.fnUntraced(function* (settings) {
        const effort = str(settings.effortLevel);
        if (effort === undefined || effort === binding.effort) return;
        if (binding.sessionId !== null) {
          yield* post("applyFlagSettings", [
            applyEffortEvent({ effort, requestId: yield* uuid, uuid: yield* uuid }),
          ]);
        }
        binding = { ...binding, effort };
        yield* save;
      }),
      setPermissionMode: Effect.fnUntraced(function* (requested) {
        const mode = remotePermissionMode(requested);
        fullAccess = requested === "bypassPermissions";
        if (mode === binding.permissionMode) return;
        if (binding.sessionId !== null) {
          yield* post("setPermissionMode", [
            yield* permissionEvent(mode),
            askRulesEvent({ mode, requestId: yield* uuid, uuid: yield* uuid }),
          ]);
        }
        binding = { ...binding, permissionMode: mode };
        yield* save;
      }),
      renameSession: (title) =>
        Effect.suspend(() =>
          binding.sessionId === null
            ? Effect.void
            : backend
                .rename({ sessionId: binding.sessionId, instanceId, title })
                .pipe(Effect.mapError(toRunnerError("renameSession"))),
        ),
      stopTask: Effect.fnUntraced(function* (taskId) {
        yield* post("stopTask", [
          {
            type: "control_request",
            request_id: `stop-task-${yield* uuid}`,
            request: { subtype: "stop_task", task_id: taskId },
            uuid: yield* uuid,
          },
        ]);
        yield* awake.open;
      }),
      backgroundTasks: Effect.fnUntraced(function* (toolUseId) {
        yield* post("backgroundTasks", [
          {
            type: "control_request",
            request_id: `background-tasks-${yield* uuid}`,
            request: { subtype: "background_tasks", tool_use_id: toolUseId },
            uuid: yield* uuid,
          },
        ]);
        return true;
      }),
      askSideQuestion: Effect.fnUntraced(function* (question) {
        const requestId = `side-question-${yield* uuid}`;
        const reply = yield* Deferred.make<string | null>();
        sideQuestions.set(requestId, reply);
        return yield* post("askSideQuestion", [
          sideQuestionEvent({ question, requestId, uuid: yield* uuid }),
        ]).pipe(
          Effect.andThen(Deferred.await(reply)),
          Effect.ensuring(Effect.sync(() => sideQuestions.delete(requestId))),
        );
      }),
      sideAnswerTimeout: SIDE_ANSWER_TIMEOUT,
      mcpServerStatus: Effect.succeed([]),
      readMcpResource: () =>
        unsupported("readMcpResource", "A cloud session's MCP servers can't be read from here."),
      mcpAuthenticate: () =>
        unsupported("mcpAuthenticate", "Sign in to MCP servers for cloud sessions on claude.ai."),
      mcpSubmitOAuthCallbackUrl: () =>
        unsupported("mcpAuthenticate", "Sign in to MCP servers for cloud sessions on claude.ai."),
      reconnectMcpServer: () => Effect.void,
      callMcpTool: () =>
        unsupported("callMcpTool", "A cloud session's MCP tools can't be called from here."),
      listPermissionRules: Effect.succeed([]),
      interrupt: Effect.gen(function* () {
        if (typedElsewhere !== null) passed.add(typedElsewhere.uuid);
        typedElsewhere = null;
        stopRequested = true;
        stops += 1;
        // The launch goes on by itself and stops the session it makes before its prompt runs.
        if (launches.has(nativeThreadId)) return;
        if (binding.sessionId === null || !(turnActive || delivering)) return;
        mayDeferClose = true;
        if (owedStop === "none") {
          owedStop = "wait";
          const event = interruptEvent({ requestId: yield* uuid, uuid: yield* uuid });
          stopping = yield* halt(event).pipe(Effect.forkIn(scope));
        }
        // The adapter waits seconds, then leaves the turn open; the Stop goes on in the scope.
        if (stopping !== null) yield* Fiber.join(stopping);
      }),
      // Its servers run in the container, which closing this reader leaves alone.
      hasListeningServer: Effect.succeed(false),
      startedNothing: () => binding.sessionId === null,
      close: Effect.suspend(() => {
        if (owedStop !== "none" && mayDeferClose) {
          // The turn stays open until the session takes the Stop; a second close doesn't wait.
          mayDeferClose = false;
          owedStop = "close";
          return save;
        }
        return end;
      }),
    } satisfies ClaudeAgentSdkQuerySession;
  });

  return ClaudeAgentSdkQueryRunner.of({
    allocateSessionId: uuid,
    open,
    forkSession: () =>
      unsupported("forkSession", "Claude Cloud can't fork a session; Matter hands the chat over."),
    hasConversation: (nativeThreadId) =>
      Effect.suspend(() => {
        const starting = launches.get(nativeThreadId);
        return starting === undefined ? Effect.void : Deferred.await(starting);
      }).pipe(
        Effect.andThen(options.backend),
        Effect.mapError(toRunnerError("hasConversation")),
        Effect.flatMap((backend) => backend.readBinding(nativeThreadId)),
        // A launch that was cut off holds nothing yet, so its message has to be sent again.
        Effect.map((binding) => binding !== null && binding.sessionId !== null),
      ),
    subagentLaunchToolUseId: () => Effect.succeed(null),
    subagentModel: () => Effect.succeed(null),
    assertComplete: Effect.void,
  } satisfies ClaudeAgentSdkQueryRunnerShape);
});
