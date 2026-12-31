import { ProjectId, TrimmedNonEmptyString } from "@t3tools/contracts/baseSchemas";
import {
  CLAUDE_CLOUD_PROMPT_MAX_LENGTH,
  ClaudeCloudAccountStatus,
  ClaudeCloudDelegationMode,
  ClaudeCloudOffloadAdvice,
  ClaudeCloudOffloadPolicy,
} from "@t3tools/contracts/matterClaudeCloud";
import {
  OrchestratorMcpClientRequestId,
  OrchestratorMcpDelegateTaskResult,
  OrchestratorMcpFailure,
  OrchestratorMcpTitle,
} from "@t3tools/contracts/orchestratorMcp";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import * as Schema from "effect/Schema";
import * as McpSchema from "effect/ai/McpSchema";
import * as Tool from "effect/ai/Tool";
import * as Toolkit from "effect/ai/Toolkit";

import * as ClaudeCloudService from "../../../cloud/ClaudeCloudService.ts";
import * as ThreadManagementService from "../../../orchestration-v2/ThreadManagementService.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";
import * as OrchestratorMcpService from "../../OrchestratorMcpService.ts";

// Matter fork: listed only while the claude-cloud add-on is on and delegation is not off.

const shared = {
  failure: OrchestratorMcpFailure,
  failureMode: "return" as const,
  dependencies: [
    McpInvocationContext.McpInvocationContext,
    ThreadManagementService.ThreadManagementService,
    ClaudeCloudService.ClaudeCloudService,
  ],
};

const Prompt = TrimmedNonEmptyString.check(Schema.isMaxLength(CLAUDE_CLOUD_PROMPT_MAX_LENGTH));
const StatusTool = Tool.make("claude_cloud_status", {
  ...shared,
  description:
    "Whether heavy work should run on Claude Cloud right now (`advice.level` with reasons such as battery, heat or usage left), the user's offload policy and rules, and Claude accounts. Defaults to this thread's checkout. `refresh` rechecks account logins.",
  parameters: Schema.Struct({
    projectId: Schema.optionalKey(ProjectId),
    refresh: Schema.optionalKey(Schema.Boolean),
  }),
  success: Schema.Struct({
    advice: ClaudeCloudOffloadAdvice,
    offloadPolicy: ClaudeCloudOffloadPolicy,
    agentDelegationMode: ClaudeCloudDelegationMode,
    delegationRules: Schema.String,
    accounts: Schema.Array(ClaudeCloudAccountStatus),
  }),
})
  .annotate(Tool.Readonly, true)
  .annotate(Tool.Destructive, false);

const LaunchTool = Tool.make("claude_cloud_launch", {
  ...shared,
  description:
    "Start a subagent on Claude Cloud: `delegate_task` to the user's claude.ai plan, on a cloud clone of this thread's branch, while this machine stays free. It wakes this thread when it finishes; don't poll. Work with it as with any `delegate_task` child. Uncommitted changes never reach it, and unpushed commits only with `pushFirst`. Follow the user's delegation rules and say why in `reason`.",
  dependencies: [...shared.dependencies, OrchestratorMcpService.OrchestratorMcpService],
  parameters: Schema.Struct({
    prompt: Prompt,
    title: Schema.optionalKey(OrchestratorMcpTitle),
    projectId: Schema.optionalKey(ProjectId),
    instanceId: Schema.optionalKey(ProviderInstanceId),
    pushFirst: Schema.optionalKey(Schema.Boolean),
    userApproved: Schema.optionalKey(
      Schema.Boolean.annotate({ description: "Ask-first mode: true only after the user agreed." }),
    ),
    reason: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(500))),
    clientRequestId: Schema.optionalKey(OrchestratorMcpClientRequestId),
  }),
  success: OrchestratorMcpDelegateTaskResult,
})
  .annotate(Tool.Readonly, false)
  .annotate(Tool.Destructive, false)
  .annotate(Tool.OpenWorld, true)
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenFromOutsideClients);

export const ClaudeCloudToolkit = Toolkit.make(StatusTool, LaunchTool);
