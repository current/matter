import {
  claudeCloudInstanceId,
  isRuntimeModeAbove,
  OrchestratorMcpFailure,
  type ProjectId,
  parseClaudeCloudSessionRef,
} from "@t3tools/contracts";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";

import * as ClaudeCloudService from "../../../cloud/ClaudeCloudService.ts";
import * as ClaudeCloudSessionsApi from "../../../cloud/ClaudeCloudSessionsApi.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";
import * as McpToolAccess from "../../McpToolAccess.ts";
import * as OrchestratorMcpService from "../../OrchestratorMcpService.ts";
import { loadCaller, unavailable } from "../../threadAccess.ts";
import { ClaudeCloudToolkit } from "./tools.ts";

const toFailure = (error: ClaudeCloudService.ClaudeCloudError) =>
  new OrchestratorMcpFailure({
    code:
      error.code === "addon_disabled" ||
      error.code === "delegation_off" ||
      error.code === "approval_required" ||
      error.code === "usage_limit"
        ? "capability_denied"
        : error.code === "cli_failed" ||
            error.code === "launch_timeout" ||
            error.code === "teleport_failed"
          ? "provider_unavailable"
          : "invalid_request",
    message: error.message,
  });

// Matches the watcher's window: older sessions' chats have moved on.
const OPEN_PROMPT_WINDOW_MS = 3 * 24 * 60 * 60 * 1000;
const OPEN_PROMPT_READS_MAX = 5;

const DELEGATION_OFF =
  "The user turned off agent delegation to Claude Cloud in Settings → Bots and add-ons. Run the work locally.";

/** Refuses every tool but status while the add-on is off or agents may not delegate. */
const requireDelegation = Effect.gen(function* () {
  const cloud = yield* ClaudeCloudService.ClaudeCloudService;
  const status = yield* cloud.getStatus().pipe(Effect.mapError(toFailure));
  if (!status.enabled) {
    return yield* new OrchestratorMcpFailure({
      code: "capability_denied",
      message:
        "The claude-cloud add-on is disabled. The user can turn it on in Settings → Bots and add-ons.",
    });
  }
  if (status.settings.agentDelegationMode === "off") {
    return yield* new OrchestratorMcpFailure({
      code: "capability_denied",
      message: DELEGATION_OFF,
    });
  }
  return cloud;
});

/** The caller's project and checkout: a worktree thread launches from its own branch. */
const callerWorkspace = Effect.gen(function* () {
  const context = yield* loadCaller().pipe(Effect.mapError(() => unavailable()));
  const caller = context.caller;
  return caller === undefined
    ? { projectId: undefined, cwd: undefined, threadId: undefined, runtimeMode: undefined }
    : {
        projectId: caller.projectId,
        cwd: caller.worktreePath ?? undefined,
        threadId: caller.id,
        runtimeMode: caller.runtimeMode,
      };
});

/** Agents stop and archive only sessions Matter launched or messaged, never the user's others. */
const requireTrackedSession = Effect.fn("ClaudeCloudHandlers.requireTrackedSession")(function* (
  cloud: ClaudeCloudService.ClaudeCloudService["Service"],
  sessionRef: string,
) {
  const id = parseClaudeCloudSessionRef(sessionRef);
  const tracked =
    id === null
      ? undefined
      : (yield* cloud.listSessions().pipe(Effect.mapError(toFailure))).find(
          (session) => session.id === id,
        );
  if (tracked === undefined) {
    return yield* new OrchestratorMcpFailure({
      code: "invalid_request",
      message:
        "That cloud session isn't one Matter launched or messaged. Ask the user to handle it on claude.ai.",
    });
  }
  return tracked;
});

/**
 * Answers and mode changes reach only runs the calling chat launched and still owns, as a parent
 * answers only its own subagents. The user's routes are not limited this way.
 */
const requireOwnedSession = Effect.fn("ClaudeCloudHandlers.requireOwnedSession")(function* (
  cloud: ClaudeCloudService.ClaudeCloudService["Service"],
  sessionRef: string,
) {
  const tracked = yield* requireTrackedSession(cloud, sessionRef);
  const caller = yield* callerWorkspace;
  if (
    caller.threadId === undefined ||
    tracked.sourceThreadId !== caller.threadId ||
    tracked.teleportedThreadId !== null
  ) {
    return yield* new OrchestratorMcpFailure({
      code: "invalid_request",
      message:
        "Only the chat that launched this cloud run can answer it or change its mode. Ask the user to handle it on its page.",
    });
  }
  return tracked;
});

const requireProject = (projectId: ProjectId | undefined) =>
  projectId === undefined
    ? Effect.fail(
        new OrchestratorMcpFailure({
          code: "target_required",
          message: "Pass projectId: this MCP client is not running inside a Matter thread.",
        }),
      )
    : Effect.succeed(projectId);

export const layer = McpToolAccess.toLayer(ClaudeCloudToolkit, {
  claude_cloud_status: McpToolAccess.reads(({ projectId, refresh }) =>
    Effect.gen(function* () {
      const cloud = yield* ClaudeCloudService.ClaudeCloudService;
      const caller = yield* callerWorkspace.pipe(
        Effect.orElseSucceed(() => ({ projectId: undefined, cwd: undefined, threadId: undefined })),
      );
      const target = projectId ?? caller.projectId;
      const status = yield* cloud
        .getStatus({
          ...(refresh === undefined ? {} : { refresh }),
          ...(target === undefined ? {} : { projectId: target }),
          ...(target === caller.projectId && caller.cwd !== undefined ? { cwd: caller.cwd } : {}),
        })
        .pipe(Effect.mapError(toFailure));
      if (!status.enabled) {
        return yield* new OrchestratorMcpFailure({
          code: "capability_denied",
          message:
            "The claude-cloud add-on is disabled. The user can turn it on in Settings → Bots and add-ons.",
        });
      }
      const sessionsApi = yield* ClaudeCloudSessionsApi.ClaudeCloudSessionsApi;
      const now = yield* Clock.currentTimeMillis;
      // A read: the newest few recent sessions, from cached transcripts, never answering anything.
      const recent = status.sessions
        .filter(
          (session) =>
            session.teleportedThreadId === null &&
            now - Date.parse(session.lastMessageAt ?? session.createdAt) < OPEN_PROMPT_WINDOW_MS,
        )
        .slice(0, OPEN_PROMPT_READS_MAX);
      const prompts = new Map(
        yield* Effect.forEach(
          recent,
          (session) =>
            sessionsApi.openPrompt({ sessionId: session.id, instanceId: session.instanceId }).pipe(
              Effect.timeout("5 seconds"),
              Effect.map((prompt) => [[session.id, prompt] as const]),
              Effect.orElseSucceed(() => []),
            ),
          { concurrency: 4 },
        ).pipe(Effect.map((entries) => entries.flat())),
      );
      return {
        advice: status.advice ?? { level: "unavailable", reasons: [] },
        offloadPolicy: status.settings.offloadPolicy,
        agentDelegationMode: status.settings.agentDelegationMode,
        delegationRules: status.settings.delegationRules,
        accounts: status.accounts,
        sessions: status.sessions.map((session) => ({
          sessionId: session.id,
          url: session.url,
          title: session.title,
          createdBy: session.createdBy,
          createdAt: session.createdAt,
          teleportedThreadId: session.teleportedThreadId,
          ...(prompts.has(session.id) ? { openPrompt: prompts.get(session.id) ?? null } : {}),
        })),
      };
    }),
  ),
  claude_cloud_launch: McpToolAccess.actsAsCaller((params) =>
    Effect.gen(function* () {
      const cloud = yield* requireDelegation;
      const caller = yield* callerWorkspace;
      const sameProject = params.projectId === undefined || params.projectId === caller.projectId;
      const { instanceId, runtimeMode } = yield* cloud
        .prepareAgentLaunch({
          projectId: params.projectId ?? caller.projectId,
          ...(sameProject ? { cwd: caller.cwd } : {}),
          instanceId: params.instanceId,
          pushFirst: params.pushFirst,
          userApproved: params.userApproved,
          reason: params.reason,
        })
        .pipe(Effect.mapError(toFailure));
      const orchestrator = yield* OrchestratorMcpService.OrchestratorMcpService;
      const scope = yield* McpInvocationContext.McpInvocationContext;
      return yield* orchestrator.delegateTask(scope, {
        task: params.prompt,
        title: params.title,
        clientRequestId: params.clientRequestId,
        // The add-on's own level, unless the caller's thread is narrower.
        runtimeMode: isRuntimeModeAbove(runtimeMode, caller.runtimeMode) ? "inherit" : runtimeMode,
        target: {
          providerInstanceId: claudeCloudInstanceId(instanceId),
          ...(sameProject ? {} : { projectId: params.projectId }),
        },
      });
    }),
  ),
  claude_cloud_send: McpToolAccess.writes(({ sessionId, prompt }) =>
    Effect.gen(function* () {
      const cloud = yield* requireDelegation;
      return yield* cloud.sendFollowUp({ sessionId, prompt }).pipe(Effect.mapError(toFailure));
    }),
  ),
  claude_cloud_teleport: McpToolAccess.writes(({ sessionId, projectId, prompt }) =>
    Effect.gen(function* () {
      const cloud = yield* requireDelegation;
      const caller = yield* callerWorkspace;
      const project = yield* requireProject(projectId ?? caller.projectId);
      const result = yield* cloud
        .teleportToWorktree({
          sessionId,
          projectId: project,
          ...(prompt === undefined ? {} : { prompt }),
        })
        .pipe(Effect.mapError(toFailure));
      const scope = yield* McpInvocationContext.McpInvocationContext;
      return {
        ...result,
        threadLink:
          result.threadId === null
            ? null
            : McpInvocationContext.threadLinkFor(scope, result.threadId),
      };
    }),
  ),
  claude_cloud_respond: McpToolAccess.writes((params) =>
    Effect.gen(function* () {
      const cloud = yield* requireDelegation;
      const tracked = yield* requireOwnedSession(cloud, params.sessionId);
      const sessionsApi = yield* ClaudeCloudSessionsApi.ClaudeCloudSessionsApi;
      const requestId =
        params.requestId ??
        (yield* sessionsApi
          .openPrompt({ sessionId: tracked.id, instanceId: tracked.instanceId })
          .pipe(Effect.mapError(toFailure)))?.requestId;
      if (requestId === undefined) {
        return yield* new OrchestratorMcpFailure({
          code: "invalid_request",
          message: "That session isn't waiting on a prompt. Use claude_cloud_send to message it.",
        });
      }
      const decision = params.decision ?? "allow";
      const message =
        params.message ??
        (decision === "deny"
          ? "The agent in the Matter chat that launched this denied it."
          : undefined);
      yield* sessionsApi
        .respondToRequest(
          {
            sessionId: tracked.id,
            instanceId: tracked.instanceId,
            requestId,
            decision,
            ...(params.answers === undefined ? {} : { answers: params.answers }),
            ...(message === undefined ? {} : { message }),
          },
          { narrow: true },
        )
        .pipe(Effect.mapError(toFailure));
      return { sessionId: tracked.id, requestId, decision };
    }),
  ),
  claude_cloud_permission_mode: McpToolAccess.writes(({ sessionId, permissionLevel }) =>
    Effect.gen(function* () {
      const cloud = yield* requireDelegation;
      const tracked = yield* requireOwnedSession(cloud, sessionId);
      const sessionsApi = yield* ClaudeCloudSessionsApi.ClaudeCloudSessionsApi;
      // Never Full access: only the user's own routes set that.
      yield* sessionsApi
        .setPermissionMode({
          sessionId: tracked.id,
          instanceId: tracked.instanceId,
          permissionLevel,
        })
        .pipe(Effect.mapError(toFailure));
      return { sessionId: tracked.id, permissionLevel };
    }),
  ),
  claude_cloud_stop: McpToolAccess.writes(({ sessionId }) =>
    Effect.gen(function* () {
      const cloud = yield* requireDelegation;
      const tracked = yield* requireTrackedSession(cloud, sessionId);
      const sessionsApi = yield* ClaudeCloudSessionsApi.ClaudeCloudSessionsApi;
      yield* sessionsApi
        .interruptSession({ sessionId: tracked.id, instanceId: tracked.instanceId })
        .pipe(Effect.mapError(toFailure));
      return { sessionId: tracked.id, stopped: true };
    }),
  ),
  claude_cloud_archive: McpToolAccess.writes(({ sessionId, unarchive }) =>
    Effect.gen(function* () {
      const cloud = yield* requireDelegation;
      const tracked = yield* requireTrackedSession(cloud, sessionId);
      const sessionsApi = yield* ClaudeCloudSessionsApi.ClaudeCloudSessionsApi;
      const archived = unarchive !== true;
      yield* sessionsApi
        .setArchived({ sessionId: tracked.id, instanceId: tracked.instanceId, archived })
        .pipe(Effect.mapError(toFailure));
      return { sessionId: tracked.id, archived };
    }),
  ),
});

/**
 * Lists the tools only while the add-on is on and agents may delegate, so an unused add-on costs
 * agents no context. Calls still reach the handlers, which explain why they refuse.
 */
export const toolListCheck =
  (cloud: Pick<ClaudeCloudService.ClaudeCloudService["Service"], "agentToolsListed">) =>
  ({ method }: { readonly method: string }) =>
    method === "tools/list" ? cloud.agentToolsListed : Effect.succeed(true);
