// oxlint-disable effecttsgo/node-builtin-import, effecttsgo/global-timers, effecttsgo/global-date, effecttsgo/global-date-in-effect, effecttsgo/global-timers-in-effect, effecttsgo/global-json-in-effect -- A live phone call is driven by provider callbacks and socket events at the adapter boundary, not fibers.
import * as NodeChildProcess from "node:child_process";
import * as NodeCrypto from "node:crypto";
import * as NodeFSP from "node:fs/promises";
import * as NodeHttp from "node:http";
import * as NodePath from "node:path";

import * as NodeHttpServer from "@effect/platform-node/NodeHttpServer";
import { CommandId, MessageId, type ThreadId } from "@t3tools/contracts/baseSchemas";
import type { AddonRuntimeStatus } from "@t3tools/contracts/matterAddons";
import {
  checkPhoneNumber,
  DEFAULT_PHONE_SETTINGS,
  formatPhoneNumber,
  isPhoneCallHungUpByUser,
  isPhoneCallLive,
  MATTER_PHONE_ADDON_ID,
  PHONE_BLOCKED_REASON,
  phoneResultMessageId,
  phoneResultUpdateMessageId,
  phoneSetupMissing,
  PhoneCall,
  type PhoneCallEvent,
  type PhoneCallOutcome,
  type PhoneFunnelStatus,
  type PhoneSettings,
  type PhoneSettingsPatch,
  type PhoneSettingsResponse,
  type PhoneTranscriptLine,
  type PhoneTransferState,
} from "@t3tools/contracts/matterPhone";
import * as ByteSize from "effect/ByteSize";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as PubSub from "effect/PubSub";
import * as Queue from "effect/Queue";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";
import * as HttpIncomingMessage from "effect/http/HttpIncomingMessage";
import * as HttpRouter from "effect/http/HttpRouter";
import * as HttpServerRequest from "effect/http/HttpServerRequest";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import * as Socket from "effect/socket/Socket";

import { resolveSpeechPostProcessingModelSelection } from "@t3tools/shared/serverSettings";

import * as AddonConfigService from "../../bots/AddonConfigService.ts";
import { readBody } from "../../bots/matterHttp.ts";
import * as ServerConfig from "../../config.ts";
import * as StateFile from "../stateFile.ts";
import { writeFileDurably } from "../writeFileDurably.ts";
import * as ThreadManagementService from "../../orchestration-v2/ThreadManagementService.ts";
import * as ProviderRegistry from "../../provider/ProviderRegistry.ts";
import * as ServerSettings from "../../serverSettings.ts";
import * as TextGeneration from "../../textGeneration/TextGeneration.ts";
import * as VoiceTtsService from "../../voiceAssistant/VoiceTtsService.ts";
import {
  fallbackOutcome,
  isTerminalStatus,
  nextCallStatus,
  transferStateFor,
  type PhoneCallEvent as CallStep,
} from "./callState.ts";
import {
  confirmCallerIdVerification,
  dialTwiml,
  hangupTwiml,
  isLamlUnanswered,
  isValidLamlSignature,
  mediaSignatureUrls,
  LAML_REQUEST_MS,
  makeLamlClient,
  startCallerIdVerification,
  streamTwiml,
  type LamlCall,
  type LamlClient,
  type LamlCredentials,
} from "./laml.ts";
import { CallRecorder } from "./phoneRecording.ts";
import {
  callSummaryPrompt,
  geminiCallSummary,
  parseCallSummary,
  type CallEnding,
  type CallSummary,
} from "./phoneSummary.ts";
import { funnelArgs, readFunnelStatus, type RunTailscale } from "./phoneFunnel.ts";
import { GeminiLiveAgent } from "./geminiLiveAgent.ts";
import {
  DeepgramVoiceAgent,
  type PhoneCallBrief,
  type PhoneEngineOptions,
  type PhoneVoiceEngine,
} from "./phoneVoiceAgent.ts";

const PHONE_LISTENER_DEFAULT_PORT = 8787;
const CALLS_FILE = "matter-phone-calls.json";
const SECRETS_FILE = "matter-phone-secrets.json";
const RECORDINGS_DIR = "matter-phone-recordings";
const MAX_STORED_CALLS = 200;
const MAX_TRANSCRIPT_LINES = 600;
/** The provider's webhooks are short forms. */
const WEBHOOK_MAX_BYTES = 64 * 1024;

export class PhoneError extends Schema.TaggedError<PhoneError>()("PhoneError", {
  reason: Schema.Literals([
    "disabled",
    "not_configured",
    "consent_required",
    "blocked",
    "busy",
    "not_found",
    "not_live",
    "provider",
    "invalid_request",
    "storage",
  ]),
  message: Schema.String,
}) {}

const fail = (reason: PhoneError["reason"], message: string) =>
  Effect.fail(new PhoneError({ reason, message }));

export interface PlaceCallInput {
  readonly threadId: ThreadId | null;
  readonly botId: string | null;
  readonly to: string;
  readonly recipientName: string;
  readonly objective: string;
  readonly context?: string | undefined;
  readonly constraints?: string | undefined;
  readonly callerId?: string | undefined;
}

const callEntries = { key: "calls", decode: Schema.decodeUnknownSync(PhoneCall) };
interface StoredCall extends PhoneCall {
  readonly callSid?: string | null;
  /** The SID the provider gave the call after Take over's redirect, when it gave a new one. */
  readonly redirectSid?: string | null;
  /** The leg Take over dialed, once a callback named it. */
  readonly legSid?: string | null;
  /** `endedAt` stands in for the provider's end time, still to be asked for (a restart cut it off). */
  readonly endTimePending?: boolean;
  /**
   * The number of a Take over whose redirect is with the provider, or was never answered: it
   * may have rung the phone anyway. Kept, through the call's end and a restart, until a leg's
   * callback or the provider's call list says whether it did.
   */
  readonly lostRedirectTo?: string | null;
  /**
   * What the calling thread was last told: false until the call's result is posted, then how
   * the call stood in it (`resultKey`), so a later change is told once. Absent on calls with no
   * thread and on records older than the field, which are never posted again.
   */
  readonly resultPosted?: string | false;
  /**
   * How the call stood when its result was first sent, saved before the send: a crash between
   * the post and its marker then still knows what the thread may have been told.
   */
  readonly resultIntent?: string;
  /** The agent ended the call through its tool: a result posted after a restart still says so. */
  readonly hungUpByAgent?: boolean;
}

interface LiveCall {
  call: StoredCall;
  readonly token: string;
  readonly brief: PhoneCallBrief;
  readonly credentials: LamlCredentials;
  readonly client: LamlClient;
  readonly publicBaseUrl: string;
  callSid: string | null;
  /** Settles once the provider has returned the call's SID, or refused to place it. */
  created: Promise<void>;
  /** A second SID for the call itself, learned after Take over's redirect (see `ownSid`). */
  redirectSid: string | null;
  providerStatus: string | null;
  agent: PhoneVoiceEngine | null;
  agentStarting: boolean;
  sendMedia: ((frame: string) => void) | null;
  closeMedia: (() => void) | null;
  streamSid: string | null;
  tookOver: boolean;
  /** The number Take over is ringing, from before its redirect: one transfer per call. */
  takeOverTo: string | null;
  /** The dialed leg's result when it beat the redirect's own reply. */
  earlyLeg: PhoneTransferState | null;
  /** The dialed leg, once a callback names it; later callbacks must be that leg's. */
  legSid: string | null;
  /** Wakes the wait for a leg's callback that trails the call's own end. */
  legSettled: (() => void) | null;
  /** Take over's redirect, while the provider hasn't answered it: the call's end waits on it. */
  takingOver: Promise<PhoneError | null> | null;
  /** The number of a redirect the provider never answered: it may have rung the phone anyway. */
  lostRedirectTo: string | null;
  /** Who ended the call from Matter, once the provider took the request. */
  hungUp: "user" | "agent" | null;
  /** Matter hung up at the time limit. */
  timedOut: boolean;
  /** The time limit's hang-up has had its answer: a held end no longer waits on the leg. */
  limitHungUp: boolean;
  /** When the call ended, taken before anything its filing waits on. */
  endedAt: string | null;
  /** The call went on after its first segment and nothing said when it ended: the provider is asked. */
  endTimeUnsure: boolean;
  /** Take over's dial is over (its action came, or the leg ended): the call ends with it. */
  dialOver: boolean;
  /**
   * The first segment's last status, held while the provider is asked whether the call goes on
   * under a newer one (see `endAfterRedirect`).
   */
  heldEnd: string | null;
  /** Ends the wait between two of those asks. */
  heldWake: (() => void) | null;
  /** A Hang up the provider never answered was out when the call ended: who ended it isn't known. */
  endUnclear: boolean;
  /** A Hang up still with the provider: the call's end waits on it to know who ended it. */
  hangingUp: Promise<PhoneError | null> | null;
  ended: { summary: string; outcome: PhoneCallOutcome } | null;
  finalized: boolean;
  timeLimit: ReturnType<typeof setTimeout> | null;
  readonly recorder: CallRecorder;
}

const TAILSCALE_CANDIDATES = [
  "/usr/local/bin/tailscale",
  "/opt/homebrew/bin/tailscale",
  "/Applications/Tailscale.app/Contents/MacOS/Tailscale",
  "tailscale",
];

const runTailscale: RunTailscale = async (args) => {
  let last: { code: number; stdout: string; stderr: string } = {
    code: 127,
    stdout: "",
    stderr: "tailscale not found",
  };
  for (const binary of TAILSCALE_CANDIDATES) {
    const result = await new Promise<{ code: number; stdout: string; stderr: string } | null>(
      (resolve) => {
        NodeChildProcess.execFile(
          binary,
          [...args],
          { timeout: 15_000, maxBuffer: 2 * 1024 * 1024 },
          (error, stdout, stderr) => {
            if (error && (error as NodeJS.ErrnoException).code === "ENOENT") return resolve(null);
            const code = error ? (typeof error.code === "number" ? error.code : 1) : 0;
            resolve({ code, stdout: String(stdout), stderr: String(stderr) });
          },
        );
      },
    );
    if (result) return result;
    last = { code: 127, stdout: "", stderr: `${binary} not found` };
  }
  return last;
};

const str = (value: unknown, fallback: string) => (typeof value === "string" ? value : fallback);

function settingsFromConfig(config: Record<string, unknown>): PhoneSettings {
  const callerIds = Array.isArray(config.callerIds)
    ? (config.callerIds as Array<Record<string, unknown>>)
        .filter((entry) => typeof entry?.number === "string")
        .map((entry) => ({
          number: String(entry.number),
          ...(typeof entry.label === "string" ? { label: entry.label } : {}),
        }))
    : [];
  const maxMinutes = Number(config.maxMinutes);
  return {
    provider: config.provider === "twilio" ? "twilio" : "signalwire",
    engine: config.engine === "deepgram" ? "deepgram" : "gemini",
    space: str(config.space, DEFAULT_PHONE_SETTINGS.space),
    accountId: str(config.accountId, DEFAULT_PHONE_SETTINGS.accountId),
    fromNumber: str(config.fromNumber, DEFAULT_PHONE_SETTINGS.fromNumber),
    publicBaseUrl: str(config.publicBaseUrl, DEFAULT_PHONE_SETTINGS.publicBaseUrl),
    callerName: str(config.callerName, DEFAULT_PHONE_SETTINGS.callerName),
    callerIds,
    takeoverNumber: str(config.takeoverNumber, callerIds[0]?.number ?? ""),
    maxMinutes:
      Number.isInteger(maxMinutes) && maxMinutes >= 1 && maxMinutes <= 60
        ? maxMinutes
        : DEFAULT_PHONE_SETTINGS.maxMinutes,
    consentAcceptedAt:
      typeof config.consentAcceptedAt === "string" ? config.consentAcceptedAt : null,
  };
}

// How long a call that ended while the user's phone rang waits for the leg's own callback.
const LEG_GRACE_MS = 15_000;
// How long one ask of the provider about that leg may take.
const LEG_LOOKUP_MS = 5_000;
// How many times a provider that calls a call over, but gives no usable end time, is asked again.
const END_TIME_ASKS = 3;
// How far back Matter still asks the provider about a transfer or an end time left unsettled.
const UNSETTLED_MAX_AGE_MS = 24 * 60 * 60 * 1000;
// How far back a call's thread is still owed its result (Matter may have been off for days).
const RESULT_MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;
// How many leg graces a provider gets to list the leg of a redirect it never answered.
const LOST_REDIRECT_GRACES = 4;
// How many asks in a row may find no dialed leg before a first segment's end is taken as the call's.
const SEGMENT_MISSES = 3;
// A new event stream opens with the calls on the line and those changed this recently, so a
// client that read its list a moment before the stream was up misses nothing.
const SNAPSHOT_WINDOW_MS = 60_000;
// How often a live transcript is saved, so a restart mid-call keeps what was said and when.
const TRANSCRIPT_SAVE_MS = 5_000;

/** The service's waits, shortened by tests. */
export interface PhoneTimings {
  /** How long a call that ended while the user's phone rang waits for the leg's own callback. */
  readonly legGraceMs: number;
  /** How long one request to the provider may take. */
  readonly requestMs: number;
  /**
   * The wait before each ask about what a restart or an unanswered provider left unsettled (how
   * a transfer went, when a call ended), by how many asks came before.
   */
  readonly reconcileDelayMs: (asked: number) => number;
  /**
   * The wait before the provider is asked again whether a call whose first segment ended goes on
   * under a newer one, by how many asks came before.
   */
  readonly segmentCheckMs: (asked: number) => number;
  /** How long until a thread that couldn't take a call's result (archived) is tried again. */
  readonly threadRetryMs: number;
  /** The call's voice engine; tests put a scripted one here. */
  readonly makeEngine: (
    engine: PhoneCall["engine"],
    options: PhoneEngineOptions,
  ) => PhoneVoiceEngine;
}

const DEFAULT_TIMINGS: PhoneTimings = {
  legGraceMs: LEG_GRACE_MS,
  requestMs: LAML_REQUEST_MS,
  // A phone rings for under a minute; a provider that can't be reached may be back much later.
  reconcileDelayMs: (asked) => [0, 5_000, 20_000, 60_000][asked] ?? 5 * 60_000,
  segmentCheckMs: (asked) => [LEG_GRACE_MS, 30_000][asked] ?? 60_000,
  threadRetryMs: 30 * 60_000,
  makeEngine: (engine, options) =>
    engine === "gemini" ? new GeminiLiveAgent(options) : new DeepgramVoiceAgent(options),
};

// The lines hangup and the transfer callbacks add to a transcript.
const HUNG_UP_LINE = "You hung up.";
const AGENT_HUNG_UP_LINE = "The agent hung up.";
const GOODBYE_STUCK_LINE =
  "Hang up from Matter: the assistant finished, but its own hang-up didn't go through. Otherwise the call ends at its time limit.";
// "Answered" is the provider's word for the leg being picked up: by the user, or by their voicemail.
const TRANSFER_LINES: Record<Exclude<PhoneTransferState, "ringing">, string> = {
  answered: "Your phone picked up.",
  "no-answer": "Your phone wasn't answered.",
  failed: "The transfer to your phone failed.",
};
const TRANSFER_SUMMARIES: Record<PhoneTransferState, string> = {
  ringing: "The call was transferred to your phone.",
  answered: "The call was connected to your phone.",
  "no-answer": "The call was transferred to your phone, but it wasn't answered.",
  failed: "The call couldn't be transferred to your phone.",
};

/**
 * A handed-over call's summary: what the assistant had reached, when it said, then how the
 * transfer went. Said again as the transfer settles, so the sentence about it is replaced.
 */
const transferSummary = (summary: string | null | undefined, state: PhoneTransferState) => {
  const said = Object.values(TRANSFER_SUMMARIES).reduce(
    (text, canned) => (text.endsWith(canned) ? text.slice(0, -canned.length).trimEnd() : text),
    summary ?? "",
  );
  return said ? `${said} ${TRANSFER_SUMMARIES[state]}` : TRANSFER_SUMMARIES[state];
};

const publicCall = ({
  callSid: _s,
  redirectSid: _r,
  legSid: _l,
  endTimePending: _e,
  lostRedirectTo: _t,
  resultPosted: _p,
  resultIntent: _i,
  hungUpByAgent: _a,
  ...call
}: StoredCall): PhoneCall => call;

const RESTART_ERROR = "Matter restarted during the call.";

/** The summary of a call nobody wrote one for. */
const cannedSummary = (
  call: Pick<PhoneCall, "status" | "answeredAt">,
  hungUp: "user" | "agent" | null,
) =>
  hungUp && call.answeredAt === null
    ? hungUp === "user"
      ? "You hung up before anyone answered."
      : "The agent hung up before anyone answered."
    : call.status === "failed" && call.answeredAt === null
      ? "The call couldn't be connected."
      : call.answeredAt === null
        ? "No one answered."
        : "The call ended before the assistant finished.";

/**
 * A filed call found to have gone to the user's phone after all (Take over's redirect was never
 * answered, and the leg it dialed turned up later): the same record, now a handover.
 */
const lateTakeover = (
  call: StoredCall,
  target: string,
  state: PhoneTransferState,
): Partial<StoredCall> => ({
  lostRedirectTo: null,
  outcome: "taken-over",
  pendingQuestion: null,
  transfer: { to: target, state },
  summary: transferSummary(call.summary, state),
  transcript: [
    ...call.transcript,
    ...[
      `Transferred to you at ${formatPhoneNumber(target)}.`,
      ...(state === "ringing" ? [] : [TRANSFER_LINES[state]]),
    ].map((text) => ({ at: new Date().toISOString(), speaker: "system" as const, text })),
  ].slice(-MAX_TRANSCRIPT_LINES),
  // A restart filed it as cut off; it was on the user's phone, which is no failure.
  ...(call.status === "failed" && call.error === RESTART_ERROR
    ? { status: "completed" as const, error: null }
    : {}),
});

/** How a call stood when its thread was told of it: outcome and transfer. */
const resultKey = (call: PhoneCall) =>
  `${call.outcome ?? call.status}:${call.transfer?.state ?? "none"}`;

/** A time after `last`, so each change to a call is later than the one before it. */
const stamp = (last: string | undefined) => {
  const now = Date.now();
  const before = last === undefined ? Number.NaN : Date.parse(last);
  return new Date(Number.isFinite(before) && before >= now ? before + 1 : now).toISOString();
};

/** The last moment anything is known to have happened on a call. */
const lastActivity = (call: PhoneCall) =>
  [call.updatedAt, call.transcript.at(-1)?.at, call.answeredAt, call.createdAt]
    .filter((at): at is string => typeof at === "string" && Number.isFinite(Date.parse(at)))
    .reduce((latest, at) => (Date.parse(at) > Date.parse(latest) ? at : latest), call.createdAt);

const isEndedAtProvider = (status: string) =>
  ["completed", "busy", "no-answer", "failed", "canceled"].includes(status.toLowerCase());
const isLiveAtProvider = (status: string) =>
  ["queued", "initiated", "ringing", "in-progress", "answered"].includes(status.toLowerCase());

const clock = (iso: string, from: string | null) => {
  if (!from) return "";
  const seconds = Math.max(0, Math.round((Date.parse(iso) - Date.parse(from)) / 1000));
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
};

/**
 * The message the calling thread gets when a call ends. `hungUpByAgent`: the agent ended it
 * through its tool, which the call's public record doesn't carry.
 */
export function callResultMessage(call: PhoneCall, hungUpByAgent = false): string {
  const outcome = isPhoneCallHungUpByUser(call)
    ? "hung up by the user"
    : hungUpByAgent
      ? `${call.outcome ?? "partial"}, hung up by the agent (phone_call_hangup)`
      : // No outcome and a problem: a restart cut the call off (the record shows no outcome either).
        (call.outcome ?? (call.error ? "cut off" : "partial"));
  const lines = call.transcript.map((line) => {
    const at = clock(line.at, call.answeredAt);
    const text =
      line.speaker === "assistant"
        ? `Assistant: ${line.text}`
        : line.speaker === "other"
          ? `${call.recipientName}: ${line.text}`
          : line.text.startsWith("Note: ")
            ? line.text
            : // What happened on the line: keys pressed, holds, a transfer, who hung up.
              `(${line.text})`;
    return `${at ? `[${at}] ` : ""}${text}`;
  });
  const duration = call.answeredAt && call.endedAt ? clock(call.endedAt, call.answeredAt) : null;
  return [
    `Phone call to ${call.recipientName} (${call.to}) ended: ${outcome}${duration ? `, ${duration}` : ""}.`,
    `Call ID: ${call.id}`,
    "",
    `Summary: ${call.summary ?? "No summary."}`,
    call.error ? `Problem: ${call.error}` : "",
    call.hasRecording ? "A recording is saved with the call in Matter." : "",
    "",
    call.transcript.some((line) => line.speaker !== "system")
      ? "Transcript:"
      : lines.length > 0
        ? "No one spoke on the call:"
        : "No one spoke on the call.",
    ...lines,
  ]
    .filter((line, index, all) => line !== "" || (all[index - 1] ?? "") !== "")
    .join("\n")
    .slice(0, 30_000);
}

/**
 * The follow-up the calling thread gets when how a call went changed after its result was
 * posted, so the chat and the agent reading it don't keep the older result.
 */
function callCorrectionMessage(call: PhoneCall): string {
  const filed = call.outcome ?? call.status;
  const outcome = isPhoneCallHungUpByUser(call)
    ? "hung up by the user"
    : filed === "taken-over"
      ? "taken over by the user"
      : filed;
  const duration = call.answeredAt && call.endedAt ? clock(call.endedAt, call.answeredAt) : null;
  return [
    `Update on the phone call to ${call.recipientName} (${call.to}): it is now filed as ${outcome}${duration ? `, ${duration}` : ""}. This replaces the result reported earlier.`,
    `Call ID: ${call.id}`,
    "",
    `Summary: ${call.summary ?? "No summary."}`,
    call.error ? `Problem: ${call.error}` : "",
  ]
    .filter((line, index, all) => line !== "" || (all[index - 1] ?? "") !== "")
    .join("\n")
    .trimEnd();
}

export class PhoneCallService extends Context.Service<
  PhoneCallService,
  {
    readonly enabled: Effect.Effect<boolean>;
    readonly getSettings: Effect.Effect<PhoneSettingsResponse, PhoneError>;
    readonly addonStatus: Effect.Effect<AddonRuntimeStatus>;
    readonly updateSettings: (
      patch: PhoneSettingsPatch,
    ) => Effect.Effect<PhoneSettingsResponse, PhoneError>;
    readonly setFunnel: (on: boolean) => Effect.Effect<PhoneFunnelStatus, PhoneError>;
    readonly startVerification: (
      number: string,
    ) => Effect.Effect<
      { readonly verificationId: string; readonly code: string | null },
      PhoneError
    >;
    readonly confirmVerification: (input: {
      readonly number: string;
      readonly verificationId: string;
      readonly code: string;
    }) => Effect.Effect<PhoneSettingsResponse, PhoneError>;
    /** Everything a call needs, checked before the user is asked to approve it. */
    readonly preflight: (
      input: PlaceCallInput,
    ) => Effect.Effect<
      { readonly to: string; readonly callerId: string; readonly callerName: string },
      PhoneError
    >;
    readonly place: (input: PlaceCallInput) => Effect.Effect<PhoneCall, PhoneError>;
    readonly list: (filter?: {
      readonly threadId?: string;
      readonly botId?: string;
    }) => Effect.Effect<ReadonlyArray<PhoneCall>>;
    readonly get: (id: string) => Effect.Effect<PhoneCall, PhoneError>;
    readonly instruct: (id: string, text: string) => Effect.Effect<PhoneCall, PhoneError>;
    /** `by`: the user from a client (the default), or the agent through its tool. */
    readonly hangup: (id: string, by?: "user" | "agent") => Effect.Effect<PhoneCall, PhoneError>;
    readonly takeOver: (id: string) => Effect.Effect<PhoneCall, PhoneError>;
    readonly recording: (id: string) => Effect.Effect<Response, PhoneError>;
    readonly events: Stream.Stream<PhoneCallEvent>;
  }
>()("t3/matter/phone/PhoneCallService") {}

const make = Effect.fn("PhoneCallService.make")(function* (
  listenerPort: number,
  timings: PhoneTimings,
) {
  const stateDir = (yield* ServerConfig.ServerConfig).stateDir;
  const addons = yield* AddonConfigService.AddonConfigService;
  const tts = yield* VoiceTtsService.VoiceTtsService;
  const threads = yield* ThreadManagementService.ThreadManagementService;
  const textGeneration = yield* TextGeneration.TextGeneration;
  const serverSettings = yield* ServerSettings.ServerSettingsService;
  const providerRegistry = yield* ProviderRegistry.ProviderRegistry;
  const fileSystem = yield* FileSystem.FileSystem;
  const pubsub = yield* PubSub.unbounded<PhoneCallEvent>();
  const runFork = Effect.runForkWith(yield* Effect.context<never>());
  const log = (message: string, data: Record<string, unknown> = {}) =>
    runFork(Effect.logInfo(`Phone: ${message}`, data));

  const callsPath = NodePath.join(stateDir, CALLS_FILE);
  const secretsPath = NodePath.join(stateDir, SECRETS_FILE);
  const recordingsDir = NodePath.join(stateDir, RECORDINGS_DIR);
  const recordingPath = (id: string) => NodePath.join(recordingsDir, `${id}.wav`);
  const writeLock = yield* Semaphore.make(1);

  const callsFile = yield* StateFile.makeNode<StoredCall[]>({
    filePath: callsPath,
    empty: [],
    decode: ({ calls }) => {
      if (!Array.isArray(calls)) throw new Error("No calls.");
      return calls as StoredCall[];
    },
    entries: callEntries,
  });
  const loaded = yield* Effect.result(callsFile.read);
  // Calls that couldn't be read stay as they are on disk: nothing is saved over them.
  const callsError = loaded._tag === "Failure" ? loaded.failure : null;
  if (callsError) yield* Effect.logWarning(callsError.message);
  const stored: StoredCall[] = loaded._tag === "Success" ? [...loaded.success] : [];
  // Calls with something the provider still has to say: how a transfer went (it was ringing when
  // Matter stopped, or no answer came), and when a call a restart cut off really ended.
  // (`endTimeAsks`: how often the provider called the call over without a usable end time.)
  const unsettled = new Map<string, { endTime: boolean; endTimeAsks?: number }>();
  const recent = (call: PhoneCall) =>
    Date.now() - Date.parse(call.createdAt) < UNSETTLED_MAX_AGE_MS;
  // A call the server lost track of (restart mid-call) is over; say so instead of showing it live.
  for (let i = 0; i < stored.length; i++) {
    const call = stored[i]!;
    // Before `endedBy` existed, the transcript's last line was the only sign the user hung up.
    const last = call.transcript.at(-1);
    if (call.outcome === "partial" && last?.speaker === "system" && last.text === HUNG_UP_LINE)
      stored[i] = { ...call, endedBy: "user" };
    // Any transfer left ringing, by a restart mid-call or one during the wait for its leg, and
    // any Take over whose redirect went unanswered and was never settled either way.
    // An end time an earlier launch never got from the provider is asked for again.
    if (
      (call.transfer?.state === "ringing" || call.endTimePending || call.lostRedirectTo) &&
      call.callSid &&
      recent(call)
    )
      unsettled.set(call.id, { endTime: call.endTimePending === true });
    if (call.status !== "taken-over" && !isPhoneCallLive(call)) {
      if (call.endedAt === null)
        // It ended, and Matter stopped before filing it (it was waiting on the provider).
        stored[i] = {
          ...call,
          endedAt: lastActivity(call),
          updatedAt: stamp(call.updatedAt),
          pendingQuestion: null,
          outcome: call.transfer
            ? "taken-over"
            : fallbackOutcome({
                status: call.status,
                providerStatus: null,
                answered: call.answeredAt !== null,
                tookOver: false,
                hungUp: false,
              }),
          summary: call.transfer
            ? transferSummary(call.summary, call.transfer.state)
            : (call.summary ?? cannedSummary(call, null)),
        };
      else if (call.outcome !== null && call.summary === null && recent(call))
        // Filed, and Matter stopped while its summary was being written.
        stored[i] = {
          ...call,
          updatedAt: stamp(call.updatedAt),
          summary: cannedSummary(
            call,
            call.endedBy === "user" ? "user" : call.hungUpByAgent ? "agent" : null,
          ),
        };
      continue;
    }
    // It ended some time before now. Until the provider says when, the last thing known to
    // have happened on it stands in: the time Matter came back would stretch the call.
    const cutOff = {
      endedAt: call.endedAt ?? lastActivity(call),
      // Saved with the call, so a second restart before the provider answers still asks.
      endTimePending: call.endedAt === null,
      // Later than anything a client was shown before the restart.
      updatedAt: stamp(call.updatedAt),
      // Its thread never heard how it ended: told once Matter is back (see `deliver`).
      ...(call.threadId !== null && call.resultPosted === undefined
        ? { resultPosted: false as const }
        : {}),
    };
    if (call.callSid && recent(call)) unsettled.set(call.id, { endTime: call.endedAt === null });
    stored[i] =
      call.status === "taken-over"
        ? // Handed to the user's phone, where it carries on without Matter: not a failure.
          {
            ...call,
            ...cutOff,
            status: "completed",
            outcome: "taken-over",
            summary: transferSummary(call.summary, call.transfer?.state ?? "ringing"),
          }
        : {
            ...call,
            ...cutOff,
            status: "failed",
            error: call.error ?? RESTART_ERROR,
          };
  }
  const live = new Map<string, LiveCall>();
  const byToken = new Map<string, LiveCall>();
  const filing = new Set<string>();
  /** Ended calls whose transfer is unsettled: their token still takes the leg's callback. */
  const awaitingLeg = new Map<string, LiveCall>();

  let saveSoon: ReturnType<typeof setTimeout> | null = null;
  /** Takes the oldest calls past the limit off the record, never one that still has work to do. */
  const evictOldest = () => {
    const evicted: string[] = [];
    for (let i = 0; i < stored.length && stored.length > MAX_STORED_CALLS;) {
      const { id, resultPosted } = stored[i]!;
      if (live.has(id) || filing.has(id) || unsettled.has(id) || resultPosted === false) i++;
      else evicted.push(...stored.splice(i, 1).map((call) => call.id));
    }
    return evicted;
  };
  const write = writeLock.withPermit(
    Effect.suspend(() => {
      if (callsError) return Effect.fail(callsError);
      const evicted = evictOldest();
      return callsFile.write(JSON.stringify({ calls: stored })).pipe(
        Effect.andThen(
          Effect.promise(async () => {
            for (const id of evicted)
              await NodeFSP.rm(recordingPath(id), { force: true }).catch(() => undefined);
          }),
        ),
      );
    }),
  );
  // Recordings of calls taken off the record earlier. With a calls file missing or set aside, the
  // recordings are all that is left of its calls, so nothing is deleted.
  yield* Effect.promise(async () => {
    const recordings = await NodeFSP.readdir(recordingsDir).catch(() => []);
    if (callsError || recordings.length === 0) return;
    const saved = await NodeFSP.readFile(callsPath, "utf8").catch(() => null);
    const siblings = await NodeFSP.readdir(stateDir);
    if (saved === null || siblings.some((name) => name.startsWith(`${CALLS_FILE}.corrupt-`)))
      return;
    for (const name of recordings) {
      const id = name.endsWith(".wav") ? name.slice(0, -".wav".length) : null;
      if (id && !saved.includes(JSON.stringify(id)))
        await NodeFSP.rm(recordingPath(id), { force: true }).catch(() => undefined);
    }
  }).pipe(Effect.forkScoped);
  const persist = () => runFork(write.pipe(Effect.ignoreCause));
  /** Whether the calls as they are now reached the disk. */
  const saved = () =>
    new Promise<boolean>((resolve) =>
      runFork(write).addObserver((exit) => resolve(exit._tag === "Success")),
    );

  type Secrets = { token?: string; geminiApiKey?: string };
  const secretsFile = yield* StateFile.makeNode<Secrets>({
    filePath: secretsPath,
    empty: {},
    decode: (json) => {
      const pick = (value: unknown) => (typeof value === "string" ? value.trim() : "");
      const token = pick(json.token);
      const geminiApiKey = pick(json.geminiApiKey);
      return { ...(token ? { token } : {}), ...(geminiApiKey ? { geminiApiKey } : {}) };
    },
  });
  const storageError = (error: StateFile.StateFileError) =>
    new PhoneError({ reason: "storage", message: error.message });
  const readSecrets = secretsFile.read.pipe(Effect.mapError(storageError));
  const writeSecrets = (patch: Secrets) =>
    writeLock.withPermit(
      Effect.gen(function* () {
        const next: Record<string, string> = { ...(yield* readSecrets) };
        for (const [key, value] of Object.entries(patch)) {
          if (value === undefined) continue;
          if (value.trim()) next[key] = value.trim();
          else delete next[key];
        }
        yield* (
          Object.keys(next).length === 0
            ? secretsFile.remove
            : secretsFile.write(`${JSON.stringify(next)}\n`)
        ).pipe(Effect.mapError(storageError));
      }),
    );
  /** The selected engine's key, or null. */
  const engineKey = (engine: PhoneSettings["engine"]) =>
    engine === "gemini"
      ? readSecrets.pipe(Effect.map((secrets) => secrets.geminiApiKey ?? null))
      : tts.resolveDeepgramApiKey();

  const enabled = addons.isEnabled(MATTER_PHONE_ADDON_ID);
  const requireEnabled = Effect.gen(function* () {
    if (!(yield* enabled))
      return yield* fail(
        "disabled",
        "The Phone Calls add-on is off. Turn it on in Settings → Bots and add-ons.",
      );
  });
  const loadSettings = addons.getConfig(MATTER_PHONE_ADDON_ID).pipe(
    Effect.orElseSucceed(() => ({})),
    Effect.map(settingsFromConfig),
  );

  const getSettings = Effect.gen(function* () {
    const settings = yield* loadSettings;
    const [secrets, deepgram, funnel] = yield* Effect.all(
      [
        readSecrets,
        tts.resolveDeepgramApiKey(),
        Effect.promise(() => readFunnelStatus(runTailscale)),
      ],
      { concurrency: "unbounded" },
    );
    return {
      settings,
      tokenConfigured: secrets.token !== undefined,
      geminiConfigured: secrets.geminiApiKey !== undefined,
      deepgramConfigured: deepgram !== null,
      funnel,
    } satisfies PhoneSettingsResponse;
  });

  const addonStatus = getSettings.pipe(
    Effect.map((state): AddonRuntimeStatus => ({
      kind: phoneSetupMissing(state) === null ? "connected" : "enabled_unconfigured",
    })),
    // Tailscale can take many seconds to answer; the add-on list must not wait on it.
    Effect.timeoutOrElse({
      duration: "4 seconds",
      orElse: () => Effect.succeed({ kind: "connecting" } satisfies AddonRuntimeStatus),
    }),
    Effect.catch((error) =>
      Effect.succeed({ kind: "error", detail: error.message } satisfies AddonRuntimeStatus),
    ),
  );

  const updateSettings = Effect.fn("PhoneCallService.updateSettings")(function* (
    patch: PhoneSettingsPatch,
  ) {
    const { token, geminiApiKey, acceptConsent, ...rest } = patch;
    if (token !== undefined || geminiApiKey !== undefined)
      yield* writeSecrets({
        ...(token !== undefined ? { token } : {}),
        ...(geminiApiKey !== undefined ? { geminiApiKey } : {}),
      });
    const config: Record<string, unknown> = { ...rest };
    if (acceptConsent === true) config.consentAcceptedAt = new Date().toISOString();
    if (acceptConsent === false) config.consentAcceptedAt = null;
    if (Object.keys(config).length > 0)
      yield* addons
        .updateConfig(MATTER_PHONE_ADDON_ID, config)
        .pipe(
          Effect.mapError(
            (error) => new PhoneError({ reason: "invalid_request", message: error.message }),
          ),
        );
    return yield* getSettings;
  });

  const credentials = Effect.gen(function* () {
    const settings = yield* loadSettings;
    const { token } = yield* readSecrets;
    if (!token || !settings.accountId || (settings.provider === "signalwire" && !settings.space))
      return yield* fail(
        "not_configured",
        "Phone Calls isn't set up: add the provider account and token in Settings → Bots and add-ons → Phone Calls.",
      );
    return {
      settings,
      credentials: {
        provider: settings.provider,
        space: settings.space,
        accountId: settings.accountId,
        token,
      } satisfies LamlCredentials,
    };
  });

  const setFunnel = Effect.fn("PhoneCallService.setFunnel")(function* (on: boolean) {
    const result = yield* Effect.promise(() =>
      runTailscale(funnelArgs(on, PHONE_LISTENER_DEFAULT_PORT)),
    );
    if (result.code !== 0)
      return yield* fail(
        "provider",
        result.stderr.trim().slice(0, 300) || "Tailscale Funnel failed.",
      );
    return yield* Effect.promise(() => readFunnelStatus(runTailscale));
  });

  const providerError = (error: unknown) =>
    new PhoneError({
      reason: "provider",
      message: error instanceof Error ? error.message : "The phone provider refused the request.",
    });

  const startVerification = Effect.fn("PhoneCallService.startVerification")(function* (
    number: string,
  ) {
    const checked = checkPhoneNumber(number);
    if (!checked.ok) return yield* fail("blocked", PHONE_BLOCKED_REASON[checked.reason]);
    const { credentials: creds } = yield* credentials;
    return yield* Effect.tryPromise({
      try: () => startCallerIdVerification(creds, checked.e164),
      catch: providerError,
    });
  });

  const confirmVerification = Effect.fn("PhoneCallService.confirmVerification")(function* (input: {
    readonly number: string;
    readonly verificationId: string;
    readonly code: string;
  }) {
    const checked = checkPhoneNumber(input.number);
    if (!checked.ok) return yield* fail("blocked", PHONE_BLOCKED_REASON[checked.reason]);
    const { settings, credentials: creds } = yield* credentials;
    const ok = yield* Effect.tryPromise({
      try: () => confirmCallerIdVerification(creds, input.verificationId, input.code.trim()),
      catch: providerError,
    });
    if (!ok) return yield* fail("provider", "That code didn't match. Start again for a new one.");
    const callerIds = settings.callerIds.some((entry) => entry.number === checked.e164)
      ? settings.callerIds
      : [...settings.callerIds, { number: checked.e164 }];
    return yield* updateSettings({
      callerIds,
      ...(settings.takeoverNumber ? {} : { takeoverNumber: checked.e164 }),
    });
  });

  /** Every change to a call goes out here, stamped later than the one before it. */
  const publish = (entry: LiveCall | StoredCall) => {
    const changed = "token" in entry ? entry.call : entry;
    const index = stored.findIndex((c) => c.id === changed.id);
    // What its thread was told is `deliver`'s to write: a copy held elsewhere never undoes it.
    const { resultPosted, resultIntent } = stored[index] ?? changed;
    const call = {
      ...changed,
      ...(resultPosted !== undefined ? { resultPosted } : {}),
      ...(resultIntent !== undefined ? { resultIntent } : {}),
      updatedAt: stamp(changed.updatedAt),
    };
    if ("token" in entry) entry.call = call;
    if (index === -1) stored.push(call);
    else stored[index] = call;
    runFork(PubSub.publish(pubsub, { type: "call" as const, call: publicCall(call) }));
  };

  const update = (entry: LiveCall, patch: Partial<StoredCall>) => {
    entry.call = { ...entry.call, ...patch };
    publish(entry);
  };

  const addLine = (entry: LiveCall, speaker: PhoneTranscriptLine["speaker"], text: string) => {
    const line = { at: new Date().toISOString(), speaker, text: text.slice(0, 2000) };
    const transcript = [...entry.call.transcript, line].slice(-MAX_TRANSCRIPT_LINES);
    update(entry, { transcript });
    saveSoon ??= setTimeout(() => {
      saveSoon = null;
      persist();
    }, TRANSCRIPT_SAVE_MS).unref();
  };

  const step = (entry: LiveCall, event: CallStep) => {
    const status = nextCallStatus(entry.call.status, event);
    if (status === entry.call.status) return;
    update(entry, {
      status,
      ...(status === "in-progress" && entry.call.answeredAt === null
        ? { answeredAt: new Date().toISOString() }
        : {}),
    });
    if (isTerminalStatus(status)) finalize(entry);
    // Saved as it changes: a restart mid-call keeps when the call was answered.
    else persist();
  };

  /** The dialed leg's status, from either transfer callback or the provider's call list. */
  const settleTransfer = (entry: LiveCall, state: PhoneTransferState) => {
    const transfer = entry.call.transfer;
    // Settles once: the leg's later statuses (its end) don't undo an answer.
    if (!transfer || transfer.state !== "ringing" || state === "ringing") return;
    log("transfer", { callId: entry.call.id, state });
    update(entry, {
      transfer: { ...transfer, state },
      // A filed call's summary follows its transfer; one not yet filed gets it when it is.
      ...(entry.call.outcome !== null
        ? { summary: transferSummary(entry.call.summary, state) }
        : {}),
    });
    addLine(entry, "system", TRANSFER_LINES[state]);
    // Saved as it changes: a restart mid-call keeps what the transfer came to.
    persist();
    entry.legSettled?.();
  };

  /**
   * A call that ended while the user's phone rang, or before a callback said it was picked up.
   * The provider is asked; a leg it still calls ringing isn't over, so its own callback, which
   * can trail the call's, gets a moment before one last ask. Unsettled, the state stays
   * "ringing": transferred, answer unknown.
   */
  const settleLeg = async (entry: LiveCall) => {
    const ask = async () => {
      const leg = await dialedLeg(entry.client, entry);
      const state = leg === null ? null : transferStateFor(leg.status);
      if (state) settleTransfer(entry, state);
    };
    await ask();
    if (entry.call.transfer?.state === "ringing") {
      await new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, timings.legGraceMs);
        entry.legSettled = () => {
          clearTimeout(timer);
          resolve();
        };
      });
      entry.legSettled = null;
      if (entry.call.transfer?.state === "ringing") await ask();
    }
    awaitingLeg.delete(entry.token);
    // Still unknown (the leg rings on, or the provider can't be reached): asked again later.
    if (entry.call.transfer?.state === "ringing") reconcileLater(entry.call.id, { endTime: false });
  };

  /** Take over's redirect went unanswered: remembered with the call until it is settled. */
  const setLostRedirect = (entry: LiveCall, target: string | null) => {
    entry.lostRedirectTo = target;
    if ((entry.call.lostRedirectTo ?? null) === target) return;
    update(entry, { lostRedirectTo: target });
    persist();
  };

  /** A filed call turns out to have rung the user's phone: the same record becomes a handover. */
  const correctToTakeover = (entry: LiveCall, state: PhoneTransferState) => {
    const target = entry.lostRedirectTo;
    if (target === null) return;
    log("late takeover", { callId: entry.call.id, state });
    entry.tookOver = true;
    entry.takeOverTo = target;
    entry.lostRedirectTo = null;
    update(entry, lateTakeover(entry.call, target, state));
    persist();
    entry.legSettled?.();
  };

  /** Whether a provider that lists no dialed leg for an unanswered redirect has had long enough to. */
  const redirectWindowOver = (call: PhoneCall) =>
    Date.now() - Date.parse(call.endedAt ?? call.updatedAt ?? call.createdAt) >=
    LOST_REDIRECT_GRACES * timings.legGraceMs;

  /**
   * A call filed while Take over's redirect was still unanswered and no leg was known. The
   * leg's callback, which can trail the call's end, has the call's token meanwhile, and the
   * provider is asked every so often. A leg makes the filed call a handover; a provider that
   * still lists none a minute on never rang the phone; one that can't be reached is asked later.
   */
  const settleLostRedirect = async (entry: LiveCall) => {
    while (entry.lostRedirectTo !== null) {
      await new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, timings.legGraceMs);
        entry.legSettled = () => {
          clearTimeout(timer);
          resolve();
        };
      });
      entry.legSettled = null;
      if (entry.lostRedirectTo === null) return;
      const found = await lookUpLeg(entry.client, entry);
      if (found.leg)
        return correctToTakeover(entry, transferStateFor(found.leg.status) ?? "ringing");
      if (!redirectWindowOver(entry.call)) continue;
      if (found.answered) setLostRedirect(entry, null);
      return;
    }
  };

  type CallSids = {
    readonly callSid?: string | null;
    readonly redirectSid?: string | null;
    readonly legSid?: string | null;
  };

  /**
   * The leg Take over dialed, from the provider: by its own SID once a callback named it, else
   * as the call's child. Bounded, so a provider that stalls holds nothing back. `answered` says
   * the provider replied: no leg then means it dialed none, not that it couldn't be asked.
   */
  const lookUpLeg = (
    client: LamlClient,
    call: CallSids,
  ): Promise<{ readonly answered: boolean; readonly leg: LamlCall | null }> => {
    const find = async () => {
      if (call.legSid) return client.getCall(call.legSid);
      for (const parent of [call.callSid, call.redirectSid]) {
        const leg = parent ? await client.dialedCall(parent) : null;
        if (leg) return leg;
      }
      return null;
    };
    const unanswered = { answered: false, leg: null };
    return Promise.race([
      find().then(
        (leg) => ({ answered: true, leg }),
        () => unanswered,
      ),
      new Promise<typeof unanswered>((resolve) =>
        setTimeout(resolve, LEG_LOOKUP_MS, unanswered).unref(),
      ),
    ]);
  };
  /** That leg, or null when the provider lists none or didn't answer. */
  const dialedLeg = (client: LamlClient, call: CallSids) =>
    lookUpLeg(client, call).then((found) => found.leg);

  const settled = <A, E>(effect: Effect.Effect<A, E>) =>
    new Promise<A | null>((resolve) =>
      runFork(effect).addObserver((exit) => resolve(exit._tag === "Success" ? exit.value : null)),
    );

  /** Asks the provider what one call still lacks; true once nothing is left to ask. */
  const reconcile = async (
    client: LamlClient,
    id: string,
    needs: { endTime: boolean; endTimeAsks?: number },
  ) => {
    const call = stored.find((c) => c.id === id);
    if (!call?.callSid || !recent(call)) return true;
    let patch: Partial<StoredCall> = {};
    // The leg Take over dialed, once asked for: how a transfer went, and whether the call goes on.
    let dialed: Awaited<ReturnType<typeof lookUpLeg>> | null = null;
    let lostRedirectTo = call.lostRedirectTo ?? null;
    if (lostRedirectTo !== null && call.transfer === undefined) {
      // Take over's redirect was never answered: a leg the provider lists says it rang the
      // user's phone after all, and the call it filed otherwise becomes a handover.
      dialed = await lookUpLeg(client, call);
      const current = stored.find((c) => c.id === id) ?? call;
      if (dialed.leg)
        patch = lateTakeover(
          current,
          lostRedirectTo,
          transferStateFor(dialed.leg.status) ?? "ringing",
        );
      // None listed yet isn't none dialed: the provider gets a minute past the call's end.
      else if (dialed.answered && redirectWindowOver(current)) patch = { lostRedirectTo: null };
      if ("lostRedirectTo" in patch) lostRedirectTo = null;
    } else if (call.transfer?.state === "ringing") {
      dialed = await lookUpLeg(client, call);
      const state = dialed.leg === null ? null : transferStateFor(dialed.leg.status);
      if (state)
        patch = {
          transfer: { ...call.transfer, state },
          summary: transferSummary(call.summary, state),
          transcript: [
            ...call.transcript,
            { at: new Date().toISOString(), speaker: "system", text: TRANSFER_LINES[state] },
          ],
        };
    }
    if (needs.endTime) {
      // The call's last segment (after Take over's redirect, when it got one) ends with the call;
      // an earlier one can end sooner, so a failed ask stays pending for the next round.
      const own = await client.getCall(call.redirectSid ?? call.callSid).catch(() => null);
      // A call handed over lasts as long as the leg on the user's phone: no end time is taken
      // while that leg is up or can't be asked about, and the later of the two ends is the call's.
      if (dialed === null && (call.transfer || call.legSid)) dialed = await lookUpLeg(client, call);
      const legUp =
        dialed !== null &&
        (!dialed.answered || (dialed.leg !== null && isLiveAtProvider(dialed.leg.status)));
      if (own && isEndedAtProvider(own.status) && !legUp) {
        const legEnd = dialed?.leg?.endTime ?? null;
        const end =
          legEnd !== null && (own.endTime === null || legEnd > own.endTime) ? legEnd : own.endTime;
        // Handed over, with only the first segment's end to go by: that may be the redirect's,
        // so the leg's end is waited for, and failing that the later of it and the last activity.
        const firstOnly =
          call.transfer?.state === "answered" && !call.redirectSid && legEnd === null;
        // Never before the call was answered or placed: a provider clock can't shorten it to less than nothing.
        const usable = !firstOnly && end !== null && end >= (call.answeredAt ?? call.createdAt);
        needs.endTimeAsks = (needs.endTimeAsks ?? 0) + 1;
        if (usable) {
          needs.endTime = false;
          patch = { ...patch, endTimePending: false, endedAt: end };
        }
        // Over, with no end time to go by: the provider can fill it in a moment later, so it
        // is asked a few times more. Only then does the call's last activity, which stood in
        // until now, become its end time for good.
        else if (needs.endTimeAsks >= END_TIME_ASKS) {
          needs.endTime = false;
          const stood = call.endedAt ?? lastActivity(call);
          patch = {
            ...patch,
            endTimePending: false,
            endedAt: firstOnly && end !== null && end > stood ? end : stood,
          };
        }
      }
    }
    // The call as it is now: anything saved while the provider was asked stays.
    const current = stored.find((c) => c.id === id);
    if (current && Object.keys(patch).length > 0) {
      publish({ ...current, ...patch });
      persist();
      // Its thread heard the older result: told of the change.
      deliverLater();
    }
    return (
      !needs.endTime &&
      lostRedirectTo === null &&
      (patch.transfer ?? call.transfer)?.state !== "ringing"
    );
  };

  let closed = false;
  let reconciling = false;
  let asked = 0;
  /** One loop for every unsettled call: it asks, waits longer each time, and ends when none is left. */
  const reconcileLoop = async () => {
    if (reconciling) return;
    reconciling = true;
    while (unsettled.size > 0 && !closed) {
      await new Promise((resolve) => setTimeout(resolve, timings.reconcileDelayMs(asked)).unref());
      asked += 1;
      if (closed) break;
      const client = await settled(
        Effect.map(credentials, (c) => makeLamlClient(c.credentials, fetch, timings.requestMs)),
      );
      for (const [id, needs] of unsettled) {
        const call = stored.find((c) => c.id === id);
        if (!call || !recent(call) || (client !== null && (await reconcile(client, id, needs))))
          unsettled.delete(id);
      }
    }
    reconciling = false;
  };
  const reconcileLater = (id: string, needs: { endTime: boolean }) => {
    // What the call was already waiting on stays asked for.
    unsettled.set(id, {
      ...unsettled.get(id),
      endTime: unsettled.get(id)?.endTime || needs.endTime,
    });
    asked = 0;
    void reconcileLoop();
  };
  if (unsettled.size > 0) void reconcileLoop();

  let listenerScope: Scope.Closeable | null = null;
  const listenerLock = yield* Semaphore.make(1);
  let funnelOpenedByUs = false;

  const stopListenerIfIdle = () => {
    if (live.size > 0 || awaitingLeg.size > 0 || !listenerScope) return;
    const scope = listenerScope;
    listenerScope = null;
    runFork(Scope.close(scope, Exit.void));
    if (funnelOpenedByUs) {
      funnelOpenedByUs = false;
      void runTailscale(funnelArgs(false, PHONE_LISTENER_DEFAULT_PORT));
    }
  };

  /**
   * `id` names both the command and the message, so a repeat is the same message. "gone": the
   * thread was deleted or archived and can't take it; "failed": worth another try.
   */
  const postToThread = (threadId: ThreadId, id: string, text: string) =>
    new Promise<"posted" | "gone" | "failed">((resolve) =>
      runFork(
        Effect.gen(function* () {
          const shell = yield* threads.getThreadShell(threadId);
          if (!shell || shell.deletedAt !== null) return "gone" as const;
          return yield* threads
            .sendToThread({
              projectId: shell.projectId,
              commandId: CommandId.make(id),
              threadId: shell.id,
              messageId: MessageId.make(id),
              text,
              attachments: [],
              mode: "queue",
              createdBy: "system",
              creationSource: "server",
            })
            .pipe(
              Effect.as("posted" as const),
              Effect.catchTags({
                ThreadManagementThreadArchivedError: () => Effect.succeed("gone" as const),
                ThreadManagementThreadNotFoundError: () => Effect.succeed("gone" as const),
              }),
            );
        }).pipe(
          Effect.catchCause((cause) =>
            Effect.logWarning("Phone: could not post to the calling thread.", {
              cause: String(cause),
            }).pipe(Effect.as("failed" as const)),
          ),
        ),
      ).addObserver((exit) => resolve(exit._tag === "Success" ? exit.value : "failed")),
    );

  /** Calls still being filed (summary, recording, a leg's last word): their result isn't ready. */
  /** Calls whose thread couldn't take a message (archived, deleted): tried again in a while. */
  const unreachable = new Set<string>();
  let unreachableRetry: ReturnType<typeof setTimeout> | null = null;
  /** A finished call whose thread hasn't been told how it ended, or was told something older. */
  const owesResult = (call: StoredCall) =>
    call.threadId !== null &&
    call.resultPosted !== undefined &&
    call.endedAt !== null &&
    !isPhoneCallLive(call) &&
    call.status !== "taken-over" &&
    !filing.has(call.id) &&
    !unreachable.has(call.id) &&
    // The result is owed for weeks (Matter may be off for days); a later change to it is told
    // only while the provider is still asked about the call.
    (call.resultPosted === false
      ? Date.now() - Date.parse(call.createdAt) < RESULT_MAX_AGE_MS
      : recent(call)) &&
    call.resultPosted !== resultKey(call);

  /** What a thread was told is written on the call as it is now, without a new `updatedAt`. */
  const markResult = (id: string, patch: Pick<StoredCall, "resultPosted" | "resultIntent">) => {
    const index = stored.findIndex((c) => c.id === id);
    if (index !== -1) stored[index] = { ...stored[index]!, ...patch };
  };
  /** Nothing was sent after all: the next send says how the call stands then. */
  const dropIntent = (id: string) => {
    const index = stored.findIndex((c) => c.id === id);
    if (index === -1) return;
    const { resultIntent: _, ...rest } = stored[index]!;
    stored[index] = rest;
  };

  let delivering = false;
  /**
   * Tells each finished call's thread how it ended: the result once, then a short follow-up
   * whenever how the call went changes after that. What was told is saved with the call, so a
   * restart posts only what is owed, and a message's id names its call and content, so a post
   * repeated across a crash is one message. A failed post is tried again, later each time.
   */
  const deliver = async () => {
    if (delivering) return;
    delivering = true;
    for (let failures = 0; !closed;) {
      const owed = stored.filter(owesResult);
      if (owed.length === 0) break;
      let failed = false;
      for (const call of owed) {
        const key = resultKey(call);
        const first = call.resultPosted === false;
        // On disk before the first send: should Matter stop between the post and its marker,
        // the next launch knows which result the thread may already hold.
        const fresh = first && call.resultIntent === undefined;
        if (fresh) {
          markResult(call.id, { resultIntent: key });
          // Unsaved, a crash after the post would file the result as never sent: no post yet.
          if (!(await saved())) {
            dropIntent(call.id);
            failed = true;
            continue;
          }
        }
        const sent = first
          ? await postToThread(
              call.threadId!,
              phoneResultMessageId(call.id),
              callResultMessage(publicCall(call), call.hungUpByAgent === true),
            )
          : await postToThread(
              call.threadId!,
              phoneResultUpdateMessageId(call.id, key),
              callCorrectionMessage(publicCall(call)),
            );
        if (sent === "failed") failed = true;
        else if (sent === "gone") {
          // Still owed: an archived thread can come back.
          unreachable.add(call.id);
          if (fresh) {
            dropIntent(call.id);
            persist();
          }
          unreachableRetry ??= setTimeout(() => {
            unreachableRetry = null;
            unreachable.clear();
            deliverLater();
          }, timings.threadRetryMs).unref();
        } else {
          // A result sent again is the message its first send left, if that one arrived: marked
          // as what that one said, so the next pass tells the thread what changed since.
          markResult(call.id, { resultPosted: first ? (call.resultIntent ?? key) : key });
          persist();
        }
      }
      if (!failed) continue;
      failures += 1;
      await new Promise((resolve) =>
        setTimeout(resolve, timings.reconcileDelayMs(failures)).unref(),
      );
    }
    delivering = false;
  };
  const deliverLater = () => void deliver();

  const providerSummary = Effect.fn("PhoneCallService.providerSummary")(
    function* (prompt: string) {
      const settings = yield* serverSettings.getSettings;
      const providers = yield* providerRegistry.getProviders;
      // Providers run in a working directory; a summary must not read a checkout.
      const cwd = yield* fileSystem.makeTempDirectoryScoped({ prefix: "matter-phone-summary-" });
      const generated = yield* textGeneration.generateTranscriptionPostProcessing({
        cwd,
        prompt: `${prompt}\n\nPut the JSON object, serialized as a string, in the "transcription" field of the output schema.`,
        modelSelection: resolveSpeechPostProcessingModelSelection(settings, providers),
      });
      return parseCallSummary(generated.transcription);
    },
    Effect.scoped,
    Effect.timeoutOrElse({ duration: "60 seconds", orElse: () => Effect.succeed(null) }),
    Effect.catchCause(() => Effect.succeed(null)),
  );

  /** Gemini Flash on the call's free key first, then the text-generation provider. */
  const writeSummary = async (call: PhoneCall, ending: CallEnding): Promise<CallSummary | null> => {
    const prompt = callSummaryPrompt(call, ending);
    const key = (await settled(readSecrets))?.geminiApiKey;
    const fromGemini = key ? await geminiCallSummary(key, prompt).catch(() => null) : null;
    if (fromGemini) return fromGemini;
    log("summary: Gemini unavailable, trying the text-generation provider", { callId: call.id });
    return settled(providerSummary(prompt));
  };

  /** The redirect was taken: the assistant leaves and the call is the user's phone's. */
  const handOver = (entry: LiveCall, target: string) => {
    entry.tookOver = true;
    entry.takeOverTo = target;
    entry.lostRedirectTo = null;
    entry.agent?.close();
    entry.agent = null;
    addLine(entry, "system", `Transferred to you at ${formatPhoneNumber(target)}.`);
    step(entry, { type: "take-over" });
    update(entry, {
      pendingQuestion: null,
      transfer: { to: target, state: "ringing" },
      ...(entry.call.lostRedirectTo ? { lostRedirectTo: null } : {}),
    });
    if (entry.earlyLeg) settleTransfer(entry, entry.earlyLeg);
    else persist();
  };

  const finalize = (entry: LiveCall) => {
    if (entry.finalized) return;
    entry.finalized = true;
    // Now, before anything its filing waits on (a redirect or hang-up still with the provider,
    // a look for the leg): none of that is time on the call.
    entry.endedAt ??= new Date().toISOString();
    entry.heldWake?.();
    if (entry.timeLimit) clearTimeout(entry.timeLimit);
    entry.agent?.close();
    entry.agent = null;
    entry.closeMedia?.();
    live.delete(entry.call.id);
    byToken.delete(entry.token);
    // The token stays good for the leg's callback: while a transfer rings, while Take over's
    // redirect is still out (the call can end before the provider answers it), and after one
    // the provider never answered, which may have rung the phone all the same.
    if (
      entry.callSid &&
      (entry.call.transfer?.state === "ringing" ||
        entry.takingOver ||
        entry.lostRedirectTo !== null)
    )
      awaitingLeg.set(entry.token, entry);
    // A Hang up or Take over the provider hasn't answered yet decides how the call is filed.
    // Each is given up at the request deadline, so a provider that stalls delays filing by
    // that much at most; a redirect it never answered is then settled by whether it dialed.
    const pending = [entry.hangingUp, entry.takingOver].filter((p) => p !== null);
    if (pending.length === 0 && entry.lostRedirectTo === null) return conclude(entry);
    void Promise.all(pending)
      .then(async () => {
        const target = entry.lostRedirectTo;
        if (target === null) return;
        const leg = entry.legSid === null ? await dialedLeg(entry.client, entry) : null;
        // A leg the provider lists, or one whose callback came while it was asked.
        if (leg !== null || entry.legSid !== null) {
          // What the leg came to, when the provider already knows.
          if (leg !== null) entry.earlyLeg = transferStateFor(leg.status);
          handOver(entry, target);
        }
        awaitingLeg.set(entry.token, entry);
      })
      .then(() => conclude(entry));
  };

  const conclude = (entry: LiveCall) => {
    const status = isTerminalStatus(entry.call.status) ? entry.call.status : "completed";
    // A call handed to the user's phone is filed as that, whatever the assistant made of it
    // first: its own result stays in the summary.
    const outcome = entry.tookOver
      ? "taken-over"
      : (entry.ended?.outcome ??
        fallbackOutcome({
          status,
          providerStatus: entry.providerStatus,
          answered: entry.call.answeredAt !== null,
          tookOver: false,
          hungUp: entry.hungUp !== null,
        }));
    // Someone hung up before end_call: the transcript gets a written summary below.
    const needsSummary =
      !entry.ended &&
      !entry.tookOver &&
      entry.call.summary === null &&
      entry.call.answeredAt !== null &&
      entry.call.transcript.some((line) => line.speaker !== "system");
    const canned = entry.tookOver
      ? transferSummary(
          entry.ended?.summary ?? entry.call.summary,
          entry.call.transfer?.state ?? "ringing",
        )
      : cannedSummary({ status, answeredAt: entry.call.answeredAt }, entry.hungUp);
    filing.add(entry.call.id);
    update(entry, {
      status,
      outcome,
      endedAt: entry.call.endedAt ?? entry.endedAt ?? new Date().toISOString(),
      pendingQuestion: null,
      summary: needsSummary
        ? null
        : entry.tookOver
          ? canned
          : (entry.ended?.summary ?? entry.call.summary ?? canned),
      ...(entry.hungUp === "user" ? { endedBy: "user" as const } : {}),
      ...(entry.hungUp === "agent" ? { hungUpByAgent: true } : {}),
      ...(entry.endTimeUnsure ? { endTimePending: true } : {}),
    });
    persist();
    const finish = async () => {
      if (needsSummary) {
        const written = await writeSummary(
          publicCall(entry.call),
          entry.hungUp ?? (entry.timedOut ? "limit" : entry.endUnclear ? "unknown" : "other"),
        );
        update(
          entry,
          // A leg that turned up while the summary was written made the call a handover: what
          // was written stays as what the assistant had reached.
          entry.tookOver
            ? {
                summary: transferSummary(
                  written?.summary ?? null,
                  entry.call.transfer?.state ?? "ringing",
                ),
              }
            : written === null
              ? { summary: canned }
              : // A call the user hung up stays "partial" with `endedBy`; the summary says what it reached.
                entry.hungUp === "user"
                ? { summary: written.summary }
                : written,
        );
      }
      if (entry.recorder.seconds >= 1) {
        const saved = await NodeFSP.mkdir(recordingsDir, { recursive: true, mode: 0o700 })
          .then(() => writeFileDurably(recordingPath(entry.call.id), entry.recorder.wav()))
          .then(() => true)
          .catch((error: unknown) => {
            log("recording not saved", { callId: entry.call.id, error: String(error) });
            return false;
          });
        if (saved) update(entry, { hasRecording: true });
      }
      if (awaitingLeg.has(entry.token)) {
        persist();
        if (entry.lostRedirectTo !== null && !entry.tookOver) await settleLostRedirect(entry);
        // (A leg found only then, and still ringing, gets its own moment here.)
        if (entry.call.transfer?.state === "ringing") await settleLeg(entry);
        awaitingLeg.delete(entry.token);
        // The provider couldn't be asked whether the redirect rang the phone: asked again later.
        if (entry.lostRedirectTo !== null) reconcileLater(entry.call.id, { endTime: false });
      }
      persist();
      if (entry.call.endTimePending) reconcileLater(entry.call.id, { endTime: true });
      // Filed: its thread is told (and told again, should a later look at the provider change it).
      filing.delete(entry.call.id);
      deliverLater();
      stopListenerIfIdle();
    };
    void finish();
  };

  /** Ends the call at the provider, under whichever SID it still answers to. */
  const hangUpAtProvider = (entry: LiveCall, sid: string) =>
    entry.client.hangupCall(sid).catch((error: unknown) => {
      // Any refusal: after a redirect the provider may answer for the first SID in other ways than 404.
      if (entry.redirectSid && entry.redirectSid !== sid && !isLamlUnanswered(error))
        return entry.client.hangupCall(entry.redirectSid);
      throw error;
    });

  const bridgeMedia = (entry: LiveCall, sendFrame: (frame: string) => void, close: () => void) => {
    entry.sendMedia = sendFrame;
    entry.closeMedia = close;
    let started = false;
    return {
      onFrame: (raw: string) => {
        let message: Record<string, unknown>;
        try {
          message = JSON.parse(raw) as Record<string, unknown>;
        } catch {
          return;
        }
        if (message.event === "start") {
          const start = message.start as Record<string, unknown> | undefined;
          // As on the webhooks: a stream that names another call is not this one's.
          if (typeof start?.callSid === "string" && start.callSid !== entry.callSid) {
            log("media stream refused: another call's", { callId: entry.call.id });
            close();
            return;
          }
          started = true;
          const streamSid = start?.streamSid ?? message.streamSid ?? message.stream_sid;
          entry.streamSid = typeof streamSid === "string" ? streamSid : null;
          log("media stream started", {
            callId: entry.call.id,
            engine: entry.call.engine,
            streamSid: entry.streamSid !== null,
            keys: Object.keys(message).join(","),
            startKeys: Object.keys(start ?? {}).join(","),
          });
          step(entry, { type: "stream-start" });
          void startAgent(entry);
        } else if (message.event === "media" && started) {
          const media = message.media as Record<string, unknown> | undefined;
          if (typeof media?.payload === "string" && media.track !== "outbound") {
            const audio = Buffer.from(media.payload, "base64");
            entry.recorder.hear(audio);
            entry.agent?.pushAudio(audio);
          }
        } else if (message.event === "stop") {
          entry.streamSid = null;
          entry.agent?.close();
          entry.agent = null;
        }
      },
      onClose: () => {
        entry.sendMedia = null;
        entry.closeMedia = null;
        entry.streamSid = null;
        entry.agent?.close();
        entry.agent = null;
      },
    };
  };

  /**
   * Opens the call's voice engine. It starts on answer (the TwiML fetch), so its session is set
   * up by the time the provider has opened the media stream, about a second later.
   */
  const startAgent = async (entry: LiveCall) => {
    const over = () => entry.finalized || entry.tookOver;
    if (entry.agent || entry.agentStarting || over()) return;
    entry.agentStarting = true;
    const apiKey = await new Promise<string | null>((resolve) =>
      runFork(engineKey(entry.call.engine)).addObserver((exit) =>
        resolve(exit._tag === "Success" ? exit.value : null),
      ),
    );
    entry.agentStarting = false;
    if (over()) return;
    if (!apiKey) {
      update(entry, { error: "The voice engine's key is missing." });
      void entry.client.hangupCall(entry.callSid ?? "").catch(() => undefined);
      return;
    }
    let dropped = false;
    const sendAudio = (bytes: Uint8Array) => {
      const send = entry.sendMedia;
      if (!send || !entry.streamSid) {
        if (!dropped) log("audio dropped: no open media stream", { callId: entry.call.id });
        dropped = true;
        return;
      }
      entry.recorder.say(bytes);
      for (let i = 0; i < bytes.length; i += 160)
        send(
          JSON.stringify({
            event: "media",
            streamSid: entry.streamSid,
            media: { payload: Buffer.from(bytes.subarray(i, i + 160)).toString("base64") },
          }),
        );
    };
    const agent = timings.makeEngine(entry.call.engine, {
      apiKey,
      brief: entry.brief,
      hooks: {
        onLatency: (ms) =>
          log("turn latency", { callId: entry.call.id, engine: entry.call.engine, ms }),
        sendAudio,
        clearAudio: () => {
          entry.recorder.clear();
          if (entry.sendMedia && entry.streamSid)
            entry.sendMedia(JSON.stringify({ event: "clear", streamSid: entry.streamSid }));
        },
        onLine: (speaker, text) => addLine(entry, speaker, text),
        onHold: (on) => step(entry, { type: "hold", on }),
        onAskUser: (question) => {
          update(entry, { pendingQuestion: question });
          addLine(entry, "system", `Asked you: ${question}`);
          if (entry.call.threadId)
            void postToThread(
              entry.call.threadId,
              `matter-phone:ask:${entry.call.id}:${entry.call.transcript.length}`,
              `The phone call to ${entry.call.recipientName} needs an answer (call ${entry.call.id}): ${question}\n\nAnswer with phone_call_instruct, or the user answers in the call row above the composer. The assistant is keeping the line open.`,
            );
        },
        onEndCall: (summary, outcome) => {
          // After a handover the call is the user's: the assistant doesn't end or file it.
          if (entry.tookOver || entry.finalized) return;
          entry.ended = { summary, outcome };
          const end = async () => {
            if (entry.tookOver || entry.finalized) return;
            // Take over's redirect went unanswered, and the provider may have rung the user's
            // phone all the same: a leg it lists makes the call the user's, never hung up under them.
            const target = entry.lostRedirectTo;
            const leg = target === null ? null : await dialedLeg(entry.client, entry);
            if (entry.tookOver || entry.finalized) return;
            if (target !== null && leg !== null) {
              entry.earlyLeg = transferStateFor(leg.status);
              handOver(entry, target);
              return;
            }
            update(entry, { summary, outcome });
            const sid = entry.callSid;
            if (!sid) return;
            // The call is over only once the provider takes the hang-up. One that stalls or is
            // refused is asked a second time; if that fails too, the other side is still
            // connected, which the call says instead of only the log.
            const hangUp = () =>
              entry.finalized ? Promise.resolve(null) : hangUpAtProvider(entry, sid);
            void hangUp()
              .catch(hangUp)
              .catch((error: unknown) => {
                log("assistant hang-up failed twice", {
                  callId: entry.call.id,
                  error: String(error),
                });
                if (entry.finalized) return;
                addLine(entry, "system", GOODBYE_STUCK_LINE);
                update(entry, { error: GOODBYE_STUCK_LINE });
                persist();
              });
          };
          // Take over is with the provider: if it is taken, the call goes to the user's phone
          // and must not be hung up under it; if not, the assistant's ending stands.
          if (entry.takingOver) void entry.takingOver.then(end);
          else void end();
        },
        onError: (message) => {
          addLine(entry, "system", message);
          update(entry, { error: message });
          if (entry.callSid && !entry.finalized)
            void entry.client.hangupCall(entry.callSid).catch(() => undefined);
        },
      },
    });
    entry.agent = agent;
    agent.start();
  };

  /**
   * The first segment's end came after Take over's redirect, maybe before the user is done on
   * the new one. The provider is asked for the dialed leg: over files the call; up holds it
   * (until the dial or newer segment ends, the time limit, or a later ask); none, which can
   * mean not listed yet or no answer, is asked again and files it only after a few misses.
   */
  const endAfterRedirect = async (entry: LiveCall, status: string) => {
    if (entry.heldEnd !== null) return;
    entry.heldEnd = status;
    // When this status came: the call's end, unless it turns out to go on.
    let endedAt: string | null = new Date().toISOString();
    const came = endedAt;
    // A redirect still with the provider says first whether there is a dial at all.
    await entry.takingOver;
    for (let asked = 0, misses = 0; !entry.finalized; asked += 1) {
      const redirected = entry.takeOverTo !== null || entry.lostRedirectTo !== null;
      if (!redirected || entry.dialOver || entry.limitHungUp) break;
      const { leg, answered } = await lookUpLeg(entry.client, entry);
      if (entry.finalized) return;
      if (leg !== null && !isLiveAtProvider(leg.status)) {
        // Found over on a later ask: it ended when the provider says, not when it was asked.
        if (asked > 0 && leg.endTime) endedAt = leg.endTime > came ? leg.endTime : came;
        break;
      }
      if (leg === null) {
        // No answer about a leg that was up says nothing: the dial's end, the time limit or a
        // later answer files the call, not the provider's silence.
        const up = endedAt === null || entry.call.transfer?.state === "answered";
        if (answered || !up) misses += 1;
        if (misses >= SEGMENT_MISSES) break;
      } else {
        if (endedAt !== null) log("first segment ended, call goes on", { callId: entry.call.id });
        misses = 0;
        endedAt = null;
        // A live leg is also what an unanswered redirect was waiting to learn.
        if (entry.lostRedirectTo !== null) {
          entry.earlyLeg = transferStateFor(leg.status);
          handOver(entry, entry.lostRedirectTo);
        } else {
          const state = transferStateFor(leg.status);
          if (state) settleTransfer(entry, state);
        }
      }
      await new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, timings.segmentCheckMs(asked)).unref();
        entry.heldWake = () => {
          clearTimeout(timer);
          resolve();
        };
      });
      entry.heldWake = null;
    }
    if (entry.finalized) return;
    // It went on past this status, and nothing gave its end: the provider is asked (`reconcile`).
    if (endedAt === null && entry.endedAt === null) entry.endTimeUnsure = true;
    entry.endedAt ??= endedAt;
    step(entry, { type: "provider", status });
  };

  const isOwnSid = (entry: LiveCall, sid: string) =>
    sid === entry.callSid || sid === entry.redirectSid;

  /**
   * Whether `sid` names the call. SignalWire's `CallSid` is a leg's segment, and Take over's
   * redirect starts a new one (signalwire.com/docs/platform/voice/call-legs): after a redirect,
   * the first other SID on the call's token is kept as its second, any later one refused.
   */
  const ownSid = (entry: LiveCall, sid: string | undefined) => {
    if (!sid || !entry.callSid) return false;
    if (isOwnSid(entry, sid)) return true;
    const redirected = entry.takeOverTo !== null || entry.lostRedirectTo !== null;
    if (!redirected || entry.redirectSid !== null || sid === entry.legSid) return false;
    entry.redirectSid = sid;
    // Saved now: a restart before the call's next update still asks the provider of this segment.
    update(entry, { redirectSid: sid });
    persist();
    return true;
  };

  const tokenOf = (path: string, prefix: string) => {
    const token = path.slice(prefix.length).split(/[/?#]/)[0] ?? "";
    return /^[0-9a-f]{48}$/.test(token) ? token : null;
  };

  const readForm = Effect.gen(function* () {
    const request = yield* HttpServerRequest.HttpServerRequest;
    const text = yield* readBody(request.text).pipe(
      Effect.provideService(HttpIncomingMessage.MaxBodySize, ByteSize.bytes(WEBHOOK_MAX_BYTES)),
      Effect.orElseSucceed(() => ""),
    );
    return Object.fromEntries(new URLSearchParams(text)) as Record<string, string>;
  });

  /** The provider's signature, checked when present; the per-call token is required regardless. */
  const signatureOk = Effect.fn("PhoneCallService.signatureOk")(function* (
    entry: LiveCall,
    urls: ReadonlyArray<string>,
    params: Record<string, string>,
  ) {
    const request = yield* HttpServerRequest.HttpServerRequest;
    const signature =
      request.headers["x-twilio-signature"] ?? request.headers["x-signalwire-signature"];
    if (!signature) return entry.credentials.provider !== "twilio";
    const valid = urls.some((url) =>
      isValidLamlSignature(entry.credentials.token, url, params, signature),
    );
    // SignalWire signs with a separate signing key Matter doesn't store; its token gate stays.
    return valid || entry.credentials.provider === "signalwire";
  });

  const forbidden = HttpServerResponse.text("Not found", { status: 404 });

  const listenerRoutes = Layer.mergeAll(
    HttpRouter.add(
      "POST",
      "/twiml/:token",
      Effect.gen(function* () {
        const request = yield* HttpServerRequest.HttpServerRequest;
        const path = request.url.split("?")[0] ?? "";
        const token = tokenOf(path, "/twiml/");
        const entry = token ? byToken.get(token) : undefined;
        if (!entry) return forbidden;
        const params = yield* readForm;
        if (!(yield* signatureOk(entry, [`${entry.publicBaseUrl}${path}`], params)))
          return forbidden;
        if (params.CallSid && params.CallSid !== entry.callSid) return forbidden;
        log("answered, connecting media", { callId: entry.call.id });
        void startAgent(entry);
        const mediaUrl = `${entry.publicBaseUrl.replace(/^http/, "ws")}/media/${entry.token}`;
        return HttpServerResponse.text(streamTwiml(mediaUrl), { contentType: "text/xml" });
      }),
    ),
    HttpRouter.add(
      "POST",
      "/status/:token",
      Effect.gen(function* () {
        const request = yield* HttpServerRequest.HttpServerRequest;
        const path = request.url.split("?")[0] ?? "";
        const token = tokenOf(path, "/status/");
        const entry = token ? byToken.get(token) : undefined;
        if (!entry) return HttpServerResponse.empty({ status: 204 });
        const params = yield* readForm;
        if (!(yield* signatureOk(entry, [`${entry.publicBaseUrl}${path}`], params)))
          return forbidden;
        if (params.CallSid && !ownSid(entry, params.CallSid)) return forbidden;
        const status = (params.CallStatus ?? "").toLowerCase();
        if (status) {
          log("provider status", { callId: entry.call.id, status });
          entry.providerStatus = status;
          // After Take over's redirect, the first segment's end may not be the call's.
          if (
            isEndedAtProvider(status) &&
            (params.CallSid ?? entry.callSid) === entry.callSid &&
            (entry.takeOverTo !== null || entry.lostRedirectTo !== null) &&
            !entry.dialOver &&
            !entry.finalized
          )
            void endAfterRedirect(entry, status);
          else step(entry, { type: "provider", status });
        }
        return HttpServerResponse.empty({ status: 204 });
      }),
    ),
    // Take over's `<Dial>`: the dialed leg's status callbacks, then the dial's action.
    HttpRouter.add(
      "POST",
      "/transfer/:token",
      Effect.gen(function* () {
        const request = yield* HttpServerRequest.HttpServerRequest;
        const path = request.url.split("?")[0] ?? "";
        const token = tokenOf(path, "/transfer/");
        // The leg's callback can trail the call's own end: its token is good a moment longer.
        const entry = token ? (byToken.get(token) ?? awaitingLeg.get(token)) : undefined;
        if (!entry) return HttpServerResponse.empty({ status: 204 });
        const params = yield* readForm;
        if (!(yield* signatureOk(entry, [`${entry.publicBaseUrl}${path}`], params)))
          return forbidden;
        // The action carries the call's own SID and the leg's as DialCallSid; the leg's callbacks
        // carry their own and the call's as their parent. One leg per call: another's is refused,
        // and a callback has to name the call (by a SID that is its own) or the leg already known.
        const isAction = params.DialCallStatus !== undefined;
        const parent = isAction ? params.CallSid : params.ParentCallSid;
        const leg = isAction ? params.DialCallSid : params.CallSid;
        if (leg && isOwnSid(entry, leg)) return forbidden;
        if (leg && entry.legSid && leg !== entry.legSid) return forbidden;
        if (!(leg && leg === entry.legSid) && !ownSid(entry, parent)) return forbidden;
        if (leg && !entry.legSid) {
          entry.legSid = leg;
          update(entry, { legSid: leg });
          persist();
        }
        const legStatus = params.DialCallStatus ?? params.CallStatus ?? "";
        const state = transferStateFor(legStatus);
        // The dial is over once its action comes or the leg has ended, and the call with it.
        if (isAction || isEndedAtProvider(legStatus)) entry.dialOver = true;
        if (isAction && !entry.finalized) {
          // The reply below hangs up, so the call ends here; its own last status usually
          // follows, and a provider that never sends one doesn't leave the call on the line.
          entry.endedAt ??= new Date().toISOString();
          setTimeout(() => {
            if (!entry.finalized) step(entry, { type: "provider", status: "completed" });
          }, timings.legGraceMs).unref();
        }
        if (entry.call.transfer) {
          if (state) settleTransfer(entry, state);
        }
        // Before Take over's redirect has returned there is no transfer to settle yet: kept for it.
        else if (entry.takingOver) {
          if (state) entry.earlyLeg ??= state;
        }
        // The provider never answered the redirect, and here is the leg it dialed all the same.
        else if (entry.lostRedirectTo !== null) {
          if (!entry.finalized) {
            entry.earlyLeg = state;
            handOver(entry, entry.lostRedirectTo);
          }
          // Filed without it, as an ordinary call: the same record becomes the handover it was.
          else if (entry.call.outcome !== null) correctToTakeover(entry, state ?? "ringing");
          // Over, and still waiting on the provider to be filed: kept for that (see `finalize`).
          else entry.earlyLeg = state;
        }
        // A first segment's end that was held for the dial's: it can be filed now.
        if (entry.dialOver) entry.heldWake?.();
        // The action's reply is what the call does next: with the dial over, it ends.
        return isAction
          ? HttpServerResponse.text(hangupTwiml, { contentType: "text/xml" })
          : HttpServerResponse.empty({ status: 204 });
      }),
    ),
    HttpRouter.add(
      "GET",
      "/media/:token",
      Effect.gen(function* () {
        const request = yield* HttpServerRequest.HttpServerRequest;
        const path = request.url.split("?")[0] ?? "";
        const token = tokenOf(path, "/media/");
        const entry = token ? byToken.get(token) : undefined;
        if (!entry || request.headers.upgrade?.toLowerCase() !== "websocket" || entry.sendMedia)
          return forbidden;
        if (!(yield* signatureOk(entry, mediaSignatureUrls(entry.publicBaseUrl, path), {})))
          return forbidden;
        const socket = yield* request.upgrade;
        const outgoing = yield* Queue.unbounded<string | null>();
        yield* Effect.scoped(
          Effect.gen(function* () {
            const reader = yield* socket.reader;
            const write = yield* socket.writer;
            const bridge = bridgeMedia(
              entry,
              (frame) => Queue.offerUnsafe(outgoing, frame),
              () => Queue.offerUnsafe(outgoing, null),
            );
            const pumpOut = Effect.gen(function* () {
              while (true) {
                const frame = yield* Queue.take(outgoing);
                if (frame === null) return;
                yield* write.write(frame);
              }
            });
            const pumpIn = Effect.gen(function* () {
              while (true) {
                const frames = yield* reader.pull;
                for (const frame of frames) {
                  if (typeof frame === "string") bridge.onFrame(frame);
                  else if (frame instanceof Uint8Array)
                    bridge.onFrame(new TextDecoder().decode(frame));
                }
              }
            });
            yield* Effect.raceFirst(pumpIn, pumpOut).pipe(
              Effect.ensuring(Effect.sync(() => bridge.onClose())),
            );
            yield* write.write(new Socket.CloseEvent(1000, "call_ended")).pipe(Effect.ignore);
          }),
        ).pipe(Effect.ignoreCause);
        return HttpServerResponse.empty();
      }),
    ),
  );

  const ensureListener = Effect.fn("PhoneCallService.ensureListener")(function* () {
    if (listenerScope) return;
    const scope = yield* Scope.make();
    const start = HttpRouter.serve(listenerRoutes, {
      disableListenLog: true,
      disableLogger: true,
    }).pipe(
      Layer.provide(
        NodeHttpServer.layer(NodeHttp.createServer, {
          host: "127.0.0.1",
          port: listenerPort,
          disablePreemptiveShutdown: true,
        }),
      ),
      Layer.buildWithScope(scope),
    );
    // Routes pick up HttpRouter middleware from the building fiber's context. A call placed from
    // an MCP tool carries the MCP auth middleware, which would wrap the provider's webhooks.
    const exit = yield* Effect.exit(start).pipe(
      Effect.updateContext((context: Context.Context<never>) =>
        Context.makeUnsafe<never>(
          new Map(
            [...context.mapUnsafe].filter(
              ([key]) => !key.startsWith("effect/http/HttpRouter/Middleware"),
            ),
          ),
        ),
      ),
    );
    if (Exit.isFailure(exit)) {
      yield* Scope.close(scope, Exit.void);
      return yield* fail(
        "provider",
        `Couldn't open the phone listener on 127.0.0.1:${listenerPort}. Is something else using that port?`,
      );
    }
    listenerScope = scope;
  }, listenerLock.withPermit);

  const resolvePublicBase = Effect.fn("PhoneCallService.resolvePublicBase")(function* (
    settings: PhoneSettings,
  ) {
    const configured = settings.publicBaseUrl.trim().replace(/\/+$/, "");
    if (configured) return configured;
    let funnel = yield* Effect.promise(() => readFunnelStatus(runTailscale));
    if (!funnel.available || !funnel.url)
      return yield* fail(
        "not_configured",
        funnel.detail ??
          "Set a public URL or turn on Tailscale Funnel in Settings → Bots and add-ons → Phone Calls.",
      );
    if (!funnel.on) {
      funnel = yield* setFunnel(true);
      funnelOpenedByUs = true;
    }
    return funnel.url!;
  });

  const preflight = Effect.fn("PhoneCallService.preflight")(function* (input: PlaceCallInput) {
    yield* requireEnabled;
    const { settings } = yield* credentials;
    if (!settings.consentAcceptedAt)
      return yield* fail(
        "consent_required",
        "Accept the phone call terms once in Settings → Bots and add-ons → Phone Calls before the first call.",
      );
    const checked = checkPhoneNumber(input.to);
    if (!checked.ok) return yield* fail("blocked", PHONE_BLOCKED_REASON[checked.reason]);
    const requested = input.callerId ? checkPhoneNumber(input.callerId) : null;
    if (requested && !requested.ok)
      return yield* fail("invalid_request", "That caller ID isn't a valid US number.");
    const callerId = requested?.ok ? requested.e164 : settings.fromNumber;
    if (!callerId)
      return yield* fail(
        "not_configured",
        "Set the number calls come from in Settings → Bots and add-ons → Phone Calls.",
      );
    const allowed = [settings.fromNumber, ...settings.callerIds.map((entry) => entry.number)];
    if (!allowed.includes(callerId))
      return yield* fail(
        "invalid_request",
        `Caller ID ${callerId} isn't one of your numbers. Use ${allowed.filter(Boolean).join(" or ")}.`,
      );
    if (
      input.threadId &&
      [...live.values()].some((entry) => entry.call.threadId === input.threadId)
    )
      return yield* fail("busy", "This thread already has a call in progress. Hang it up first.");
    if (!(yield* engineKey(settings.engine)))
      return yield* fail(
        "not_configured",
        settings.engine === "gemini"
          ? "Add a Google AI key for Gemini Live in Settings → Bots and add-ons → Phone Calls."
          : "Add a Deepgram key in Settings → Voice to place calls.",
      );
    return { to: checked.e164, callerId, callerName: settings.callerName.trim() || "the user" };
  });

  const place = Effect.fn("PhoneCallService.place")(function* (input: PlaceCallInput) {
    // A call nobody can keep a record of could never report back.
    if (callsError) return yield* storageError(callsError);
    const { to, callerId, callerName } = yield* preflight(input);
    const { settings, credentials: creds } = yield* credentials;
    const publicBaseUrl = yield* resolvePublicBase(settings);
    yield* ensureListener();
    const client = makeLamlClient(creds, fetch, timings.requestMs);
    const now = new Date().toISOString();
    const created = Promise.withResolvers<void>();
    const entry: LiveCall = {
      call: {
        id: NodeCrypto.randomUUID(),
        threadId: input.threadId,
        botId: input.botId,
        to,
        recipientName: input.recipientName,
        objective: input.objective,
        callerId,
        engine: settings.engine,
        status: "dialing",
        createdAt: now,
        answeredAt: null,
        endedAt: null,
        transcript: [],
        pendingQuestion: null,
        summary: null,
        outcome: null,
        hasRecording: false,
        error: null,
        callSid: null,
        // Its thread is owed the result from here on, whatever happens to Matter meanwhile.
        ...(input.threadId !== null ? { resultPosted: false as const } : {}),
      },
      token: NodeCrypto.randomBytes(24).toString("hex"),
      brief: {
        callerName,
        recipientName: input.recipientName,
        to,
        objective: input.objective,
        context: input.context,
        constraints: input.constraints,
      },
      credentials: creds,
      client,
      publicBaseUrl,
      callSid: null,
      created: created.promise,
      redirectSid: null,
      providerStatus: null,
      agent: null,
      agentStarting: false,
      sendMedia: null,
      closeMedia: null,
      streamSid: null,
      tookOver: false,
      takeOverTo: null,
      earlyLeg: null,
      legSid: null,
      legSettled: null,
      takingOver: null,
      lostRedirectTo: null,
      hungUp: null,
      timedOut: false,
      limitHungUp: false,
      endedAt: null,
      endTimeUnsure: false,
      dialOver: false,
      heldEnd: null,
      heldWake: null,
      endUnclear: false,
      hangingUp: null,
      ended: null,
      finalized: false,
      timeLimit: null,
      recorder: new CallRecorder(settings.maxMinutes * 60 + 30),
    };
    live.set(entry.call.id, entry);
    byToken.set(entry.token, entry);
    publish(entry);
    const sid = yield* Effect.tryPromise({
      try: () =>
        client
          .createCall({
            to,
            from: callerId,
            url: `${publicBaseUrl}/twiml/${entry.token}`,
            statusCallback: `${publicBaseUrl}/status/${entry.token}`,
            timeLimitSeconds: settings.maxMinutes * 60,
            // Matter records from the media stream itself (see CallRecorder).
            record: false,
          })
          .then((call) => {
            // Set before a Hang up waiting on the SID wakes.
            entry.callSid = call.sid;
            update(entry, { callSid: call.sid });
            return call.sid;
          })
          .finally(created.resolve),
      catch: providerError,
    }).pipe(
      Effect.tapError((error) =>
        Effect.sync(() => {
          update(entry, { error: error.message });
          step(entry, { type: "error" });
        }),
      ),
    );
    // A Hang up that waited on the SID may already have ended the call.
    if (!entry.finalized)
      entry.timeLimit = setTimeout(
        () => {
          entry.timedOut = true;
          addLine(entry, "system", `Hung up at the ${settings.maxMinutes}-minute limit.`);
          // A first segment's held end is filed once the hang-up has had its answer.
          void hangUpAtProvider(entry, sid)
            .catch(() => undefined)
            .finally(() => {
              entry.limitHungUp = true;
              entry.heldWake?.();
            });
        },
        (settings.maxMinutes * 60 + 15) * 1000,
      ).unref();
    log("call placed", { callId: entry.call.id });
    persist();
    return publicCall(entry.call);
  });

  const find = (id: string) =>
    Effect.suspend(() => {
      const entry = live.get(id);
      if (entry) return Effect.succeed(publicCall(entry.call));
      const call = stored.find((c) => c.id === id);
      return call ? Effect.succeed(publicCall(call)) : fail("not_found", "No call with that ID.");
    });

  const requireLive = (id: string) =>
    Effect.suspend(() => {
      const entry = live.get(id);
      if (entry && !entry.finalized) return Effect.succeed(entry);
      return stored.some((c) => c.id === id)
        ? fail("not_live", "That call has already ended.")
        : fail("not_found", "No call with that ID.");
    });

  const instruct = Effect.fn("PhoneCallService.instruct")(function* (id: string, text: string) {
    const entry = yield* requireLive(id);
    // The engine is up before the media stream: a reply to an instruction then would go unheard.
    if (!entry.agent || !entry.streamSid || !entry.agent.instruct(text))
      return yield* fail("not_live", "The assistant isn't on the line yet.");
    addLine(entry, "system", `You: ${text}`);
    if (entry.call.pendingQuestion) update(entry, { pendingQuestion: null });
    return publicCall(entry.call);
  });

  const hangup = Effect.fn("PhoneCallService.hangup")(function* (
    id: string,
    by: "user" | "agent" = "user",
  ) {
    const entry = yield* requireLive(id);
    // The call is theirs to have ended only once the provider takes the request: one that
    // fails leaves a call the other side may still end.
    const ended = () => {
      entry.hungUp = by;
      addLine(entry, "system", by === "user" ? HUNG_UP_LINE : AGENT_HUNG_UP_LINE);
      return null;
    };
    if (!entry.callSid) {
      // The provider hasn't returned the call yet, and is dialing all the same. The hang-up
      // waits for the SID, so a refusal is the caller's to see: saying "canceled" now would
      // leave the business's phone ringing behind a call Matter shows as over.
      yield* Effect.promise(() => entry.created);
      // Placing it failed: there was never a call to end.
      if (entry.finalized || !entry.callSid) return publicCall(entry.call);
    }
    const sid = entry.callSid;
    const asking = (entry.hangingUp ??= hangUpAtProvider(entry, sid)
      .then(ended, (error: unknown) =>
      // No answer isn't a refusal, but nor is it the request taking: a call that ended while
      // it was out may have been ended by the other side, so it is over without a "you".
      {
        if (!isLamlUnanswered(error) || !entry.finalized) return providerError(error);
        entry.endUnclear = true;
        return null;
      })
      .finally(() => {
        entry.hangingUp = null;
      }));
    const failure = yield* Effect.promise(() => asking);
    if (failure) return yield* failure;
    step(entry, { type: "hangup" });
    return publicCall(entry.call);
  });

  const takeOver = Effect.fn("PhoneCallService.takeOver")(function* (id: string) {
    const entry = yield* requireLive(id);
    const settings = yield* loadSettings;
    const target = settings.takeoverNumber || settings.callerIds[0]?.number;
    if (!target)
      return yield* fail(
        "not_configured",
        "Verify your own number in Settings → Bots and add-ons → Phone Calls to take over calls.",
      );
    if (!entry.callSid || entry.call.answeredAt === null)
      return yield* fail("not_live", "The call hasn't been answered yet.");
    // The assistant has said goodbye and its hang-up is with the provider: nothing to hand over.
    if (entry.ended) return yield* fail("not_live", "The assistant has already ended the call.");
    // One transfer per call: a second Take over would ring the phone again over the first leg.
    if (entry.takeOverTo)
      return yield* fail("busy", "This call is already being transferred to your phone.");
    // An earlier Take over the provider never answered may have rung the phone all the same:
    // a leg it lists is that transfer, and a provider that can't say isn't asked to dial again.
    const earlier = entry.lostRedirectTo;
    if (earlier !== null) {
      const found = yield* Effect.promise(() => lookUpLeg(entry.client, entry));
      if (entry.finalized) return yield* fail("not_live", "That call has already ended.");
      if (!entry.tookOver && found.leg) {
        entry.earlyLeg = transferStateFor(found.leg.status);
        handOver(entry, earlier);
      }
      if (entry.tookOver) return publicCall(entry.call);
      if (!found.answered || entry.takeOverTo)
        return yield* fail(
          "busy",
          "Matter is still checking whether your phone rang the first time. Try again in a moment.",
        );
    }
    // Set before the redirect, so a leg that fails faster than the redirect replies is kept.
    entry.takeOverTo = target;
    // Saved before the provider is asked: a restart while the redirect is out still asks
    // whether it rang the phone. (An earlier unanswered one stays the call's until this settles.)
    update(entry, { lostRedirectTo: target });
    // The call can end before the provider answers the redirect; its end waits on this, so the
    // call is filed as handed over (or not) by what the provider said, not by which came first.
    const sid = entry.callSid;
    // Asked on the next tick, so `takingOver` is set before anything the request sets off.
    const redirecting = Promise.resolve()
      .then(saved)
      .then(() =>
        entry.client.redirectCall(
          sid,
          dialTwiml(
            target,
            settings.fromNumber || entry.call.callerId,
            `${entry.publicBaseUrl}/transfer/${entry.token}`,
          ),
        ),
      )
      .then(
        () => {
          handOver(entry, target);
          return null;
        },
        (error: unknown) => {
          // A leg it has already reported is the redirect taking, whatever its reply did.
          if (isLamlUnanswered(error) && (entry.earlyLeg !== null || entry.legSid !== null)) {
            handOver(entry, target);
            return null;
          }
          entry.takeOverTo = null;
          // No answer isn't a refusal: the provider may have rung the phone all the same, and a
          // leg it reports later, or lists when the call ends, still makes this a handover.
          if (isLamlUnanswered(error)) setLostRedirect(entry, target);
          else {
            entry.earlyLeg = null;
            // Refused: only an earlier unanswered redirect, if any, is still in question.
            setLostRedirect(entry, entry.lostRedirectTo);
          }
          return providerError(error);
        },
      )
      .finally(() => {
        entry.takingOver = null;
      });
    entry.takingOver = redirecting;
    const failure = yield* Effect.promise(() => redirecting);
    if (failure) return yield* failure;
    return publicCall(entry.call);
  });

  const recording = Effect.fn("PhoneCallService.recording")(function* (id: string) {
    const call = stored.find((c) => c.id === id);
    const file = call?.hasRecording
      ? yield* Effect.promise(() => NodeFSP.readFile(recordingPath(id)).catch(() => null))
      : null;
    if (!file) return yield* fail("not_found", "No recording for that call.");
    return new Response(file, { headers: { "content-type": "audio/wav" } });
  });

  const list = (filter?: { readonly threadId?: string; readonly botId?: string }) =>
    Effect.sync(() =>
      stored
        .filter(
          (call) =>
            (filter?.threadId === undefined || call.threadId === filter.threadId) &&
            (filter?.botId === undefined || call.botId === filter.botId),
        )
        .map(publicCall)
        .reverse(),
    );

  /**
   * Every change to a call from here on. A reader first gets the calls on the line and those
   * that changed in the last minute, taken after it is subscribed: the stream has no replay, so
   * a change between a client reading its list and this stream opening would otherwise be lost.
   */
  const events = Stream.unwrap(
    Effect.gen(function* () {
      const subscription = yield* PubSub.subscribe(pubsub);
      const since = Date.now() - SNAPSHOT_WINDOW_MS;
      const current = stored
        .filter(
          (call) =>
            isPhoneCallLive(call) ||
            (call.status === "taken-over" && call.endedAt === null) ||
            Date.parse(call.updatedAt ?? "") >= since,
        )
        .map((call) => ({ type: "call" as const, call: publicCall(call) }));
      return Stream.concat(Stream.fromIterable(current), Stream.fromSubscription(subscription));
    }),
  );

  // Results an earlier launch still owed its threads: a call a restart cut off, or one filed
  // just before Matter stopped.
  deliverLater();

  yield* Effect.addFinalizer(() =>
    Effect.sync(() => {
      closed = true;
      if (saveSoon) clearTimeout(saveSoon);
      if (unreachableRetry) clearTimeout(unreachableRetry);
      for (const entry of live.values()) {
        if (entry.timeLimit) clearTimeout(entry.timeLimit);
        entry.agent?.close();
        if (entry.callSid) void entry.client.hangupCall(entry.callSid).catch(() => undefined);
      }
      // Not awaited: an open media stream would hold the shutdown up.
      if (listenerScope) runFork(Scope.close(listenerScope, Exit.void));
      if (funnelOpenedByUs) void runTailscale(funnelArgs(false, PHONE_LISTENER_DEFAULT_PORT));
    }).pipe(
      // Saves still queued land before the service goes: a transfer's state is saved mid-call.
      Effect.andThen(writeLock.withPermit(Effect.void)),
    ),
  );

  return PhoneCallService.of({
    enabled,
    getSettings,
    addonStatus,
    updateSettings,
    setFunnel,
    startVerification,
    confirmVerification,
    preflight,
    place,
    list,
    get: find,
    instruct,
    hangup,
    takeOver,
    recording,
    events,
  });
});

/** The service with its provider listener on `port`; tests take a free one and shorter waits. */
export const layerOnPort = (port: number, timings: Partial<PhoneTimings> = {}) =>
  Layer.effect(PhoneCallService, make(port, { ...DEFAULT_TIMINGS, ...timings }));

/** One instance for the /api/mattr/phone routes and the MCP tools, by layer memoization. */
export const layerLive = layerOnPort(PHONE_LISTENER_DEFAULT_PORT).pipe(
  Layer.provide(Layer.mergeAll(AddonConfigService.layer, VoiceTtsService.layer)),
);
