// Drives the matter-voice helper through its stdio protocol. Safe on a real Mac: capture is injected
// from WAVs `say` writes to disk, playback is offline or at zero volume, actions are harmless.
//   node matter/voice-native/test-harness.mjs [--bin <path>] [--idle-seconds 20] [--skip-idle]
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";
import * as NodeUtil from "node:util";

import {
  createVoiceFrameReader,
  encodeTurnAudio,
  encodeVoiceFrame,
  encodeVoiceJsonFrame,
  VOICE_FRAME_JSON,
  VOICE_FRAME_MIC,
  VOICE_FRAME_PLAYBACK,
} from "../voice-assistant/runtimeProtocol.ts";

const here = NodeURL.fileURLToPath(new URL("./", import.meta.url));
const { values } = NodeUtil.parseArgs({
  options: {
    bin: { type: "string" },
    "idle-seconds": { type: "string", default: "20" },
    "skip-idle": { type: "boolean", default: false },
  },
});
// oxlint-disable-next-line t3code/no-global-process-runtime -- Standalone test script.
const bin = values.bin ?? NodePath.join(here, "build", process.arch, "matter-voice");
const scratch = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "matter-voice-harness-"));
/** Spoken lines with a second of silence before and a second and a half after. */
const clips = Object.fromEntries(
  Object.entries({
    question: "What's the capital of Australia?",
    command: "Open Safari.",
    long: "Can you look at the failing test, explain what broke, and then tell me how you would fix it?",
  }).map(([id, text]) => [id, speak(id, text)]),
);
const now = () => performance.timeOrigin + performance.now();

function speak(id, text) {
  const spoken = NodePath.join(scratch, `${id}-spoken.wav`);
  NodeChildProcess.execFileSync("say", ["-o", spoken, "--data-format=LEI16@16000", text]);
  const { data, start, count } = wavSamples(spoken);
  const [before, after] = [16_000, 24_000];
  const out = Buffer.alloc(44 + (before + count + after) * 2);
  out.write("RIFF", 0);
  out.writeUInt32LE(out.length - 8, 4);
  out.write("WAVEfmt ", 8);
  out.writeUInt32LE(16, 16);
  out.writeUInt16LE(1, 20);
  out.writeUInt16LE(1, 22);
  out.writeUInt32LE(16_000, 24);
  out.writeUInt32LE(32_000, 28);
  out.writeUInt16LE(2, 32);
  out.writeUInt16LE(16, 34);
  out.write("data", 36);
  out.writeUInt32LE(out.length - 44, 40);
  data.copy(out, 44 + before * 2, start, start + count * 2);
  const path = NodePath.join(scratch, `${id}.wav`);
  NodeFS.writeFileSync(path, out);
  const loud = (i) => Math.abs(data.readInt16LE(start + i * 2)) > 400;
  let first = 0;
  let last = count - 1;
  while (first < last && !loud(first)) first += 1;
  while (last > first && !loud(last)) last -= 1;
  return {
    path,
    speechStartMs: (before + first) / 16,
    speechEndMs: (before + last) / 16,
    durationMs: (before + count + after) / 16,
  };
}

let failures = 0;
function check(name, ok, detail = "") {
  if (!ok) failures += 1;
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`);
}
const fmt = (n, digits = 1) => (typeof n === "number" ? n.toFixed(digits) : String(n));
function percentile(values, p) {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length))];
}

class Helper {
  constructor(args = []) {
    this.events = [];
    this.frames = [];
    this.waiters = [];
    this.trace = [];
    // MATTER_VOICE_TRACE makes the helper print its own timer and stdout timing on stderr.
    this.child = NodeChildProcess.spawn(bin, args, {
      stdio: ["pipe", "pipe", "pipe"],
      env: { ...process.env, MATTER_VOICE_TRACE: "1" },
    });
    let stderrText = "";
    this.child.stderr.on("data", (chunk) => {
      stderrText += chunk;
      const lines = stderrText.split("\n");
      stderrText = lines.pop();
      for (const line of lines) {
        if (
          line.startsWith("matter-voice: inject wake") ||
          line.startsWith("matter-voice: stdout wait")
        ) {
          this.trace.push(line);
        } else if (!line.startsWith("matter-voice: apps")) {
          console.error(line);
        }
      }
    });
    this.spawnedAt = now();
    this.exited = new Promise((resolve) => this.child.on("exit", (code) => resolve(code)));
    const read = createVoiceFrameReader((kind, payload) => {
      const at = now();
      if (kind === VOICE_FRAME_JSON) {
        this.events.push({ ...JSON.parse(new TextDecoder().decode(payload)), recvAt: at });
      } else if (kind === VOICE_FRAME_MIC) {
        const view = new DataView(payload.buffer, payload.byteOffset, payload.byteLength);
        this.frames.push({
          capturedAt: view.getFloat64(0, true),
          samples: (payload.byteLength - 8) / 2,
          recvAt: at,
        });
      }
      this.waiters = this.waiters.filter((waiter) => !waiter());
    });
    this.child.stdout.on("data", (chunk) => read(new Uint8Array(chunk)));
  }
  send(message) {
    this.child.stdin.write(encodeVoiceJsonFrame(message));
  }
  waitFor(predicate, timeoutMs = 5000) {
    return new Promise((resolve, reject) => {
      const found = this.events.find(predicate);
      if (found) return resolve(found);
      const timer = setTimeout(
        () => reject(new Error("timed out waiting for an event")),
        timeoutMs,
      );
      this.waiters.push(() => {
        const event = this.events.find(predicate);
        if (!event) return false;
        clearTimeout(timer);
        resolve(event);
        return true;
      });
    });
  }
  pid() {
    return this.child.pid;
  }
}

function cpuSeconds(pid) {
  const text = NodeChildProcess.execFileSync("ps", ["-o", "time=", "-p", String(pid)], {
    encoding: "utf8",
  }).trim();
  const parts = text.split(":").map(Number);
  return parts.reduce((total, part) => total * 60 + part, 0);
}

async function testLive() {
  console.log("\n== Live helper ==");
  // The first launch of a freshly built, unsigned binary pays a one-time system assessment.
  const cold = new Helper();
  const coldHello = await cold.waitFor((e) => e.type === "hello", 10000);
  cold.send({ type: "quit" });
  await cold.exited;
  console.log(`first launch: hello after ${fmt(coldHello.recvAt - cold.spawnedAt)} ms`);
  const helper = new Helper();
  const hello = await helper.waitFor((e) => e.type === "hello");
  console.log(
    `hello after ${fmt(hello.recvAt - helper.spawnedAt)} ms: version ${hello.version}, hotkey ${hello.hotkey}, ` +
      `output ${hello.outputLatencyMs} ms, input ${hello.inputLatencyMs} ms, mic ${hello.micPermission}, ${hello.apps.length} apps`,
  );
  console.log(`  apps (first 12): ${hello.apps.slice(0, 12).join(", ")}`);
  check("hello.version", typeof hello.version === "string" && hello.version.length > 0);
  check("hello.hotkey", ["event-tap", "poll", "off"].includes(hello.hotkey), hello.hotkey);
  check(
    "hello.outputLatencyMs",
    hello.outputLatencyMs > 0 && hello.outputLatencyMs < 500,
    `${hello.outputLatencyMs}`,
  );
  check(
    "hello.inputLatencyMs",
    hello.inputLatencyMs >= 0 && hello.inputLatencyMs < 500,
    `${hello.inputLatencyMs}`,
  );
  check(
    "hello.micPermission",
    ["granted", "denied", "undetermined"].includes(hello.micPermission),
    hello.micPermission,
  );
  check(
    "hello.apps lists display names, deduped",
    hello.apps.includes("Safari") &&
      hello.apps.includes("Find My") &&
      new Set(hello.apps).size === hello.apps.length,
    `${hello.apps.length} apps`,
  );
  check(
    "hello within 500 ms of a warm spawn",
    hello.recvAt - helper.spawnedAt < 500,
    `${fmt(hello.recvAt - helper.spawnedAt)} ms`,
  );

  const sentAt = now();
  helper.send({ type: "ping", sentAt });
  const pong = await helper.waitFor((e) => e.type === "pong");
  check("ping → pong", pong.sentAt === sentAt, `round trip ${fmt(pong.recvAt - sentAt, 2)} ms`);
  helper.send({ type: "config", hotkey: "right-option", prebufferMs: 60 });

  console.log("\n-- Inject (no mic) --");
  for (const id of Object.keys(clips)) await injectRun(helper, id);
  await injectStop(helper);

  console.log("\n-- Actions (harmless only) --");
  await action(
    helper,
    "open_url refuses file://",
    { kind: "open_url", target: "file:///etc/passwd" },
    (r) => !r.ok,
    (r) => r.summary,
  );
  await action(
    helper,
    "unknown action",
    { kind: "teleport" },
    (r) => !r.ok,
    (r) => r.summary,
  );
  helper.send({ type: "bogus" });
  const error = await helper.waitFor(
    (e) => e.type === "error" && /unknown command/.test(e.message),
  );
  check("unknown command → error", Boolean(error), error.message);
  helper.send({ type: "flush", turnId: 99 });
  const flushed = await helper.waitFor((e) => e.type === "playback" && e.turnId === 99);
  check(
    "flush of an unknown turn answers at once (no engine)",
    flushed.event === "flushed",
    `${flushed.event}`,
  );
  helper.send({ type: "end-of-turn-audio", turnId: 100 });
  const drained = await helper.waitFor((e) => e.type === "playback" && e.turnId === 100);
  check("end of a turn with no audio drains at once", drained.event === "drained");
  await silentPlayback(helper);
  return helper;
}

/** The live engine on the real output device, at zero volume. */
async function silentPlayback(helper) {
  console.log("\n-- Live playback (real device, zero volume) --");
  helper.send({ type: "config", hotkey: "right-option", prebufferMs: 60, silentOutput: true });
  const pcm = new Uint8Array(24_000 * 2 * 0.6);
  for (const turnId of [201, 202]) {
    const sentAt = now();
    helper.child.stdin.write(encodeVoiceFrame(VOICE_FRAME_PLAYBACK, encodeTurnAudio(turnId, pcm)));
    helper.send({ type: "end-of-turn-audio", turnId });
    const of = (event) => (e) => e.type === "playback" && e.turnId === turnId && e.event === event;
    const started = await helper.waitFor(of("started"), 8000);
    const drained = await helper.waitFor(of("drained"), 8000);
    check(
      `turn ${turnId} plays through the engine`,
      Math.abs(drained.playedMs - 600) < 1 && Math.abs(drained.at - started.at - 600) < 30,
      `started ${fmt(started.at - sentAt)} ms after the audio, played ${fmt(drained.playedMs)} ms in ${fmt(drained.at - started.at)} ms`,
    );
  }
}

/** Electron can crash; the helper must go with it, never keep a microphone open by itself. */
async function testParentDeath() {
  const parent = NodeChildProcess.spawn(
    process.execPath,
    [
      "-e",
      `const c = require("node:child_process").spawn(${JSON.stringify(bin)}, [], { stdio: ["pipe", "pipe", "ignore"] });
       c.stdout.once("data", () => process.stdout.write(String(c.pid)));
       setInterval(() => {}, 1000);`,
    ],
    { stdio: ["ignore", "pipe", "inherit"] },
  );
  const pid = Number(await new Promise((resolve) => parent.stdout.once("data", resolve)));
  parent.kill("SIGKILL");
  const killedAt = now();
  const alive = () => {
    try {
      return process.kill(pid, 0);
    } catch {
      return false;
    }
  };
  while (alive() && now() - killedAt < 4000) await new Promise((r) => setTimeout(r, 20));
  check("the helper dies with its parent", !alive(), `${fmt(now() - killedAt)} ms after SIGKILL`);
}

function wavSamples(path) {
  const data = NodeFS.readFileSync(path);
  let offset = 12;
  while (offset + 8 <= data.length) {
    const id = data.toString("ascii", offset, offset + 4);
    const size = data.readUInt32LE(offset + 4);
    if (id === "data") return { data, start: offset + 8, count: Math.floor(size / 2) };
    offset += 8 + size + (size & 1);
  }
  throw new Error(`no data chunk in ${path}`);
}

async function injectRun(helper, id) {
  const entry = clips[id];
  const { path } = entry;
  const expectedFrames = Math.ceil(wavSamples(path).count / 320);
  const firstFrame = helper.frames.length;
  const firstEvent = helper.events.length;
  const traceFrom = helper.trace.length;
  const requestedAt = now();
  helper.send({ type: "start-capture", requestedAt, inject: path });
  const stopped = await helper.waitFor(
    (e) => e.type === "mic-stopped" && helper.events.indexOf(e) >= firstEvent,
    entry.durationMs + 3000,
  );
  const frames = helper.frames.slice(firstFrame);
  const events = helper.events.slice(firstEvent);
  const ready = events.find((e) => e.type === "mic-ready");
  const t0 = frames[0].capturedAt;
  const capturedError = Math.max(...frames.map((f, n) => Math.abs(f.capturedAt - t0 - n * 20)));
  // Against the ideal schedule: frame N is due at start + N × 20 ms, which is its capturedAt.
  const lateness = frames.map((f) => f.recvAt - f.capturedAt);
  const vad = events.filter((e) => e.type === "vad");
  const speech = vad.find((e) => e.state === "speech");
  const silence = vad.findLast((e) => e.state === "silence");
  console.log(
    `${id}: ${frames.length} frames (expected ${expectedFrames}), stopped: ${stopped.reason}`,
  );
  check(
    `${id} frame count ±1`,
    Math.abs(frames.length - expectedFrames) <= 1,
    `${frames.length} vs ${expectedFrames}`,
  );
  check(
    `${id} every frame is 320 samples`,
    frames.every((f) => f.samples === 320),
  );
  check(
    `${id} capturedAt on the ideal 20 ms grid`,
    capturedError < 0.01,
    `max error ${fmt(capturedError, 4)} ms`,
  );
  // The helper's own view: how late its timer woke for each frame, and how long the frame then
  // waited before write() returned. Receipt here adds the pipe and this Node process's scheduling.
  for (let i = 0; i < 50 && helper.trace.length - traceFrom < 2; i += 1) {
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  const trace = helper.trace.slice(traceFrom);
  const stat = (line, key) => Number(new RegExp(`${key} ([0-9.]+)`).exec(line ?? "")?.[1]);
  const wake = trace.find((line) => line.includes("inject wake"));
  const wait = trace.find((line) => line.includes("stdout wait"));
  check(
    `${id} frame timing vs the ideal schedule (helper)`,
    stat(wake, "P95") + stat(wait, "P95") < 1 && stat(wake, "max") + stat(wait, "max") < 5,
    `timer wake late P50 ${stat(wake, "P50")} / P95 ${stat(wake, "P95")} / max ${stat(wake, "max")} ms; ` +
      `then written after P50 ${stat(wait, "P50")} / P95 ${stat(wait, "P95")} / max ${stat(wait, "max")} ms`,
  );
  console.log(
    `  received by this Node reader: due→receipt P50 ${fmt(percentile(lateness, 50), 3)} ms, P95 ${fmt(percentile(lateness, 95), 3)} ms, ` +
      `P99 ${fmt(percentile(lateness, 99), 3)} ms, max ${fmt(Math.max(...lateness), 3)} ms (load average ${NodeOS.loadavg()[0].toFixed(0)})`,
  );
  check(
    `${id} mic-ready`,
    ready &&
      ready.requestedAt === requestedAt &&
      ready.source === "inject" &&
      ready.firstFrameAt === t0,
    ready
      ? `engineStartedAt−requestedAt ${fmt(ready.engineStartedAt - requestedAt, 2)} ms, firstFrameAt−requestedAt ${fmt(ready.firstFrameAt - requestedAt, 2)} ms`
      : "missing",
  );
  check(`${id} mic-stopped inject-end`, stopped.reason === "inject-end");
  if (!speech || !silence) {
    check(
      `${id} VAD speech and silence`,
      false,
      `speech ${Boolean(speech)}, silence ${Boolean(silence)}`,
    );
    return;
  }
  const speechRel = speech.at - t0;
  const lastVoicedRel = silence.at - t0;
  const silenceSentRel = silence.recvAt - frames[0].recvAt;
  const flips = vad.map((e) => `${e.state}@${fmt(e.at - t0, 0)}`).join(" ");
  check(
    `${id} VAD speech near the speech start`,
    Math.abs(speechRel - entry.speechStartMs) <= 100,
    `speech at ${fmt(speechRel)} ms vs ${entry.speechStartMs} ms (event sent at ${fmt(speech.recvAt - frames[0].recvAt)} ms)`,
  );
  check(
    `${id} VAD silence within ~350 ms of the speech end`,
    silenceSentRel - entry.speechEndMs <= 380 && lastVoicedRel <= entry.speechEndMs + 40,
    `last voiced frame ${fmt(lastVoicedRel)} ms, silence event sent ${fmt(silenceSentRel - entry.speechEndMs)} ms after the end at ${fmt(entry.speechEndMs)} ms`,
  );
  console.log(`  VAD: ${flips}`);
}

async function injectStop(helper) {
  const { path } = clips.long;
  const firstEvent = helper.events.length;
  helper.send({ type: "start-capture", requestedAt: now(), inject: path });
  await helper.waitFor((e) => e.type === "mic-ready" && helper.events.indexOf(e) >= firstEvent);
  await new Promise((resolve) => setTimeout(resolve, 400));
  helper.send({ type: "stop-capture" });
  const stopped = await helper.waitFor(
    (e) => e.type === "mic-stopped" && helper.events.indexOf(e) >= firstEvent,
  );
  await new Promise((resolve) => setTimeout(resolve, 100));
  const after = helper.frames.filter((f) => f.recvAt > stopped.recvAt).length;
  check(
    "stop-capture ends an inject",
    stopped.reason === "request" && after === 0,
    `${after} frames after mic-stopped`,
  );
}

async function action(helper, label, payload, ok, describe) {
  const id = `a-${Math.random().toString(36).slice(2)}`;
  const sentAt = now();
  helper.send({ type: "action", id, action: payload });
  const result = await helper.waitFor((e) => e.type === "action-result" && e.id === id, 8000);
  check(
    `action ${label}`,
    ok(result),
    `${describe(result)}; ran ${fmt(result.finishedAt - result.startedAt, 2)} ms, round trip ${fmt(result.recvAt - sentAt, 2)} ms`,
  );
}

// MARK: Offline playback

const T0 = 1_000_000;
const OUTPUT_RATE = 48_000;

async function offline(name, script) {
  const scriptPath = NodePath.join(scratch, `${name}.json`);
  const wavPath = NodePath.join(scratch, `${name}.wav`);
  NodeFS.writeFileSync(scriptPath, JSON.stringify({ t0: T0, quantum: 512, ...script }));
  const helper = new Helper(["--offline-render", wavPath, "--script", scriptPath]);
  const code = await helper.exited;
  if (code !== 0)
    throw new Error(
      `offline ${name} exited ${code}: ${JSON.stringify(helper.events.filter((e) => e.type === "error"))}`,
    );
  const { data, start, count } = wavSamples(wavPath);
  const samples = new Float32Array(count);
  for (let i = 0; i < count; i += 1) samples[i] = data.readInt16LE(start + i * 2) / 32767;
  const events = helper.events.map((e) => ({
    ...e,
    rel: typeof e.at === "number" ? e.at - T0 : undefined,
  }));
  return { events, samples, frames: helper.frames };
}

/** Peak amplitude per 1 ms (one period of the 1 kHz test tone). */
function envelope(samples) {
  const per = OUTPUT_RATE / 1000;
  const out = [];
  for (let i = 0; i + per <= samples.length; i += per) {
    let peak = 0;
    for (let j = i; j < i + per; j += 1) peak = Math.max(peak, Math.abs(samples[j]));
    out.push(peak);
  }
  return out;
}
const firstAudibleMs = (env, from = 0) => env.findIndex((v, i) => i >= from && v > 0.01);
const playback = (events, event, turnId) =>
  events.find(
    (e) =>
      e.type === "playback" && e.event === event && (turnId === undefined || e.turnId === turnId),
  );
const chunks = (turnId, from, to, step = 20, ms = 20) =>
  Array.from({ length: Math.floor((to - from) / step) }, (_, i) => ({
    atMs: from + i * step,
    audio: { turnId, ms },
  }));
const config = { atMs: 0, cmd: { type: "config", hotkey: "off", prebufferMs: 60 } };

async function testOffline() {
  console.log("\n== Offline playback (manual rendering, no device; 512-frame cycles = 10.7 ms) ==");

  const scenarios = [
    // Real-time chunks: playback waits for 60 ms queued, then plays to the end.
    async () => {
      const { events, samples } = await offline("prebuffer", {
        durationMs: 900,
        events: [
          config,
          ...chunks(1, 100, 600),
          { atMs: 600, cmd: { type: "end-of-turn-audio", turnId: 1 } },
        ],
      });
      const started = playback(events, "started", 1);
      const drained = playback(events, "drained", 1);
      const env = envelope(samples);
      const audible = firstAudibleMs(env);
      const levels = events.filter((e) => e.type === "level");
      check(
        "prebuffer: start waits for 60 ms of audio",
        started && started.rel >= 140 && started.rel <= 152,
        `first audio at 100 ms, 60 ms queued at 140 ms, started at ${fmt(started?.rel)} ms (delay ${fmt(started?.rel - 100)} ms); first audible sample ${audible} ms`,
      );
      check(
        "started.audibleAt = at + output latency",
        started && started.audibleAt > started.at,
        `+${fmt(started?.audibleAt - started?.at, 2)} ms (default output device)`,
      );
      check(
        "drained after all 500 ms played",
        drained &&
          Math.abs(drained.playedMs - 500) < 1 &&
          Math.abs(drained.rel - started.rel - 500) < 2,
        `drained at ${fmt(drained?.rel)} ms, played ${fmt(drained?.playedMs)} ms`,
      );
      check("no stall when chunks keep up", !playback(events, "stalled", 1));
      check(
        "level events at ~15 Hz while playing",
        levels.length >= 8 && levels.some((l) => l.output > 0.1),
        `${levels.length} level events, peak output ${fmt(Math.max(...levels.map((l) => l.output)), 2)}`,
      );
    },

    // A turn shorter than the prebuffer starts on end-of-turn-audio.
    async () => {
      const { events } = await offline("short", {
        durationMs: 400,
        events: [
          config,
          { atMs: 100, audio: { turnId: 2, ms: 30 } },
          { atMs: 200, cmd: { type: "end-of-turn-audio", turnId: 2 } },
        ],
      });
      const started = playback(events, "started", 2);
      const drained = playback(events, "drained", 2);
      check(
        "short turn starts at end-of-turn-audio",
        started &&
          started.rel >= 200 &&
          started.rel < 212 &&
          drained &&
          Math.abs(drained.playedMs - 30) < 1,
        `started ${fmt(started?.rel)} ms, drained ${fmt(drained?.rel)} ms, played ${fmt(drained?.playedMs)} ms`,
      );
    },

    // A 300 ms gap in delivery mid-turn.
    async () => {
      const { events, samples } = await offline("stall", {
        durationMs: 1400,
        events: [
          config,
          ...chunks(3, 100, 400),
          ...chunks(3, 700, 1000),
          { atMs: 1000, cmd: { type: "end-of-turn-audio", turnId: 3 } },
        ],
      });
      const started = playback(events, "started", 3);
      const stalled = playback(events, "stalled", 3);
      const drained = playback(events, "drained", 3);
      const env = envelope(samples);
      const resumed = firstAudibleMs(env, Math.ceil(stalled ? stalled.rel + 5 : 0));
      check(
        "stall reported when the queue runs dry",
        stalled &&
          Math.abs(stalled.rel - (started.rel + 300)) < 2 &&
          stalled.stallMs > 250 &&
          stalled.stallMs < 340,
        `ran dry at ${fmt(stalled?.rel)} ms after ${fmt(stalled?.playedMs)} ms played; stallMs ${fmt(stalled?.stallMs)} (audio resumed at 700 ms + 60 ms prebuffer; audible again at ${resumed} ms)`,
      );
      check(
        "stalled turn still drains everything",
        drained && Math.abs(drained.playedMs - 600) < 1,
        `played ${fmt(drained?.playedMs)} ms`,
      );
    },

    // A turn that runs dry and is then flushed still reports its stall.
    async () => {
      const { events } = await offline("stall-flush", {
        durationMs: 700,
        events: [config, ...chunks(9, 100, 300), { atMs: 500, cmd: { type: "flush", turnId: 9 } }],
      });
      const stalled = playback(events, "stalled", 9);
      const flushed = playback(events, "flushed", 9);
      check(
        "stall cut short by a flush is reported",
        stalled && flushed && Math.abs(stalled.rel + stalled.stallMs - flushed.rel) < 1,
        `dry at ${fmt(stalled?.rel)} ms, stallMs ${fmt(stalled?.stallMs)}, flushed at ${fmt(flushed?.rel)} ms`,
      );
    },

    // Flush: everything buffered, stop mid-play.
    async () => {
      const { events, samples } = await offline("flush", {
        durationMs: 1200,
        events: [
          config,
          { atMs: 100, audio: { turnId: 4, ms: 2000 } },
          { atMs: 800, cmd: { type: "flush", turnId: 4 } },
        ],
      });
      const flushed = playback(events, "flushed", 4);
      const env = envelope(samples);
      const tailFrom = Math.ceil(flushed?.rel ?? 800) + 6;
      const tail = Math.max(...env.slice(tailFrom));
      check(
        "flush stops within one render cycle",
        flushed && flushed.rel - 800 <= 10.7 && tail < 0.001,
        `flushed ${fmt(flushed?.rel - 800, 2)} ms after the command (5 ms fade), peak after ${tailFrom} ms: ${fmt(tail, 5)}; played ${fmt(flushed?.playedMs)} ms`,
      );
      check("flush never reports drained", !playback(events, "drained", 4));
    },

    // Duck to 0.15 and back, 10 ms ramps.
    async () => {
      const { events, samples } = await offline("duck", {
        durationMs: 1300,
        events: [
          config,
          { atMs: 100, audio: { turnId: 5, ms: 1100 } },
          { atMs: 100, cmd: { type: "end-of-turn-audio", turnId: 5 } },
          { atMs: 500, cmd: { type: "duck", gain: 0.15 } },
          { atMs: 900, cmd: { type: "unduck" } },
        ],
      });
      const env = envelope(samples);
      const full = env[400];
      const downStart = env.findIndex((v, i) => i >= 490 && v < full * 0.97);
      const downEnd = env.findIndex((v, i) => i >= 490 && v <= full * 0.16);
      const upStart = env.findIndex((v, i) => i >= 890 && v > full * 0.18);
      const upEnd = env.findIndex((v, i) => i >= 890 && v >= full * 0.97);
      check(
        "duck ramps to 0.15 over ~10 ms",
        downEnd - downStart >= 7 &&
          downEnd - downStart <= 13 &&
          Math.abs(env[700] / full - 0.15) < 0.01,
        `full ${fmt(full, 3)}, ducked ${fmt(env[700] / full, 3)}×, ramp ${downStart}→${downEnd} ms (${downEnd - downStart} ms)`,
      );
      check(
        "unduck ramps back over ~10 ms",
        upEnd - upStart >= 7 && upEnd - upStart <= 13 && env[1000] / full > 0.99,
        `ramp ${upStart}→${upEnd} ms (${upEnd - upStart} ms)`,
      );
      check("drained after the ducked turn", Boolean(playback(events, "drained", 5)));
    },

    // Barge-in: injected speech while a reply plays ducks it in the same frame.
    async () => {
      const entry = clips.question;
      const { events, samples, frames } = await offline("barge-in", {
        durationMs: 3200,
        events: [
          config,
          { atMs: 0, audio: { turnId: 6, ms: 3000 } },
          { atMs: 0, cmd: { type: "end-of-turn-audio", turnId: 6 } },
          {
            atMs: 0,
            cmd: {
              type: "start-capture",
              requestedAt: T0,
              inject: entry.path,
            },
          },
          { atMs: 2600, cmd: { type: "unduck" } },
        ],
      });
      const barge = events.find((e) => e.type === "barge-in");
      const speech = events.find((e) => e.type === "vad" && e.state === "speech");
      const env = envelope(samples);
      const full = env[500];
      const ducked = barge ? env.findIndex((v, i) => i >= barge.rel && v <= full * 0.16) : -1;
      check(
        "barge-in on injected speech while playing",
        barge &&
          speech &&
          barge.at === speech.at &&
          Math.abs(barge.rel - entry.speechStartMs) <= 100,
        `speech at ${fmt(speech?.rel)} ms, barge-in at ${fmt(barge?.rel)} ms, playedMs ${fmt(barge?.playedMs)}`,
      );
      check(
        "barge-in ducks playback to 0.15 locally",
        ducked > 0 &&
          ducked - barge.rel <= 13 + 40 + 11 &&
          Math.abs(env[2000] / full - 0.15) < 0.01,
        `reached 0.15× at ${ducked} ms: ${fmt(ducked - barge?.rel)} ms after the onset frame (onset needs 3 frames = 40 ms more, plus a render cycle and the 10 ms ramp)`,
      );
      check(
        "inject frames flow while playing offline",
        frames.length === 160,
        `${frames.length} frames in 3.2 s`,
      );
    },

    // A new turn replaces the old one; late audio of the old one is ignored.
    async () => {
      const { events } = await offline("replace", {
        durationMs: 1400,
        events: [
          config,
          { atMs: 100, audio: { turnId: 7, ms: 2000 } },
          { atMs: 600, audio: { turnId: 8, ms: 300 } },
          { atMs: 650, audio: { turnId: 7, ms: 500 } },
          { atMs: 700, cmd: { type: "end-of-turn-audio", turnId: 8 } },
        ],
      });
      const flushed7 = playback(events, "flushed", 7);
      const started8 = playback(events, "started", 8);
      const drained8 = playback(events, "drained", 8);
      const started7 = events.filter(
        (e) => e.type === "playback" && e.turnId === 7 && e.event === "started",
      ).length;
      check(
        "new turnId flushes the old turn and plays",
        flushed7 && started8 && drained8 && started7 === 1 && Math.abs(drained8.playedMs - 300) < 1,
        `turn 7 flushed at ${fmt(flushed7?.rel)} ms, turn 8 started ${fmt(started8?.rel)} ms, drained ${fmt(drained8?.rel)} ms`,
      );
    },
  ];
  await Promise.all(scenarios.map((scenario) => scenario()));
}

async function measureIdle(live) {
  const seconds = Number(values["idle-seconds"]);
  console.log(`\n== Idle CPU over ${seconds} s ==`);
  const poll = new Helper(["--force-poll"]);
  const pollHello = await poll.waitFor((e) => e.type === "hello");
  poll.send({ type: "config", hotkey: "right-option", prebufferMs: 60 });
  await new Promise((resolve) => setTimeout(resolve, 1000));
  const before = [cpuSeconds(live.pid()), cpuSeconds(poll.pid())];
  await new Promise((resolve) => setTimeout(resolve, seconds * 1000));
  const after = [cpuSeconds(live.pid()), cpuSeconds(poll.pid())];
  const percent = after.map((value, i) => ((value - before[i]) / seconds) * 100);
  const psNow = [live.pid(), poll.pid()].map((pid) =>
    NodeChildProcess.execFileSync("ps", ["-o", "%cpu=,rss=", "-p", String(pid)], {
      encoding: "utf8",
    }).trim(),
  );
  const { hotkey } = live.events.find((e) => e.type === "hello");
  check(
    `idle CPU (${hotkey})`,
    percent[0] < (hotkey === "poll" ? 1 : 0.2),
    `${fmt(percent[0], 3)}% (${fmt(after[0] - before[0], 2)} s CPU); ps %cpu,rss now: ${psNow[0]}`,
  );
  check(
    `idle CPU (${pollHello.hotkey}, forced)`,
    percent[1] < 1,
    `${fmt(percent[1], 3)}% (${fmt(after[1] - before[1], 2)} s CPU); ps %cpu,rss now: ${psNow[1]}`,
  );
  poll.child.stdin.end();
  const code = await Promise.race([
    poll.exited,
    new Promise((resolve) => setTimeout(() => resolve("timeout"), 2000)),
  ]);
  check("stdin closing exits cleanly", code === 0, `exit ${code}`);
}

const live = await testLive();
await Promise.all([
  testParentDeath(),
  testOffline(),
  values["skip-idle"] ? null : measureIdle(live),
]);
live.send({ type: "quit" });
const code = await Promise.race([
  live.exited,
  new Promise((resolve) => setTimeout(() => resolve("timeout"), 2000)),
]);
check("quit exits cleanly", code === 0, `exit ${code}`);
NodeFS.rmSync(scratch, { recursive: true, force: true });
console.log(`\n${failures === 0 ? "All checks passed" : `${failures} check(s) failed`}`);
process.exit(failures === 0 ? 0 : 1);
