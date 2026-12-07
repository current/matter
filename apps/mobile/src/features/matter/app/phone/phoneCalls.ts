import { isPhoneCallLive, type PhoneCall, type PhoneTranscriptLine } from "@t3tools/contracts";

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

/** Where a call on the line stands, as the row and the sheet word it. */
export type CallStanding = "dialing" | "ringing" | "talking" | "on-hold" | "asking" | "with-you";

export function callStanding(call: Pick<PhoneCall, "status" | "pendingQuestion">): CallStanding {
  if (call.status === "taken-over") return "with-you";
  if (call.pendingQuestion !== null) return "asking";
  if (call.status === "dialing" || call.status === "ringing" || call.status === "on-hold")
    return call.status;
  return "talking";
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

/** "+16085550142" as "(608) 555-0142"; anything that isn't a US number stays as it is. */
export function formatPhoneNumber(number: string): string {
  const match = /^\+?1?(\d{3})(\d{3})(\d{4})$/.exec(number.replace(/[\s().-]/g, ""));
  return match ? `(${match[1]}) ${match[2]}-${match[3]}` : number;
}

// The server's own lines (`PhoneCallService`), read for what a call's record doesn't carry.
const HUNG_UP_NOTE = "You hung up.";
const HUNG_UP_SUMMARY = "You hung up the call.";
const TRANSFER_NOTE = /^Transferred to you at (.+)\.$/;

/**
 * The user hung up an answered call. The server files that as partly done whatever was reached,
 * so the record says who ended it instead of claiming progress.
 */
export function endedByHangUp(call: Pick<PhoneCall, "outcome" | "transcript">): boolean {
  const last = call.transcript.at(-1);
  return call.outcome === "partial" && last?.speaker === "system" && last.text === HUNG_UP_NOTE;
}

/** What the call reached, in the assistant's words; null when all it says is that the user hung up. */
export function callSummary(call: Pick<PhoneCall, "summary">): string | null {
  return call.summary === HUNG_UP_SUMMARY ? null : call.summary;
}

/** The number Take Over rang, from the server's transfer note. */
export function transferTarget(call: Pick<PhoneCall, "transcript">): string | null {
  for (const line of [...call.transcript].reverse()) {
    const match = line.speaker === "system" ? TRANSFER_NOTE.exec(line.text) : null;
    if (match) return match[1] ?? null;
  }
  return null;
}

export type CallOutcomeTone = "green" | "orange" | "red" | "gray";

/** A finished call's mark: it worked, it half worked, it failed, or nobody was reached. */
export function outcomeTone(call: Pick<PhoneCall, "outcome" | "transcript">): CallOutcomeTone {
  if (endedByHangUp(call)) return "gray";
  switch (call.outcome) {
    case "success":
      return "green";
    case "partial":
    case "voicemail":
      return "orange";
    case "failed":
      return "red";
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
        transcript: note(`Transferred to you at ${call.callerId}.`),
        pendingQuestion: null,
      };
    case "hangup":
      return {
        ...call,
        status: call.answeredAt === null ? "canceled" : "completed",
        endedAt: now,
        transcript: note("You hung up."),
        pendingQuestion: null,
        // oxlint-disable-next-line t3code/no-untranslated-copy -- stands in for the server's own English line, in the development fixture only
        summary: call.summary ?? "You hung up the call.",
        outcome:
          call.status === "taken-over"
            ? "taken-over"
            : call.answeredAt === null
              ? "canceled"
              : "partial",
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
