import {
  formatPhoneNumber,
  isPhoneCallHungUpByUser,
  isPhoneCallLive,
  type PhoneCall,
  type PhoneTranscriptLine,
} from "@t3tools/contracts";

export { formatPhoneNumber, isPhoneCallHungUpByUser };

/** A call and the machine that placed it. */
export interface MachineCall {
  readonly environmentId: string;
  readonly call: PhoneCall;
}

export const callKey = (environmentId: string, callId: string) => `${environmentId}:${callId}`;

/** Still on the line: live with the assistant, or with the user after Take Over. */
export const isCallOnLine = (call: Pick<PhoneCall, "status" | "endedAt">) =>
  isPhoneCallLive(call) || (call.status === "taken-over" && call.endedAt === null);

const newest = (calls: ReadonlyArray<MachineCall>): MachineCall | null =>
  calls.reduce<MachineCall | null>(
    (latest, entry) =>
      latest === null || entry.call.createdAt > latest.call.createdAt ? entry : latest,
    null,
  );

/** The call a chat shows above its composer: the newest one its thread still has on the line. */
export function liveCallForThread(
  calls: Iterable<MachineCall>,
  thread: { readonly environmentId: string; readonly threadId: string },
): MachineCall | null {
  return newest(
    [...calls].filter(
      (entry) =>
        entry.environmentId === thread.environmentId &&
        entry.call.threadId === thread.threadId &&
        isCallOnLine(entry.call),
    ),
  );
}

/**
 * The call the rest of the app points back to: the newest one on the line anywhere, except in
 * the chat already showing it. A call with no thread has no chat to go back to.
 */
export function liveCallElsewhere(
  calls: Iterable<MachineCall>,
  here: { readonly environmentId: string; readonly threadId: string } | null,
): MachineCall | null {
  return newest(
    [...calls].filter(
      (entry) =>
        entry.call.threadId !== null &&
        isCallOnLine(entry.call) &&
        !(
          here !== null &&
          entry.environmentId === here.environmentId &&
          entry.call.threadId === here.threadId
        ),
    ),
  );
}

/** A bot's calls on its machine, newest first. */
export function callsForBot(
  calls: Iterable<MachineCall>,
  bot: { readonly environmentId: string; readonly botId: string },
): ReadonlyArray<MachineCall> {
  return [...calls]
    .filter((entry) => entry.environmentId === bot.environmentId && entry.call.botId === bot.botId)
    .sort((left, right) => right.call.createdAt.localeCompare(left.call.createdAt));
}

/**
 * Where a call on the line stands, as the row and the sheet word it. After Take Over: the user's
 * phone rings, it picked up (the provider can't tell the user from their voicemail), it went
 * unanswered, or it couldn't be reached; the last two mean the call is ending. `transferred` is a
 * machine that doesn't report the transfer (an older Matter): handed over, answer unknown.
 */
export type CallStanding =
  | "dialing"
  | "ringing"
  | "talking"
  | "on-hold"
  | "asking"
  | "transferred"
  | "ringing-you"
  | "with-you"
  | "not-answered"
  | "transfer-failed";

export function callStanding(
  call: Pick<PhoneCall, "status" | "pendingQuestion" | "transfer">,
): CallStanding {
  if (call.status === "taken-over") {
    switch (call.transfer?.state) {
      case undefined:
        return "transferred";
      case "ringing":
        return "ringing-you";
      case "answered":
        return "with-you";
      case "no-answer":
        return "not-answered";
      case "failed":
        return "transfer-failed";
    }
  }
  if (call.pendingQuestion !== null) return "asking";
  if (call.status === "dialing" || call.status === "ringing" || call.status === "on-hold")
    return call.status;
  return "talking";
}

/** Over, with something to say about how it went (an outcome, or what cut it off). */
const isCallSettled = (call: PhoneCall) =>
  !isCallOnLine(call) && (call.outcome !== null || call.error !== null);

/**
 * A call something cut off before it could be filed (the machine restarted mid-call): an end,
 * the error, and no outcome or summary to come. With no end time yet it is still being filed.
 */
export const isCallCutOff = (call: Pick<PhoneCall, "outcome" | "error" | "endedAt">) =>
  call.outcome === null && call.error !== null && call.endedAt !== null;

/**
 * Settled with all it will say: a filed call's summary is in (while it is still being written
 * the outcome can change), and a cut-off call never gets one.
 */
const isEndSpeakable = (call: PhoneCall) =>
  isCallSettled(call) && (call.summary !== null || isCallCutOff(call));

/**
 * What VoiceOver hears as a call moves on: an answer, a transfer's result, a problem on a call
 * still up ("trouble"), and its end, a cut-off call's included. Nothing for a call first seen
 * (a list read on launch), nor for what the sidebar speaks (a question) or comes and goes (holds).
 */
export function callAnnouncement(
  before: PhoneCall | undefined,
  after: PhoneCall,
): "standing" | "ended" | "trouble" | null {
  if (before === undefined) return null;
  if (isCallSettled(after)) {
    // A summary still being written can change the outcome: the end is spoken once it's in.
    if (!isEndSpeakable(after)) return null;
    if (!isEndSpeakable(before)) return "ended";
    // What the provider says later can change a filed call: how its transfer went, or that it
    // went to the user's phone at all.
    const was = before.transfer?.state;
    const is = after.transfer?.state;
    return before.outcome !== after.outcome ||
      (was === "ringing" && is !== undefined && is !== "ringing")
      ? "ended"
      : null;
  }
  if (!isCallOnLine(after)) return null;
  if (after.error !== null && after.error !== before.error) return "trouble";
  const was = callStanding(before);
  const is = callStanding(after);
  if (was === is) return null;
  if (is === "talking") return was === "dialing" || was === "ringing" ? "standing" : null;
  return is === "with-you" || is === "not-answered" || is === "transfer-failed" ? "standing" : null;
}

/** "0:07", "12:05", "1:02:03": a call's length as the Phone app counts it. */
export function formatCallClock(durationMs: number): string {
  const total = Number.isFinite(durationMs) ? Math.max(0, Math.floor(durationMs / 1000)) : 0;
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const seconds = String(total % 60).padStart(2, "0");
  return hours > 0
    ? `${hours}:${String(minutes).padStart(2, "0")}:${seconds}`
    : `${minutes}:${seconds}`;
}

/** How long the call has been answered, counted to its end or to `nowMs`; null before an answer. */
export function callElapsedMs(
  call: Pick<PhoneCall, "answeredAt" | "endedAt">,
  nowMs: number,
): number | null {
  if (call.answeredAt === null) return null;
  const start = Date.parse(call.answeredAt);
  const end = call.endedAt === null ? nowMs : Date.parse(call.endedAt);
  if (!Number.isFinite(start) || !Number.isFinite(end)) return null;
  return Math.max(0, end - start);
}

/** How long a finished call ran from its answer; null while it is on the line or was never answered. */
export function callLengthMs(call: Pick<PhoneCall, "answeredAt" | "endedAt">): number | null {
  return call.endedAt === null ? null : callElapsedMs(call, 0);
}

export type CallOutcomeTone = "green" | "orange" | "red" | "gray";

/**
 * A finished call's mark: it worked, it half worked, it failed, or it simply ended (nobody was
 * reached, the user hung up or took it). A transfer the user's phone never answered lost the call.
 */
export function outcomeTone(
  call: Pick<PhoneCall, "outcome" | "transfer" | "endedBy">,
): CallOutcomeTone {
  switch (call.outcome) {
    case "success":
      return "green";
    case "partial":
      return isPhoneCallHungUpByUser(call) ? "gray" : "orange";
    case "voicemail":
      return "orange";
    case "failed":
      return "red";
    case "taken-over":
      return call.transfer?.state === "no-answer"
        ? "orange"
        : call.transfer?.state === "failed"
          ? "red"
          : "gray";
    default:
      return "gray";
  }
}

/** What a transcript draws: a speaker's turn (their lines read as one paragraph) or a note. */
export type TranscriptBlock =
  | {
      readonly kind: "turn";
      readonly key: string;
      readonly speaker: "assistant" | "other";
      readonly text: string;
    }
  | { readonly kind: "note"; readonly key: string; readonly text: string };

/**
 * The transcript as turns: the provider sends a speaker's words in fragments, which read as one
 * paragraph under one name; keys pressed, holds and instructions are notes between turns.
 */
export function transcriptBlocks(
  lines: ReadonlyArray<PhoneTranscriptLine>,
): ReadonlyArray<TranscriptBlock> {
  const blocks: TranscriptBlock[] = [];
  lines.forEach((line, index) => {
    const text = line.text.trim();
    if (text.length === 0) return;
    const last = blocks.at(-1);
    if (line.speaker === "system") {
      blocks.push({ kind: "note", key: `${index}`, text });
    } else if (last?.kind === "turn" && last.speaker === line.speaker) {
      blocks[blocks.length - 1] = { ...last, text: `${last.text} ${text}` };
    } else {
      blocks.push({ kind: "turn", key: `${index}`, speaker: line.speaker, text });
    }
  });
  return blocks;
}

/** The last thing said on the call, for the row's second line; notes only when nothing was said. */
export function lastHeardLine(lines: ReadonlyArray<PhoneTranscriptLine>): string | null {
  const spoken = lines.findLast((line) => line.speaker !== "system" && line.text.trim() !== "");
  return (spoken ?? lines.at(-1))?.text.trim() || null;
}

export type CallAction =
  | { readonly type: "hangup" }
  | { readonly type: "takeover" }
  | { readonly type: "instruct"; readonly text: string };

// The server's own English summaries, which the development fixture stands in for.
const FIXTURE_UNANSWERED = "You hung up before anyone answered.";
const FIXTURE_UNFINISHED = "The call ended before the assistant finished.";

/**
 * What the server does to a call for each control, for the development fixture, whose calls no
 * server holds (`PhoneCallService`'s hangup, takeOver and instruct).
 */
export function applyCallAction(call: PhoneCall, action: CallAction, now: string): PhoneCall {
  const note = (text: string): PhoneCall["transcript"] => [
    ...call.transcript,
    { at: now, speaker: "system", text },
  ];
  switch (action.type) {
    case "instruct":
      return { ...call, transcript: note(`You: ${action.text}`), pendingQuestion: null };
    case "takeover":
      return {
        ...call,
        status: "taken-over",
        transcript: note(`Transferred to you at ${formatPhoneNumber(call.callerId)}.`),
        pendingQuestion: null,
        transfer: { to: call.callerId, state: "ringing" },
      };
    case "hangup":
      return {
        ...call,
        status: call.answeredAt === null ? "canceled" : "completed",
        endedAt: now,
        transcript: note("You hung up."),
        pendingQuestion: null,
        summary:
          call.summary ?? (call.answeredAt === null ? FIXTURE_UNANSWERED : FIXTURE_UNFINISHED),
        outcome:
          call.status === "taken-over"
            ? "taken-over"
            : call.answeredAt === null
              ? "canceled"
              : "partial",
        endedBy: "user",
      };
  }
}

/** Feeds a `text/event-stream` body in chunks and hands back each event's data. */
export function createSseReader(onData: (data: string) => void) {
  let buffer = "";
  return (chunk: string) => {
    buffer += chunk.replace(/\r\n/g, "\n");
    let boundary = buffer.indexOf("\n\n");
    while (boundary !== -1) {
      const data = buffer
        .slice(0, boundary)
        .split("\n")
        .filter((line) => line.startsWith("data:"))
        .map((line) => line.slice(line.startsWith("data: ") ? 6 : 5))
        .join("\n");
      buffer = buffer.slice(boundary + 2);
      boundary = buffer.indexOf("\n\n");
      if (data) onData(data);
    }
  };
}
