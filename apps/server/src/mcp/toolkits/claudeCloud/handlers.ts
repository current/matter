import { claudeCloudInstanceId } from "@t3tools/contracts/matterClaudeCloudInstances";
import { OrchestratorMcpFailure } from "@t3tools/contracts/orchestratorMcp";
import { isRuntimeModeAbove } from "@t3tools/contracts/providerPolicy";
import * as Effect from "effect/Effect";

import * as ClaudeCloudService from "../../../cloud/ClaudeCloudService.ts";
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
        : error.code === "cli_failed" || error.code === "launch_timeout"
          ? "provider_unavailable"
          : "invalid_request",
    message: error.message,
  });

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
      return {
        advice: status.advice ?? { level: "unavailable", reasons: [] },
        offloadPolicy: status.settings.offloadPolicy,
        agentDelegationMode: status.settings.agentDelegationMode,
        delegationRules: status.settings.delegationRules,
        accounts: status.accounts,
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
});

/**
 * Lists the tools only while the add-on is on and agents may delegate, so an unused add-on costs
 * agents no context. Calls still reach the handlers, which explain why they refuse.
 */
export const toolListCheck =
  (cloud: Pick<ClaudeCloudService.ClaudeCloudService["Service"], "agentToolsListed">) =>
  ({ method }: { readonly method: string }) =>
    method === "tools/list" ? cloud.agentToolsListed : Effect.succeed(true);
