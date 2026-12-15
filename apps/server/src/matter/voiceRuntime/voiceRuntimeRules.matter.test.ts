import { assert, describe, it } from "@effect/vitest";

import type { VoiceWorkspaceContext } from "../../../../../matter/voice-assistant/types.ts";
import { routeVoiceCommand } from "./voiceCommandRules.ts";
import {
  chooseVoiceDelegationInstance,
  hasExplicitDelegationIntent,
  requestedVoiceDriver,
} from "./voiceDelegationGuard.ts";
import { VoiceEchoGuard } from "./voiceEchoGuard.ts";
import {
  VOICE_HOLD_MS,
  voiceHeldTurnDeadline,
  voiceTranscriptLooksUnfinished,
} from "./voiceHoldRule.ts";
import { createVoicePhraseChunker } from "./voicePhraseChunker.ts";
import { voiceThreadStatus, voiceWorkspacePrompt } from "./voiceWorkspaceDigest.ts";

const APPS = ["Safari", "Google Chrome", "Notes", "Music", "Slack", "Visual Studio Code"];

describe("VoiceEchoGuard", () => {
  it("filters a spoken command during playback and its recognition tail, never before or indefinitely", () => {
    const reply = new VoiceEchoGuard(1);
    reply.audio("You can say Open Safari.", 480_000);
    assert.isNull(reply.classify("Open Safari", 900, false));
    reply.start(1_000);
    assert.strictEqual(reply.classify("Open", 1_300, true), "pending");
    assert.strictEqual(reply.classify("open SAFARI!", 2_000, false), "echo");
    reply.end(2_200);
    assert.strictEqual(reply.classify("Open Safari", 3_000, false), "echo");
    assert.isNull(reply.classify("Open Safari", 5_000, false));
  });

  it("blocks even a one-word volume feedback loop but expires without a drain", () => {
    const reply = new VoiceEchoGuard(2);
    reply.audio("Louder.", 48_000);
    reply.start(0);
    assert.strictEqual(reply.classify("louder", 800, false), "echo");
    assert.isNull(reply.classify("Louder", 4_000, false));
  });

  it("recognizes a clipped passage with a transcription error, preserving corrections and new words", () => {
    const reply = new VoiceEchoGuard(3);
    reply.audio("I’ll check the current build for you. Say stop to cancel.", 240_000);
    reply.start(0);
    for (const text of [
      "I'll check the currant build for you",
      "check the build for you",
      "stop to cancel",
    ]) {
      assert.strictEqual(reply.classify(text, 4_000, true), "echo", text);
    }
    for (const text of [
      "Stop",
      "Cancel",
      "I'll check the current build for you instead",
      "Check the current build now",
      "Build the current check",
      "I'll check the current build, wait, for you",
    ]) {
      assert.isNull(reply.classify(text, 4_000, false), text);
    }
  });

  it("lets a shared opening develop into an interruption and keeps short answers", () => {
    const reply = new VoiceEchoGuard(4);
    reply.audio("The build passed. Did you mean Safari? Say yes to go ahead.", 240_000);
    reply.start(0);
    assert.strictEqual(reply.classify("The build", 700, true), "pending");
    assert.isNull(reply.classify("The build failed", 900, true));
    for (const text of ["Yes", "Safari", "Go ahead"]) {
      assert.isNull(reply.classify(text, 3_000, false), text);
    }
  });
});

describe("voiceTranscriptLooksUnfinished", () => {
  it("keeps listening after a filler, a function word or a trailing comma", () => {
    for (const text of [
      "Open, um",
      "Tell me about the",
      "Check the build and",
      "Launch,",
      "Launch.",
      "I was wondering.",
    ])
      assert.isTrue(voiceTranscriptLooksUnfinished(text), text);
  });
  it("lets finished sentences through", () => {
    for (const text of ["Open Safari.", "What's the capital of Australia?", "Pause the music", ""])
      assert.isFalse(voiceTranscriptLooksUnfinished(text), text);
  });
  it("holds where real speech trails off, never on a short command", () => {
    for (const text of [
      "Okay. So",
      "Can you check the, uh",
      "Open the composer thread and",
      "I think the scroll thing is fine, but",
      "Start a new thread in Matter that",
      "What did it say about the",
    ])
      assert.isTrue(voiceTranscriptLooksUnfinished(text), text);
    for (const text of ["Stop.", "Approve that.", "No. Deny it.", "Yeah. Go ahead."])
      assert.isFalse(voiceTranscriptLooksUnfinished(text), text);
  });
});

describe("voiceHeldTurnDeadline", () => {
  it("answers a held turn when its hold ends if nobody spoke again", () => {
    assert.strictEqual(voiceHeldTurnDeadline(10_000, 9_000), 10_000 + VOICE_HOLD_MS);
  });
  it("waits for Flux's words when the VAD heard speech again during the hold", () => {
    const heard = 10_000 + VOICE_HOLD_MS - 30;
    assert.isAbove(voiceHeldTurnDeadline(10_000, heard), heard + 1_000);
  });
  it("ignores speech that starts after the hold already ran out", () => {
    assert.strictEqual(
      voiceHeldTurnDeadline(10_000, 10_000 + VOICE_HOLD_MS + 50),
      10_000 + VOICE_HOLD_MS,
    );
  });
});

describe("routeVoiceCommand", () => {
  it("opens and switches to installed apps", () => {
    assert.deepStrictEqual(routeVoiceCommand("Open Safari.", APPS), {
      kind: "action",
      action: { kind: "open_app", target: "Safari" },
      spoken: "Opening Safari.",
    });
    assert.deepStrictEqual(routeVoiceCommand("Switch to Chrome", APPS)?.kind, "action");
  });
  it("asks back on a weak app match instead of acting", () => {
    const outcome = routeVoiceCommand("Open Musak", APPS);
    assert.strictEqual(outcome?.kind, "ask");
  });
  it("leaves threads, URLs and unknown apps to the model", () => {
    assert.isNull(routeVoiceCommand("Open a new thread", APPS));
    assert.isNull(routeVoiceCommand("Open example.com", APPS));
    assert.isNull(routeVoiceCommand("Open Zzyzx Qwerty Plonk", APPS));
  });
  it("handles media keys and volume", () => {
    assert.deepStrictEqual(routeVoiceCommand("Pause the music", APPS), {
      kind: "action",
      action: { kind: "media", target: "play_pause" },
      spoken: "Done.",
    });
    assert.deepStrictEqual(routeVoiceCommand("Set the volume to 30", APPS), {
      kind: "action",
      action: { kind: "set_volume", level: 30 },
      spoken: "Volume 30.",
    });
    assert.deepStrictEqual(routeVoiceCommand("Turn it louder", APPS, 40)?.kind, "action");
  });
});

describe("delegation guard", () => {
  it("needs words that ask for a thread or agent", () => {
    for (const text of [
      "Start a Codex thread to fix the login test",
      "Have Claude look at the failing build",
      "Spin up a new agent for the docs",
      "Claude, can you fix the README",
      "Open two threads to run security and perf audits",
    ])
      assert.isTrue(hasExplicitDelegationIntent(text), text);
    for (const text of ["Is it going to rain tomorrow?", "Launch, er", "What's Claude working on?"])
      assert.isFalse(hasExplicitDelegationIntent(text), text);
  });

  const candidates = [
    { instanceId: "codex", driverKind: "codex", enabled: true },
    { instanceId: "claudeAgent", driverKind: "claudeAgent", enabled: true },
    { instanceId: "claude-alt", driverKind: "claudeAgent", enabled: true },
  ];

  it("never picks an excluded instance, even when its provider is named", () => {
    assert.deepStrictEqual(
      chooseVoiceDelegationInstance({
        candidates,
        excludedInstanceIds: ["codex"],
        requestedDriver: requestedVoiceDriver("start a codex thread"),
        threadInstanceId: null,
      }),
      { ok: false, reason: "excluded" },
    );
    assert.deepStrictEqual(
      chooseVoiceDelegationInstance({
        candidates,
        excludedInstanceIds: ["claudeAgent"],
        requestedDriver: null,
        threadInstanceId: "claudeAgent",
      }),
      { ok: true, instanceId: "claude-alt" },
    );
  });

  it("voice auto-pick never lands on a Codex instance", () => {
    const pool = [
      { instanceId: "codex-max", driverKind: "codex", enabled: true },
      { instanceId: "claude-alt", driverKind: "claudeAgent", enabled: true },
      { instanceId: "claudeAgent", driverKind: "claudeAgent", enabled: true },
    ];
    const pick = (threadInstanceId: string | null, candidates = pool) =>
      chooseVoiceDelegationInstance({
        candidates,
        excludedInstanceIds: ["codex"],
        requestedDriver: null,
        threadInstanceId,
      });
    assert.deepStrictEqual(pick(null), { ok: true, instanceId: "claude-alt" });
    assert.deepStrictEqual(pick("codex-max"), { ok: true, instanceId: "claude-alt" });
    assert.deepStrictEqual(pick("claudeAgent"), { ok: true, instanceId: "claudeAgent" });
    assert.deepStrictEqual(pick(null, [pool[0]!]), { ok: false, reason: "none" });
    assert.deepStrictEqual(
      chooseVoiceDelegationInstance({
        candidates: pool,
        excludedInstanceIds: ["codex"],
        requestedDriver: requestedVoiceDriver("Start a Codex thread to fix the build"),
        threadInstanceId: null,
      }),
      { ok: true, instanceId: "codex-max" },
    );
  });
});

describe("createVoicePhraseChunker", () => {
  it("sends the first clause early and later text in sentence-sized pieces", () => {
    const phrases: Array<[string, boolean]> = [];
    const chunker = createVoicePhraseChunker((phrase, first) => phrases.push([phrase, first]));
    for (const token of "Canberra, not Sydney. It became the capital in 1913 as a compromise between the two cities.".split(
      /(?<= )/,
    ))
      chunker.push(token);
    chunker.flush();
    assert.deepStrictEqual(phrases[0], ["Canberra, not Sydney.", true]);
    assert.isTrue(phrases.slice(1).every(([, first]) => !first));
    assert.strictEqual(
      phrases.map(([phrase]) => phrase).join(" "),
      "Canberra, not Sydney. It became the capital in 1913 as a compromise between the two cities.",
    );
  });
});

describe("voiceThreadStatus", () => {
  const thread = (title: string, status: "running" | "approval" | "done") => ({
    environmentId: "env",
    threadId: title,
    title,
    projectId: null,
    projectTitle: "Matter",
    status,
    updatedAt: "2026-12-05T00:00:00.000Z",
    latestUserMessage: null,
    latestAssistantMessage: null,
  });
  const context: VoiceWorkspaceContext = {
    activeEnvironmentId: null,
    activeThreadId: null,
    activeRoute: null,
    mainWindowFocused: true,
    composerFocused: false,
    projects: [],
    threads: [
      thread("Fix login test", "running"),
      thread("Ship docs", "approval"),
      thread("Old work", "done"),
    ],
    pendingApprovals: [],
    pendingQuestions: [],
  };

  it("grounds a project question in only the conversation on this host", () => {
    const here = {
      ...thread("Release plan", "running"),
      botName: "Orchid",
      latestUserMessage: "Check the build",
      latestAssistantMessage: "The iOS tests are running.",
    };
    const focused = {
      ...context,
      activeEnvironmentId: "env",
      activeThreadId: here.threadId,
      threads: [...context.threads, { ...here, environmentId: "other", title: "Wrong host" }, here],
    };
    const prompt = voiceWorkspacePrompt(focused);
    for (const part of ["Orchid", "Release plan", "Check the build", "iOS tests", "working"])
      assert.include(prompt, part);
    for (const part of ["Wrong host", "Ship docs", "Old work"]) assert.notInclude(prompt, part);
    assert.include(voiceThreadStatus(focused, null), "Release plan");
    assert.notInclude(voiceThreadStatus(focused, "login"), "Fix login");
    const missing = { ...focused, threads: focused.threads.slice(0, -1) };
    assert.notInclude(voiceWorkspacePrompt(missing), "Wrong host");
    assert.notInclude(voiceThreadStatus(missing, null), "Ship docs");
  });

  it("leads with what needs the user, then what is running", () => {
    assert.strictEqual(
      voiceThreadStatus(context, null),
      "One thread needs you: Ship docs. One is working: Fix login test.",
    );
  });
  it("narrows by the words asked about, and says when nothing matches", () => {
    assert.strictEqual(voiceThreadStatus(context, "login"), "One is working: Fix login test.");
    assert.match(voiceThreadStatus(context, "payments"), /^I don't see a thread about that\. /);
  });
});
