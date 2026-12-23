import {
  CLAUDE_CLOUD_PROMPT_MAX_LENGTH,
  ClaudeCloudAccountStatus,
  ClaudeCloudDelegationMode,
  ClaudeCloudOffloadAdvice,
  ClaudeCloudOffloadPolicy,
  ClaudeCloudPendingRequest,
  ClaudeCloudPermissionLevel,
  ClaudeCloudRespondDecision,
  OrchestratorMcpClientRequestId,
  OrchestratorMcpDelegateTaskResult,
  OrchestratorMcpFailure,
  OrchestratorMcpTitle,
  ProjectId,
  ProviderInstanceId,
  ThreadId,
  TrimmedNonEmptyString,
} from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import { McpSchema, Tool, Toolkit } from "effect/ai";

import * as ClaudeCloudService from "../../../cloud/ClaudeCloudService.ts";
import * as ClaudeCloudSessionsApi from "../../../cloud/ClaudeCloudSessionsApi.ts";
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
    ClaudeCloudSessionsApi.ClaudeCloudSessionsApi,
  ],
};

const Prompt = TrimmedNonEmptyString.check(Schema.isMaxLength(CLAUDE_CLOUD_PROMPT_MAX_LENGTH));
const SessionRef = TrimmedNonEmptyString.annotate({
  description: "A cse_… or session_… id, or its claude.ai/code link.",
});

const SessionSummary = Schema.Struct({
  sessionId: Schema.String,
  url: Schema.String,
  title: Schema.String,
  createdBy: Schema.String,
  createdAt: Schema.String,
  teleportedThreadId: Schema.NullOr(ThreadId),
  /** What the session waits on right now, when it was read. */
  openPrompt: Schema.optionalKey(Schema.NullOr(ClaudeCloudPendingRequest)),
});

const StatusTool = Tool.make("claude_cloud_status", {
  ...shared,
  description:
    "Whether heavy work should run on Claude Cloud right now (`advice.level` with reasons such as battery, heat or usage left), the user's offload policy and rules, Claude accounts, and tracked cloud sessions with any `openPrompt` they wait on. Defaults to this thread's checkout. `refresh` rechecks account logins.",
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
    sessions: Schema.Array(SessionSummary),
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

const SendTool = Tool.make("claude_cloud_send", {
  ...shared,
  description: "Send a follow-up message to a Claude Cloud session and return its reply.",
  parameters: Schema.Struct({ sessionId: SessionRef, prompt: Prompt }),
  success: Schema.Struct({ sessionId: Schema.String, reply: Schema.NullOr(Schema.String) }),
})
  .annotate(Tool.Readonly, false)
  .annotate(Tool.Destructive, false)
  .annotate(Tool.OpenWorld, true);

const TeleportTool = Tool.make("claude_cloud_teleport", {
  ...shared,
  description:
    "Pull a Claude Cloud session into a fresh local worktree on its branch and open it as a Matter thread. Returns the worktree path and thread link.",
  parameters: Schema.Struct({
    sessionId: SessionRef,
    projectId: Schema.optionalKey(ProjectId),
    prompt: Schema.optionalKey(Prompt),
  }),
  success: Schema.Struct({
    sessionId: Schema.String,
    worktreePath: Schema.String,
    branch: Schema.NullOr(Schema.String),
    threadId: Schema.NullOr(ThreadId),
    threadLink: Schema.NullOr(Schema.String),
  }),
})
  .annotate(Tool.Readonly, false)
  .annotate(Tool.Destructive, false)
  .annotate(Tool.OpenWorld, true);

const RespondTool = Tool.make("claude_cloud_respond", {
  ...shared,
  description:
    'Answer the open prompt of a Claude Cloud run this chat launched so it keeps going: allow, allow_always (narrow rules only) or deny (with `message`) a permission prompt or plan; answer a question with `answers` keyed by question text (several choices joined with ", "). Defaults to the prompt it waits on now. Ask the user before allowing anything destructive or outward-facing.',
  parameters: Schema.Struct({
    sessionId: SessionRef,
    requestId: Schema.optionalKey(TrimmedNonEmptyString.check(Schema.isMaxLength(200))),
    decision: Schema.optionalKey(ClaudeCloudRespondDecision),
    answers: Schema.optionalKey(
      Schema.Record(Schema.String, Schema.String.check(Schema.isMaxLength(2_000))),
    ),
    message: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(2_000))),
  }),
  success: Schema.Struct({
    sessionId: Schema.String,
    requestId: Schema.String,
    decision: ClaudeCloudRespondDecision,
  }),
})
  .annotate(Tool.Readonly, false)
  .annotate(Tool.Destructive, false)
  .annotate(Tool.OpenWorld, true);

const PermissionModeTool = Tool.make("claude_cloud_permission_mode", {
  ...shared,
  description:
    "Change the permissions of a Claude Cloud run this chat launched, as the user's mode menu does. Full access is the user's to grant.",
  parameters: Schema.Struct({ sessionId: SessionRef, permissionLevel: ClaudeCloudPermissionLevel }),
  success: Schema.Struct({ sessionId: Schema.String, permissionLevel: ClaudeCloudPermissionLevel }),
})
  .annotate(Tool.Readonly, false)
  .annotate(Tool.Destructive, false)
  .annotate(Tool.OpenWorld, true);

const StopTool = Tool.make("claude_cloud_stop", {
  ...shared,
  description:
    "Stop a Claude Cloud session's running turn, as the user's Stop does. Only sessions Matter launched or messaged; the session keeps its work and takes follow-ups.",
  parameters: Schema.Struct({ sessionId: SessionRef }),
  success: Schema.Struct({ sessionId: Schema.String, stopped: Schema.Boolean }),
})
  .annotate(Tool.Readonly, false)
  .annotate(Tool.Destructive, false)
  .annotate(Tool.OpenWorld, true);

const ArchiveTool = Tool.make("claude_cloud_archive", {
  ...shared,
  description:
    "Archive a finished Claude Cloud session (stops its VM; it stays readable), or bring one back with `unarchive`. Only sessions Matter launched or messaged.",
  parameters: Schema.Struct({
    sessionId: SessionRef,
    unarchive: Schema.optionalKey(Schema.Boolean),
  }),
  success: Schema.Struct({ sessionId: Schema.String, archived: Schema.Boolean }),
})
  .annotate(Tool.Readonly, false)
  .annotate(Tool.Destructive, false)
  .annotate(Tool.OpenWorld, true);

export const ClaudeCloudToolkit = Toolkit.make(
  StatusTool,
  LaunchTool,
  SendTool,
  TeleportTool,
  RespondTool,
  PermissionModeTool,
  StopTool,
  ArchiveTool,
);
