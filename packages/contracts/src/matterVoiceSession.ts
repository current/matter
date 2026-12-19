import * as Schema from "effect/Schema";

const id = Schema.NonEmptyString;
const seq = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0));
export const MATTER_VOICE_ENDPOINTS = {
  fast: { quietMs: 1200, revisionMs: 150 },
  balanced: { quietMs: 1700, revisionMs: 300 },
  patient: { quietMs: 2500, revisionMs: 500 },
} as const;
export const MatterVoiceSessionKey = Schema.Struct({
  environmentId: id,
  ownerId: id,
  sessionId: id,
  epoch: seq,
});
export type MatterVoiceSessionKey = typeof MatterVoiceSessionKey.Type;
export const MatterVoiceResume = Schema.Struct({
  ...MatterVoiceSessionKey.fields,
  resumeHandle: id,
  micSeq: seq,
  eventSeq: seq,
  playedSamples: seq,
});
export type MatterVoiceResume = typeof MatterVoiceResume.Type;
export const MatterVoiceStart = Schema.Struct({
  version: Schema.Literal(2),
  mode: Schema.Literals(["live", "takeTurns"]),
  endpointPreset: Schema.Literals(["fast", "balanced", "patient"]),
  bargeIn: Schema.Boolean,
  routeClass: id,
  processingActive: Schema.Boolean,
  inputFormat: Schema.Literal("pcm16_16000"),
  captureReady: Schema.Boolean,
  language: Schema.optionalKey(id),
  expectedBotId: Schema.optionalKey(id),
  resume: Schema.optionalKey(MatterVoiceResume),
});
export type MatterVoiceStart = typeof MatterVoiceStart.Type;
export const MatterVoiceReady = Schema.Struct({
  ...MatterVoiceResume.fields,
  version: Schema.Literal(2),
  captureReady: Schema.Boolean,
  recognitionReady: Schema.Boolean,
  playbackReady: Schema.Boolean,
  mode: MatterVoiceStart.fields.mode,
  language: Schema.Literal("en"),
  muted: Schema.Boolean,
});
export type MatterVoiceReady = typeof MatterVoiceReady.Type;
export const MatterVoiceOutcome = Schema.Literals([
  "drained",
  "interrupted",
  "failed",
  "cancelled",
]);
export const MatterVoiceWork = Schema.Struct({
  type: Schema.Literal("work"),
  taskId: id,
  title: Schema.optionalKey(Schema.String),
  turnId: seq,
  environmentId: id,
  threadId: id,
  runId: id,
  revision: seq,
  status: Schema.Literals([
    "queued",
    "running",
    "needsInput",
    "cancelling",
    "cancelled",
    "completed",
    "failed",
  ]),
  summary: Schema.String,
  requestId: Schema.optionalKey(id),
});
export type MatterVoiceWork = typeof MatterVoiceWork.Type;
export const MatterVoiceCommand = Schema.Union([
  Schema.Struct({ type: Schema.Literal("cancel-work"), taskId: id }),
  Schema.Struct({ type: Schema.Literal("mute"), muted: Schema.Boolean }),
  Schema.Struct({ type: Schema.Literals(["stop-speech", "end-call", "pong"]) }),
]);
export const MATTER_VOICE_START_FIXTURE = {
  version: 2,
  mode: "live",
  endpointPreset: "balanced",
  bargeIn: true,
  routeClass: "headphones",
  processingActive: true,
  captureReady: true,
  inputFormat: "pcm16_16000",
} as const satisfies MatterVoiceStart;
