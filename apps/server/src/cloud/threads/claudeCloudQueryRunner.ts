import type { PermissionResult, SDKMessage, SDKUserMessage } from "@anthropic-ai/claude-agent-sdk";
import type { ProviderInstanceId } from "@t3tools/contracts";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Cause from "effect/Cause";
import * as Clock from "effect/Clock";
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
import type { ClaudeCloudError } from "../ClaudeCloudService.ts";
import {
  applyEffortEvent,
  askRulesEvent,
  controlResponseEvent,
  interruptEvent,
  isAutoAllowable,
  isReadOnlyBashCommand,
  openToolRequests,
  setModelEvent,
} from "../claudeCloudControl.ts";
import {
  advanceCursor,
  claudeCloudSdkMessage,
  eventMark,
  eventUuid,
  isLaunchPrompt,
  sessionEnded,
  splitPrompt,
  typedPromptText,
  type EventMark,
} from "./claudeCloudEvents.ts";
import {
  claudeCloudReaders,
  type ClaudeCloudEvent,
  type ClaudeCloudThreadBackend,
  type ClaudeCloudThreadBinding,
} from "./claudeCloudThreadBackend.ts";
import { makeClaudeCloudTurns, makeOpenToolCalls } from "./claudeCloudTurns.ts";

/** Reads slow down while a turn is quiet, and stop once it is settled. */
const LIVE_POLL_MS = 1_500;
const QUIET_POLL_MS = 5_000;
const QUIET_AFTER_MS = 60_000;
/** The API reads idle between a run's turns, so a finished turn is read again before stopping. */
const SETTLED_READS = 3;
const READ_RETRIES = 20;
const STOP_WAIT_MS = 8_000;
/** A steer the session never read goes back to the thread, which sends it as the next turn. */
const UNREAD_PROMPT_MS = 120_000;
/** How long a turn left open waits for the thread to take it up again before it is read anyway. */
const ADOPT_WAIT_MS = 10_000;
/** How long reading stops at a message typed elsewhere while the thread takes it in. */
const TAKE_PROMPT_MS = 30_000;

/** Linux takes at most 128 KB in one argument, and a character can be four bytes. */
const MAX_CLI_PROMPT_CHARS = 30_000;

/** The CLI and the sessions API name Supervised differently. */
const cliPermissionMode = (mode: string): string => (mode === "default" ? "manual" : mode);
/** A cloud launch can't start in bypass: Auto runs, and Matter answers what stays in the sandbox. */
const remotePermissionMode = (mode: string): string =>
  mode === "bypassPermissions" || mode === "dontAsk" ? "auto" : mode;

const EDIT_TOOLS: ReadonlySet<string> = new Set(["Edit", "MultiEdit", "Write", "NotebookEdit"]);
/** Allowing one way to edit files for the session allows the others, as Claude Code does. */
const grantOf = (toolName: string): string => (EDIT_TOOLS.has(toolName) ? "Edit" : toolName);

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
  const uuid = random
    .uuidV4()
    .pipe(
      Effect.mapError((cause) => new ClaudeAgentSdkQueryRunnerError({ method: "uuid", cause })),
    );

  const open = Effect.fn("ClaudeCloudQueryRunner.open")(function* (
    input: ClaudeAgentSdkQueryOpenInput,
  ) {
    const backend = yield* options.backend.pipe(Effect.mapError(toRunnerError("open")));
    const instanceId = options.accountInstanceId;
    const nativeThreadId = input.options.resume ?? input.options.sessionId!;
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
    let marks: ReadonlyArray<EventMark> = [];
    let turnActive = binding.turn?.active ?? false;
    let settledReads = 0;
    let lastEventAt = 0;
    let closed = false;
    let ownBranch: string | null = null;
    let firstRead = true;
    let delivering = false;
    /** A stopped turn whose end never came is over once the session starts on a later prompt. */
    let promptSinceStop = false;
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

    const isArchived = Effect.suspend(() =>
      binding.sessionId === null
        ? Effect.succeed(false)
        : backend
            .isArchived({ sessionId: binding.sessionId, instanceId })
            .pipe(Effect.orElseSucceed(() => false)),
    );

    const answer = Effect.fnUntraced(function* (requestId: string, result: PermissionResult) {
      yield* post("respond", [
        controlResponseEvent({
          requestId,
          result: result as unknown as Record<string, unknown>,
          uuid: yield* uuid,
        }),
      ]);
    });

    const answerRequest = Effect.fnUntraced(function* (
      requestId: string,
      request: Record<string, unknown>,
    ) {
      const toolName = str(request.tool_name) ?? "a tool";
      const toolInput = isRecord(request.input) ? request.input : {};
      const toolUseID = str(request.tool_use_id) ?? requestId;
      const asks = binding.permissionMode === "default" || binding.permissionMode === "acceptEdits";
      if (
        granted.has(grantOf(toolName)) ||
        (asks && toolName === "Bash" && isReadOnlyBashCommand(str(toolInput.command) ?? ">"))
      ) {
        return yield* answer(requestId, { behavior: "allow", updatedInput: toolInput, toolUseID });
      }
      const mayAnswer =
        fullAccess || (!asks && binding.asksUser !== true && (yield* backend.answersPrompts));
      if (mayAnswer && toolName === "Bash" && ownBranch === null && binding.sessionId !== null) {
        ownBranch = yield* backend
          .ownBranch({ sessionId: binding.sessionId, instanceId })
          .pipe(Effect.orElseSucceed(() => null));
      }
      if (mayAnswer && isAutoAllowable(request, ownBranch)) {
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

    const track = (event: ClaudeCloudEvent) => {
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
          skipToResult || isLaunch || passed.has(id) || turns.knows(event)
            ? null
            : typedPromptText(event);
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
        if (skipToResult && promptSinceStop && event.subtype === "init") skipToResult = false;
        if (skipToResult) {
          skipToResult = event.type !== "result" && !ended;
          if (turns.knows(event)) {
            promptSinceStop = true;
            turns.read(event, null);
          }
          continue;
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
              uuid: yield* uuid.pipe(Effect.orDie),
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
                uuid: yield* uuid.pipe(Effect.orDie),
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
        const message = turns.read(
          event,
          claudeCloudSdkMessage(event, {
            nativeThreadId,
            cwd: input.options.cwd,
            launchPrompt,
          }),
          launchPrompt?.remote === id,
        );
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
        yield* backend.syncWorkspace({ threadId: input.threadId, sessionId, instanceId });
      }
      yield* Queue.offerAll(messages, deliver);
      yield* followRequests(consumed);
      if (consumed.length > 0) yield* save;
      if (typedElsewhere !== null) {
        yield* backend.takePrompt({ threadId: input.threadId, ...typedElsewhere });
      }
      return consumed.length;
    });

    const readOnce = reading.withPermit(Effect.suspend(read));

    const poll = Effect.gen(function* () {
      let failures = 0;
      while (true) {
        yield* awake.await;
        const outcome = yield* readOnce.pipe(Effect.result);
        const now = yield* Clock.currentTimeMillis;
        if (outcome._tag === "Failure") {
          failures += 1;
          const { code } = outcome.failure;
          if (
            code === "account_not_ready" ||
            code === "addon_disabled" ||
            failures > READ_RETRIES
          ) {
            yield* save;
            yield* Queue.fail(messages, toRunnerError("read")(outcome.failure));
            return;
          }
          yield* Effect.sleep(Math.min(30_000, LIVE_POLL_MS * 2 ** Math.min(failures, 5)));
          continue;
        }
        failures = 0;
        if (outcome.success > 0) {
          lastEventAt = now;
          settledReads = 0;
        }
        if (turnActive || runningTasks.size > 0 || outcome.success > 0 || typedElsewhere !== null) {
          yield* Effect.sleep(now - lastEventAt > QUIET_AFTER_MS ? QUIET_POLL_MS : LIVE_POLL_MS);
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

    const launch = Effect.fnUntraced(function* (message: SDKUserMessage, offered: string) {
      const prompt = splitPrompt(message);
      const cwd = input.options.cwd;
      if (cwd === undefined) {
        return yield* unsupported("launch", "Claude Cloud needs a project with a GitHub remote.");
      }
      binding = { ...binding, launchPrompt: { offered, remote: null } };
      yield* save;
      const launched = yield* backend
        .launch({
          threadId: input.threadId,
          instanceId,
          cwd,
          title: str(input.options.title),
          prompt:
            prompt.attachments.length === 0
              ? prompt.text
              : `${prompt.text}\n\n(The attached files follow in the next message; wait for them.)`.trim(),
          permissionMode: cliPermissionMode(binding.permissionMode),
          model: binding.model ?? undefined,
          effort: binding.effort ?? undefined,
        })
        .pipe(Effect.result);
      if (launched._tag === "Failure") return yield* failLaunch(launched.failure, offered);
      const { sessionId, note } = launched.success;
      binding = { ...binding, sessionId };
      yield* save;
      // The session's computer takes seconds to start, so the rules are there before the first tool.
      const rules = yield* askRules();
      if (rules.length > 0) {
        // Without them it would run commands unasked, so it stops instead.
        const stop = interruptEvent({ requestId: yield* uuid, uuid: yield* uuid });
        yield* post("launch", rules).pipe(
          Effect.tapError(() => post("launch", [stop]).pipe(Effect.ignore)),
        );
      }
      if (note !== null) yield* warn(note);
      if (prompt.attachments.length > 0) {
        const id = yield* uuid;
        turns.posted(id, offered);
        yield* post("offer", [
          {
            type: "user",
            uuid: id,
            session_id: "",
            parent_tool_use_id: null,
            priority: "next",
            message: { role: "user", content: prompt.attachments },
          },
        ]);
      }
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
      yield* post("configure", events);
      if (mode !== binding.permissionMode) binding = { ...binding, asksUser: false };
      binding = { ...binding, permissionMode: mode, model, effort: effort ?? binding.effort };
      yield* save;
    });

    /** Empty for the modes that ask nothing. Repeated with each prompt: a paused session forgets. */
    const askRules = Effect.fnUntraced(function* () {
      const mode = binding.permissionMode;
      return mode === "default" || mode === "acceptEdits"
        ? [askRulesEvent({ mode, requestId: yield* uuid, uuid: yield* uuid })]
        : [];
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
     * only from there. The CLI carries text alone, so a message with files is posted instead.
     */
    const send = Effect.fnUntraced(function* (message: SDKUserMessage, offered: string) {
      const sessionId = yield* sessionOf("offer");
      const { text: words, attachments } = splitPrompt(message);
      // A slash command goes alone, and a turn under way keeps the files it is working on.
      const shared =
        turnActive || words.startsWith("/")
          ? { forSession: null, forUser: null }
          : yield* backend.shareWorkspace({ threadId: input.threadId, sessionId, instanceId });
      if (shared.forUser !== null) yield* warn(shared.forUser);
      const text = shared.forSession === null ? words : `${shared.forSession}\n\n${words}`;
      if (attachments.length === 0 && text.length <= MAX_CLI_PROMPT_CHARS) {
        turns.sent(offered, text);
        return yield* backend
          .sendPrompt({ sessionId, instanceId, prompt: text })
          .pipe(Effect.mapError(toRunnerError("offer")));
      }
      turns.posted(offered);
      yield* post("offer", [
        {
          ...(message as unknown as Record<string, unknown>),
          message: { role: "user", content: [...attachments, { type: "text", text }] },
          uuid: offered,
          session_id: "",
        },
      ]);
    });

    const offering = yield* Semaphore.make(1);

    /** The thread's own copy of a message typed on claude.ai, which the session already has. */
    const takesTyped = (message: SDKUserMessage, offered: string): boolean => {
      if (typedElsewhere === null || !splitPrompt(message).text.includes(typedElsewhere.text)) {
        return false;
      }
      turns.posted(typedElsewhere.uuid, offered);
      typedElsewhere = null;
      return true;
    };

    const lookAgain = Effect.suspend(() => {
      settledReads = 0;
      return awake.open.pipe(Effect.asVoid);
    });
    claudeCloudReaders.add(nativeThreadId, lookAgain);

    yield* poll.pipe(Effect.forkIn(scope));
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
      offer: (message, onQueued) =>
        offering.withPermit(
          Effect.gen(function* () {
            const offered = str(message.uuid) ?? (yield* uuid);
            if (binding.sessionId === null) {
              yield* launch(message, offered);
            } else if (adoptable && splitPrompt(message).text.includes(CONTINUE_PROMPT)) {
              // The session never stopped, so the thread goes back to reading the same turn.
              turns.adopt(offered);
              if (binding.launchPrompt !== null) {
                binding = { ...binding, launchPrompt: { ...binding.launchPrompt, offered } };
              }
            } else {
              // Someone may have written on claude.ai since the last read.
              if (!turnActive && typedElsewhere === null) yield* readOnce.pipe(Effect.ignore);
              if (takesTyped(message, offered)) {
                adoptable = false;
                onQueued?.();
                yield* wake(true);
                return yield* save;
              }
              const sessionId = binding.sessionId;
              delivering = true;
              const deliver = Effect.gen(function* () {
                yield* configure();
                const rules = yield* askRules();
                if (rules.length > 0) yield* post("offer", rules);
                yield* send(message, offered).pipe(
                  Effect.onError(() => Effect.sync(() => turns.withdrawn(offered))),
                );
              });
              yield* deliver.pipe(
                Effect.catch((error) =>
                  isArchived.pipe(
                    Effect.flatMap((archived) =>
                      archived
                        ? backend
                            .unarchive(sessionId)
                            .pipe(Effect.mapError(toRunnerError("offer")), Effect.andThen(deliver))
                        : Effect.fail(error),
                    ),
                  ),
                ),
                Effect.ensuring(
                  Effect.sync(() => {
                    delivering = false;
                  }),
                ),
              );
            }
            adoptable = false;
            onQueued?.();
            if (binding.sessionId === null) return;
            yield* wake(true);
            yield* save;
          }),
        ),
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
        binding = { ...binding, permissionMode: mode, asksUser: false };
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
      askSideQuestion: () => Effect.succeed(null),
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
        if (binding.sessionId === null || !turnActive) return;
        const event = interruptEvent({ requestId: yield* uuid, uuid: yield* uuid });
        yield* post("interrupt", [event]).pipe(
          Effect.catch((error) =>
            isArchived.pipe(
              Effect.flatMap((archived) => {
                if (!archived) return Effect.fail(error);
                turnActive = false;
                return Effect.void;
              }),
            ),
          ),
        );
        // The adapter closes right after this; reading the interrupted turn's end here keeps it
        // from ending the next turn.
        const deadline = (yield* Clock.currentTimeMillis) + STOP_WAIT_MS;
        while (turnActive && (yield* Clock.currentTimeMillis) < deadline) {
          yield* readOnce.pipe(Effect.ignore);
          if (turnActive) yield* Effect.sleep("500 millis");
        }
        if (turnActive) binding = { ...binding, skipToResult: true };
      }),
      // Its servers run in the container, which closing this reader leaves alone.
      hasListeningServer: Effect.succeed(false),
      close: Effect.suspend(() => {
        if (closed) return Effect.void;
        closed = true;
        claudeCloudReaders.remove(nativeThreadId, lookAgain);
        return save.pipe(
          Effect.andThen(Scope.close(scope, Exit.void)),
          Effect.andThen(Queue.end(messages)),
          Effect.asVoid,
        );
      }),
    } satisfies ClaudeAgentSdkQuerySession;
  });

  return ClaudeAgentSdkQueryRunner.of({
    allocateSessionId: uuid,
    open,
    forkSession: () =>
      unsupported("forkSession", "Claude Cloud can't fork a session; Matter hands the chat over."),
    hasConversation: (nativeThreadId) =>
      options.backend.pipe(
        Effect.mapError(toRunnerError("hasConversation")),
        Effect.flatMap((backend) => backend.readBinding(nativeThreadId)),
        Effect.map((binding) => binding !== null),
      ),
    subagentLaunchToolUseId: () => Effect.succeed(null),
    subagentModel: () => Effect.succeed(null),
    assertComplete: Effect.void,
  } satisfies ClaudeAgentSdkQueryRunnerShape);
});
