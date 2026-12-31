import * as NodeUtil from "node:util";
import { CommandId, MessageId, ThreadId, ProjectId } from "@t3tools/contracts/baseSchemas";
import { MATTER_ROOM_THREAD_PREFIX } from "@t3tools/contracts/matterBotRooms";
import type {
  MatterGlobalVoiceActionRequest as Request,
  MatterGlobalVoiceActionResult as Result,
  MatterGlobalVoiceReceipt,
} from "@t3tools/contracts/matterGlobalVoice";
import {
  isListedThreadLineage,
  matterBotFamilyBotId,
  type OrchestrationV2ThreadShell,
} from "@t3tools/contracts/orchestrationV2";
import * as Effect from "effect/Effect";
import * as Clock from "effect/Clock";
import * as Option from "effect/Option";
import type { ThreadManagementService } from "../../orchestration-v2/ThreadManagementService.ts";
import { dispatchRefusedForRequest } from "../../orchestration-v2/Orchestrator.ts";
import type { RemoteDelegation } from "../../peer/RemoteDelegation.ts";
import type { ProjectService } from "../../project/ProjectService.ts";
import { ownedThreadIds, requestWaitingIn } from "../requestWaiting.ts";
import { unsafeVoiceTask } from "./globalVoice.ts";

type Linked = RemoteDelegation["Service"]["requestsWaiting"];
type Launch = (input: {
  task: string;
  project: null;
  requestedDriver: string | null;
  activeThreadId: null;
  global: { projectId: ProjectId; actionId: string; deadlineMs: number };
}) => Effect.Effect<{
  ok: boolean;
  spoken: string;
  threadId?: string;
  messageId?: string;
  runId?: string;
}>;
/** The chat Voice Mode is open in, whose agent hears what is said there. */
export interface VoiceChatScope {
  readonly botId: string | null;
  readonly queue: boolean;
  readonly botName?: string;
  /** The words go in as the person's own message from this client, so a busy turn answers them. */
  readonly source?: "web" | "mobile";
}
/** Its own chat takes words as its composer would, archived or a delegated child included. */
const open = (t: OrchestrationV2ThreadShell, scope: VoiceChatScope) =>
  !t.id.startsWith(MATTER_ROOM_THREAD_PREFIX) &&
  matterBotFamilyBotId(t) === scope.botId &&
  !t.deletedAt &&
  !t.archivedAt;
const eligible = (t: OrchestrationV2ThreadShell) =>
  !t.id.startsWith(MATTER_ROOM_THREAD_PREFIX) &&
  matterBotFamilyBotId(t) === null &&
  !t.deletedAt &&
  !t.archivedAt &&
  !t.settledAt &&
  t.settledOverride !== "settled" &&
  !t.workflowRun &&
  !t.delegatedFrom &&
  isListedThreadLineage(t.lineage);
export function makeThreadAction(
  threads: ThreadManagementService["Service"],
  projects: ProjectService["Service"],
  environment: Effect.Effect<string>,
  launch: Launch,
  scoped?: VoiceChatScope,
) {
  const execute = Effect.fn("VoiceAssistantService.executeThreadAction")(function* (
    request: Request,
    linked: Linked,
  ) {
    const { sessionId, actionId, turnId, operation, deadlineMs, destination: d, phase } = request;
    const reply = (
      outcome: Result["outcome"],
      summary: string,
      receipt?: MatterGlobalVoiceReceipt,
    ): Result => ({
      type: "global-action-result",
      sessionId,
      actionId,
      turnId,
      operation,
      deadlineMs,
      outcome,
      summary,
      ...(receipt ? { receipt } : {}),
    });
    const environmentId = yield* environment;
    const failed = (reason: string) =>
      reply(
        "failed",
        reason,
        d && d.environmentId === environmentId ? { ...d, delivery: "failed" } : undefined,
      );
    const unknown = () =>
      reply(
        "unknown",
        "I couldn't verify delivery.",
        d ? { ...d, delivery: "unknown" } : undefined,
      );
    if (
      (request.environmentId && request.environmentId !== environmentId) ||
      (d && d.environmentId !== environmentId)
    )
      return failed("Wrong machine.");
    const text = request.text?.trim();
    const projectAvailable = Effect.fnUntraced(function* (id: ProjectId) {
      const project = yield* projects.getById(id);
      return Option.isSome(project) && !project.value.archivedAt && !project.value.deletedAt;
    });
    if (operation === "launch_thread") {
      if (
        !request.projectId ||
        request.environmentId !== environmentId ||
        d ||
        !text ||
        unsafeVoiceTask(text) ||
        phase !== "execute"
      )
        return failed("Name a project and a safe task.");
      const projectId = ProjectId.make(request.projectId);
      if (!(yield* projectAvailable(projectId))) return failed("Project unavailable.");
      const result = yield* launch({
        task: text,
        project: null,
        requestedDriver: request.provider ?? null,
        activeThreadId: null,
        global: { actionId, projectId, deadlineMs },
      });
      if (!result.ok) return failed(result.spoken);
      if (!result.threadId || !result.messageId) return unknown();
      return reply("ok", result.spoken, {
        environmentId,
        threadId: result.threadId,
        projectId,
        displayName: "New thread",
        delivery: "started",
        messageId: result.messageId,
        ...(result.runId ? { runId: result.runId } : {}),
      });
    }
    if (operation === "primary_bot_turn") return failed("Use the guarded bot message route.");
    if (operation === "list_threads" || (!d && phase === "resolve")) {
      const snapshot = yield* threads.getShellSnapshot({ unsettledOnly: true });
      const candidates = snapshot.threads
        .filter((t) => eligible(t))
        .filter((t) => !request.projectId || request.projectId === t.projectId)
        .map((t) => ({
          environmentId,
          threadId: t.id,
          projectId: t.projectId,
          displayName: t.title || "Untitled",
        }));
      return {
        ...reply(
          "ok",
          candidates
            .slice(0, 4)
            .map((c) => c.displayName)
            .join(", ") || "No active threads.",
        ),
        candidates,
      };
    }
    if (!d) return failed("Select a thread.");
    const threadId = ThreadId.make(d.threadId);
    const shell = yield* threads.getThreadShell(threadId);
    if (
      !shell ||
      !(scoped ? open(shell, scoped) : eligible(shell)) ||
      (!scoped && (shell.title || "Untitled") !== d.displayName) ||
      (d.projectId && shell.projectId !== d.projectId) ||
      (request.projectId && shell.projectId !== request.projectId) ||
      !(yield* projectAvailable(shell.projectId))
    )
      return failed("That thread changed or is unavailable.");
    if (phase === "resolve" || operation === "thread_status") {
      const label = scoped?.botName?.trim() || shell.title;
      return {
        ...reply(
          "ok",
          `${label} is ${shell.pendingRuntimeRequest ? "waiting for input" : shell.status}.`,
        ),
        candidates: [{ ...d, displayName: label, projectId: shell.projectId }],
      };
    }
    // In its own chat the words are an ordinary message: the agent's permissions guard what it
    // does, and the request check below keeps them from ever answering a card.
    if (!text || (!scoped && unsafeVoiceTask(text))) return failed("Please handle that in chat.");
    const waiting = "A request needs your attention in chat.";
    const offline = "I couldn't check requests on a linked machine.";
    const check = Effect.gen(function* () {
      const family = yield* Effect.flatten(threads.readShellSnapshot({ familyOf: threadId }));
      const owned = ownedThreadIds(threadId, family.threads);
      const requests = yield* threads.readPendingRequests([...owned]);
      if (requestWaitingIn(threadId, family.threads, { requests })) return { reason: waiting };
      const remote = yield* linked(owned, { fresh: true });
      if (remote.waiting || !remote.verified) return { reason: remote.waiting ? waiting : offline };
      return { clearedRemoteTaskIds: remote.clearedTaskIds };
    }).pipe(Effect.orElseSucceed(() => ({ reason: offline })));
    const before = yield* check;
    if ("reason" in before) return failed(before.reason);
    const commandId = CommandId.make("global-voice:" + actionId);
    const messageId = MessageId.make(commandId);
    const hold = before.clearedRemoteTaskIds.length > 0;
    if ((yield* Clock.currentTimeMillis) >= deadlineMs) return failed("Request expired.");
    return yield* Effect.uninterruptible(
      Effect.gen(function* () {
        const sent = yield* threads
          .sendToThread({
            threadId,
            projectId: shell.projectId,
            commandId,
            messageId,
            text,
            attachments: [],
            mode: scoped?.queue ? "queue" : "auto",
            createdBy: "user",
            creationSource: scoped?.source ?? "server",
            refuseWhileRequestPending: { ...before, ...(hold ? { hold: true as const } : {}) },
          })
          .pipe(Effect.result);
        if (sent._tag === "Failure") {
          const refusal = dispatchRefusedForRequest(sent.failure);
          return refusal ? failed(refusal.kind === "unverified" ? offline : waiting) : unknown();
        }
        const { run, message } = sent.success;
        if (message.id !== messageId || message.threadId !== threadId || message.text !== text)
          return unknown();
        let delivery = sent.success.delivery;
        if (hold) {
          const first = yield* check;
          const after = "reason" in first ? first : yield* check;
          const settle = (send: false | typeof before) =>
            threads.settleHeldMessage({ threadId, runId: run.id, commandId, send });
          if ("reason" in after || (yield* Clock.currentTimeMillis) >= deadlineMs) {
            const cancelled = yield* settle(false).pipe(Effect.option);
            return Option.isSome(cancelled) && cancelled.value === "cancelled"
              ? failed("reason" in after ? after.reason : "Request expired.")
              : unknown();
          }
          const settled = yield* settle(after).pipe(
            Effect.tapError(() => settle(false).pipe(Effect.ignore)),
            Effect.option,
          );
          if (Option.isNone(settled) || settled.value === "cancelled") return unknown();
          delivery = settled.value;
        }
        if (delivery === "restarted") return unknown();
        const displayName = scoped?.botName?.trim() || d.displayName;
        return reply("ok", delivery, {
          ...d,
          displayName,
          projectId: shell.projectId,
          delivery,
          messageId,
          runId: run.id,
        });
      }),
    );
  });
  const cache = new Map<string, { key: Request; result: Effect.Effect<Result>; expires: number }>();
  return Effect.fn("VoiceAssistantService.threadAction")(function* (
    request: Request,
    linked: Linked,
  ) {
    const { actionId, sessionId, turnId, operation, deadlineMs } = request;
    const reject = (summary: string): Result => ({
      type: "global-action-result",
      sessionId,
      turnId,
      actionId,
      operation,
      deadlineMs,
      outcome: "failed",
      summary,
    });
    const now = yield* Clock.currentTimeMillis;
    if (
      deadlineMs <= now ||
      deadlineMs > now + 60000 ||
      actionId.length > 128 ||
      (request.text?.length ?? 0) > 32000
    )
      return reject("Invalid or expired request.");
    const run = execute(request, linked).pipe(
      Effect.orElseSucceed(() => reject("The workspace is unavailable.")),
    );
    if (
      request.phase === "resolve" ||
      operation === "thread_status" ||
      operation === "list_threads"
    )
      return yield* run;
    const result = yield* Effect.cached(run);
    const existing = cache.get(actionId);
    if (existing)
      return NodeUtil.isDeepStrictEqual(existing.key, request)
        ? yield* existing.result
        : reject("Action ID conflict.");

    for (const [id, item] of cache) if (item.expires <= now) cache.delete(id);
    if (cache.size >= 512) return reject("Too many pending actions.");
    cache.set(actionId, { key: request, result, expires: deadlineMs });
    return yield* result;
  });
}
