import { checkPhoneNumber } from "@t3tools/contracts/matterPhone";
import { describe, expect, it } from "@effect/vitest";

import { fallbackOutcome, nextCallStatus, transferStateFor } from "./callState.ts";
import {
  dtmfFrequencies,
  dtmfMulaw,
  linearToMulaw,
  mulawToLinear,
  PHONE_SAMPLE_RATE,
} from "./dtmf.ts";
import {
  dialTwiml,
  formBody,
  isLamlUnanswered,
  isValidLamlSignature,
  lamlSignature,
  makeLamlClient,
  streamTwiml,
} from "./laml.ts";
import { mulaw8kToPcm16k, Pcm24kToMulaw8k } from "./phoneAudio.ts";
import { CallRecorder } from "./phoneRecording.ts";
import { GeminiLiveAgent } from "./geminiLiveAgent.ts";
import { callSummaryPrompt, geminiCallSummary, parseCallSummary } from "./phoneSummary.ts";
import { phoneAgentPrompt, type SocketLike } from "./phoneVoiceAgent.ts";

/** Goertzel power of `freq` over PCM samples. */
const goertzel = (samples: ArrayLike<number>, freq: number, rate = PHONE_SAMPLE_RATE) => {
  const coeff = 2 * Math.cos((2 * Math.PI * freq) / rate);
  let s1 = 0;
  let s2 = 0;
  for (let i = 0; i < samples.length; i++) {
    const s = samples[i]! + coeff * s1 - s2;
    s2 = s1;
    s1 = s;
  }
  return s1 * s1 + s2 * s2 - coeff * s1 * s2;
};

const ROWS = [697, 770, 852, 941];
const COLS = [1209, 1336, 1477, 1633];
const KEYS = ["123A", "456B", "789C", "*0#D"];

/** Decodes 20 ms windows of mu-law into the key sequence they carry. */
const decodeDtmf = (mulaw: Uint8Array) => {
  const window = PHONE_SAMPLE_RATE / 50;
  const keys: string[] = [];
  let last: string | null = null;
  for (let start = 0; start + window <= mulaw.length; start += window) {
    const pcm = Array.from(mulaw.subarray(start, start + window), mulawToLinear);
    const energy = pcm.reduce((sum, s) => sum + s * s, 0);
    const row = ROWS.map((f) => goertzel(pcm, f));
    const col = COLS.map((f) => goertzel(pcm, f));
    const r = row.indexOf(Math.max(...row));
    const c = col.indexOf(Math.max(...col));
    const key = energy > 1e6 && row[r]! > 1e9 && col[c]! > 1e9 ? KEYS[r]![c]! : null;
    if (key !== null && key !== last) keys.push(key);
    last = key;
  }
  return keys.join("");
};

describe("DTMF", () => {
  it("generates tones a Goertzel decoder reads back, pauses included", () => {
    expect(dtmfFrequencies("5")).toEqual([770, 1336]);
    expect(dtmfFrequencies("x")).toBeNull();
    expect(decodeDtmf(dtmfMulaw("1"))).toBe("1");
    expect(decodeDtmf(dtmfMulaw("2580*#"))).toBe("2580*#");
    const paused = dtmfMulaw("1w1");
    expect(decodeDtmf(paused)).toBe("11");
    expect(paused.length).toBeGreaterThan(dtmfMulaw("11").length + PHONE_SAMPLE_RATE * 0.4);
  });
});

describe("phone audio", () => {
  it("upsamples 8 kHz mu-law to 16 kHz PCM16 with interpolated midpoints", () => {
    const mulaw = Uint8Array.from([0xff, 0x80, 0x00]);
    const pcm = new Int16Array(mulaw8kToPcm16k(mulaw).buffer);
    expect(pcm.length).toBe(6);
    const a = mulawToLinear(0xff);
    const b = mulawToLinear(0x80);
    expect(pcm[0]).toBe(a);
    expect(pcm[1]).toBe((a + b) >> 1);
    expect(pcm[2]).toBe(b);
  });

  it("downsamples 24 kHz PCM16 to 8 kHz mu-law across odd chunk splits", () => {
    const samples = new Int16Array(2400);
    for (let i = 0; i < samples.length; i++)
      samples[i] = Math.round(8000 * Math.sin((2 * Math.PI * 440 * i) / 24000));
    const bytes = new Uint8Array(samples.buffer);
    const whole = new Pcm24kToMulaw8k().convert(bytes);
    const split = new Pcm24kToMulaw8k();
    const parts = [split.convert(bytes.subarray(0, 1001)), split.convert(bytes.subarray(1001))];
    expect(whole.length).toBe(800);
    expect(Uint8Array.from([...parts[0]!, ...parts[1]!])).toEqual(whole);
    // The tone survives: 440 Hz dominates a 1 kHz probe after the round trip.
    const pcm = Array.from(whole, mulawToLinear);
    expect(goertzel(pcm, 440)).toBeGreaterThan(goertzel(pcm, 1000) * 100);
  });
});

describe("LaML client", () => {
  const credentials = {
    provider: "signalwire" as const,
    space: "example.signalwire.com",
    accountId: "acct",
    token: "secret-token",
  };
  const fakeFetch = () => {
    const calls: Array<{ url: string; method: string; body: string; auth: string }> = [];
    const fetchImpl = async (url: string, init?: RequestInit) => {
      const headers = init?.headers as Record<string, string>;
      calls.push({
        url,
        method: init?.method ?? "GET",
        body: String(init?.body ?? ""),
        auth: headers.authorization ?? "",
      });
      return new Response(JSON.stringify({ sid: "CA1", status: "queued" }), { status: 201 });
    };
    return { calls, fetchImpl };
  };

  it("creates, redirects and hangs up calls on the account's LaML endpoint", async () => {
    const { calls, fetchImpl } = fakeFetch();
    const client = makeLamlClient(credentials, fetchImpl);
    const created = await client.createCall({
      to: "+12025550142",
      from: "+12025550100",
      url: "https://host/twiml/t",
      statusCallback: "https://host/status/t",
      timeLimitSeconds: 1200,
      record: true,
    });
    expect(created).toEqual({ sid: "CA1", status: "queued", endTime: null });
    const base = "https://example.signalwire.com/api/laml/2010-04-01/Accounts/acct";
    expect(calls[0]!.url).toBe(`${base}/Calls.json`);
    expect(calls[0]!.auth).toBe(`Basic ${Buffer.from("acct:secret-token").toString("base64")}`);
    const form = new URLSearchParams(calls[0]!.body);
    expect(form.get("To")).toBe("+12025550142");
    expect(form.get("TimeLimit")).toBe("1200");
    expect(form.get("Record")).toBe("true");
    expect(form.getAll("StatusCallbackEvent")).toEqual([
      "initiated",
      "ringing",
      "answered",
      "completed",
    ]);

    await client.redirectCall(
      "CA1",
      dialTwiml("+12025550100", "+12025550142", "https://host/transfer/t?a=1&b=2"),
    );
    expect(calls[1]!.url).toBe(`${base}/Calls/CA1.json`);
    // The dial reports back twice: the leg as it answers and ends, and the dial once it is over.
    const twiml = new URLSearchParams(calls[1]!.body).get("Twiml") ?? "";
    expect(twiml).toContain(
      '<Dial callerId="+12025550142" action="https://host/transfer/t?a=1&amp;b=2" method="POST">',
    );
    expect(twiml).toContain(
      '<Number statusCallback="https://host/transfer/t?a=1&amp;b=2" statusCallbackEvent="answered completed" statusCallbackMethod="POST">+12025550100</Number>',
    );

    await client.hangupCall("CA1");
    expect(new URLSearchParams(calls[2]!.body).get("Status")).toBe("completed");
  });

  it("reads the leg a transfer dialed, and only that call's leg", async () => {
    const urls: string[] = [];
    const client = makeLamlClient(credentials, async (url) => {
      urls.push(url);
      return new Response(
        JSON.stringify({
          calls: [
            { sid: "CA9", parent_call_sid: "CA-other", status: "completed" },
            { sid: "CA2", parent_call_sid: "CA1", status: "no-answer" },
          ],
        }),
      );
    });
    expect(await client.dialedCall("CA1")).toEqual({
      sid: "CA2",
      status: "no-answer",
      endTime: null,
    });
    expect(urls[0]).toContain("/Calls.json?ParentCallSid=CA1");
    expect(await client.dialedCall("CA7")).toBeNull();
  });

  it("reads when the provider ended a call, from its RFC 2822 date", async () => {
    const client = makeLamlClient(credentials, async () =>
      Response.json({
        sid: "CA1",
        status: "completed",
        end_time: "Mon, 07 Dec 2026 15:02:00 +0000",
      }),
    );
    expect(await client.getCall("CA1")).toEqual({
      sid: "CA1",
      status: "completed",
      endTime: "2026-12-07T15:02:00.000Z",
    });
  });

  it("gives up on a provider that stalls, as unanswered rather than refused", async () => {
    const client = makeLamlClient(
      credentials,
      (_url, init) =>
        new Promise((_resolve, reject) =>
          init?.signal?.addEventListener("abort", () => reject(init.signal?.reason)),
        ),
      20,
    );
    const stalled = await client.hangupCall("CA1").catch((error: unknown) => error);
    expect(stalled).toMatchObject({
      status: 0,
      message: "The phone provider didn't answer in time.",
    });
    expect(isLamlUnanswered(stalled)).toBe(true);
  });

  it("surfaces provider errors without the credentials", async () => {
    const client = makeLamlClient(
      credentials,
      async () =>
        new Response(JSON.stringify({ message: "To is not a valid number" }), { status: 400 }),
    );
    await expect(client.hangupCall("CA1")).rejects.toMatchObject({
      status: 400,
      message: "To is not a valid number",
    });
  });

  it("validates request signatures and rejects tampered params", () => {
    const url = "https://host:8443/twiml/abc";
    const params = { CallSid: "CA1", From: "+12025550142" };
    const signature = lamlSignature("secret-token", url, params);
    expect(isValidLamlSignature("secret-token", url, params, signature)).toBe(true);
    expect(isValidLamlSignature("secret-token", url, { ...params, From: "+1" }, signature)).toBe(
      false,
    );
    expect(isValidLamlSignature("other", url, params, signature)).toBe(false);
    expect(isValidLamlSignature("secret-token", url, params, undefined)).toBe(false);
  });

  it("escapes LaML and repeats array form fields", () => {
    expect(streamTwiml("wss://h/media/a?x=1&y=2")).toContain("&amp;y=2");
    expect(formBody({ A: "1", B: ["x", "y"] })).toBe("A=1&B=x&B=y");
  });
});

describe("call state", () => {
  it("walks a normal call and keeps terminal states", () => {
    let status = nextCallStatus("dialing", { type: "provider", status: "ringing" });
    expect(status).toBe("ringing");
    status = nextCallStatus(status, { type: "stream-start" });
    expect(status).toBe("in-progress");
    status = nextCallStatus(status, { type: "hold", on: true });
    expect(status).toBe("on-hold");
    status = nextCallStatus(status, { type: "hold", on: false });
    expect(status).toBe("in-progress");
    status = nextCallStatus(status, { type: "provider", status: "completed" });
    expect(status).toBe("completed");
    expect(nextCallStatus(status, { type: "stream-start" })).toBe("completed");
    expect(nextCallStatus("in-progress", { type: "take-over" })).toBe("taken-over");
    expect(nextCallStatus("ringing", { type: "provider", status: "no-answer" })).toBe("failed");
    expect(nextCallStatus("dialing", { type: "error" })).toBe("failed");
  });

  it("names the outcome a call ends with when the agent didn't", () => {
    const base = {
      status: "completed" as const,
      providerStatus: null,
      answered: true,
      tookOver: false,
      hungUp: false,
    };
    expect(fallbackOutcome(base)).toBe("partial");
    expect(fallbackOutcome({ ...base, answered: false })).toBe("no-answer");
    expect(fallbackOutcome({ ...base, providerStatus: "busy" })).toBe("busy");
    expect(fallbackOutcome({ ...base, tookOver: true })).toBe("taken-over");
    expect(fallbackOutcome({ ...base, status: "failed" })).toBe("failed");
    // The user ending it keeps an outcome older clients know (`endedBy` says who); before an
    // answer it is a cancel.
    expect(fallbackOutcome({ ...base, hungUp: true })).toBe("partial");
    expect(fallbackOutcome({ ...base, hungUp: true, answered: false, status: "canceled" })).toBe(
      "canceled",
    );
    expect(fallbackOutcome({ ...base, hungUp: true, tookOver: true })).toBe("taken-over");
  });

  it("reads a transfer's state from the dialed leg's statuses", () => {
    // The leg's own callbacks (CallStatus) and the dial's action (DialCallStatus).
    expect(transferStateFor("ringing")).toBeNull();
    expect(transferStateFor("in-progress")).toBe("answered");
    expect(transferStateFor("answered")).toBe("answered");
    expect(transferStateFor("completed")).toBe("answered");
    expect(transferStateFor("no-answer")).toBe("no-answer");
    expect(transferStateFor("busy")).toBe("no-answer");
    expect(transferStateFor("canceled")).toBe("no-answer");
    expect(transferStateFor("failed")).toBe("failed");
  });
});

describe("blocked numbers", () => {
  it.each([
    ["911", "emergency"],
    ["988", "emergency"],
    ["+1 (900) 555-1212", "premium"],
    ["976-555-1212", "premium"],
    ["+44 20 7946 0958", "international"],
    ["011 44 20 7946 0958", "international"],
    ["611", "shortCode"],
    ["24273", "shortCode"],
    ["(411) 555-1212", "shortCode"],
    ["555-1212", "invalid"],
  ])("refuses %s as %s", (raw, reason) => {
    expect(checkPhoneNumber(raw)).toEqual({ ok: false, reason });
  });

  it("normalizes a US number to E.164", () => {
    expect(checkPhoneNumber("(202) 555-0142")).toEqual({ ok: true, e164: "+12025550142" });
    expect(checkPhoneNumber("+1 202 555 0142")).toEqual({ ok: true, e164: "+12025550142" });
  });
});

describe("call recording", () => {
  it("mixes both sides on the line's clock and drops audio cut by barge-in", () => {
    const recorder = new CallRecorder(10);
    const tone = dtmfMulaw("5");
    recorder.hear(new Uint8Array(800).fill(0xff));
    recorder.say(tone);
    recorder.say(tone);
    expect(recorder.seconds).toBeCloseTo((800 + tone.length * 2) / PHONE_SAMPLE_RATE);
    recorder.hear(new Uint8Array(400).fill(0xff));
    recorder.clear();
    expect(recorder.seconds).toBeCloseTo(1200 / PHONE_SAMPLE_RATE);
    const wav = recorder.wav();
    const view = new DataView(wav.buffer);
    expect(new TextDecoder().decode(wav.subarray(0, 4))).toBe("RIFF");
    expect(view.getUint32(24, true)).toBe(PHONE_SAMPLE_RATE);
    expect(view.getUint32(40, true)).toBe(1200 * 2);
    // Played audio starts where it was sent: silence before, tone after.
    expect(view.getInt16(44 + 799 * 2, true)).toBe(0);
    expect(Math.abs(view.getInt16(44 + 810 * 2, true))).toBeGreaterThan(100);
  });

  it("stops at the call's time limit", () => {
    const recorder = new CallRecorder(1);
    recorder.hear(new Uint8Array(PHONE_SAMPLE_RATE * 2));
    expect(recorder.seconds).toBe(1);
  });
});

describe("call summary", () => {
  const call = {
    id: "c1",
    threadId: null,
    botId: null,
    to: "+12025550142",
    recipientName: "Bistro",
    objective: "Book a table for two at 7 pm",
    callerId: "+12025550100",
    engine: "gemini" as const,
    status: "completed" as const,
    createdAt: "2026-12-06T10:00:00.000Z",
    answeredAt: "2026-12-06T10:00:05.000Z",
    endedAt: "2026-12-06T10:01:00.000Z",
    transcript: [
      {
        at: "2026-12-06T10:00:06.000Z",
        speaker: "assistant" as const,
        text: "A table for two at 7?",
      },
      {
        at: "2026-12-06T10:00:09.000Z",
        speaker: "other" as const,
        text: "Booked, confirmation 4412.",
      },
      {
        at: "2026-12-06T10:00:10.000Z",
        speaker: "system" as const,
        text: "Note: confirmation 4412",
      },
    ],
    pendingQuestion: null,
    summary: null,
    outcome: null,
    hasRecording: false,
    error: null,
  };

  it("builds the prompt from the goal and the speaker-labelled transcript", () => {
    const prompt = callSummaryPrompt(call, "other");
    expect(prompt).toContain("The other side hung up before the assistant ended the call.");
    expect(prompt).toContain("goal: Book a table for two at 7 pm");
    expect(prompt).toContain("Bistro: Booked, confirmation 4412.");
    expect(prompt).toContain("(Note: confirmation 4412)");
  });

  it("names who ended the call, so an agent's or the time limit's hang-up isn't the other side's", () => {
    expect(callSummaryPrompt(call, "agent")).toContain(
      "The agent that placed the call hung it up before the assistant ended the call.",
    );
    expect(callSummaryPrompt(call, "user")).toContain("The user hung up the call from their app");
    expect(callSummaryPrompt(call, "limit")).toContain("time limit");
    expect(callSummaryPrompt(call, "agent")).not.toContain("other side hung up");
    expect(callSummaryPrompt(call, "unknown")).toContain("which isn't known");
    expect(callSummaryPrompt(call, "unknown")).not.toContain("The other side hung up");
  });

  it("parses the model's JSON and rejects unknown outcomes", () => {
    expect(parseCallSummary('```json\n{"summary":" Booked. ","outcome":"success"}\n```')).toEqual({
      summary: "Booked.",
      outcome: "success",
    });
    expect(parseCallSummary('{"summary":"x","outcome":"great"}')).toBeNull();
    expect(parseCallSummary("no json")).toBeNull();
  });

  it("asks Gemini Flash and moves to the next model when one is busy", async () => {
    const urls: string[] = [];
    const fetchImpl = async (url: string) => {
      urls.push(url);
      if (urls.length === 1) return new Response("{}", { status: 503 });
      const text = JSON.stringify({ summary: "Booked for 7 pm.", outcome: "success" });
      return Response.json({ candidates: [{ content: { parts: [{ text }] } }] });
    };
    expect(await geminiCallSummary("key", "prompt", fetchImpl)).toEqual({
      summary: "Booked for 7 pm.",
      outcome: "success",
    });
    expect(urls).toHaveLength(2);
    expect(
      await geminiCallSummary("key", "p", async () => new Response("", { status: 500 })),
    ).toBeNull();
  });
});

describe("voice agent", () => {
  it("tells the model never to narrate the call", () => {
    const prompt = phoneAgentPrompt({
      callerName: "Chris",
      recipientName: "Bistro",
      to: "+12025550142",
      objective: "Book a table",
    });
    expect(prompt).toContain("Never narrate");
    expect(prompt).toContain("This conversation is complete");
  });

  it("never plays a Gemini turn that starts after the end_call turn", () => {
    const socket: SocketLike = {
      binaryType: "",
      readyState: 1,
      send: () => undefined,
      close: () => undefined,
      onopen: null,
      onmessage: null,
      onerror: null,
      onclose: null,
    };
    const played: number[] = [];
    const lines: string[] = [];
    const agent = new GeminiLiveAgent({
      apiKey: "k",
      brief: { callerName: "Chris", recipientName: "Bistro", to: "+1", objective: "x" },
      socketFactory: () => socket,
      hooks: {
        sendAudio: (audio) => played.push(audio.length),
        clearAudio: () => undefined,
        onLine: (_speaker, text) => lines.push(text),
        onHold: () => undefined,
        onAskUser: () => undefined,
        onEndCall: () => undefined,
        onError: () => undefined,
      },
    });
    agent.start();
    const receive = (message: unknown) => socket.onmessage?.({ data: JSON.stringify(message) });
    const audio = { inlineData: { data: Buffer.alloc(480).toString("base64") } };
    receive({ setupComplete: {} });
    receive({
      serverContent: { modelTurn: { parts: [audio] }, outputTranscription: { text: "Goodbye!" } },
    });
    receive({
      toolCall: {
        functionCalls: [
          { id: "1", name: "end_call", args: { summary: "Done", outcome: "success" } },
        ],
      },
    });
    receive({ serverContent: { turnComplete: true } });
    const before = played.length;
    receive({
      serverContent: {
        modelTurn: { parts: [audio] },
        outputTranscription: { text: "This conversation is complete." },
      },
    });
    receive({ serverContent: { turnComplete: true } });
    agent.close();
    expect(before).toBeGreaterThan(0);
    expect(played).toHaveLength(before);
    expect(lines).toEqual(["Goodbye!"]);
  });

  /** A Gemini agent on a fake socket, with what it sent after the setup message. */
  const geminiOnFakeSocket = () => {
    const sent: Array<Record<string, any>> = [];
    const socket: SocketLike = {
      binaryType: "",
      readyState: 1,
      send: (data) => void sent.push(JSON.parse(String(data)) as Record<string, any>),
      close: () => undefined,
      onopen: null,
      onmessage: null,
      onerror: null,
      onclose: null,
    };
    const agent = new GeminiLiveAgent({
      apiKey: "k",
      brief: { callerName: "Chris", recipientName: "Bistro", to: "+1", objective: "x" },
      socketFactory: () => socket,
      hooks: {
        sendAudio: () => undefined,
        clearAudio: () => undefined,
        onLine: () => undefined,
        onHold: () => undefined,
        onAskUser: () => undefined,
        onEndCall: () => undefined,
        onError: () => undefined,
      },
    });
    agent.start();
    socket.onopen?.({});
    const receive = (message: unknown) => socket.onmessage?.({ data: JSON.stringify(message) });
    const ready = () => receive({ setupComplete: {} });
    const audio = () =>
      sent
        .filter((message) => message.realtimeInput?.audio)
        .map((message) => Buffer.from(String(message.realtimeInput.audio.data), "base64"));
    const pauses = () => sent.filter((message) => message.realtimeInput?.audioStreamEnd).length;
    const push = (frame: Uint8Array, count = 1) => {
      for (let i = 0; i < count; i++) agent.pushAudio(frame);
    };
    return { agent, socket, sent, receive, ready, audio, pauses, push };
  };

  /** Line audio at about this mean level, 20 ms unless told otherwise. */
  const lineFrame = (level: number, ms = 20) =>
    Uint8Array.from({ length: ms * 8 }, (_, i) => linearToMulaw(i % 2 ? level : -level));
  const VOICE = lineFrame(2000);
  const IDLE = lineFrame(8);

  it("starts a Gemini session with silence, then the line audio heard during setup, in order", () => {
    const { agent, sent, ready, audio, push } = geminiOnFakeSocket();
    expect(Object.keys(sent[0]!)).toEqual(["setup"]);
    push(VOICE);
    push(IDLE);
    expect(audio()).toHaveLength(0);
    ready();
    const [leadIn, first, second] = audio();
    // 500 ms of 16 kHz PCM16 silence: speech that opens a session is otherwise never detected.
    expect(leadIn).toHaveLength(16_000);
    expect(leadIn!.every((byte) => byte === 0)).toBe(true);
    expect(first!.readInt16LE(0)).toBeLessThan(-1500);
    expect(Math.abs(second!.readInt16LE(0))).toBeLessThan(20);
    expect(audio()).toHaveLength(3);
    agent.close();
  });

  it("resumes a Gemini session without the leading silence", () => {
    const { agent, socket, receive, ready, audio, push } = geminiOnFakeSocket();
    ready();
    receive({ sessionResumptionUpdate: { resumable: true, newHandle: "h" } });
    socket.onclose?.({});
    socket.onopen?.({});
    push(VOICE);
    ready();
    expect(audio().map((chunk) => chunk.length)).toEqual([16_000, 640]);
    agent.close();
  });

  it("tells Gemini the audio paused once the line has been quiet for 700 ms after a voice", () => {
    const { agent, ready, pauses, push } = geminiOnFakeSocket();
    ready();
    // An idle line before anyone speaks is nobody's turn ending.
    push(IDLE, 100);
    expect(pauses()).toBe(0);
    push(VOICE, 15);
    push(IDLE, 34);
    expect(pauses()).toBe(0);
    push(IDLE);
    expect(pauses()).toBe(1);
    push(IDLE, 100);
    expect(pauses()).toBe(1);
    // A shorter pause inside a sentence keeps the turn.
    push(VOICE, 5);
    push(IDLE, 30);
    push(VOICE, 5);
    push(IDLE, 34);
    expect(pauses()).toBe(1);
    push(IDLE);
    expect(pauses()).toBe(2);
    agent.close();
  });

  it("measures quiet in line time whatever the frame size, and restarts it on any sound", () => {
    const { agent, ready, pauses, push } = geminiOnFakeSocket();
    ready();
    push(VOICE);
    push(lineFrame(8, 250), 2);
    push(lineFrame(8, 190));
    expect(pauses()).toBe(0);
    push(lineFrame(8, 10));
    expect(pauses()).toBe(1);
    // Sound too faint to be a voice still isn't quiet: 680 ms, a murmur, 680 ms more.
    push(VOICE);
    push(IDLE, 34);
    push(lineFrame(200));
    push(IDLE, 34);
    expect(pauses()).toBe(1);
    push(IDLE);
    expect(pauses()).toBe(2);
    agent.close();
  });

  it("counts audio buffered during setup, so its pause goes out as soon as it is sent", () => {
    const { agent, ready, pauses, push } = geminiOnFakeSocket();
    push(VOICE);
    push(IDLE, 35);
    expect(pauses()).toBe(0);
    ready();
    expect(pauses()).toBe(1);
    agent.close();
  });

  it("leaves a line too noisy to read as quiet to Gemini's own turn detection", () => {
    const { agent, ready, pauses, push } = geminiOnFakeSocket();
    ready();
    push(VOICE);
    push(lineFrame(200), 200);
    expect(pauses()).toBe(0);
    agent.close();
  });

  it("forces no turn once the call is ending", () => {
    const { agent, receive, ready, pauses, push } = geminiOnFakeSocket();
    ready();
    receive({
      toolCall: {
        functionCalls: [
          { id: "1", name: "end_call", args: { summary: "Done", outcome: "success" } },
        ],
      },
    });
    push(VOICE);
    push(IDLE, 100);
    expect(pauses()).toBe(0);
    agent.close();
  });
});
