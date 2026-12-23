import * as DateTime from "effect/DateTime";
import * as Schema from "effect/Schema";
import {
  EnvironmentId,
  IsoDateTime,
  MessageId,
  PositiveInt,
  ProjectId,
  RunId,
  ThreadId,
  TrimmedNonEmptyString,
} from "./baseSchemas.ts";
import { MatterBotComputerSleepReason } from "./matterBotComputerSteps.ts";
import { ScopedThreadRef } from "./environment.ts";
import { ProviderOptionSelections } from "./model.ts";
import { ProviderInstanceId } from "./providerInstance.ts";

export type MatterBotMemoryScope = "bot" | "shared";
export const MatterBotMemoryOwnerScope = Schema.Literals(["personal", "shared"]);
export type MatterBotMemoryOwnerScope = typeof MatterBotMemoryOwnerScope.Type;

export const MATTER_BOT_MEMORY_PATH_PATTERN =
  /^(?:IDENTITY\.md|USER\.md|ARCHIVE\.md|MEMORY\.md|(?:topics|playbooks)\/[\w-][\w.-]{0,120}\.md|journal\/\d{4}-\d{2}-\d{2}\.md)$/;

export const MATTER_BOT_SHARED_MEMORY_PATH_PATTERN =
  /^(?:MEMORY\.md|USER\.md|ARCHIVE\.md|(?:topics|playbooks)\/[\w-][\w.-]{0,120}\.md)$/;

export const MATTER_BOT_SQLITE_SEED_PATHS = ["MEMORY.md", "USER.md"] as const;
const MATTER_BOT_FRESH_MEMORY_PATHS = ["IDENTITY.md", "MEMORY.md", "USER.md"] as const;

export function isDeletableSharedMemoryDocument(path: string): boolean {
  return (
    MATTER_BOT_SHARED_MEMORY_PATH_PATTERN.test(path) &&
    path !== "MEMORY.md" &&
    path !== "USER.md" &&
    path !== "ARCHIVE.md"
  );
}

export function matterBotIdentitySeed(name: string, rolePrompt: string): string {
  return `# ${name}\n\n${rolePrompt}\n`;
}

/**
 * Recognized untouched default contents for a freshly staged bot's initial memory files.
 * Covers legacy 2-file disk inventories and SQLite-backed 3-file inventories while rejecting edits.
 */
function matterBotFreshSeedContents(
  path: string,
  profile: { readonly name: string; readonly rolePrompt: string },
): readonly string[] | null {
  if (path === "IDENTITY.md") return [matterBotIdentitySeed(profile.name, profile.rolePrompt)];
  if (path === "MEMORY.md") return ["# Memory\n", ""];
  if (path === "USER.md") return [""];
  return null;
}

export function isMatterBotFreshSeedContent(
  path: string,
  content: string,
  profile: { readonly name: string; readonly rolePrompt: string },
): boolean {
  const allowed = matterBotFreshSeedContents(path, profile);
  return allowed !== null && allowed.includes(content);
}

export function isMatterBotFreshMemoryInventory(paths: readonly string[]): boolean {
  const seen = new Set(paths);
  if (seen.size !== paths.length) return false;
  if (!seen.has("IDENTITY.md") || !seen.has("MEMORY.md")) return false;
  for (const path of seen) {
    if (!(MATTER_BOT_FRESH_MEMORY_PATHS as readonly string[]).includes(path)) return false;
  }
  return true;
}
const fact = { content: TrimmedNonEmptyString, until: Schema.optionalKey(Schema.String) };
export const MatterBotRememberOperation = Schema.Union([
  Schema.Struct({ action: Schema.Literal("add"), ...fact }),
  Schema.Struct({ action: Schema.Literal("replace"), old_text: TrimmedNonEmptyString, ...fact }),
  Schema.Struct({ action: Schema.Literal("remove"), old_text: TrimmedNonEmptyString }),
]);
export type MatterBotRememberOperation = typeof MatterBotRememberOperation.Type;
export const MatterBotRememberRequest = Schema.Struct({
  operations: Schema.Array(MatterBotRememberOperation).check(Schema.isMinLength(1)),
  path: Schema.optionalKey(TrimmedNonEmptyString),
  shared: Schema.optionalKey(Schema.Boolean),
});
export type MatterBotRememberRequest = typeof MatterBotRememberRequest.Type;
export const MatterBotRememberResult = Schema.Union([
  Schema.Struct({
    ok: Schema.Literal(true),
    alreadySaved: Schema.optionalKey(Schema.Array(Schema.String)),
    dropped: Schema.optionalKey(Schema.Array(Schema.String)),
    droppedNote: Schema.optionalKey(Schema.String),
  }),
  Schema.Struct({ error: Schema.String, entries: Schema.Array(Schema.String) }),
]);
export type MatterBotRememberResult = typeof MatterBotRememberResult.Type;
export const MatterBotAvatar = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal("mascot"),
    shape: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 27 })),
    color: Schema.Literals([
      "white",
      "black",
      "violet",
      "green",
      "orange",
      "cyan",
      "blue",
      "yellow",
      "brown",
      "red",
      "magenta",
      "gray",
    ]),
  }),
  Schema.Struct({ kind: Schema.Literal("image"), assetId: TrimmedNonEmptyString }),
]);
export type MatterBotAvatar = typeof MatterBotAvatar.Type;
export const MatterBotGrants = Schema.Struct({
  delegate: Schema.Boolean,
  createBots: Schema.Boolean,
  browser: Schema.Boolean,
  /** Offline desktop in its own Linux namespaces. Requires the browser grant as well. */
  desktopApps: Schema.optionalKey(Schema.Boolean),
  messageBots: Schema.Boolean,
  /** Read its mailbox and draft mail; every send still waits for the user's approval. Absent: off. */
  email: Schema.optionalKey(Schema.Boolean),
  /** Place phone calls (Phone Calls add-on). Optional so bots saved before it decode. */
  phoneCalls: Schema.optionalKey(Schema.Boolean),
  /** Post in Slack on its own; every post waits for the user's approval. Absent: off. */
  slack: Schema.optionalKey(Schema.Boolean),
  /** Post in Telegram on its own; every post waits for the user's approval. Absent: off. */
  telegram: Schema.optionalKey(Schema.Boolean),
  /** Post in Discord on its own; every post waits for the user's approval. Absent: off. */
  discord: Schema.optionalKey(Schema.Boolean),
});
export type MatterBotGrants = typeof MatterBotGrants.Type;
export const MatterBotActivity = Schema.Literals([
  "idle",
  "working",
  "waiting",
  "needs-you",
  "failed",
  "offline",
]);
export type MatterBotActivity = typeof MatterBotActivity.Type;
export const MatterBotReplyMode = Schema.Literals(["chat", "messages"]);
export type MatterBotReplyMode = typeof MatterBotReplyMode.Type;
const editable = {
  handle: Schema.String.check(
    Schema.isPattern(/^[a-z0-9]+(?:-[a-z0-9]+)*$/),
    Schema.isMaxLength(64),
  ),
  name: TrimmedNonEmptyString.check(Schema.isMaxLength(128)),
  /** Short one-line public summary distinct from private `rolePrompt` instructions. */
  description: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(280))),
  rolePrompt: TrimmedNonEmptyString.check(Schema.isMaxLength(8000)),
  replyMode: Schema.optionalKey(MatterBotReplyMode),
  avatar: MatterBotAvatar,
  providerInstanceId: ProviderInstanceId,
  model: TrimmedNonEmptyString,
  options: ProviderOptionSelections,
  projectId: Schema.NullOr(ProjectId),
  grants: MatterBotGrants,
  dailyCheckIns: Schema.optionalKey(Schema.Boolean),
  enabled: Schema.Boolean,
  usageCap: Schema.NullOr(PositiveInt),
};
/** The ElevenLabs voice Talk speaks the bot's replies in; null or absent: Voice Mode's own voice. */
const MatterBotVoice = Schema.NullOr(Schema.String.check(Schema.isPattern(/^[A-Za-z0-9]{1,64}$/)));
export const MatterBot = Schema.Struct({
  ...editable,
  voice: Schema.optionalKey(MatterBotVoice),
  id: Schema.String.check(Schema.isUUID()),
  mainThreadId: Schema.NullOr(ThreadId),
  createdAt: Schema.String,
  createdBy: Schema.Union([Schema.Literal("user"), ScopedThreadRef]),
  archivedAt: Schema.NullOr(Schema.String),
  /** Keep old share links invalid and distinguish a restore from an ordinary pause. */
  lastRestore: Schema.optionalKey(
    Schema.Struct({ archivedAt: Schema.String, awaitingResume: Schema.Boolean }),
  ),
});
export type MatterBot = typeof MatterBot.Type;
/** The main chat for direct deliveries and routines on the owning host. */
export const matterBotMainThreadId = (id: string) => ThreadId.make(`matter-bot-${id}`);

// Only canonical UTC instants are portable across hosts. Date.parse also accepts
// local wall times and rolls nonexistent dates into the next month.
export function isMatterReminderTime(value: string) {
  const instant = Date.parse(value);
  return (
    value.length === 24 &&
    Number.isFinite(instant) &&
    DateTime.formatIso(DateTime.makeUnsafe(instant)) === value
  );
}

const reminderFields = {
  id: Schema.String.check(Schema.isUUID()),
  dueAt: IsoDateTime,
  text: TrimmedNonEmptyString.check(Schema.isMaxLength(1000)),
};

export const MatterBotReminder = Schema.Struct({
  ...reminderFields,
  revision: PositiveInt,
});
export type MatterBotReminder = typeof MatterBotReminder.Type;

export const MatterBotReminders = Schema.Struct({
  environmentId: EnvironmentId,
  botId: MatterBot.fields.id,
  mainThreadId: ThreadId,
  pending: Schema.Array(MatterBotReminder),
});
export type MatterBotReminders = typeof MatterBotReminders.Type;

/** A client-generated ID is also the one-time creation key. */
export const MatterBotReminderRequest = Schema.Union([
  Schema.Struct({
    ...reminderFields,
    action: Schema.Literal("save"),
    environmentId: EnvironmentId,
    expectedRevision: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
  }),
  Schema.Struct({
    action: Schema.Literal("cancel"),
    environmentId: EnvironmentId,
    id: reminderFields.id,
    expectedRevision: PositiveInt,
  }),
]);
export type MatterBotReminderRequest = typeof MatterBotReminderRequest.Type;

export const matterBotTopicThreadId = (clientNonce: string) =>
  ThreadId.make(`matter-topic-${clientNonce}`);

export const isMatterBotTopicThreadId = (id: string) => id.startsWith("matter-topic-");

export const MatterBotTopicCreateRequest = Schema.Struct({
  environmentId: EnvironmentId,
  clientNonce: Schema.String.check(Schema.isUUID()),
  title: TrimmedNonEmptyString.check(Schema.isMaxLength(100)),
});
export type MatterBotTopicCreateRequest = typeof MatterBotTopicCreateRequest.Type;

export const MatterBotTopic = Schema.Struct({
  threadId: ThreadId,
  title: Schema.String,
  updatedAt: IsoDateTime,
  archived: Schema.Boolean,
  activity: MatterBotActivity,
});
export type MatterBotTopic = typeof MatterBotTopic.Type;

export const MatterBotTopics = Schema.Struct({
  environmentId: EnvironmentId,
  mainThreadId: Schema.NullOr(ThreadId),
  topics: Schema.Array(MatterBotTopic),
});
export type MatterBotTopics = typeof MatterBotTopics.Type;

export const MATTER_BOT_MODEL_BATCH = 32;
const topicModelRequestRow = Schema.Struct({
  threadId: ThreadId,
  token: Schema.String.check(Schema.isPattern(/^[a-f0-9]{64}$/)),
});
const topicModelTarget = Schema.Struct({
  instanceId: ProviderInstanceId,
  model: TrimmedNonEmptyString,
  options: Schema.optionalKey(ProviderOptionSelections),
});
const topicModelContext = { environmentId: EnvironmentId, botId: MatterBot.fields.id };
export const MatterBotTopicModels = Schema.Struct({
  ...topicModelContext,
  mainThreadId: Schema.NullOr(ThreadId),
  projectId: Schema.NullOr(ProjectId),
  target: topicModelTarget,
  topics: Schema.Array(
    Schema.Struct({
      ...topicModelRequestRow.fields,
      title: Schema.String,
      selection: topicModelTarget,
      status: Schema.Literals(["eligible", "current", "busy", "archived", "review", "unavailable"]),
    }),
  ),
});
export type MatterBotTopicModels = typeof MatterBotTopicModels.Type;
export const MatterBotApplyTopicModels = Schema.Struct({
  ...topicModelContext,
  clientNonce: Schema.String.check(Schema.isUUID()),
  topics: Schema.Array(topicModelRequestRow).check(
    Schema.isMinLength(1),
    Schema.isMaxLength(MATTER_BOT_MODEL_BATCH),
  ),
});
export type MatterBotApplyTopicModels = typeof MatterBotApplyTopicModels.Type;
export const MatterBotTopicModelsResult = Schema.Struct({
  ...topicModelContext,
  clientNonce: MatterBotApplyTopicModels.fields.clientNonce,
  results: Schema.Array(
    Schema.Struct({
      threadId: ThreadId,
      status: Schema.Literals([
        "updated",
        "current",
        "busy",
        "archived",
        "review",
        "unavailable",
        "changed",
        "unconfirmed",
      ]),
    }),
  ),
});
export type MatterBotTopicModelsResult = typeof MatterBotTopicModelsResult.Type;

export const MATTER_BOT_ASSIGNMENT_INTRO =
  "Please reply here with your final answer to this assignment.\n\n";
export const MatterBotAssignmentStatus = Schema.Literals([
  "queued",
  "running",
  "waiting",
  "completed",
  "failed",
  "cancelled",
  "interrupted",
  "unavailable",
]);
export type MatterBotAssignmentStatus = typeof MatterBotAssignmentStatus.Type;
export const MatterBotAssignment = Schema.Struct({
  id: Schema.String.check(Schema.isUUID()),
  sourceThreadId: ThreadId,
  sourceRunId: RunId,
  sourceMessageId: MessageId,
  botId: MatterBot.fields.id,
  name: MatterBot.fields.name,
  handle: MatterBot.fields.handle,
  threadId: ThreadId,
  messageId: MessageId,
  status: MatterBotAssignmentStatus,
  answer: Schema.NullOr(Schema.String.check(Schema.isMaxLength(4000))),
  createdAt: IsoDateTime,
});
export type MatterBotAssignment = typeof MatterBotAssignment.Type;
export const MatterBotAssignments = Schema.Struct({
  environmentId: EnvironmentId,
  threadId: ThreadId,
  botId: MatterBot.fields.id,
  assignments: Schema.Array(MatterBotAssignment),
});
export type MatterBotAssignments = typeof MatterBotAssignments.Type;

export const MatterBotCreateRequest = Schema.Struct({
  ...editable,
  handle: Schema.optionalKey(editable.handle),
  options: Schema.optionalKey(editable.options),
  enabled: Schema.optionalKey(editable.enabled),
  projectId: Schema.optionalKey(editable.projectId),
  usageCap: Schema.optionalKey(editable.usageCap),
  grants: Schema.optionalKey(editable.grants),
});
export type MatterBotCreateRequest = typeof MatterBotCreateRequest.Type;
const newBotModelScope = {
  environmentId: EnvironmentId,
  projectId: Schema.NullOr(ProjectId),
};
const newBotModelVersion = Schema.Int.check(
  Schema.isBetween({ minimum: 0, maximum: Number.MAX_SAFE_INTEGER }),
);
export const MatterNewBotModelReview = Schema.Struct(newBotModelScope);
export type MatterNewBotModelReview = typeof MatterNewBotModelReview.Type;
export const MatterNewBotModel = Schema.Struct({
  ...newBotModelScope,
  revision: newBotModelVersion,
  selection: Schema.NullOr(topicModelTarget),
  available: Schema.Boolean,
});
export type MatterNewBotModel = typeof MatterNewBotModel.Type;
export const MatterSetNewBotModel = Schema.Struct({
  ...newBotModelScope,
  expectedRevision: newBotModelVersion,
  selection: Schema.NullOr(topicModelTarget),
});
export type MatterSetNewBotModel = typeof MatterSetNewBotModel.Type;
export const MatterCreateWithDefault = Schema.Struct({
  environmentId: EnvironmentId,
  expectedRevision: newBotModelVersion,
  bot: MatterBotCreateRequest,
});
export type MatterCreateWithDefault = typeof MatterCreateWithDefault.Type;
export const MatterCreatedWithDefault = Schema.Struct({
  environmentId: EnvironmentId,
  revision: newBotModelVersion,
  bot: MatterBot,
});
export type MatterCreatedWithDefault = typeof MatterCreatedWithDefault.Type;

export const MatterBotUpdateRequest = Schema.Struct({
  handle: Schema.optionalKey(editable.handle),
  name: Schema.optionalKey(editable.name),
  description: editable.description,
  rolePrompt: Schema.optionalKey(editable.rolePrompt),
  replyMode: editable.replyMode,
  avatar: Schema.optionalKey(editable.avatar),
  providerInstanceId: Schema.optionalKey(editable.providerInstanceId),
  model: Schema.optionalKey(editable.model),
  options: Schema.optionalKey(editable.options),
  projectId: Schema.optionalKey(editable.projectId),
  grants: Schema.optionalKey(editable.grants),
  /** A whole-object grant change from a stale client must not restore access revoked elsewhere. */
  expectedGrants: Schema.optionalKey(MatterBotGrants),
  enabled: Schema.optionalKey(editable.enabled),
  usageCap: Schema.optionalKey(editable.usageCap),
  dailyCheckIns: editable.dailyCheckIns,
  voice: Schema.optionalKey(MatterBotVoice),
});
export type MatterBotUpdateRequest = typeof MatterBotUpdateRequest.Type;
export const MatterBotRestoreRequest = Schema.Struct({
  environmentId: EnvironmentId,
  expectedArchivedAt: TrimmedNonEmptyString,
});
export type MatterBotRestoreRequest = typeof MatterBotRestoreRequest.Type;
export const MatterBotScratchpadItem = Schema.Struct({
  id: TrimmedNonEmptyString,
  botId: MatterBot.fields.id,
  title: TrimmedNonEmptyString.check(Schema.isMaxLength(300)),
  notes: Schema.String.check(Schema.isMaxLength(4000)),
  status: Schema.Literals(["open", "waiting", "done", "parked"]),
  dueAt: Schema.optionalKey(Schema.NullOr(IsoDateTime)),
  routineId: Schema.optionalKey(
    Schema.NullOr(TrimmedNonEmptyString.check(Schema.isMaxLength(256))),
  ),
  createdAt: IsoDateTime,
  updatedAt: IsoDateTime,
});
export type MatterBotScratchpadItem = typeof MatterBotScratchpadItem.Type;
export const MatterBotScratchpadCreateRequest = Schema.Struct({
  status: Schema.optionalKey(MatterBotScratchpadItem.fields.status),
  dueAt: MatterBotScratchpadItem.fields.dueAt,
  routineId: MatterBotScratchpadItem.fields.routineId,
  title: TrimmedNonEmptyString.check(Schema.isMaxLength(300)),
  notes: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(4000))),
});
export type MatterBotScratchpadCreateRequest = typeof MatterBotScratchpadCreateRequest.Type;
export const MatterBotMemoryFile = Schema.Struct({
  path: Schema.String,
  sha256: Schema.String,
  bytes: Schema.Int,
  updatedAt: Schema.String,
  scope: Schema.optionalKey(MatterBotMemoryOwnerScope),
  revision: Schema.optionalKey(Schema.Int.check(Schema.isGreaterThanOrEqualTo(0))),
});
export type MatterBotMemoryFile = typeof MatterBotMemoryFile.Type;
export const MatterBotForgetRequest = Schema.Struct({
  source: TrimmedNonEmptyString,
  part: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
  version: Schema.String,
  scope: Schema.optionalKey(Schema.Literals(["personal", "shared", "chat"])),
});
export type MatterBotForgetRequest = typeof MatterBotForgetRequest.Type;
export const MatterBotRecallHit = Schema.Struct({
  ...MatterBotForgetRequest.fields,
  snippet: Schema.String,
  link: Schema.String,
});
export type MatterBotRecallHit = typeof MatterBotRecallHit.Type;
export const MatterBotMemoryWriteRequest = Schema.Struct({
  path: TrimmedNonEmptyString,
  content: Schema.String.check(Schema.isMaxLength(262144)),
  expectedSha256: Schema.NullOr(Schema.String.check(Schema.isPattern(/^[0-9a-f]{64}$/))),
  expectedRevision: Schema.optionalKey(
    Schema.NullOr(Schema.Int.check(Schema.isGreaterThanOrEqualTo(0))),
  ),
  scope: Schema.optionalKey(MatterBotMemoryOwnerScope),
});
export type MatterBotMemoryWriteRequest = typeof MatterBotMemoryWriteRequest.Type;
export const MatterBotMessageRequest = Schema.Struct({
  text: TrimmedNonEmptyString.check(Schema.isMaxLength(32000)),
  clientNonce: Schema.optionalKey(Schema.String.check(Schema.isUUID())),
  /**
   * `voice`: the words were spoken (Talk). The host refuses them with a `MatterBotVoiceRefusal`
   * (409) while the bot's chat or a chat it owns waits on a request, since voice never decides
   * one. Absent: typed, and sent as before.
   */
  source: Schema.optionalKey(Schema.Literal("voice")),
  /** A typed message for one of the bot's topics. Absent, or on an older host: Main. */
  topicId: Schema.optionalKey(ThreadId),
});
export type MatterBotMessageRequest = typeof MatterBotMessageRequest.Type;
/** The request a spoken message was refused for, and the chat that asks. */
export const MatterBotVoiceRefusalRequest = Schema.Struct({
  /** Null when its host could not name it: a linked environment that is older, or unreachable. */
  id: Schema.NullOr(Schema.String),
  /** Null: the bot's own host. Else the linked environment the asking chat lives in. */
  environmentId: Schema.NullOr(Schema.String),
  threadId: Schema.String,
  /** A linked environment's name, as its link shows it. */
  label: Schema.optional(Schema.String),
  /**
   * Set when the asking chat is further than one link away: the bot's task on the machine
   * between, which holds the link on to it.
   */
  via: Schema.optional(
    Schema.Struct({
      environmentId: Schema.String,
      threadId: Schema.String,
      label: Schema.optional(Schema.String),
    }),
  ),
});
export type MatterBotVoiceRefusalRequest = typeof MatterBotVoiceRefusalRequest.Type;
/**
 * Why a spoken message was not sent. `request_waiting`: a request waits (`detail`: its kind,
 * `request`: which). `request_unknown`: a task of the bot's runs in a linked environment that
 * did not answer or could not say (`request` names its chat when known), so the host refuses.
 */
export const MatterBotVoiceRefusal = Schema.Struct({
  error: Schema.Literals(["request_waiting", "request_unknown"]),
  detail: Schema.optional(Schema.Literals(["approval", "question"])),
  request: Schema.optional(MatterBotVoiceRefusalRequest),
});
export type MatterBotVoiceRefusal = typeof MatterBotVoiceRefusal.Type;
/** What a spoken message to the bot would be refused for right now; null for nothing. */
// `version` names the answer: passed back as `?after=`, the host answers once it changes (or
// after 25 s). Absent from a host too old to wait.
export const MatterBotVoiceWait = Schema.Struct({
  waiting: Schema.NullOr(MatterBotVoiceRefusal),
  version: Schema.optionalKey(Schema.String),
});
export type MatterBotVoiceWait = typeof MatterBotVoiceWait.Type;
export const MatterBotHealth = Schema.Struct({
  botId: Schema.String,
  name: Schema.String,
  lastRun: Schema.NullOr(Schema.Struct({ at: Schema.String, outcome: Schema.String })),
  failures24h: Schema.Int,
  turns: Schema.Int,
  cap: Schema.NullOr(Schema.Int),
  parked: Schema.Array(
    Schema.Struct({ id: Schema.String, title: Schema.String, resume: Schema.String }),
  ),
  suggestions: Schema.Array(
    Schema.Union([
      Schema.Struct({ kind: Schema.Literal("cap") }),
      Schema.Struct({ kind: Schema.Literal("routine"), id: Schema.String, title: Schema.String }),
    ]),
  ),
});
export type MatterBotHealth = typeof MatterBotHealth.Type;
export const MatterRetiredBot = Schema.Struct({
  id: MatterBot.fields.id,
  name: editable.name,
  handle: editable.handle,
  archivedAt: TrimmedNonEmptyString,
});
export type MatterRetiredBot = typeof MatterRetiredBot.Type;
export const MatterBotFleetHealthResponse = Schema.Struct({
  health: Schema.Array(MatterBotHealth),
  /** Only present for operators on hosts that support restoring paused bots. */
  restore: Schema.optionalKey(
    Schema.Struct({
      environmentId: EnvironmentId,
      bots: Schema.Array(MatterRetiredBot),
    }),
  ),
});
export type MatterBotFleetHealthResponse = typeof MatterBotFleetHealthResponse.Type;
export const MatterBotWithActivity = Schema.Struct({
  ...MatterBot.fields,
  activity: MatterBotActivity,
  signInSite: Schema.optionalKey(Schema.String),
  /** When the current sign-in hold began: one hold's identity. Absent on older hosts. */
  signInAt: Schema.optionalKey(Schema.String),
  topicsSupported: Schema.optionalKey(Schema.Boolean),
  topicModelsSupported: Schema.optionalKey(Schema.Boolean),
  /** Its computer's primary bot: it leads lists and new conversations. Absent: not primary. */
  primary: Schema.optionalKey(Schema.Literal(true)),
});
export type MatterBotWithActivity = typeof MatterBotWithActivity.Type;
export const MatterBotMessageResult = Schema.Struct({
  threadId: ThreadId,
  delivery: Schema.Literals(["started", "queued", "steered", "restarted"]),
  /** The message this send put in the chat, so a caller can follow the run that answers it. */
  messageId: Schema.optionalKey(MessageId),
});
export type MatterBotMessageResult = typeof MatterBotMessageResult.Type;

export const MatterBotHostStatus = Schema.Struct({
  newBotModelSupported: Schema.optionalKey(Schema.Literal(true)),
  roomRouting: Schema.optionalKey(Schema.Literal(true)),
  /** Whether a bot created here without a choice checks in daily. Absent on older hosts: it does. */
  newBotsCheckInDaily: Schema.optionalKey(Schema.Boolean),
  writable: Schema.Boolean,
  desktop: Schema.Literals(["unsupported", "incomplete", "installed"]),
  browserOnly: Schema.optionalKey(Schema.Boolean),
  desktopApps: Schema.optionalKey(Schema.Boolean),
});
export type MatterBotHostStatus = typeof MatterBotHostStatus.Type;

const px = (maximum: number) => Schema.Int.check(Schema.isBetween({ minimum: 0, maximum }));
const point = { x: px(1279), y: px(799) };

export const MatterBotDesktopProgram = Schema.Literals([
  "files",
  "editor",
  "calculator",
  "terminal",
  "writer",
  "spreadsheet",
]);
export type MatterBotDesktopProgram = typeof MatterBotDesktopProgram.Type;

/** Pixel coordinates refer to the bot's fixed-size private display, regardless of viewer zoom. */
export const MatterBotDesktopAction = Schema.Union([
  Schema.Struct({ type: Schema.Literal("view") }),
  Schema.Struct({ type: Schema.Literal("open"), program: MatterBotDesktopProgram }),
  Schema.Struct({
    type: Schema.Literal("click"),
    ...point,
    button: Schema.optionalKey(Schema.Literals(["left", "right", "double"])),
  }),
  Schema.Struct({ type: Schema.Literal("move"), ...point }),
  Schema.Struct({ type: Schema.Literal("drag"), ...point, toX: point.x, toY: point.y }),
  Schema.Struct({
    type: Schema.Literal("scroll"),
    ...point,
    direction: Schema.Literals(["up", "down", "left", "right"]),
    steps: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 20 })),
  }),
  Schema.Struct({
    type: Schema.Literal("type"),
    text: Schema.NonEmptyString.check(Schema.isMaxLength(2048), Schema.isPattern(/^[^\x00]+$/)),
  }),
  Schema.Struct({
    type: Schema.Literal("key"),
    key: Schema.String.check(
      Schema.isPattern(
        /^(?:(?:ctrl|alt|shift)\+){0,3}(?:[a-z0-9]|F(?:[1-9]|1[0-2])|Tab|Return|space|Escape|Delete|BackSpace|Home|End|Left|Right|Up|Down|Page_Up|Page_Down|plus|minus|equal|slash|period)$/,
      ),
    ),
  }),
]);
export type MatterBotDesktopAction = typeof MatterBotDesktopAction.Type;

export const MATTER_DESKTOP_FILE_BYTES = 8 * 1024 * 1024;
export const MatterDesktopFilename = Schema.String.check(
  Schema.isMaxLength(160),
  Schema.isPattern(
    /^[^./\\:\p{C}\s][^/\\:\p{C}]*\.(?:txt|md|json|pdf|rtf|csv|tsv|odt|ods|odp|docx|xlsx|pptx|png|jpe?g|webp|gif)$/iu,
  ),
);
/** Deletes the file as listed: one saved over it since is kept. */
export const MatterDesktopDeleteRequest = Schema.Struct({
  name: MatterDesktopFilename,
  revision: Schema.String.check(Schema.isPattern(/^[0-9a-f]{64}$/)),
});
export type MatterDesktopDeleteRequest = typeof MatterDesktopDeleteRequest.Type;
export const MATTER_DESKTOP_ARCHIVE_LIMIT = 20;
const desktopRevision = Schema.String.check(Schema.isPattern(/^[0-9a-f]{64}$/));
export const MatterDesktopFile = Schema.Struct({
  name: MatterDesktopFilename,
  bytes: Schema.Int,
  updatedAt: Schema.String,
  revision: Schema.optionalKey(desktopRevision),
});
export type MatterDesktopFile = typeof MatterDesktopFile.Type;
export const MatterDesktopDocuments = Schema.Struct({
  files: Schema.Array(MatterDesktopFile),
  truncated: Schema.Boolean,
  canExportArchive: Schema.optionalKey(Schema.Boolean),
  canDelete: Schema.optionalKey(Schema.Boolean),
});
export type MatterDesktopDocuments = typeof MatterDesktopDocuments.Type;
export const MatterDesktopArchiveRequest = Schema.Struct({
  files: Schema.Array(
    Schema.Struct({
      ...MatterDesktopFile.fields,
      bytes: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: MATTER_DESKTOP_FILE_BYTES })),
      updatedAt: Schema.String.check(Schema.isMaxLength(32)),
      revision: desktopRevision,
    }),
  ).check(Schema.isMinLength(1), Schema.isMaxLength(MATTER_DESKTOP_ARCHIVE_LIMIT)),
});
export type MatterDesktopArchiveRequest = typeof MatterDesktopArchiveRequest.Type;
export const MatterDesktopTransfer = Schema.Struct({
  name: MatterDesktopFilename,
  data: Schema.String.check(Schema.isMaxLength(4 * Math.ceil(MATTER_DESKTOP_FILE_BYTES / 3))),
});
export type MatterDesktopTransfer = typeof MatterDesktopTransfer.Type;

export const MatterBotComputerState = Schema.Struct({
  botName: Schema.optional(Schema.String),
  awake: Schema.optionalKey(Schema.Boolean),
  desktopApps: Schema.optionalKey(Schema.Boolean),
  /** The host opens the bot's Documents without desktop apps, for files its browser downloads. */
  documents: Schema.optionalKey(Schema.Boolean),
  appsOpen: Schema.optionalKey(Schema.Boolean),
  recoverControl: Schema.optionalKey(Schema.String),
  viewers: Schema.optionalKey(Schema.Number),
  mode: Schema.optionalKey(Schema.Literals(["desktop", "browser"])),
  egress: Schema.NullOr(Schema.String),
  peers: Schema.Array(Schema.Struct({ environmentId: Schema.String, label: Schema.String })),
  controller: Schema.Literals(["bot", "you", "another-device"]),
  site: Schema.NullOr(Schema.String),
  /** Hostname of the page the bot's browser shows. */
  host: Schema.optionalKey(Schema.NullOr(Schema.String)),
  sleepReason: Schema.optionalKey(MatterBotComputerSleepReason),
});
export type MatterBotComputerState = typeof MatterBotComputerState.Type;

// The embedded phone viewer uses the same allowlist before it passes text to the remote surface.
export const MATTER_COMPUTER_TEXT =
  /^[\t\r\n\u0020-\u007e\u00a0-\u2029\u202f-\u2065\u206a-\ud7ff\ue000-\ufffd\u{10000}-\u{10ffff}]{1,512}$/u;
export function isMatterComputerText(value: unknown, singleLine = false): value is string {
  return (
    typeof value === "string" &&
    value.length <= 1024 &&
    MATTER_COMPUTER_TEXT.test(value) &&
    (!singleLine || !/[\t\r\n\u2028\u2029]/u.test(value))
  );
}

export function matterBotComputerViewerUrl(
  origin: string,
  bot: string,
  ticket: string,
  input: boolean,
  keyboard: string,
  enter: string,
  touch?: {
    readonly fit: string;
    readonly actual: string;
    readonly pan: string;
    readonly trackpad?: string;
    readonly centerPointer?: string;
    readonly gestures?: string;
    readonly phoneText?: "1";
  },
  labels?: {
    readonly back: string;
    readonly forward: string;
    readonly reload: string;
    readonly site: string;
    readonly tabs: string;
    readonly mainChat?: string;
    readonly topic?: string;
    readonly new: string;
    readonly close: string;
    readonly problem: string;
    readonly viewportOrigin?: string;
  },
  apps = false,
) {
  const viewer = new URL("/api/mattr/bot-computer-view/viewer", origin);
  viewer.hash = new URLSearchParams({
    bot,
    ticket,
    input: input ? "1" : "0",
    keyboard,
    enter,
    ...touch,
    ...labels,
    ...(apps ? { apps: "1" } : {}),
  }).toString();
  return viewer.href;
}

/**
 * A short fingerprint of a bot's role prompt, so a client can tell an unedited preset's
 * instructions (it hashes its own presets the same way) without the host sending the prompt.
 */
export function matterBotRoleKey(rolePrompt: string): string {
  let hash = 0x811c9dc5;
  const text = rolePrompt.trim();
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return `${text.length.toString(36)}-${hash.toString(36)}`;
}
