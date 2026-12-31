import { appAtomRegistry } from "../rpc/atomRegistry";
import { makeThreadFixture } from "../test-fixtures";
import { liveVoiceTargets } from "./globalVoiceTargets";
import { voiceAccelerator, voiceShortcutLabel } from "./globalVoiceShortcut";
import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { MATTER_GLOBAL_VOICE_FIXTURES as fixture } from "@t3tools/contracts/matterGlobalVoice";
import { matterBotMainThreadId } from "@t3tools/contracts/matterNativeBots";
import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";
import { DEFAULT_ISLAND_SETTINGS } from "../../../../matter/island/types";
import { globalVoiceBroker, routeGlobalVoice } from "./globalVoiceBroker";
import { readGlobalSettings } from "./islandSettingsStore";
import { electVoiceModeHost } from "./voiceModeHost";
import {
  getVoiceAssistantState,
  setGlobalVoiceSession,
  openThreadVoiceMode,
  setVoiceAssistantScopedThread,
  resetVoiceAssistantStoreForTests,
} from "./voiceAssistantStore";
import type { VoiceHost } from "./globalVoiceTargets";

const host: VoiceHost = {
  id: EnvironmentId.make("mac"),
  hostLabel: "Mac",
  machine: "Mac",
  projects: [],
  config: { baseUrl: "https://mac.example", headers: {} },
  current: () => true,
};
const request = {
  ...fixture.request,
  actionId: "f6a34c3f-aeb1-49d4-b8b5-2074d745fadb",
};
const target = {
  kind: "primary_bot",
  expectedBotId: "robot",
  botName: "Bot",
  environmentId: "mac",
  hostLabel: "Mac",
} as const;

beforeEach(() => {
  vi.setSystemTime(request.deadlineMs - 5000);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
  resetVoiceAssistantStoreForTests();
});

it("keeps global sessions out of composers, routed scope and open-session overlays", () => {
  const broker = globalVoiceBroker(vi.fn(), setGlobalVoiceSession, vi.fn());
  broker.handle({ ...fixture.start, type: "starting" });
  const scope = { threadId: "unrelated", environmentId: "other", title: "Unrelated" };
  openThreadVoiceMode(scope);
  setVoiceAssistantScopedThread(scope);
  broker.handle({ type: "global-ended", sessionId: "old" });
  const state = getVoiceAssistantState();
  expect(state).toMatchObject({
    origin: "global",
    sessionOpen: false,
    scopedThread: null,
    originThread: null,
  });
  expect(
    electVoiceModeHost([{ id: Symbol(), threadKey: "other:unrelated" }], null, state.origin),
  ).toBeNull();
  broker.end();
  expect(getVoiceAssistantState().origin).toBeNull();
});
it("migrates a conflicting Option hold to Off and preserves a pinned bot", () => {
  const island = { ...DEFAULT_ISLAND_SETTINGS, enabled: true, shortcut: "option" as const };
  expect(readGlobalSettings(null, island).shortcut).toBe("off");
  expect(readGlobalSettings({ ...fixture.settings, target }, island)).toMatchObject({
    shortcut: "off",
    target,
  });
});
it("skips unprepared hosts and distrusts a replaced connection", async () => {
  let current = true;
  const fetch = vi.fn(async () => {
    current = false;
    return Response.json({
      ...fixture.result,
      candidates: [fixture.request.destination],
      deadlineMs: request.deadlineMs,
      actionId: request.actionId,
    });
  });
  vi.stubGlobal("fetch", fetch);
  const { sessionId, actionId, deadlineMs, turnId, operation, type } = request;
  const result = await routeGlobalVoice(
    {
      type,
      sessionId,
      actionId,
      deadlineMs,
      turnId,
      operation,
      target: { kind: "general" },
      phase: "resolve",
      query: "Matter lead",
    },
    new AbortController().signal,
    [
      {
        ...host,
        id: EnvironmentId.make("other"),
        current: () => false,
        config: { baseUrl: "https://other.example", headers: {} },
      },
      { ...host, current: () => current },
    ],
  );
  expect(fetch).toHaveBeenCalledExactlyOnceWith(
    "https://mac.example/api/mattr/voice-assistant/thread-action",
    expect.objectContaining({ method: "POST" }),
  );
  expect(result.outcome).toBe("unavailable");
});
it("pins a primary turn to Main and detaches without cancelling the accepted message", async () => {
  const threadId = matterBotMainThreadId("robot");
  const session = new AbortController();
  const fetch = vi
    .fn()
    .mockResolvedValueOnce(
      Response.json({ bots: [{ id: "robot", primary: true, name: "Bot", enabled: true }] }),
    )
    .mockImplementationOnce(async () => {
      session.abort();
      return Response.json({ threadId, messageId: "own", delivery: "started" });
    });
  vi.stubGlobal("fetch", fetch);
  const result = await routeGlobalVoice(
    { ...request, operation: "primary_bot_turn", target },
    session.signal,
    [host],
  );
  expect(JSON.parse(fetch.mock.calls[1]![1].body)).toMatchObject({
    source: "voice",
    expectedBotId: "robot",
    expectedThreadId: threadId,
    clientNonce: request.actionId,
  });
  expect(result.receipt).toMatchObject({ threadId, messageId: "own", delivery: "waiting" });
  expect(fetch).toHaveBeenCalledTimes(2);
});
it("returns a durable queued receipt without waiting through the broker deadline", async () => {
  const threadId = matterBotMainThreadId("robot");
  const fetch = vi
    .fn()
    .mockResolvedValueOnce(
      Response.json({ bots: [{ id: "robot", primary: true, name: "Bot", enabled: true }] }),
    )
    .mockResolvedValueOnce(Response.json({ threadId, messageId: "queued-id", delivery: "queued" }));
  vi.stubGlobal("fetch", fetch);
  const result = await routeGlobalVoice(
    { ...request, operation: "primary_bot_turn", target },
    new AbortController().signal,
    [host],
  );
  expect(result.receipt).toMatchObject({ delivery: "queued", messageId: "queued-id" });
});

it("never sends to a replacement primary", async () => {
  const fetch = vi.fn(async () =>
    Response.json({ bots: [{ id: "new", primary: true, name: "New", enabled: true }] }),
  );
  vi.stubGlobal("fetch", fetch);
  const result = await routeGlobalVoice(
    { ...request, operation: "primary_bot_turn", target },
    new AbortController().signal,
    [host],
  );
  expect(result.outcome).toBe("unavailable");
  expect(fetch).toHaveBeenCalledTimes(1);
});

it("includes ordinary forks but excludes bots and their forks", () => {
  const main = makeThreadFixture({ environmentId: host.id });
  const bot = matterBotMainThreadId("paused");
  const fork = {
    ...main,
    lineage: { ...main.lineage, parentThreadId: main.id, relationshipToParent: "fork" },
  };
  const shells = [
    fork,
    { ...main, id: bot },
    { ...fork, id: "topic", lineage: { ...fork.lineage, rootThreadId: bot } },
  ];
  using _read = vi.spyOn(appAtomRegistry, "get").mockReturnValueOnce(shells);
  const fresh = shells.map((t) => ({
    environmentId: host.id,
    threadId: t.id,
    projectId: t.projectId,
    displayName: t.title || "Untitled",
  }));
  expect(liveVoiceTargets(host.id, fresh).map((d) => d.threadId)).toEqual([main.id]);
});

it.each([
  [409, "request_waiting", "A request needs your attention in chat."],
  [409, "request_unknown", "I couldn't check requests on a linked machine."],
  [429, "limit", "The bot has reached its limit. Try again later."],
] as const)("preserves %s %s bot refusals", async (status, error, summary) => {
  vi.stubGlobal(
    "fetch",
    vi
      .fn()
      .mockResolvedValueOnce(
        Response.json({ bots: [{ id: "robot", primary: true, name: "Bot", enabled: true }] }),
      )
      .mockResolvedValueOnce(Response.json({ error }, { status })),
  );
  expect(
    await routeGlobalVoice(
      { ...request, operation: "primary_bot_turn", target },
      new AbortController().signal,
      [host],
    ),
  ).toMatchObject({ outcome: "failed", summary });
});

it("records Electron keys and renders Mac glyphs", () => {
  const record = (code: string) =>
    voiceAccelerator({ code, metaKey: true, shiftKey: true, ctrlKey: false, altKey: false });
  for (const [code, key] of Object.entries({
    Slash: "/",
    Backquote: "`",
    Minus: "-",
    Equal: "=",
    BracketLeft: "[",
    Period: ".",
    Comma: ",",
    Semicolon: ";",
    ArrowUp: "Up",
    KeyV: "V",
  }))
    expect(record(code)).toBe("Command+Shift+" + key);
  expect(record("Unidentified")).toBeNull();
  expect(voiceShortcutLabel(record("KeyV")!)).toBe("⌘⇧V");
});

it("probes again when the helper starts after the initial ten seconds", async () => {
  vi.useFakeTimers();
  try {
    const { probeNativeVoiceRuntime } = await import("./voiceNativeRuntime");
    const command = vi.fn().mockRejectedValue(new Error("not ready"));
    const bridge = { command, onEvent: vi.fn() };
    vi.stubGlobal("desktopBridge", { voiceRuntime: bridge });
    const first = probeNativeVoiceRuntime();
    await vi.advanceTimersByTimeAsync(10000);
    expect(await first).toBeNull();
    command.mockResolvedValue({ available: true });
    expect(await probeNativeVoiceRuntime()).toBe(bridge);
  } finally {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  }
});
