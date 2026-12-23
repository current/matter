#!/usr/bin/env node
// Dev-only fake business on the purchased SignalWire number, so harness calls ring no one:
// an IVR menu (in-band DTMF), ~20 s of hold music, then a scripted billing rep. Credentials come
// from ~/.antimatter/phone (dev only) and are never printed.
//   node matter/phone-test/fake-business.mjs up | down | probe inband|digits
import * as NodeFS from "node:fs";
import * as NodeHttp from "node:http";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeChildProcess from "node:child_process";
import * as NodeModule from "node:module";

const HOME = NodeOS.homedir();
// `ws` from the repo's install, for the business's listening stream.
const PNPM = NodePath.join(
  NodePath.dirname(new URL(import.meta.url).pathname),
  "../../node_modules/.pnpm",
);
const WS_DIR = NodeFS.readdirSync(PNPM).find((name) => name.startsWith("ws@8"));
const { WebSocketServer } = NodeModule.createRequire(
  NodePath.join(PNPM, WS_DIR, "node_modules/ws/"),
)("./index.js");
const DIR = NodePath.join(HOME, ".antimatter", "phone");
const HERE = NodePath.dirname(new URL(import.meta.url).pathname);
const LOG = NodePath.join(HERE, ".harness.log");
const STATE = NodePath.join(HERE, ".harness-state.json");
const BIZ_PORT = 8788;
const LISTENER_PORT = 8787;

const config = JSON.parse(NodeFS.readFileSync(NodePath.join(DIR, "signalwire.json"), "utf8"));
const token = NodeFS.readFileSync(NodePath.join(DIR, "signalwire-token"), "utf8").trim();
const base = `https://${config.space}/api/laml/2010-04-01/Accounts/${config.projectId}`;
const auth = `Basic ${Buffer.from(`${config.projectId}:${token}`).toString("base64")}`;

const log = (...parts) => {
  const line = `${new Date().toISOString()} ${parts.join(" ")}`;
  console.log(line);
  NodeFS.appendFileSync(LOG, `${line}\n`);
};

const laml = async (method, path, params) => {
  const response = await fetch(`${base}${path}`, {
    method,
    headers: {
      authorization: auth,
      accept: "application/json",
      ...(params ? { "content-type": "application/x-www-form-urlencoded" } : {}),
    },
    ...(params ? { body: new URLSearchParams(params).toString() } : {}),
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(`${method} ${path}: ${response.status} ${body.message ?? ""}`);
  return body;
};

const tailscale = (args) =>
  NodeChildProcess.execFileSync("tailscale", args, { encoding: "utf8", timeout: 20_000 });

const funnelHost = () =>
  JSON.parse(tailscale(["status", "--json"])).Self.DNSName.replace(/\.$/, "");

// Hold music: a soft 8 kHz arpeggio, generated once.
function holdWav(seconds = 20) {
  const rate = 8000;
  const samples = rate * seconds;
  const data = Buffer.alloc(samples * 2);
  const notes = [261.6, 329.6, 392.0, 523.3, 392.0, 329.6];
  for (let i = 0; i < samples; i++) {
    const t = i / rate;
    const note = notes[Math.floor(t * 2) % notes.length];
    const env = 0.5 - 0.5 * Math.cos(2 * Math.PI * ((t * 2) % 1));
    const s =
      0.18 * env * Math.sin(2 * Math.PI * note * t) + 0.06 * Math.sin(2 * Math.PI * 130.8 * t);
    data.writeInt16LE(Math.round(s * 32767), i * 2);
  }
  return wav(data, rate);
}

function wav(data, rate) {
  const header = Buffer.alloc(44);
  header.write("RIFF", 0);
  header.writeUInt32LE(36 + data.length, 4);
  header.write("WAVEfmt ", 8);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(1, 22);
  header.writeUInt32LE(rate, 24);
  header.writeUInt32LE(rate * 2, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write("data", 36);
  header.writeUInt32LE(data.length, 40);
  return Buffer.concat([header, data]);
}

// DTMF probe: the same tones Matter sends in-band, as a WAV.
function dtmfWav(key = "1") {
  const pairs = { 1: [697, 1209], 2: [697, 1336], 3: [697, 1477] };
  const [low, high] = pairs[key];
  const rate = 8000;
  const tone = Math.round(rate * 0.12);
  const gap = Math.round(rate * 0.1);
  const data = Buffer.alloc((tone + gap) * 2);
  for (let i = 0; i < tone; i++) {
    const t = i / rate;
    const s = 0.32 * Math.sin(2 * Math.PI * low * t) + 0.38 * Math.sin(2 * Math.PI * high * t);
    data.writeInt16LE(Math.round(s * 16000), i * 2);
  }
  return wav(data, rate);
}

// In-band DTMF detection on what the business hears.
// SignalWire's <Gather> doesn't hear keys between two SignalWire numbers, in-band or not, so the
// business forks its inbound audio here and decodes the keys itself with a Goertzel filter.
const mulawToLinear = (byte) => {
  const value = ~byte & 0xff;
  const magnitude = ((((value & 0x0f) << 3) + 0x84) << ((value >> 4) & 0x07)) - 0x84;
  return value & 0x80 ? -magnitude : magnitude;
};
const goertzel = (samples, freq) => {
  const coeff = 2 * Math.cos((2 * Math.PI * freq) / 8000);
  let s1 = 0;
  let s2 = 0;
  for (const x of samples) {
    const s = x + coeff * s1 - s2;
    s2 = s1;
    s1 = s;
  }
  return s1 * s1 + s2 * s2 - coeff * s1 * s2;
};
const ROWS = [697, 770, 852, 941];
const COLS = [1209, 1336, 1477, 1633];
const KEYS = ["123A", "456B", "789C", "*0#D"];
/** The key a 20 ms window carries, or null. */
function dtmfKey(samples) {
  const energy = samples.reduce((sum, x) => sum + x * x, 0);
  if (energy < samples.length * 200 * 200) return null;
  const norm = energy * samples.length;
  const rows = ROWS.map((f) => goertzel(samples, f) / norm);
  const cols = COLS.map((f) => goertzel(samples, f) / norm);
  const r = rows.indexOf(Math.max(...rows));
  const c = cols.indexOf(Math.max(...cols));
  return rows[r] > 0.08 && cols[c] > 0.08 ? KEYS[r][c] : null;
}

let host = "";

function listen(socket) {
  let callSid = null;
  let pending = [];
  let last = null;
  let run = 0;
  let pressed = false;
  socket.on("message", (raw) => {
    const message = JSON.parse(String(raw));
    if (message.event === "start") callSid = message.start?.callSid ?? null;
    if (message.event !== "media" || pressed) return;
    for (const byte of Buffer.from(message.media.payload, "base64"))
      pending.push(mulawToLinear(byte));
    while (pending.length >= 160) {
      const key = dtmfKey(pending.slice(0, 160));
      pending = pending.slice(160);
      run = key !== null && key === last ? run + 1 : key === null ? 0 : 1;
      last = key;
      if (run === 2 && callSid) {
        pressed = true;
        log("IVR heard in-band key:", JSON.stringify(key));
        void laml("POST", `/Calls/${callSid}.json`, {
          Url: `https://${host}:8443/biz/menu?Digits=${encodeURIComponent(key)}`,
          Method: "POST",
        }).catch((error) => log("redirect failed:", error.message));
      }
    }
  });
}

// The business.
const xml = (body) => `<?xml version="1.0" encoding="UTF-8"?><Response>${body}</Response>`;
const say = (text) => `<Say voice="man">${text}</Say>`;
const gatherSpeech = (action, text) =>
  `<Gather input="speech" action="${action}" method="POST" speechTimeout="auto" timeout="8">${say(text)}</Gather>`;

let menuTries = 0;
const forked = new Set();
const routes = {
  inbound: (params) => {
    // A started stream lasts the whole call; fork once per call.
    const fresh = params.CallSid && !forked.has(params.CallSid);
    if (fresh) {
      forked.add(params.CallSid);
      menuTries = 0;
    }
    menuTries++;
    if (menuTries > 3) return xml(`${say("Goodbye.")}<Hangup/>`);
    const fork = fresh ? `<Start><Stream url="wss://${host}:8443/biz/listen"/></Start>` : "";
    return xml(
      `${fork}<Pause length="1"/><Gather input="dtmf" numDigits="1" action="/biz/menu" method="POST" timeout="10">${say(
        "Thank you for calling Acme Internet. For billing, press 1. For technical support, press 2.",
      )}</Gather>${say("Sorry, I didn't get that.")}<Redirect method="POST">/biz/inbound</Redirect>`,
    );
  },
  menu: (params) => {
    log("IVR digits:", JSON.stringify(params.Digits ?? ""));
    if (params.Digits === "1")
      return xml(
        `${say("Connecting you to billing. All of our agents are busy. Please hold.")}<Play>/biz/hold.wav</Play><Redirect method="POST">/biz/rep</Redirect>`,
      );
    return xml(
      `${say("That's technical support, not billing.")}<Redirect method="POST">/biz/inbound</Redirect>`,
    );
  },
  rep: () =>
    xml(
      `${gatherSpeech("/biz/rep2", "Hi, this is Sam in billing. Who am I speaking with, and how can I help?")}<Redirect method="POST">/biz/rep2</Redirect>`,
    ),
  rep2: (params) => {
    log("Rep heard (1):", JSON.stringify(params.SpeechResult ?? ""));
    return xml(
      `${gatherSpeech("/biz/rep3", "Sure, I can look into that. What's the name on the account?")}<Redirect method="POST">/biz/rep3</Redirect>`,
    );
  },
  rep3: (params) => {
    log("Rep heard (2):", JSON.stringify(params.SpeechResult ?? ""));
    return xml(
      `${gatherSpeech(
        "/biz/rep4",
        "Thanks. I see the fifteen dollar late fee from November. I've waived it as a one time courtesy. Your confirmation number is A C 4 7 1 9. Is there anything else I can help with?",
      )}<Redirect method="POST">/biz/rep4</Redirect>`,
    );
  },
  // Probes: a call placed with `probe inband|digits` plays a "1" into the IVR one of two ways.
  "probe-inband": () => xml(`<Pause length="5"/><Play>/biz/dtmf1.wav</Play><Pause length="15"/>`),
  "probe-digits": () => xml(`<Pause length="5"/><Play digits="1"/><Pause length="15"/>`),
  rep4: (params) => {
    log("Rep heard (3):", JSON.stringify(params.SpeechResult ?? ""));
    return xml(`${say("Thanks for calling Acme Internet. Goodbye.")}<Hangup/>`);
  },
};

function serve() {
  const hold = holdWav();
  const server = NodeHttp.createServer((req, res) => {
    // Tailscale may or may not strip the /biz mount; accept both.
    const path = (req.url ?? "/")
      .split("?")[0]
      .replace(/^\/biz/, "")
      .replace(/^\//, "");
    if (path === "dtmf1.wav") {
      const tones = dtmfWav("1");
      res.writeHead(200, { "content-type": "audio/wav", "content-length": tones.length });
      return res.end(tones);
    }
    if (path === "hold.wav") {
      res.writeHead(200, { "content-type": "audio/wav", "content-length": hold.length });
      return res.end(hold);
    }
    let body = "";
    req.on("data", (chunk) => (body += chunk));
    req.on("end", () => {
      const query = (req.url ?? "").split("?")[1] ?? "";
      const params = {
        ...Object.fromEntries(new URLSearchParams(body)),
        ...Object.fromEntries(new URLSearchParams(query)),
      };
      const route = routes[path];
      if (!route) {
        res.writeHead(404).end();
        return;
      }
      log("business", path, params.CallStatus ?? "");
      res.writeHead(200, { "content-type": "text/xml" }).end(route(params));
    });
  });
  const sockets = new WebSocketServer({ noServer: true });
  server.on("upgrade", (req, socket, head) => {
    if (!(req.url ?? "").includes("listen")) return socket.destroy();
    sockets.handleUpgrade(req, socket, head, listen);
  });
  server.listen(BIZ_PORT, "127.0.0.1", () => log(`fake business on 127.0.0.1:${BIZ_PORT}`));
  return server;
}

async function up() {
  host = funnelHost();
  const numbers = await laml(
    "GET",
    `/IncomingPhoneNumbers.json?PhoneNumber=${encodeURIComponent(config.number)}`,
  );
  const number = (numbers.incoming_phone_numbers ?? [])[0];
  if (!number) throw new Error("purchased number not found");
  if (!NodeFS.existsSync(STATE))
    NodeFS.writeFileSync(
      STATE,
      JSON.stringify({
        sid: number.sid,
        voiceUrl: number.voice_url ?? "",
        voiceMethod: number.voice_method ?? "POST",
      }),
    );
  tailscale(["funnel", "--bg", "--https=8443", `http://127.0.0.1:${LISTENER_PORT}`]);
  tailscale(["funnel", "--bg", "--https=8443", "--set-path=/biz", `http://127.0.0.1:${BIZ_PORT}`]);
  await laml("POST", `/IncomingPhoneNumbers/${number.sid}.json`, {
    VoiceUrl: `https://${host}:8443/biz/inbound`,
    VoiceMethod: "POST",
  });
  log("number now answers with the fake business; funnel :8443 open");
  serve();
  const stop = async () => {
    await down().catch((error) => log("restore failed:", error.message));
    process.exit(0);
  };
  process.on("SIGINT", stop);
  process.on("SIGTERM", stop);
}

async function down() {
  if (NodeFS.existsSync(STATE)) {
    const saved = JSON.parse(NodeFS.readFileSync(STATE, "utf8"));
    await laml("POST", `/IncomingPhoneNumbers/${saved.sid}.json`, {
      VoiceUrl: saved.voiceUrl,
      VoiceMethod: saved.voiceMethod || "POST",
    });
    NodeFS.rmSync(STATE);
    log("number's inbound config restored");
  }
  try {
    tailscale(["funnel", "--https=8443", "off"]);
  } catch {
    // Already off.
  }
  log("funnel :8443 off");
}

/** Calls the purchased number from the verified caller ID; the IVR logs whether it heard a 1. */
async function probe(mode) {
  host = funnelHost();
  const callerId =
    process.argv[4]?.trim() ||
    process.env.MATTER_PHONE_TEST_CALLER_ID?.trim() ||
    config.callerId?.trim();
  if (!callerId) {
    console.error(
      "Missing caller ID. Pass it as argv[4] (e.g. +15555550100), set MATTER_PHONE_TEST_CALLER_ID, or add callerId to signalwire.json.",
    );
    process.exit(2);
  }
  const call = await laml("POST", "/Calls.json", {
    To: config.number,
    From: callerId,
    Url: `https://${host}:8443/biz/probe-${mode}`,
    Method: "POST",
  });
  log(`probe ${mode} placed`, call.status);
}

const command = process.argv[2];
if (command === "up") await up();
else if (command === "down") await down();
else if (command === "probe" && ["inband", "digits"].includes(process.argv[3]))
  await probe(process.argv[3]);
else {
  console.log("usage: fake-business.mjs up | down | probe inband|digits");
  process.exit(2);
}
