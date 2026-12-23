// Voice Mode end to end in a real browser, with the microphone, recognition, answers and speech
// scripted: no key, no sound. `node matter/ui-shot.mjs --scene chat --do matter/ui-shot-voice.mjs`
// prints what each state said and writes them all to .t3/ui-shot/voice-<theme>.png.
// Env, on an app this command starts itself: VOICE_SCENES=muted,launch and VOICE_REDUCED=1.

import * as NodeFS from "node:fs";
import * as NodeTimersPromises from "node:timers/promises";

const API = "**/api/mattr/voice-assistant";
const sleep = NodeTimersPromises.setTimeout;

/** `seconds` of a quiet tone as WAV: what the "voice" says. */
function tone(seconds) {
  const rate = 16_000;
  const samples = Math.round(rate * seconds);
  const wav = Buffer.alloc(44 + samples * 2);
  wav.write("RIFF", 0);
  wav.writeUInt32LE(36 + samples * 2, 4);
  wav.write("WAVEfmt ", 8);
  wav.writeUInt32LE(16, 16);
  wav.writeUInt16LE(1, 20);
  wav.writeUInt16LE(1, 22);
  wav.writeUInt32LE(rate, 24);
  wav.writeUInt32LE(rate * 2, 28);
  wav.writeUInt16LE(2, 32);
  wav.writeUInt16LE(16, 34);
  wav.write("data", 36);
  wav.writeUInt32LE(samples * 2, 40);
  for (let i = 0; i < samples; i++)
    wav.writeInt16LE(
      Math.round(Math.sin(i / 12) * 3000 * Math.abs(Math.sin(i / 2500))),
      44 + i * 2,
    );
  return wav;
}

/** In the page: a microphone that hears what `window.voiceMic` says to. */
function fakeMicrophone() {
  const mic = (window.voiceMic = { answer: "granted", level: 0, tracks: [] });
  navigator.permissions.query = async () => ({
    state: mic.answer === "granted" ? "granted" : mic.answer === "denied" ? "denied" : "prompt",
  });
  navigator.mediaDevices.getUserMedia = async () => {
    while (mic.answer === "prompt") await new Promise((resolve) => setTimeout(resolve, 50));
    if (mic.answer === "denied") throw new DOMException("Permission denied", "NotAllowedError");
    if (mic.answer === "missing") throw new DOMException("Not found", "NotFoundError");
    const context = new AudioContext();
    const voice = context.createOscillator();
    const gain = context.createGain();
    const out = context.createMediaStreamDestination();
    voice.connect(gain).connect(out);
    voice.start();
    const timer = setInterval(() => (gain.gain.value = mic.level), 40);
    const [track] = out.stream.getAudioTracks();
    track.getSettings = () => ({ echoCancellation: true });
    const stop = track.stop.bind(track);
    track.stop = () => {
      clearInterval(timer);
      void context.close();
      stop();
    };
    mic.tracks.push(track);
    return out.stream;
  };
}

/** The server's side of Voice Mode, scripted by each scene. */
async function standIn(page) {
  const script = {
    /** `null` leaves recognition connecting. */
    connect: true,
    flux: null,
    turn: 0,
    requests: [],
    keys: { deepgramAvailable: true, elevenlabsAvailable: true, llmAvailable: true },
    answer: () => ({ reply: "Two threads are running.", seconds: 1.5 }),
    say(event, transcript = "") {
      this.flux?.send(
        JSON.stringify({ type: "TurnInfo", event, transcript, turn_index: this.turn }),
      );
      if (event === "EndOfTurn") this.turn++;
    },
    async hear(text) {
      const words = text.split(" ");
      this.say("StartOfTurn", words[0]);
      await sleep(120);
      this.say("Update", text);
      await sleep(120);
      this.say("EndOfTurn", text);
    },
  };
  await page.routeWebSocket(/voice-assistant\/flux/, (socket) => {
    if (script.connect === "refuse") return socket.close({ code: 4401, reason: "not configured" });
    script.flux = socket;
    socket.onMessage(() => {});
    if (script.connect) setTimeout(() => socket.send('{"type":"Connected"}'), 60);
  });
  await page.route(`${API}/tts-info`, (route) =>
    route.fulfill({ json: { ...script.keys, preferences: {}, elevenlabsVoices: [] } }),
  );
  await page.route(`${API}/thread-transcript*`, (route) =>
    route.fulfill({ json: { messages: [] } }),
  );
  await page.route(/voice-assistant\/turn(-stream)?$/, async (route) => {
    const body = route.request().postDataJSON();
    script.requests.push(body);
    const answer = await script.answer(body);
    if (answer === null) return route.abort().catch(() => {});
    const done = {
      type: "done",
      reply: answer.reply,
      displayReply: answer.reply,
      route: "assistant",
      expectFollowUp: false,
      actions: answer.actions ?? [],
      toolCalls: answer.tools ?? [],
    };
    if (route.request().url().endsWith("/turn"))
      return route.fulfill({
        json: {
          ...done,
          spokenReply: answer.reply,
          clientActions: done.actions,
          toolResults: done.toolCalls,
        },
      });
    const events = [
      ...(answer.actions ? [{ type: "tool_result", toolCalls: [], actions: answer.actions }] : []),
      ...(answer.seconds
        ? [
            {
              type: "audio_chunk",
              seq: 0,
              text: answer.reply,
              contentType: "audio/wav",
              audioBase64: tone(answer.seconds).toString("base64"),
            },
          ]
        : []),
      ...(answer.failure ? [{ type: "error", message: answer.failure }] : []),
      ...(answer.cutOff ? [] : [done]),
    ];
    await route
      .fulfill({
        contentType: "application/x-ndjson",
        body: events.map((event) => `${JSON.stringify(event)}\n`).join(""),
      })
      .catch(() => {});
  });
  await page.route(`${API}/speak`, (route) =>
    route.fulfill({ contentType: "audio/wav", body: tone(1) }),
  );
  return script;
}

const LAUNCH = "Starting a Claude thread to fix the login. Say stop to cancel.";

/** Each scene starts in an open session that listens, unless `cold`, and leaves it as it lies. */
export const SCENES = {
  permission: {
    cold: true,
    async run({ mic, open }) {
      await mic({ answer: "prompt" });
      await open();
      await sleep(400);
    },
  },
  connecting: {
    cold: true,
    async run({ script, open }) {
      script.connect = null;
      await open();
      await sleep(400);
    },
  },
  blocked: {
    cold: true,
    async run({ mic, open }) {
      await mic({ answer: "denied" });
      await open();
      await sleep(400);
    },
  },
  "no-microphone": {
    cold: true,
    async run({ mic, open }) {
      await mic({ answer: "missing" });
      await open();
      await sleep(400);
    },
  },
  listening: { run: () => sleep(200) },
  hearing: {
    async run({ script, mic }) {
      await mic({ level: 0.3 });
      script.say("StartOfTurn", "How");
      await sleep(80);
      script.say("Update", "How is the build");
      await sleep(400);
    },
  },
  thinking: {
    async run({ script }) {
      script.answer = () => new Promise(() => {});
      await script.hear("How is the build looking?");
      await sleep(400);
    },
  },
  speaking: {
    async run({ script }) {
      script.answer = () => ({ reply: "The build is green on every platform.", seconds: 6 });
      await script.hear("How is the build looking?");
      await sleep(900);
    },
  },
  answered: {
    async run({ script }) {
      script.answer = () => ({ reply: "The build is green.", seconds: 0.4 });
      await script.hear("How is the build looking?");
      await sleep(1_800);
    },
  },
  interrupted: {
    async run({ script }) {
      script.answer = () => ({ reply: "The build is green on every platform.", seconds: 8 });
      await script.hear("How is the build looking?");
      await sleep(900);
      script.say("StartOfTurn", "wait");
      script.say("Update", "wait what about the tests");
      await sleep(600);
      script.say("Update", "wait what about the tests now");
      await sleep(300);
    },
  },
  muted: {
    async run({ page }) {
      await page.locator("[data-voice-mute]").first().click();
      await sleep(300);
    },
  },
  "unmute-reconnects": {
    async run({ page, script }) {
      await page.locator("[data-voice-mute]").first().click();
      script.connect = null;
      await page.locator("[data-voice-mute]").first().click();
      await sleep(300);
    },
  },
  paused: {
    async run({ page }) {
      await page.locator("[data-voice-orb-button]").click();
      await sleep(300);
    },
  },
  "said-stop-listening": {
    async run({ script }) {
      await script.hear("Stop listening.");
      await sleep(400);
    },
  },
  launch: {
    async run({ script }) {
      script.answer = () => ({
        reply: LAUNCH,
        seconds: 4,
        actions: [{ type: "launch-thread", line: LAUNCH, launches: [{ projectId: "p" }] }],
      });
      await script.hear("Start a thread to fix the login");
      await sleep(900);
    },
  },
  "launch-stopped": {
    async run({ script }) {
      await SCENES.launch.run({ script });
      script.say("StartOfTurn", "stop");
      script.say("Update", "stop");
      script.say("EndOfTurn", "stop");
      await sleep(3_000);
    },
  },
  "yes-approves-nothing": {
    async run({ script }) {
      script.answer = () => ({ reply: "That is decided on its card in the chat.", seconds: 0.4 });
      await script.hear("Yes, approve it.");
      await sleep(1_400);
    },
  },
  "playback-failed": {
    async run({ script }) {
      script.answer = () => ({
        reply: "The build is green on every platform.",
        failure: "Playback stopped. Read the reply or ask me to repeat it.",
      });
      await script.hear("How is the build looking?");
      await sleep(3_500);
    },
  },
  "server-gone": {
    async run({ script }) {
      script.answer = () => null;
      await script.hear("How is the build looking?");
      await sleep(700);
    },
  },
  "recognition-dropped": {
    async run({ script }) {
      script.say("StartOfTurn", "Move");
      script.say("Update", "Move the button to");
      await sleep(150);
      void script.flux.close({ code: 1011, reason: "dropped" });
      await sleep(900);
    },
  },
  "voice-clips": {
    cold: true,
    async run({ script, open }) {
      script.connect = "refuse";
      await open();
      await sleep(700);
    },
  },
  "microphone-lost": {
    async run({ page, mic }) {
      await mic({ answer: "missing" });
      await page.evaluate(() => {
        for (const track of window.voiceMic.tracks) {
          track.stop();
          track.dispatchEvent(new Event("ended"));
        }
      });
      await sleep(600);
    },
  },
};

export default async function voiceScenes(page, { theme, scenes = SCENES, crop }) {
  const only = process.env.VOICE_SCENES?.split(",");
  const out = process.env.VOICE_OUT ?? ".t3/ui-shot";
  if (process.env.VOICE_REDUCED) await page.emulateMedia({ reducedMotion: "reduce" });
  await page.addInitScript(fakeMicrophone);
  const shots = [];
  let script = await standIn(page);
  const defaults = { ...script };
  await page.reload();
  await page.locator("[data-matter-composer]").first().waitFor();
  const shot = async (name) => {
    const { width, height } = page.viewportSize();
    const left = width >= 900 ? 280 : 0;
    const tall = crop ?? 420;
    const clip = { x: left, y: height - tall, width: width - left, height: tall };
    shots.push({ name, image: await page.screenshot({ clip }) });
  };
  const palette = async () => {
    const entry = page.getByRole("option", { name: /Open Voice Mode/ });
    const search = page.locator('[data-slot="command-dialog-popup"] input').first();
    await page.keyboard.press("ControlOrMeta+k");
    // The first press after a load can come before the shortcut is there.
    await search.waitFor({ timeout: 1_500 }).catch(() => page.keyboard.press("ControlOrMeta+k"));
    await search.fill("open voice mode");
    await entry.click({ timeout: 8_000 });
  };
  // Read to its end, as a chat you talk in is.
  await page.mouse.move(page.viewportSize().width / 2, 300);
  await page.mouse.wheel(0, 9_999);
  for (const [name, scene] of Object.entries(scenes)) {
    if (only && !only.includes(name)) continue;
    Object.assign(script, defaults, { turn: 0, requests: [], flux: null });
    await page.evaluate(() => Object.assign(window.voiceMic, { answer: "granted", level: 0 }));
    const helpers = {
      page,
      script,
      shot,
      mic: (patch) => page.evaluate((next) => Object.assign(window.voiceMic, next), patch),
      open: palette,
    };
    try {
      if (!scene.cold) {
        await palette();
        await page.waitForFunction(
          () => document.querySelector("[data-voice-label]")?.textContent?.startsWith("Listening"),
          undefined,
          { timeout: 10_000 },
        );
      }
      await scene.run(helpers);
    } catch (error) {
      console.error(`voice ${name}: ${String(error).split("\n")[0]}`);
    }
    const said = await page.evaluate(() => {
      const text = (selector) =>
        document.querySelector(selector)?.innerText?.replace(/\s+/g, " ").trim() ?? null;
      return {
        state: document.querySelector("[data-voice-chat-orb]")?.getAttribute("data-voice-state"),
        label: text("[data-voice-label]"),
        line: text("[data-voice-exception]"),
      };
    });
    console.error(
      `voice ${theme} ${name}: ${JSON.stringify({ ...said, turns: script.requests.length })}`,
    );
    await shot(name);
    await page.locator("[data-voice-end]").first().click({ timeout: 3_000 });
    await page.locator("[data-voice-chat-orb]").waitFor({ state: "detached" });
  }
  const sheet = await page.context().browser().newPage();
  await sheet.setViewportSize({ width: 1548, height: 100 });
  await sheet.setContent(
    `<body style="margin:8px;background:#777;display:grid;grid-template-columns:repeat(3,1fr);gap:8px;font:14px system-ui;color:#fff">${shots
      .map(
        ({ name, image }) =>
          `<div>${name}<img src="data:image/png;base64,${image.toString("base64")}" style="display:block;width:100%"></div>`,
      )
      .join("")}</body>`,
  );
  NodeFS.mkdirSync(out, { recursive: true });
  await sheet.screenshot({ path: `${out}/voice-${theme}.png`, fullPage: true });
  await sheet.close();
}
