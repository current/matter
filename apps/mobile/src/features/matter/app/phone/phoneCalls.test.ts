import type { ThreadId } from "@t3tools/contracts/baseSchemas";
import { isPhoneCallBehind, type PhoneCall } from "@t3tools/contracts/matterPhone";
import { describe, expect, it } from "vite-plus/test";

import {
  applyCallAction,
  callAnnouncement,
  callElapsedMs,
  callLengthMs,
  callStanding,
  callsForBot,
  createSseReader,
  formatCallClock,
  isCallCutOff,
  formatPhoneNumber,
  isCallOnLine,
  lastHeardLine,
  liveCallElsewhere,
  liveCallForThread,
  outcomeTone,
  transcriptBlocks,
  type MachineCall,
} from "./phoneCalls";

const call = (patch: Partial<PhoneCall> = {}): PhoneCall => ({
  id: "call-1",
  threadId: "thread-1" as ThreadId,
  botId: "bot-1",
  to: "+16085550142",
  recipientName: "Lakeside Dental",
  objective: "Move the cleaning to next week",
  callerId: "+16085550100",
  engine: "gemini",
  status: "in-progress",
  createdAt: "2026-12-06T15:00:00.000Z",
  answeredAt: "2026-12-06T15:00:10.000Z",
  endedAt: null,
  transcript: [],
  pendingQuestion: null,
  summary: null,
  outcome: null,
  hasRecording: false,
  error: null,
  ...patch,
});

const on = (environmentId: string, patch: Partial<PhoneCall> = {}): MachineCall => ({
  environmentId,
  call: call(patch),
});

describe("which call a surface shows", () => {
  it("keeps a call on the line through Take Over until it ends", () => {
    expect(isCallOnLine(call({ status: "ringing" }))).toBe(true);
    expect(isCallOnLine(call({ status: "taken-over" }))).toBe(true);
    expect(isCallOnLine(call({ status: "taken-over", endedAt: "2026-12-06T15:05:00.000Z" }))).toBe(
      false,
    );
    expect(isCallOnLine(call({ status: "completed" }))).toBe(false);
  });

  it("shows a chat its own newest live call, on its own machine only", () => {
    const calls = [
      on("mac", { id: "old", createdAt: "2026-12-06T14:00:00.000Z" }),
      on("mac", { id: "new", createdAt: "2026-12-06T15:00:00.000Z" }),
      on("mac", { id: "done", status: "completed", createdAt: "2026-12-06T16:00:00.000Z" }),
      on("vps", { id: "same-thread-other-machine", createdAt: "2026-12-06T17:00:00.000Z" }),
    ];
    const here = { environmentId: "mac", threadId: "thread-1" };
    expect(liveCallForThread(calls, here)?.call.id).toBe("new");
    expect(liveCallForThread(calls, { environmentId: "mac", threadId: "thread-2" })).toBeNull();
  });

  it("points everywhere else back at the live call, never from its own chat", () => {
    const calls = [
      on("mac"),
      on("mac", { id: "no-chat", threadId: null, createdAt: "2026-12-06T18:00:00.000Z" }),
    ];
    expect(liveCallElsewhere(calls, null)?.call.id).toBe("call-1");
    expect(liveCallElsewhere(calls, { environmentId: "mac", threadId: "thread-2" })?.call.id).toBe(
      "call-1",
    );
    expect(liveCallElsewhere(calls, { environmentId: "mac", threadId: "thread-1" })).toBeNull();
  });

  it("lists a bot's calls newest first", () => {
    const calls = [
      on("mac", { id: "a", createdAt: "2026-12-01T10:00:00.000Z" }),
      on("mac", { id: "b", createdAt: "2026-12-05T10:00:00.000Z" }),
      on("mac", { id: "c", botId: "bot-2" }),
      on("vps", { id: "d" }),
    ];
    expect(
      callsForBot(calls, { environmentId: "mac", botId: "bot-1" }).map((entry) => entry.call.id),
    ).toEqual(["b", "a"]);
  });
});

describe("how a call reads", () => {
  it("puts a waiting question and Take Over ahead of the line's status", () => {
    expect(callStanding(call({ status: "dialing" }))).toBe("dialing");
    expect(callStanding(call({ status: "on-hold" }))).toBe("on-hold");
    expect(callStanding(call())).toBe("talking");
    expect(callStanding(call({ status: "on-hold", pendingQuestion: "Tuesday or Friday?" }))).toBe(
      "asking",
    );
  });

  it("says whether the user's phone rang, answered or missed a transfer", () => {
    const taken = (state?: NonNullable<PhoneCall["transfer"]>["state"]) =>
      call({
        status: "taken-over",
        pendingQuestion: "?",
        ...(state ? { transfer: { to: "+16085550100", state } } : {}),
      });
    expect(callStanding(taken("ringing"))).toBe("ringing-you");
    expect(callStanding(taken("answered"))).toBe("with-you");
    expect(callStanding(taken("no-answer"))).toBe("not-answered");
    expect(callStanding(taken("failed"))).toBe("transfer-failed");
    // A machine on an older Matter doesn't say: handed over, answer unknown.
    expect(callStanding(taken())).toBe("transferred");
  });

  it("counts a call from its answer", () => {
    expect(formatCallClock(7_000)).toBe("0:07");
    expect(formatCallClock(725_900)).toBe("12:05");
    expect(formatCallClock(3_723_000)).toBe("1:02:03");
    expect(formatCallClock(Number.NaN)).toBe("0:00");
    const now = Date.parse("2026-12-06T15:02:15.000Z");
    expect(callElapsedMs(call({ answeredAt: null }), now)).toBeNull();
    expect(callElapsedMs(call(), now)).toBe(125_000);
    expect(callElapsedMs(call({ endedAt: "2026-12-06T15:01:10.000Z" }), now)).toBe(60_000);
    expect(callLengthMs(call())).toBeNull();
    expect(callLengthMs(call({ endedAt: "2026-12-06T15:01:10.000Z" }))).toBe(60_000);
  });

  it("formats US numbers and leaves the rest alone", () => {
    expect(formatPhoneNumber("+16085550142")).toBe("(608) 555-0142");
    expect(formatPhoneNumber("608-555-0142")).toBe("(608) 555-0142");
    expect(formatPhoneNumber("+442079460958")).toBe("+442079460958");
  });

  it("tones an outcome by how the call went", () => {
    const ended = (outcome: PhoneCall["outcome"]) => call({ status: "completed", outcome });
    expect(outcomeTone(ended("success"))).toBe("green");
    expect(outcomeTone(ended("partial"))).toBe("orange");
    expect(outcomeTone(ended("failed"))).toBe("red");
    expect(outcomeTone(ended("no-answer"))).toBe("gray");
    expect(outcomeTone(ended("voicemail"))).toBe("gray");
    expect(outcomeTone(ended(null))).toBe("gray");
  });

  it("files a call the user hung up as theirs, not as progress", () => {
    const hungUp = applyCallAction(call(), { type: "hangup" }, "2026-12-06T15:03:00.000Z");
    // "partial" on the wire, which older clients know; `endedBy` is what says it was the user.
    expect(hungUp).toMatchObject({ outcome: "partial", endedBy: "user" });
    expect(outcomeTone(hungUp)).toBe("gray");
    expect(outcomeTone({ ...hungUp, endedBy: undefined })).toBe("orange");
  });

  it("marks a transfer nobody answered as a lost call", () => {
    const ended = (state: NonNullable<PhoneCall["transfer"]>["state"]) =>
      call({
        status: "completed",
        outcome: "taken-over",
        transfer: { to: "+16085550100", state },
      });
    expect(outcomeTone(ended("answered"))).toBe("gray");
    expect(outcomeTone(ended("no-answer"))).toBe("orange");
    expect(outcomeTone(ended("failed"))).toBe("red");
    expect(outcomeTone(call({ status: "completed", outcome: "taken-over" }))).toBe("gray");
  });
});

describe("transcript", () => {
  const lines = [
    { at: "1", speaker: "assistant", text: "Hi, this is Chris's virtual assistant." },
    { at: "2", speaker: "assistant", text: "I'm calling about a cleaning." },
    { at: "3", speaker: "system", text: "Pressed 2" },
    { at: "4", speaker: "assistant", text: "Hello?" },
    { at: "5", speaker: "other", text: " Lakeside Dental, this is Ana. " },
    { at: "6", speaker: "other", text: "" },
  ] as const;

  it("reads a speaker's fragments as one turn and keeps notes between turns", () => {
    expect(transcriptBlocks(lines).map((block) => [block.kind, block.text])).toEqual([
      ["turn", "Hi, this is Chris's virtual assistant. I'm calling about a cleaning."],
      ["note", "Pressed 2"],
      ["turn", "Hello?"],
      ["turn", "Lakeside Dental, this is Ana."],
    ]);
  });

  it("previews the last thing said, or the last note before anyone speaks", () => {
    expect(lastHeardLine(lines)).toBe("Lakeside Dental, this is Ana.");
    expect(lastHeardLine([{ at: "1", speaker: "system", text: "On hold" }])).toBe("On hold");
    expect(lastHeardLine([])).toBeNull();
  });
});

describe("fixture controls", () => {
  const now = "2026-12-06T15:03:00.000Z";

  it("ends an answered call as hung up by the user and an unanswered one as canceled", () => {
    const ended = applyCallAction(call(), { type: "hangup" }, now);
    expect(ended).toMatchObject({
      status: "completed",
      endedAt: now,
      outcome: "partial",
      endedBy: "user",
    });
    expect(ended.transcript.at(-1)?.text).toBe("You hung up.");
    expect(
      applyCallAction(call({ status: "ringing", answeredAt: null }), { type: "hangup" }, now),
    ).toMatchObject({ status: "canceled", outcome: "canceled" });
  });

  it("hands the call over and answers the assistant's question", () => {
    const asking = call({ pendingQuestion: "Tuesday or Friday?" });
    const taken = applyCallAction(asking, { type: "takeover" }, now);
    expect(taken).toMatchObject({
      status: "taken-over",
      pendingQuestion: null,
      transfer: { to: "+16085550100", state: "ringing" },
    });
    expect(applyCallAction(taken, { type: "hangup" }, now).outcome).toBe("taken-over");
    const told = applyCallAction(asking, { type: "instruct", text: "Friday" }, now);
    expect(told.pendingQuestion).toBeNull();
    expect(told.transcript.at(-1)).toEqual({ at: now, speaker: "system", text: "You: Friday" });
  });
});

describe("event stream", () => {
  it("hands back each event's data across chunk boundaries", () => {
    const seen: string[] = [];
    const push = createSseReader((data) => seen.push(data));
    push(': keepalive\n\ndata: {"a"');
    push(':1}\n\ndata: {"b":2}\r\n\r\ndata: tail');
    expect(seen).toEqual(['{"a":1}', '{"b":2}']);
    push("\n\n");
    expect(seen).toEqual(['{"a":1}', '{"b":2}', "tail"]);
  });
});

describe("an action's reply against the event stream", () => {
  it("keeps the newer picture when a reply arrives after the stream moved on", () => {
    const now = "2026-12-06T15:03:00.000Z";
    const ringing = applyCallAction(call(), { type: "takeover" }, now);
    const pickedUp: PhoneCall = {
      ...ringing,
      transfer: { to: ringing.callerId, state: "answered" },
      transcript: [
        ...ringing.transcript,
        { at: now, speaker: "system", text: "Your phone picked up." },
      ],
    };
    expect(isPhoneCallBehind(ringing, pickedUp)).toBe(true);
    expect(isPhoneCallBehind(pickedUp, ringing)).toBe(false);
    const ended = applyCallAction(call(), { type: "hangup" }, now);
    expect(isPhoneCallBehind(call(), ended)).toBe(true);
    expect(isPhoneCallBehind({ ...ended, summary: null }, ended)).toBe(true);
  });

  it("doesn't let a reply with the same transcript hide a recording the stream delivered", () => {
    const ended = { ...applyCallAction(call(), { type: "hangup" }, "2026-12-06T15:03:00.000Z") };
    const summarized = {
      ...ended,
      summary: "Moved to Tuesday.",
      updatedAt: "2026-12-06T15:03:01.000Z",
    };
    const recorded = { ...summarized, hasRecording: true, updatedAt: "2026-12-06T15:03:02.000Z" };
    // The server's stamp decides, whatever else matches.
    expect(isPhoneCallBehind(summarized, recorded)).toBe(true);
    expect(isPhoneCallBehind(recorded, summarized)).toBe(false);
    // From a server without the stamp, a recording once saved stays.
    const { updatedAt: _a, ...oldSummarized } = summarized;
    const { updatedAt: _b, ...oldRecorded } = recorded;
    expect(isPhoneCallBehind(oldSummarized, oldRecorded)).toBe(true);
  });
});

describe("what VoiceOver hears as a call moves on", () => {
  it("speaks an answer, a transfer's result and the end, once each", () => {
    const ringing = call({ status: "ringing", answeredAt: null });
    const talking = call({ status: "in-progress" });
    expect(callAnnouncement(undefined, talking)).toBeNull();
    expect(callAnnouncement(ringing, talking)).toBe("standing");
    expect(callAnnouncement(talking, talking)).toBeNull();
    expect(callAnnouncement(talking, call({ status: "on-hold" }))).toBeNull();
    expect(callAnnouncement(call({ status: "on-hold" }), talking)).toBeNull();
    const handed = call({
      status: "taken-over",
      transfer: { to: "+16085550100", state: "ringing" },
    });
    expect(callAnnouncement(talking, handed)).toBeNull();
    const picked = { ...handed, transfer: { to: "+16085550100", state: "answered" as const } };
    expect(callAnnouncement(handed, picked)).toBe("standing");
    const ended = {
      ...picked,
      status: "completed" as const,
      endedAt: "2026-12-06T15:05:00.000Z",
      outcome: "taken-over" as const,
      summary: "Moved.",
    };
    expect(callAnnouncement(picked, ended)).toBe("ended");
    expect(callAnnouncement(ended, { ...ended, summary: "Moved to Tuesday." })).toBeNull();
    // Filed while its summary is written, which can change the outcome: spoken once it's in.
    const writing = { ...ended, outcome: "partial" as const, summary: null };
    expect(callAnnouncement(picked, writing)).toBeNull();
    expect(
      callAnnouncement(writing, { ...writing, outcome: "success" as const, summary: "Booked." }),
    ).toBe("ended");
    // Over before it was filed: spoken once the outcome arrives.
    const unfiled = { ...ended, outcome: null };
    expect(callAnnouncement(picked, unfiled)).toBeNull();
    expect(callAnnouncement(unfiled, ended)).toBe("ended");
    // Filed while the user's phone still rang, then the provider says how the transfer went.
    const filedRinging = { ...ended, transfer: { to: "+16085550100", state: "ringing" as const } };
    const missed = {
      ...filedRinging,
      transfer: { ...filedRinging.transfer, state: "no-answer" as const },
    };
    expect(callAnnouncement(filedRinging, missed)).toBe("ended");
    expect(callAnnouncement(missed, { ...missed, summary: "Not answered." })).toBeNull();
  });

  it("speaks a call the machine's restart cut off, which never gets an outcome or summary", () => {
    const talking = call({ status: "in-progress" });
    // As the machine files it on the way back up: an error, and nothing else to wait for.
    const cutOff = call({
      status: "failed",
      endedAt: "2026-12-06T15:02:00.000Z",
      error: "Matter restarted during the call.",
    });
    expect(isCallCutOff(cutOff)).toBe(true);
    expect(callAnnouncement(talking, cutOff)).toBe("ended");
    // Once, however often the record is sent again (its end time settles later).
    expect(callAnnouncement(cutOff, { ...cutOff, endedAt: "2026-12-06T15:01:40.000Z" })).toBeNull();
    // A failure that was filed still waits for its summary.
    const filing = { ...cutOff, outcome: "failed" as const };
    expect(isCallCutOff(filing)).toBe(false);
    expect(callAnnouncement(talking, filing)).toBeNull();
    expect(callAnnouncement(filing, { ...filing, summary: "The line dropped." })).toBe("ended");
  });

  it("speaks a failing call's end once: not when its error arrives ahead of its filing", () => {
    const talking = call({ status: "in-progress" });
    // The line dropped: the status and error come first, the outcome and summary after.
    const dropped = call({ status: "failed", endedAt: null, error: "The line dropped." });
    expect(isCallCutOff(dropped)).toBe(false);
    expect(callAnnouncement(talking, dropped)).toBeNull();
    const filed = {
      ...dropped,
      endedAt: "2026-12-06T15:02:00.000Z",
      outcome: "failed" as const,
      summary: "The call dropped before anything was agreed.",
    };
    expect(callAnnouncement(dropped, filed)).toBe("ended");
  });

  it("speaks a problem on a call still on the line, once", () => {
    const talking = call({ status: "in-progress" });
    const stuck = { ...talking, error: "The assistant's hang-up didn't reach the phone provider." };
    expect(callAnnouncement(talking, stuck)).toBe("trouble");
    expect(callAnnouncement(stuck, { ...stuck, updatedAt: "2026-12-06T15:03:00.000Z" })).toBeNull();
  });

  it("speaks a filed call again when the provider later says it went to the user's phone", () => {
    const filed = call({
      status: "completed",
      endedAt: "2026-12-06T15:05:00.000Z",
      outcome: "success",
      summary: "Moved to Tuesday.",
    });
    const handed = {
      ...filed,
      outcome: "taken-over" as const,
      transfer: { to: "+16085550100", state: "answered" as const },
      summary: "Moved to Tuesday. The call was connected to your phone.",
    };
    expect(callAnnouncement(filed, handed)).toBe("ended");
    expect(callAnnouncement(handed, handed)).toBeNull();
  });
});
