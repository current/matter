import * as Schema from "effect/Schema";
import { MatterVoiceWork } from "./matterVoiceSession.ts";

export const MATTER_GLOBAL_VOICE_VERSION = 1;
export const MatterGlobalVoiceOrigin = Schema.Literals(["global", "thread"]);
export type MatterGlobalVoiceOrigin = typeof MatterGlobalVoiceOrigin.Type;
export const MatterGlobalVoiceInputMode = Schema.Literals(["hands_free", "ptt"]);
export type MatterGlobalVoiceInputMode = typeof MatterGlobalVoiceInputMode.Type;
const id = Schema.NonEmptyString;
export const MatterGlobalVoiceTarget = Schema.Union([
  Schema.Struct({ kind: Schema.Literal("general") }),
  Schema.Struct({
    kind: Schema.Literal("primary_bot"),
    environmentId: id,
    expectedBotId: id,
    botName: id,
    hostLabel: id,
  }),
]);
export type MatterGlobalVoiceTarget = typeof MatterGlobalVoiceTarget.Type;
export const MatterGlobalVoiceShortcut = Schema.Union([
  Schema.Literals(["right-option", "off"]),
  Schema.Struct({ kind: Schema.Literal("custom"), accelerator: id }),
]);
export type MatterGlobalVoiceShortcut = typeof MatterGlobalVoiceShortcut.Type;
export const MatterGlobalVoiceSettings = Schema.Struct({
  version: Schema.Literal(MATTER_GLOBAL_VOICE_VERSION),
  shortcut: MatterGlobalVoiceShortcut,
  target: MatterGlobalVoiceTarget,
  allowIslandOverride: Schema.Boolean,
});
export type MatterGlobalVoiceSettings = typeof MatterGlobalVoiceSettings.Type;
export const DEFAULT_MATTER_GLOBAL_VOICE_SETTINGS: MatterGlobalVoiceSettings = {
  version: 1,
  shortcut: "right-option",
  target: { kind: "general" },
  allowIslandOverride: true,
};
export const MatterGlobalVoiceCapabilities = Schema.Struct({
  globalVoiceVersion: Schema.Literal(1),
  voiceSessionVersion: Schema.optionalKey(Schema.Literal(2)),
  sessionId: id,
});
export type MatterGlobalVoiceCapabilities = typeof MatterGlobalVoiceCapabilities.Type;
export const MatterGlobalVoiceStart = Schema.Struct({
  ...MatterGlobalVoiceCapabilities.fields,
  origin: Schema.Literal("global"),
  activeThreadId: Schema.Null,
  inputMode: MatterGlobalVoiceInputMode,
  target: MatterGlobalVoiceTarget,
});
export type MatterGlobalVoiceStart = typeof MatterGlobalVoiceStart.Type;

export const MatterGlobalVoiceDestination = Schema.Struct({
  environmentId: id,
  threadId: id,
  displayName: id,
  hostLabel: Schema.optionalKey(id),
  projectId: Schema.optionalKey(id),
});
export type MatterGlobalVoiceDestination = typeof MatterGlobalVoiceDestination.Type;
export const MatterGlobalVoiceReceipt = Schema.Struct({
  ...MatterGlobalVoiceDestination.fields,
  delivery: Schema.Literals(["started", "steered", "queued", "waiting", "failed", "unknown"]),
  messageId: Schema.optionalKey(id),
  runId: Schema.optionalKey(id),
});
export type MatterGlobalVoiceReceipt = typeof MatterGlobalVoiceReceipt.Type;
export const MatterGlobalVoiceOperation = Schema.Literals([
  "send_to_thread",
  "thread_status",
  "list_threads",
  "launch_thread",
  "primary_bot_turn",
]);
export type MatterGlobalVoiceOperation = typeof MatterGlobalVoiceOperation.Type;
const correlation = {
  sessionId: id,
  turnId: Schema.Int,
  actionId: id,
  operation: MatterGlobalVoiceOperation,
  /** Absolute Unix time in milliseconds. */
  deadlineMs: Schema.Finite,
};
export const MatterGlobalVoiceActionRequest = Schema.Struct({
  type: Schema.Literal("global-action"),
  ...correlation,
  /** Resolve is read-only, including for speculative turns. */
  phase: Schema.Literals(["resolve", "execute"]),
  target: MatterGlobalVoiceTarget,
  query: Schema.optionalKey(Schema.String),
  text: Schema.optionalKey(Schema.String),
  destination: Schema.optionalKey(MatterGlobalVoiceDestination),
  environmentId: Schema.optionalKey(id),
  projectId: Schema.optionalKey(id),
  provider: Schema.optionalKey(id),
});
export type MatterGlobalVoiceActionRequest = typeof MatterGlobalVoiceActionRequest.Type;
export const MatterGlobalVoiceActionResult = Schema.Struct({
  type: Schema.Literal("global-action-result"),
  ...correlation,
  outcome: Schema.Literals(["ok", "choice", "unavailable", "failed", "unknown"]),
  summary: Schema.String,
  receipt: Schema.optionalKey(MatterGlobalVoiceReceipt),
  candidates: Schema.optionalKey(Schema.Array(MatterGlobalVoiceDestination)),
});
export type MatterGlobalVoiceActionResult = typeof MatterGlobalVoiceActionResult.Type;
export const MatterGlobalVoiceActionCancel = Schema.Struct({
  type: Schema.Literal("global-action-cancel"),
  sessionId: id,
  turnId: Schema.Int,
  actionId: id,
});
export type MatterGlobalVoiceActionCancel = typeof MatterGlobalVoiceActionCancel.Type;
export const MatterGlobalVoiceProgress = Schema.Struct({
  type: Schema.Literal("global-progress"),
  sessionId: id,
  turnId: Schema.Int,
  state: Schema.Literals(["acting", "choosing"]),
  actionPill: id,
});
export type MatterGlobalVoiceProgress = typeof MatterGlobalVoiceProgress.Type;

export const MatterGlobalVoicePresentation = Schema.Struct({
  sessionId: id,
  state: Schema.Literals([
    "connecting",
    "listening",
    "thinking",
    "acting",
    "choosing",
    "speaking",
    "receipt",
    "error",
  ]),
  inputMode: MatterGlobalVoiceInputMode,
  targetLabel: id,
  caption: Schema.String,
  tentative: Schema.Boolean,
  actionPill: Schema.NullOr(Schema.String),
  work: Schema.optionalKey(Schema.Array(MatterVoiceWork)),
  notice: Schema.optionalKey(Schema.NullOr(Schema.Literals(["idle-warning", "reconnecting"]))),
  receiptTarget: Schema.NullOr(MatterGlobalVoiceDestination),
  muted: Schema.Boolean,
  held: Schema.Boolean,
  escapeSupported: Schema.Boolean,
  level: Schema.Finite,
});
export type MatterGlobalVoicePresentation = typeof MatterGlobalVoicePresentation.Type;

export const MatterGlobalVoiceCommand = Schema.Union([
  Schema.Struct({
    type: Schema.Literal("global-configure"),
    settings: MatterGlobalVoiceSettings,
    reserved: Schema.optionalKey(Schema.Array(id)),
    microphoneBusy: Schema.optionalKey(Schema.Boolean),
  }),
  Schema.Struct({
    type: Schema.Literal("global-microphone"),
    busy: Schema.Boolean,
    dictating: Schema.optionalKey(Schema.Boolean),
  }),
  Schema.Struct({ type: Schema.Literal("global-request-permission") }),
  MatterGlobalVoiceActionResult,
]);
export type MatterGlobalVoiceCommand = typeof MatterGlobalVoiceCommand.Type;
export type MatterGlobalVoiceConfigurationResult = {
  readonly ok: boolean;
  readonly error: string | null;
};
export type MatterGlobalVoiceHostEvent =
  | (MatterGlobalVoiceStart & { readonly type: "starting" })
  | { readonly type: "global-ended"; readonly sessionId: string }
  | { readonly type: "global-configuration-error"; readonly message: string }
  | MatterGlobalVoiceActionRequest
  | MatterGlobalVoiceActionCancel;

const exampleDestination = {
  environmentId: "mac",
  threadId: "lead",
  displayName: "Main thread",
  hostLabel: "Mac",
};
const exampleAction = {
  sessionId: "voice-1",
  turnId: 1,
  actionId: "send-1",
  operation: "send_to_thread",
  deadlineMs: 1800000000000,
} as const;
export const MATTER_GLOBAL_VOICE_FIXTURES = {
  settings: DEFAULT_MATTER_GLOBAL_VOICE_SETTINGS,
  start: {
    globalVoiceVersion: 1,
    sessionId: "voice-1",
    origin: "global",
    activeThreadId: null,
    inputMode: "hands_free",
    target: { kind: "general" },
  } satisfies MatterGlobalVoiceStart,
  request: {
    type: "global-action",
    ...exampleAction,
    phase: "execute",
    target: { kind: "general" },
    destination: exampleDestination,
    text: "Check the primary bot.",
  } satisfies MatterGlobalVoiceActionRequest,
  result: {
    type: "global-action-result",
    ...exampleAction,
    outcome: "ok",
    summary: "Sent to Main thread",
    receipt: { ...exampleDestination, delivery: "started", messageId: "msg-1" },
  } satisfies MatterGlobalVoiceActionResult,
  presentation: {
    sessionId: "voice-1",
    state: "acting",
    targetLabel: "General Assistant",
    inputMode: "hands_free",
    caption: "Check the primary bot.",
    tentative: false,
    actionPill: "Sending · Main thread · Mac",
    receiptTarget: null,
    muted: false,
    held: false,
    escapeSupported: false,
    level: 0,
  } satisfies MatterGlobalVoicePresentation,
};

export const decodeMatterGlobalVoiceFrame = Schema.decodeUnknownSync(
  Schema.Union([
    MatterGlobalVoiceActionRequest,
    MatterGlobalVoiceActionCancel,
    MatterGlobalVoiceProgress,
  ]),
);
