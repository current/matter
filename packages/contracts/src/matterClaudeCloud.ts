import * as Schema from "effect/Schema";

import { NonNegativeInt, ProjectId, ThreadId, TrimmedNonEmptyString } from "./baseSchemas.ts";
import type { AddonConfig } from "./matterAddons.ts";
import { OrchestrationV2TurnItem } from "./orchestrationV2.ts";
import { ProviderInstanceId } from "./providerInstance.ts";

/**
 * Matter's Claude Cloud add-on: start Anthropic-managed cloud sessions with the user's own
 * claude.ai subscription, message them, and teleport them into local worktree threads.
 * Settings live in the add-on's non-secret config; tracked sessions in `claude-cloud-sessions.json`.
 */

export const CLAUDE_CLOUD_ADDON_ID = "claude-cloud";

/** How agents may use the add-on: never, after asking the user, or on their own. */
export const ClaudeCloudDelegationMode = Schema.Literals(["off", "ask", "auto"]);
export type ClaudeCloudDelegationMode = typeof ClaudeCloudDelegationMode.Type;

const CLAUDE_CLOUD_DEFAULT_DELEGATION_MODE: ClaudeCloudDelegationMode = "auto";

/**
 * When agents should move heavy work to a cloud VM. `ask` and `balanced` weigh the same; `ask`
 * also needs the user's consent. "Under pressure" is battery, Low Power Mode or thermal load.
 */
export const ClaudeCloudOffloadPolicy = Schema.Literals([
  "off",
  "ask",
  "balanced",
  "battery_saver",
  "cloud_first",
]);
export type ClaudeCloudOffloadPolicy = typeof ClaudeCloudOffloadPolicy.Type;

export function claudeCloudDelegationModeForPolicy(
  policy: ClaudeCloudOffloadPolicy,
): ClaudeCloudDelegationMode {
  return policy === "off" ? "off" : policy === "ask" ? "ask" : "auto";
}

/** Config written before offload policies keeps its meaning: `auto` becomes Balanced. */
export function claudeCloudPolicyForDelegationMode(
  mode: ClaudeCloudDelegationMode,
): ClaudeCloudOffloadPolicy {
  return mode === "auto" ? "balanced" : mode;
}
/**
 * How much a cloud session may do without asking, in upstream's runtime-mode words. Full access
 * is not a level older clients could decode: the CLI strips `bypassPermissions` from every cloud
 * launch, so it travels as `fullAccess` beside Auto, and Matter then allows the session's in-sandbox
 * permission prompts whatever `promptAnswering` says.
 */
export const ClaudeCloudPermissionLevel = Schema.Literals([
  "approval-required",
  "auto-accept-edits",
  "auto",
]);
export type ClaudeCloudPermissionLevel = typeof ClaudeCloudPermissionLevel.Type;

export const CLAUDE_CLOUD_DEFAULT_PERMISSION_LEVEL: ClaudeCloudPermissionLevel = "auto";

/** The CLI's `--permission-mode` for each level; it reaches the session only at launch. */
export const CLAUDE_CLOUD_CLI_PERMISSION_MODE: Readonly<
  Record<ClaudeCloudPermissionLevel, string>
> = {
  "approval-required": "manual",
  "auto-accept-edits": "acceptEdits",
  auto: "auto",
};

/**
 * How Matter answers a tracked session's permission prompts: allow in-sandbox work itself (file
 * edits, reads, local commands), or leave every prompt to the chat's agent and the user. Questions,
 * plans, MCP tools and outward-facing or irreversible commands always wait.
 */
export const ClaudeCloudPromptAnswering = Schema.Literals(["allow", "ask"]);
export type ClaudeCloudPromptAnswering = typeof ClaudeCloudPromptAnswering.Type;

const CLAUDE_CLOUD_DEFAULT_PROMPT_ANSWERING: ClaudeCloudPromptAnswering = "allow";

/** A cloud session's permission mode as the session reports it (claude.ai can set any of them). */
export const ClaudeCloudPermissionMode = Schema.Literals([
  "default",
  "acceptEdits",
  "auto",
  "plan",
  "dontAsk",
  "bypassPermissions",
]);
export type ClaudeCloudPermissionMode = typeof ClaudeCloudPermissionMode.Type;

const PERMISSION_MODES: ReadonlyArray<string> = ClaudeCloudPermissionMode.literals;

/** Reads a reported mode; the CLI calls `default` `manual` in places. */
export function parseClaudeCloudPermissionMode(value: unknown): ClaudeCloudPermissionMode | null {
  if (typeof value !== "string") return null;
  const mode = value === "manual" ? "default" : value;
  return PERMISSION_MODES.includes(mode) ? (mode as ClaudeCloudPermissionMode) : null;
}

export const CLAUDE_CLOUD_DELEGATION_RULES_MAX_LENGTH = 2_000;
export const CLAUDE_CLOUD_PROMPT_MAX_LENGTH = 20_000;

/** Keys stay clear of `ADDON_SECRET_CONFIG_KEY_PATTERN`; nothing here is a credential. */
export const ClaudeCloudAddonSettings = Schema.Struct({
  /** Claude instance whose claude.ai login runs cloud sessions; null picks the first ready one. */
  defaultInstanceId: Schema.NullOr(ProviderInstanceId),
  offloadPolicy: ClaudeCloudOffloadPolicy,
  /** Derived from `offloadPolicy`; kept so older clients and stored config still read. */
  agentDelegationMode: ClaudeCloudDelegationMode,
  /** Free-form rules from the user that agents follow before offloading. */
  delegationRules: Schema.String.check(
    Schema.isMaxLength(CLAUDE_CLOUD_DELEGATION_RULES_MAX_LENGTH),
  ),
  /** Push unpushed commits before launching, since the cloud VM clones from GitHub. */
  autoPushBeforeLaunch: Schema.Boolean,
  /** What sessions launched without a choice may do, agents' launches included. */
  permissionLevel: ClaudeCloudPermissionLevel,
  /** With `permissionLevel` Auto: launch in Full access. Absent from older servers. */
  fullAccess: Schema.optionalKey(Schema.Boolean),
  /** Absent from older servers, which leave every prompt to the user. */
  promptAnswering: Schema.optionalKey(ClaudeCloudPromptAnswering),
});
export type ClaudeCloudAddonSettings = typeof ClaudeCloudAddonSettings.Type;

export const CLAUDE_CLOUD_DEFAULT_SETTINGS: ClaudeCloudAddonSettings = {
  defaultInstanceId: null,
  offloadPolicy: claudeCloudPolicyForDelegationMode(CLAUDE_CLOUD_DEFAULT_DELEGATION_MODE),
  agentDelegationMode: CLAUDE_CLOUD_DEFAULT_DELEGATION_MODE,
  delegationRules: "",
  autoPushBeforeLaunch: false,
  permissionLevel: CLAUDE_CLOUD_DEFAULT_PERMISSION_LEVEL,
  promptAnswering: CLAUDE_CLOUD_DEFAULT_PROMPT_ANSWERING,
};

export const ClaudeCloudSettingsPatch = Schema.Struct({
  defaultInstanceId: Schema.optionalKey(Schema.NullOr(ProviderInstanceId)),
  offloadPolicy: Schema.optionalKey(ClaudeCloudOffloadPolicy),
  agentDelegationMode: Schema.optionalKey(ClaudeCloudDelegationMode),
  delegationRules: Schema.optionalKey(
    Schema.String.check(Schema.isMaxLength(CLAUDE_CLOUD_DELEGATION_RULES_MAX_LENGTH)),
  ),
  autoPushBeforeLaunch: Schema.optionalKey(Schema.Boolean),
  permissionLevel: Schema.optionalKey(ClaudeCloudPermissionLevel),
  fullAccess: Schema.optionalKey(Schema.Boolean),
  promptAnswering: Schema.optionalKey(ClaudeCloudPromptAnswering),
});
export type ClaudeCloudSettingsPatch = typeof ClaudeCloudSettingsPatch.Type;

const DELEGATION_MODES: ReadonlyArray<string> = ClaudeCloudDelegationMode.literals;
const OFFLOAD_POLICIES: ReadonlyArray<string> = ClaudeCloudOffloadPolicy.literals;
const PERMISSION_LEVELS: ReadonlyArray<string> = ClaudeCloudPermissionLevel.literals;
const PROMPT_ANSWERING: ReadonlyArray<string> = ClaudeCloudPromptAnswering.literals;
const INSTANCE_ID_PATTERN = /^[a-zA-Z0-9][a-zA-Z0-9_-]*$/;

/** Reads settings from stored add-on config, keeping defaults for anything missing or invalid. */
export function claudeCloudSettingsFromConfig(config: AddonConfig): ClaudeCloudAddonSettings {
  const instance = config.defaultInstanceId;
  const mode = config.agentDelegationMode;
  const storedPolicy = config.offloadPolicy;
  const rules = config.delegationRules;
  const level = config.permissionLevel;
  const answering = config.promptAnswering;
  const offloadPolicy =
    typeof storedPolicy === "string" && OFFLOAD_POLICIES.includes(storedPolicy)
      ? (storedPolicy as ClaudeCloudOffloadPolicy)
      : claudeCloudPolicyForDelegationMode(
          typeof mode === "string" && DELEGATION_MODES.includes(mode)
            ? (mode as ClaudeCloudDelegationMode)
            : CLAUDE_CLOUD_DEFAULT_DELEGATION_MODE,
        );
  return {
    defaultInstanceId:
      typeof instance === "string" && INSTANCE_ID_PATTERN.test(instance)
        ? ProviderInstanceId.make(instance)
        : null,
    offloadPolicy,
    agentDelegationMode: claudeCloudDelegationModeForPolicy(offloadPolicy),
    delegationRules:
      typeof rules === "string" ? rules.slice(0, CLAUDE_CLOUD_DELEGATION_RULES_MAX_LENGTH) : "",
    autoPushBeforeLaunch: config.autoPushBeforeLaunch === true,
    permissionLevel:
      typeof level === "string" && PERMISSION_LEVELS.includes(level)
        ? (level as ClaudeCloudPermissionLevel)
        : CLAUDE_CLOUD_DEFAULT_PERMISSION_LEVEL,
    ...(config.fullAccess === true && level === "auto" ? { fullAccess: true } : {}),
    promptAnswering:
      typeof answering === "string" && PROMPT_ANSWERING.includes(answering)
        ? (answering as ClaudeCloudPromptAnswering)
        : CLAUDE_CLOUD_DEFAULT_PROMPT_ANSWERING,
  };
}

/**
 * Whether Matter answers this tracked session's in-sandbox permission prompts by itself. Every
 * tracked session was launched by Matter, from a chat or by the user; sessions started on claude.ai
 * are never tracked, even once messaged from Matter.
 */
export function claudeCloudAllowsPromptsFor(
  settings: Pick<ClaudeCloudAddonSettings, "promptAnswering">,
  session: Pick<TrackedClaudeCloudSession, "fullAccess" | "teleportedThreadId"> | null | undefined,
): boolean {
  if (session === null || session === undefined || session.teleportedThreadId !== null)
    return false;
  return session.fullAccess === true || settings.promptAnswering !== "ask";
}

/** `cse_…` (CCR v2) and `session_…` (CCR v1) ids, as the CLI and claude.ai print them. */
export const ClaudeCloudSessionId = TrimmedNonEmptyString.check(
  Schema.isPattern(/^(?:cse|session)_[A-Za-z0-9_-]{4,200}$/),
);
export type ClaudeCloudSessionId = typeof ClaudeCloudSessionId.Type;

const SESSION_ID_PATTERN = /^(?:cse|session)_[A-Za-z0-9_-]{4,200}$/;
const SESSION_URL_PATTERN =
  /^https:\/\/claude\.ai\/code\/((?:cse|session)_[A-Za-z0-9_-]{4,200})(?:[/?#].*)?$/;

export function claudeCloudSessionUrl(id: string): string {
  return `https://claude.ai/code/${id}`;
}

/** A session id from an id or a `claude.ai/code/…` link, or null when it is neither. */
export function parseClaudeCloudSessionRef(input: string): string | null {
  const trimmed = input.trim();
  if (SESSION_ID_PATTERN.test(trimmed)) return trimmed;
  return SESSION_URL_PATTERN.exec(trimmed)?.[1] ?? null;
}

/**
 * The note agents see while the add-on is on and offload is not off. Empty otherwise, so the
 * add-on costs no context when unused. Sessions read it once at start, so live conditions
 * (battery, heat, usage) reach agents through `claude_cloud_status`'s `advice`, not this text.
 */
export function claudeCloudAgentInstructions(settings: ClaudeCloudAddonSettings): string {
  if (settings.offloadPolicy === "off") return "";
  const consent =
    settings.offloadPolicy === "ask"
      ? "Ask the user before offloading and pass `userApproved: true` only after they agree."
      : "You may offload without asking.";
  const preference =
    settings.offloadPolicy === "cloud_first"
      ? " The user chose Cloud first: send every heavy build, test run or refactor to Claude Cloud whenever `advice.level` allows it."
      : settings.offloadPolicy === "battery_saver"
        ? " The user chose Battery saver: on battery, in Low Power Mode or under heat, `advice.level` says prefer_cloud, so offload that work then."
        : "";
  const rules = settings.delegationRules.trim().replaceAll(/\s+/g, " ");
  return [
    "<claude_cloud>",
    "Claude Cloud runs work on a cloud VM so this machine keeps its battery and stays cool: `claude_cloud_launch` starts a subagent there, on a clone of this thread's branch (commit first; uncommitted edits stay here).",
    `Before a long build, a full test suite, a Docker run or a broad refactor, call \`claude_cloud_status\` and follow \`advice.level\`: prefer_cloud, offload that work; cloud_ok, offload only jobs that take ten minutes or more; prefer_local or unavailable, run it here. Keep work local when it needs this machine: local databases or services, simulators, macOS or iOS builds, local secrets, or a dev server the user is watching. ${consent}${preference}`,
    "You own the runs you launch, as with any `delegate_task` child: completion wakes you, and you answer, message or stop them with the same tools. A run pushes its work to its own branch on GitHub; review and land it. Ask the user only for decisions that are truly theirs, such as destructive or outward-facing actions.",
    ...(rules === "" ? [] : [`The user's delegation rules: ${rules}`]),
    "</claude_cloud>",
  ].join("\n");
}

export const ClaudeCloudAccountProblem = Schema.Literals([
  "signed_out",
  "api_key_auth",
  "not_claude_ai",
  "cli_unavailable",
  "error",
]);
export type ClaudeCloudAccountProblem = typeof ClaudeCloudAccountProblem.Type;

/** One Claude instance's readiness for cloud sessions. Never carries credentials. */
export const ClaudeCloudAccountStatus = Schema.Struct({
  instanceId: ProviderInstanceId,
  displayName: Schema.String,
  ready: Schema.Boolean,
  problem: Schema.optionalKey(ClaudeCloudAccountProblem),
  detail: Schema.optionalKey(Schema.String),
  email: Schema.optionalKey(Schema.String),
  planTier: Schema.optionalKey(Schema.String),
  checkedAt: Schema.String,
});
export type ClaudeCloudAccountStatus = typeof ClaudeCloudAccountStatus.Type;

export const ClaudeCloudCreatedBy = Schema.Literals(["user", "agent"]);
export type ClaudeCloudCreatedBy = typeof ClaudeCloudCreatedBy.Type;

/**
 * Where a cloud session stands. Read from Claude's sessions API (`session_status`, the post-turn
 * summary and the newest transcript events), never guessed from what Matter sent.
 */
export const ClaudeCloudSessionState = Schema.Literals([
  "running",
  "idle",
  "needs_input",
  "failed",
  "archived",
]);
export type ClaudeCloudSessionState = typeof ClaudeCloudSessionState.Type;

/** One permission prompt Matter allowed by itself. */
export const ClaudeCloudAutoAnswer = Schema.Struct({
  requestId: Schema.String,
  /** The tool's name as the prompt showed it. */
  tool: Schema.String,
  decision: Schema.Literals(["allow", "allow_always"]),
  at: Schema.String,
});
export type ClaudeCloudAutoAnswer = typeof ClaudeCloudAutoAnswer.Type;

/** What Matter remembers about a cloud session. Public ids, links and titles only. */
export const TrackedClaudeCloudSession = Schema.Struct({
  id: ClaudeCloudSessionId,
  url: Schema.String,
  title: Schema.String,
  promptPreview: Schema.String,
  instanceId: ProviderInstanceId,
  projectId: Schema.NullOr(ProjectId),
  cwd: Schema.NullOr(Schema.String),
  branch: Schema.NullOr(Schema.String),
  createdBy: ClaudeCloudCreatedBy,
  sourceThreadId: Schema.NullOr(ThreadId),
  /** Why an agent offloaded it, checked against the user's delegation rules. */
  reason: Schema.NullOr(Schema.String),
  createdAt: Schema.String,
  lastMessageAt: Schema.NullOr(Schema.String),
  lastReplyPreview: Schema.NullOr(Schema.String),
  teleportedThreadId: Schema.NullOr(ThreadId),
  teleportedWorktreePath: Schema.NullOr(Schema.String),
  /** The last state Matter told the source thread about; cleared when the session runs again. */
  reportedState: Schema.optionalKey(Schema.NullOr(ClaudeCloudSessionState)),
  /** Launched or set to Full access: Matter allows its permission prompts even under Ask me. */
  fullAccess: Schema.optionalKey(Schema.Boolean),
  /** Permission prompts Matter allowed on its own, newest last; shown in the transcript. */
  autoAnswers: Schema.optionalKey(Schema.Array(ClaudeCloudAutoAnswer)),
});
export type TrackedClaudeCloudSession = typeof TrackedClaudeCloudSession.Type;

export const ClaudeCloudInstance = Schema.Struct({
  instanceId: ProviderInstanceId,
  displayName: Schema.String,
});
export type ClaudeCloudInstance = typeof ClaudeCloudInstance.Type;

export const ClaudeCloudOffloadLevel = Schema.Literals([
  "prefer_cloud",
  "cloud_ok",
  "prefer_local",
  "unavailable",
]);
export type ClaudeCloudOffloadLevel = typeof ClaudeCloudOffloadLevel.Type;

/** Whether heavy work should go to the cloud right now, and the plain reasons why. */
export const ClaudeCloudOffloadAdvice = Schema.Struct({
  level: ClaudeCloudOffloadLevel,
  reasons: Schema.Array(Schema.String),
});
export type ClaudeCloudOffloadAdvice = typeof ClaudeCloudOffloadAdvice.Type;

export const ClaudeCloudStatus = Schema.Struct({
  enabled: Schema.Boolean,
  settings: ClaudeCloudAddonSettings,
  /** Absent while the add-on is off, and from servers older than offload policies. */
  advice: Schema.optionalKey(ClaudeCloudOffloadAdvice),
  /** Claude instances that could run cloud sessions, from settings alone. */
  instances: Schema.Array(ClaudeCloudInstance),
  /** Last readiness check per Claude instance; empty until one runs. */
  accounts: Schema.Array(ClaudeCloudAccountStatus),
  sessions: Schema.Array(TrackedClaudeCloudSession),
});
export type ClaudeCloudStatus = typeof ClaudeCloudStatus.Type;

const Prompt = TrimmedNonEmptyString.check(Schema.isMaxLength(CLAUDE_CLOUD_PROMPT_MAX_LENGTH));
const Title = TrimmedNonEmptyString.check(Schema.isMaxLength(200));
const SessionRef = TrimmedNonEmptyString.check(Schema.isMaxLength(512));

export const ClaudeCloudEligibilityRequest = Schema.Struct({
  instanceId: Schema.optionalKey(ProviderInstanceId),
  projectId: Schema.optionalKey(ProjectId),
});
export type ClaudeCloudEligibilityRequest = typeof ClaudeCloudEligibilityRequest.Type;

export const ClaudeCloudRepositoryState = Schema.Struct({
  cwd: Schema.String,
  githubRemote: Schema.NullOr(Schema.String),
  branch: Schema.NullOr(Schema.String),
  hasUpstream: Schema.Boolean,
  aheadCount: Schema.Number,
  dirty: Schema.Boolean,
});
export type ClaudeCloudRepositoryState = typeof ClaudeCloudRepositoryState.Type;

export const ClaudeCloudBlocker = Schema.Literals([
  "account_not_ready",
  "no_project",
  "no_github_remote",
  "detached_head",
  "unpushed_commits",
]);
export type ClaudeCloudBlocker = typeof ClaudeCloudBlocker.Type;

export const ClaudeCloudEligibility = Schema.Struct({
  account: ClaudeCloudAccountStatus,
  repository: Schema.NullOr(ClaudeCloudRepositoryState),
  /** Launch-blocking problems. `unpushed_commits` clears with `pushFirst` or auto-push. */
  blockers: Schema.Array(ClaudeCloudBlocker),
  /** Uncommitted changes stay local; the cloud VM never sees them. */
  warnings: Schema.Array(Schema.String),
});
export type ClaudeCloudEligibility = typeof ClaudeCloudEligibility.Type;

const ClaudeCloudModel = TrimmedNonEmptyString.check(Schema.isMaxLength(200));

/** The levels `claude --effort` and the session's `apply_flag_settings` accept. */
export const ClaudeCloudEffort = Schema.Literals(["low", "medium", "high", "xhigh", "max"]);
export type ClaudeCloudEffort = typeof ClaudeCloudEffort.Type;

export const ClaudeCloudLaunchRequest = Schema.Struct({
  prompt: Prompt,
  title: Schema.optionalKey(Title),
  instanceId: Schema.optionalKey(ProviderInstanceId),
  projectId: Schema.optionalKey(ProjectId),
  /** Push the current branch first when it has unpushed commits. */
  pushFirst: Schema.optionalKey(Schema.Boolean),
  /** Defaults to the add-on's level. */
  permissionLevel: Schema.optionalKey(ClaudeCloudPermissionLevel),
  /** With Auto (or no level): launch in Full access. */
  fullAccess: Schema.optionalKey(Schema.Boolean),
  /** Launch from this chat's checkout; Matter reports back to it when the run ends. */
  threadId: Schema.optionalKey(ThreadId),
  /** A Claude model id or alias; defaults to the account's workspace default. */
  model: Schema.optionalKey(ClaudeCloudModel),
  effort: Schema.optionalKey(ClaudeCloudEffort),
});
export type ClaudeCloudLaunchRequest = typeof ClaudeCloudLaunchRequest.Type;

export const ClaudeCloudLaunchResult = Schema.Struct({
  session: TrackedClaudeCloudSession,
  pushed: Schema.Boolean,
  warnings: Schema.Array(Schema.String),
});
export type ClaudeCloudLaunchResult = typeof ClaudeCloudLaunchResult.Type;

export const ClaudeCloudFollowUpRequest = Schema.Struct({
  /** A session id or its claude.ai link. */
  sessionId: SessionRef,
  prompt: Prompt,
  instanceId: Schema.optionalKey(ProviderInstanceId),
});
export type ClaudeCloudFollowUpRequest = typeof ClaudeCloudFollowUpRequest.Type;

export const ClaudeCloudFollowUpResult = Schema.Struct({
  sessionId: ClaudeCloudSessionId,
  reply: Schema.NullOr(Schema.String),
});
export type ClaudeCloudFollowUpResult = typeof ClaudeCloudFollowUpResult.Type;

export const ClaudeCloudTeleportRequest = Schema.Struct({
  sessionId: SessionRef,
  projectId: ProjectId,
  instanceId: Schema.optionalKey(ProviderInstanceId),
  /** The first message in the local session; a short status request by default. */
  prompt: Schema.optionalKey(Prompt),
});
export type ClaudeCloudTeleportRequest = typeof ClaudeCloudTeleportRequest.Type;

export const ClaudeCloudTeleportResult = Schema.Struct({
  sessionId: ClaudeCloudSessionId,
  worktreePath: Schema.String,
  branch: Schema.NullOr(Schema.String),
  /** The Matter thread holding the teleported session, once imported. */
  threadId: Schema.NullOr(ThreadId),
});
export type ClaudeCloudTeleportResult = typeof ClaudeCloudTeleportResult.Type;

/**
 * A cloud session as the claude.ai account sees it, including ones started in the Claude app or
 * on claude.ai. `tracked` is Matter's own record when Matter launched or messaged it.
 */
export const ClaudeCloudRemoteSession = Schema.Struct({
  id: ClaudeCloudSessionId,
  url: Schema.String,
  title: Schema.String,
  /** The Claude instance whose sign-in reads and messages this session. */
  instanceId: ProviderInstanceId,
  state: ClaudeCloudSessionState,
  unread: Schema.Boolean,
  /** Where it was started, as the API reports it (`cli`, `desktop_app`, `web`, …). */
  origin: Schema.NullOr(Schema.String),
  /** `owner/repo` of the session's GitHub source. */
  repository: Schema.NullOr(Schema.String),
  branch: Schema.NullOr(Schema.String),
  model: Schema.NullOr(Schema.String),
  createdAt: Schema.String,
  updatedAt: Schema.String,
  /** One line on where the last turn left off. */
  summary: Schema.NullOr(Schema.String),
  /** What the session needs from the user, when it waits on them. */
  needsAction: Schema.NullOr(Schema.String),
  contextUsage: Schema.NullOr(
    Schema.Struct({ usedTokens: NonNegativeInt, maxTokens: NonNegativeInt }),
  ),
  /** The session's current permission mode; absent from older servers, null when not reported. */
  permissionMode: Schema.optionalKey(Schema.NullOr(ClaudeCloudPermissionMode)),
  tracked: Schema.NullOr(TrackedClaudeCloudSession),
});
export type ClaudeCloudRemoteSession = typeof ClaudeCloudRemoteSession.Type;

export const ClaudeCloudAccountProblemNote = Schema.Struct({
  instanceId: ProviderInstanceId,
  detail: Schema.String,
});
export type ClaudeCloudAccountProblemNote = typeof ClaudeCloudAccountProblemNote.Type;

export const ClaudeCloudRemoteSessionsResponse = Schema.Struct({
  /** Newest activity first; archived sessions only when asked for. */
  sessions: Schema.Array(ClaudeCloudRemoteSession),
  /** Accounts whose list could not be read. Their tracked sessions still appear. */
  problems: Schema.Array(ClaudeCloudAccountProblemNote),
});
export type ClaudeCloudRemoteSessionsResponse = typeof ClaudeCloudRemoteSessionsResponse.Type;

/** One question of an AskUserQuestion prompt, with the choices claude.ai offers. */
export const ClaudeCloudRequestQuestion = Schema.Struct({
  question: Schema.String,
  header: Schema.NullOr(Schema.String),
  multiSelect: Schema.Boolean,
  options: Schema.Array(
    Schema.Struct({ label: Schema.String, description: Schema.NullOr(Schema.String) }),
  ),
});
export type ClaudeCloudRequestQuestion = typeof ClaudeCloudRequestQuestion.Type;

/** Something the session waits on. The user answers it in Matter, as on claude.ai. */
export const ClaudeCloudPendingRequest = Schema.Struct({
  kind: Schema.Literals(["permission", "question", "plan"]),
  title: Schema.String,
  detail: Schema.NullOr(Schema.String),
  /** The session's id for the request, answered through `respond`. Absent from older servers. */
  requestId: Schema.optionalKey(Schema.String),
  /** What "Always allow" would allow from now on, in words; null when the session offers none. */
  alwaysAllow: Schema.optionalKey(Schema.NullOr(Schema.String)),
  /** A question prompt's questions, in order. */
  questions: Schema.optionalKey(Schema.Array(ClaudeCloudRequestQuestion)),
});
export type ClaudeCloudPendingRequest = typeof ClaudeCloudPendingRequest.Type;

/**
 * A session's transcript as Matter turn items, so it renders through the same timeline as a
 * local thread. Items carry `threadId` `claude-cloud:<sessionId>` and no run, node or provider ids.
 */
export const ClaudeCloudTranscriptResponse = Schema.Struct({
  session: ClaudeCloudRemoteSession,
  /** Pass back as `sinceRev` to receive only items added or changed after it. */
  rev: NonNegativeInt,
  /** `turnItems` is the whole transcript (first load, or the server lost the client's rev). */
  full: Schema.Boolean,
  turnItems: Schema.Array(OrchestrationV2TurnItem),
  pendingRequest: Schema.NullOr(ClaudeCloudPendingRequest),
  canInterrupt: Schema.Boolean,
});
export type ClaudeCloudTranscriptResponse = typeof ClaudeCloudTranscriptResponse.Type;

export const ClaudeCloudInterruptRequest = Schema.Struct({
  sessionId: SessionRef,
  instanceId: Schema.optionalKey(ProviderInstanceId),
});
export type ClaudeCloudInterruptRequest = typeof ClaudeCloudInterruptRequest.Type;

/** An answer to a pending request, from the user, the chat's agent, or Matter itself. */
export const ClaudeCloudRespondDecision = Schema.Literals(["allow", "allow_always", "deny"]);
export type ClaudeCloudRespondDecision = typeof ClaudeCloudRespondDecision.Type;

export const ClaudeCloudRespondRequest = Schema.Struct({
  sessionId: SessionRef,
  instanceId: Schema.optionalKey(ProviderInstanceId),
  requestId: TrimmedNonEmptyString.check(Schema.isMaxLength(200)),
  decision: ClaudeCloudRespondDecision,
  /** A question prompt's answers, by question text; several choices join with ", ". */
  answers: Schema.optionalKey(
    Schema.Record(Schema.String, Schema.String.check(Schema.isMaxLength(2_000))),
  ),
  /** Why the user denied it, or what to change in a plan; Claude reads it. */
  message: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(2_000))),
});
export type ClaudeCloudRespondRequest = typeof ClaudeCloudRespondRequest.Type;

/** Changes a running session's permissions. `fullAccess` with Auto is Full access; the user's only. */
export const ClaudeCloudSetPermissionRequest = Schema.Struct({
  sessionId: SessionRef,
  instanceId: Schema.optionalKey(ProviderInstanceId),
  permissionLevel: ClaudeCloudPermissionLevel,
  fullAccess: Schema.optionalKey(Schema.Boolean),
});
export type ClaudeCloudSetPermissionRequest = typeof ClaudeCloudSetPermissionRequest.Type;

/** The mode a session takes for each level; the API calls Supervised `default`. */
export const CLAUDE_CLOUD_SESSION_PERMISSION_MODE: Readonly<
  Record<ClaudeCloudPermissionLevel, ClaudeCloudPermissionMode>
> = {
  "approval-required": "default",
  "auto-accept-edits": "acceptEdits",
  auto: "auto",
};

/** The level a reported mode reads as in Matter's picker, or null for modes it can't set. */
export function claudeCloudPermissionLevelForMode(
  mode: ClaudeCloudPermissionMode | null | undefined,
): ClaudeCloudPermissionLevel | null {
  for (const [level, value] of Object.entries(CLAUDE_CLOUD_SESSION_PERMISSION_MODE)) {
    if (value === mode) return level as ClaudeCloudPermissionLevel;
  }
  return null;
}

export const ClaudeCloudArchiveRequest = Schema.Struct({
  sessionId: SessionRef,
  instanceId: Schema.optionalKey(ProviderInstanceId),
  /** false unarchives. */
  archived: Schema.Boolean,
});
export type ClaudeCloudArchiveRequest = typeof ClaudeCloudArchiveRequest.Type;

export const ClaudeCloudRenameRequest = Schema.Struct({
  sessionId: SessionRef,
  instanceId: Schema.optionalKey(ProviderInstanceId),
  title: Title,
});
export type ClaudeCloudRenameRequest = typeof ClaudeCloudRenameRequest.Type;

/** Opens a session as a thread; the marks are what an older client kept on its device. */
export const ClaudeCloudOpenRequest = Schema.Struct({
  instanceId: Schema.optionalKey(ProviderInstanceId),
  pinned: Schema.optionalKey(Schema.Boolean),
  unread: Schema.optionalKey(Schema.Boolean),
});
export type ClaudeCloudOpenRequest = typeof ClaudeCloudOpenRequest.Type;

export const ClaudeCloudOpenResponse = Schema.Struct({ threadId: ThreadId });
export type ClaudeCloudOpenResponse = typeof ClaudeCloudOpenResponse.Type;

export const CLAUDE_CLOUD_THREAD_ID_PREFIX = "claude-cloud:";

export const ClaudeCloudErrorCode = Schema.Literals([
  "addon_disabled",
  "delegation_off",
  "approval_required",
  "reason_required",
  "invalid_request",
  "account_not_ready",
  "project_not_found",
  "not_eligible",
  "not_found",
  "cli_failed",
  "launch_timeout",
  "teleport_failed",
  /** The sessions API refused or could not be reached; sends through the CLI may still work. */
  "api_unavailable",
  "interrupt_unsupported",
  /** The account is close to its usage limit, so agent launches wait for the user. */
  "usage_limit",
]);
export type ClaudeCloudErrorCode = typeof ClaudeCloudErrorCode.Type;
