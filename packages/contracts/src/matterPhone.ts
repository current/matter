import * as Schema from "effect/Schema";

import { ThreadId, TrimmedNonEmptyString } from "./baseSchemas.ts";

/** Matter's phone-calls add-on: agents place outbound calls through a Twilio-compatible API. */
export const MATTER_PHONE_ADDON_ID = "matter-phone";

export const PhoneProvider = Schema.Literals(["signalwire", "twilio"]);
export type PhoneProvider = typeof PhoneProvider.Type;

/** The call's voice engine: Gemini Live on Google's free tier, or Deepgram Voice Agent. */
export const PhoneVoiceEngine = Schema.Literals(["gemini", "deepgram"]);
export type PhoneVoiceEngine = typeof PhoneVoiceEngine.Type;

export const PhoneCallStatus = Schema.Literals([
  "dialing",
  "ringing",
  "in-progress",
  "on-hold",
  "taken-over",
  "completed",
  "failed",
  "canceled",
]);
export type PhoneCallStatus = typeof PhoneCallStatus.Type;

export const PhoneCallOutcome = Schema.Literals([
  "success",
  "partial",
  "failed",
  "no-answer",
  "busy",
  "voicemail",
  "canceled",
  "taken-over",
]);
export type PhoneCallOutcome = typeof PhoneCallOutcome.Type;

/** Whether the user's phone picked up after Take over; "ringing" until the provider says. */
export const PhoneTransferState = Schema.Literals(["ringing", "answered", "no-answer", "failed"]);
export type PhoneTransferState = typeof PhoneTransferState.Type;

export const PhoneCallTransfer = Schema.Struct({
  /** The number Take over rang. */
  to: Schema.String,
  state: PhoneTransferState,
});
export type PhoneCallTransfer = typeof PhoneCallTransfer.Type;

export const PhoneTranscriptLine = Schema.Struct({
  at: Schema.String,
  /** assistant: Matter's voice; other: whoever answered; system: keys pressed, holds, notes. */
  speaker: Schema.Literals(["assistant", "other", "system"]),
  text: Schema.String,
});
export type PhoneTranscriptLine = typeof PhoneTranscriptLine.Type;

export const PhoneCall = Schema.Struct({
  id: Schema.String,
  threadId: Schema.NullOr(ThreadId),
  botId: Schema.NullOr(Schema.String),
  to: Schema.String,
  recipientName: Schema.String,
  objective: Schema.String,
  callerId: Schema.String,
  engine: PhoneVoiceEngine,
  status: PhoneCallStatus,
  createdAt: Schema.String,
  answeredAt: Schema.NullOr(Schema.String),
  endedAt: Schema.NullOr(Schema.String),
  transcript: Schema.Array(PhoneTranscriptLine),
  /** A question the voice agent asked the user and is still waiting on. */
  pendingQuestion: Schema.NullOr(Schema.String),
  summary: Schema.NullOr(Schema.String),
  outcome: Schema.NullOr(PhoneCallOutcome),
  hasRecording: Schema.Boolean,
  error: Schema.NullOr(Schema.String),
  /** Set by Take over; absent on calls never handed to the user and on older records. */
  transfer: Schema.optionalKey(PhoneCallTransfer),
  /**
   * "user" when the user ended the call from Matter. The outcome stays one every client knows
   * ("partial", or "canceled" before an answer), so this is what says who ended it.
   */
  endedBy: Schema.optionalKey(Schema.Literal("user")),
  /**
   * When the server last changed anything on the call (its recording included), later on every
   * change. Absent from servers and records older than the field.
   */
  updatedAt: Schema.optionalKey(Schema.String),
});
export type PhoneCall = typeof PhoneCall.Type;

/** An answered call the user hung up from Matter before the assistant finished. */
export const isPhoneCallHungUpByUser = (call: Pick<PhoneCall, "outcome" | "endedBy">) =>
  call.endedBy === "user" && call.outcome === "partial";

type PhoneCallPicture = Pick<
  PhoneCall,
  "endedAt" | "summary" | "transcript" | "hasRecording" | "updatedAt"
>;

/**
 * Whether `next` (an action's reply, a call list) is older than `current`, which the event stream
 * delivered. The server's `updatedAt` decides; without it, a transcript only grows, a recording
 * stays and an ended call stays ended.
 */
export function isPhoneCallBehind(next: PhoneCallPicture, current: PhoneCallPicture): boolean {
  if (next.updatedAt !== undefined && current.updatedAt !== undefined)
    return next.updatedAt < current.updatedAt;
  if (current.endedAt !== null && next.endedAt === null) return true;
  if (current.summary !== null && next.summary === null && next.endedAt !== null) return true;
  if (current.hasRecording && !next.hasRecording) return true;
  const nextLast = next.transcript.at(-1)?.at ?? "";
  const currentLast = current.transcript.at(-1)?.at ?? "";
  return (
    nextLast < currentLast ||
    (nextLast === currentLast && next.transcript.length < current.transcript.length)
  );
}

/** The thread message a finished call is reported in: `matter-phone:result:<call id>`. */
const PHONE_RESULT_MESSAGE_PREFIX = "matter-phone:result:";
export const phoneResultMessageId = (callId: string) => `${PHONE_RESULT_MESSAGE_PREFIX}${callId}`;
/**
 * A follow-up to that message, posted when how the call went changed after it (a transfer the
 * provider settled later): `matter-phone:update:<call id>:<what it changed to>`.
 */
const PHONE_RESULT_UPDATE_PREFIX = "matter-phone:update:";
export const phoneResultUpdateMessageId = (callId: string, change: string) =>
  `${PHONE_RESULT_UPDATE_PREFIX}${callId}:${change}`;
/** The call a thread message reports (its result, or a follow-up to it), or null for any other message. */
export const phoneResultCallId = (messageId: string): string | null =>
  messageId.startsWith(PHONE_RESULT_MESSAGE_PREFIX)
    ? messageId.slice(PHONE_RESULT_MESSAGE_PREFIX.length) || null
    : messageId.startsWith(PHONE_RESULT_UPDATE_PREFIX)
      ? messageId.slice(PHONE_RESULT_UPDATE_PREFIX.length).split(":")[0] || null
      : null;

export const isPhoneCallLive = (call: Pick<PhoneCall, "status">) =>
  call.status === "dialing" ||
  call.status === "ringing" ||
  call.status === "in-progress" ||
  call.status === "on-hold";

export const PhoneCallerId = Schema.Struct({
  number: Schema.String,
  label: Schema.optionalKey(Schema.String),
});
export type PhoneCallerId = typeof PhoneCallerId.Type;

/** Non-secret settings, kept in the add-on's config. The API token lives in secret storage. */
export const PhoneSettings = Schema.Struct({
  provider: PhoneProvider,
  engine: PhoneVoiceEngine,
  /** SignalWire space host (`example.signalwire.com`); unused for Twilio. */
  space: Schema.String,
  /** Twilio Account SID or SignalWire Project ID. */
  accountId: Schema.String,
  /** The purchased number calls come from by default. */
  fromNumber: Schema.String,
  /** HTTPS origin the provider reaches the phone listener on; empty uses the Tailscale Funnel. */
  publicBaseUrl: Schema.String,
  /** How the assistant names the person it calls for. */
  callerName: Schema.String,
  /** Numbers verified with the provider, usable as caller ID and to take over a call. */
  callerIds: Schema.Array(PhoneCallerId),
  /** Where Take over rings: one of the verified numbers. */
  takeoverNumber: Schema.String,
  maxMinutes: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 60 })),
  consentAcceptedAt: Schema.NullOr(Schema.String),
});
export type PhoneSettings = typeof PhoneSettings.Type;

export const DEFAULT_PHONE_SETTINGS: PhoneSettings = {
  provider: "signalwire",
  engine: "gemini",
  space: "",
  accountId: "",
  fromNumber: "",
  publicBaseUrl: "",
  callerName: "",
  callerIds: [],
  takeoverNumber: "",
  maxMinutes: 20,
  consentAcceptedAt: null,
};

export const PhoneFunnelStatus = Schema.Struct({
  available: Schema.Boolean,
  on: Schema.Boolean,
  url: Schema.NullOr(Schema.String),
  detail: Schema.optionalKey(Schema.String),
});
export type PhoneFunnelStatus = typeof PhoneFunnelStatus.Type;

export const PhoneSettingsResponse = Schema.Struct({
  settings: PhoneSettings,
  tokenConfigured: Schema.Boolean,
  geminiConfigured: Schema.Boolean,
  deepgramConfigured: Schema.Boolean,
  funnel: PhoneFunnelStatus,
});
export type PhoneSettingsResponse = typeof PhoneSettingsResponse.Type;

export type PhoneSetupStep =
  | "consent"
  | "account"
  | "token"
  | "number"
  | "voice-key"
  | "public-url";

/** The first thing calls still wait on, or null once an agent can place one. */
export function phoneSetupMissing(state: PhoneSettingsResponse): PhoneSetupStep | null {
  const { settings } = state;
  if (settings.consentAcceptedAt === null) return "consent";
  if (settings.accountId === "" || (settings.provider === "signalwire" && settings.space === "")) {
    return "account";
  }
  if (!state.tokenConfigured) return "token";
  if (settings.fromNumber === "") return "number";
  if (!(settings.engine === "gemini" ? state.geminiConfigured : state.deepgramConfigured)) {
    return "voice-key";
  }
  return settings.publicBaseUrl === "" && !state.funnel.available ? "public-url" : null;
}

export const PhoneSettingsPatch = Schema.Struct({
  provider: Schema.optionalKey(PhoneProvider),
  engine: Schema.optionalKey(PhoneVoiceEngine),
  space: Schema.optionalKey(Schema.String),
  accountId: Schema.optionalKey(Schema.String),
  fromNumber: Schema.optionalKey(Schema.String),
  publicBaseUrl: Schema.optionalKey(Schema.String),
  callerName: Schema.optionalKey(Schema.String),
  callerIds: Schema.optionalKey(Schema.Array(PhoneCallerId)),
  takeoverNumber: Schema.optionalKey(Schema.String),
  maxMinutes: Schema.optionalKey(PhoneSettings.fields.maxMinutes),
  /** Write-only; an empty string clears it. */
  token: Schema.optionalKey(Schema.String),
  /** Write-only Google AI key for Gemini Live; an empty string clears it. */
  geminiApiKey: Schema.optionalKey(Schema.String),
  acceptConsent: Schema.optionalKey(Schema.Boolean),
});
export type PhoneSettingsPatch = typeof PhoneSettingsPatch.Type;

export const PhoneVerifyStartRequest = Schema.Struct({ number: TrimmedNonEmptyString });
export const PhoneVerifyConfirmRequest = Schema.Struct({
  number: TrimmedNonEmptyString,
  verificationId: TrimmedNonEmptyString,
  code: TrimmedNonEmptyString,
});
export const PhoneInstructRequest = Schema.Struct({
  text: TrimmedNonEmptyString.check(Schema.isMaxLength(2000)),
});
export const PhoneFunnelRequest = Schema.Struct({ on: Schema.Boolean });

export const PhoneCallEvent = Schema.Struct({ type: Schema.Literal("call"), call: PhoneCall });
export type PhoneCallEvent = typeof PhoneCallEvent.Type;

/** The blocked-number rules, shared so the client can explain a refusal. */
export const PHONE_BLOCKED_REASON = {
  emergency: "Emergency and crisis numbers can't be called.",
  shortCode: "Short codes and service numbers can't be called.",
  premium: "Premium-rate numbers can't be called.",
  international: "Only US numbers can be called for now.",
  invalid: "That isn't a valid phone number.",
} as const;
export type PhoneBlockedReason = keyof typeof PHONE_BLOCKED_REASON;

/**
 * A dialable US number in E.164, or why it is refused. Emergency (911, 988, 933), N11 service
 * codes, short codes, premium 900/976 and anything outside +1 are blocked.
 */
export function checkPhoneNumber(
  raw: string,
):
  | { readonly ok: true; readonly e164: string }
  | { readonly ok: false; readonly reason: PhoneBlockedReason } {
  const trimmed = raw.trim();
  const digits = trimmed.replace(/[^\d]/g, "");
  if (/^(911|988|933|112|999)$/.test(digits)) return { ok: false, reason: "emergency" };
  if (digits.length > 0 && digits.length <= 6) return { ok: false, reason: "shortCode" };
  if (trimmed.startsWith("+") && !trimmed.startsWith("+1"))
    return { ok: false, reason: "international" };
  if (trimmed.startsWith("011")) return { ok: false, reason: "international" };
  const national = digits.length === 11 && digits.startsWith("1") ? digits.slice(1) : digits;
  if (national.length !== 10) return { ok: false, reason: "invalid" };
  const area = national.slice(0, 3);
  const exchange = national.slice(3, 6);
  if (/^[01]/.test(area) || /^[01]/.test(exchange)) return { ok: false, reason: "invalid" };
  if (area === "900" || area === "976" || exchange === "976")
    return { ok: false, reason: "premium" };
  if (/^\d11$/.test(area) || /^\d11$/.test(exchange)) return { ok: false, reason: "shortCode" };
  return { ok: true, e164: `+1${national}` };
}

/** "+16085550142" as "(608) 555-0142"; anything that isn't a US number stays as it is. */
export function formatPhoneNumber(number: string): string {
  const match = /^\+?1?(\d{3})(\d{3})(\d{4})$/.exec(number.replace(/[\s().-]/g, ""));
  return match ? `(${match[1]}) ${match[2]}-${match[3]}` : number;
}
