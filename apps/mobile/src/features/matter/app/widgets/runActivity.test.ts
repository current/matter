import type { MatterThreadItem } from "@t3tools/client-runtime/matter/timeline-feed";
import { EnvironmentId, RunId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { matterRoomThreadId } from "@t3tools/contracts/matterBotRooms";
import { matterBotMainThreadId, matterBotTopicThreadId } from "@t3tools/contracts/matterNativeBots";
import type { OrchestrationV2ProjectedTurnItem } from "@t3tools/contracts/orchestrationV2";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import type { ChatPreviewShell, LatestReply } from "../drawer/chatPreview";
import {
  BOT_RUN_ACTIVITY_ID,
  createRunActivityFeed,
  eligibleBotRunChatKey,
  finishedRunActivity,
  focusedChatKeyFromState,
  liveActivityPreferenceState,
  nextRunActivity,
  pickRunActivityChat,
  RUN_ACTIVITY_FINISHED_MS,
  runActivityContent,
  runPlanStep,
  type RunActivityContent,
} from "./runActivity";

const NOW_MS = Date.parse("2026-06-10T12:00:00.000Z");
const hoursAgo = (hours: number) => new Date(NOW_MS - hours * 3_600_000).toISOString();

function chat(key: string, overrides: Partial<MatterThreadItem> = {}): MatterThreadItem {
  return {
    key: `env:${key}`,
    ref: { environmentId: EnvironmentId.make("env"), threadId: ThreadId.make(key) },
    title: key,
    projectKey: null,
    projectName: null,
    attention: "idle",
    needsKind: null,
    failed: false,
    unread: false,
    pinned: false,
    settled: false,
    snoozed: false,
    activityAt: hoursAgo(1),
    runningSince: null,
    waitsOnBackground: false,
    providerName: "Codex",
    driver: null,
    pullRequest: null,
    parentKey: null,
    createdAt: hoursAgo(48),
    branch: null,
    worktreePath: null,
    ...overrides,
  };
}

const BOT_ID = "11111111-1111-4111-8111-111111111111";
const ROOM_ID = "22222222-2222-4222-8222-222222222222";

const picked = (
  items: ReadonlyArray<MatterThreadItem>,
  options?: Parameters<typeof pickRunActivityChat>[2],
) => pickRunActivityChat(items, NOW_MS, options)?.item.title ?? null;

describe("pickRunActivityChat", () => {
  it("takes the chat that needs you before any running one", () => {
    expect(
      picked([
        chat("run", { attention: "running", runningSince: hoursAgo(0.1) }),
        chat("ask", { attention: "needs", needsKind: "input", activityAt: hoursAgo(3) }),
      ]),
    ).toBe("ask");
  });

  it("counts a subagent's request as its chat's", () => {
    expect(
      picked([
        chat("parent", { attention: "running", runningSince: hoursAgo(1) }),
        chat("child", { parentKey: "env:parent", attention: "needs", needsKind: "approval" }),
      ]),
    ).toBe("parent");
    expect(
      pickRunActivityChat(
        [
          chat("parent", { attention: "running", runningSince: hoursAgo(1) }),
          chat("child", { parentKey: "env:parent", attention: "needs", needsKind: "approval" }),
        ],
        NOW_MS,
      )?.state.tone,
    ).toBe("needs");
  });

  it("else takes the running chat that started last, and nothing once all are idle", () => {
    expect(
      picked([
        chat("first", { attention: "running", runningSince: hoursAgo(2) }),
        chat("last", { attention: "running", runningSince: hoursAgo(1) }),
        chat("failed", { failed: true, unread: true }),
      ]),
    ).toBe("last");
    expect(picked([chat("failed", { failed: true, unread: true }), chat("idle")])).toBeNull();
  });

  it("picks a bot run only for the eligible direct bot chat while working", () => {
    const botMain = chat(matterBotMainThreadId(BOT_ID), {
      title: "Secret Finance Bot",
      botId: BOT_ID,
      attention: "running",
      runningSince: hoursAgo(0.2),
    });
    const botTopic = chat(matterBotTopicThreadId("topic-1"), {
      title: "Private Tax Topic",
      botId: BOT_ID,
      attention: "running",
      waitsOnBackground: true,
      runningSince: hoursAgo(0.1),
    });
    const roomDelivery = chat(matterRoomThreadId(ROOM_ID, BOT_ID), {
      title: "Executive Room",
      botId: BOT_ID,
      attention: "running",
      runningSince: hoursAgo(0.05),
    });

    // Unselected bot runs never appear.
    expect(picked([botMain, botTopic, roomDelivery])).toBeNull();
    expect(picked([botMain], { eligibleBotChatKey: "env:other" })).toBeNull();

    // Foreground-selected Main or topic bot chats are eligible while working.
    expect(
      pickRunActivityChat([botMain], NOW_MS, { eligibleBotChatKey: botMain.key }),
    ).toMatchObject({ item: { key: botMain.key }, bot: true, state: { tone: "running" } });
    expect(
      pickRunActivityChat([botTopic], NOW_MS, { eligibleBotChatKey: botTopic.key }),
    ).toMatchObject({ item: { key: botTopic.key }, bot: true, state: { tone: "background" } });

    // Room deliveries and bot needs-you states are never eligible.
    expect(picked([roomDelivery], { eligibleBotChatKey: roomDelivery.key })).toBeNull();
    const botNeeds = { ...botMain, attention: "needs" as const, needsKind: "approval" as const };
    expect(picked([botNeeds], { eligibleBotChatKey: botNeeds.key })).toBeNull();

    // A normal chat needing you still beats a running foreground bot chat.
    const normalNeeds = chat("normal-ask", {
      attention: "needs",
      needsKind: "approval",
      activityAt: hoursAgo(3),
    });
    expect(picked([botMain, normalNeeds], { eligibleBotChatKey: botMain.key })).toBe("normal-ask");
  });
});

const todo = (statuses: ReadonlyArray<"pending" | "running" | "completed">) =>
  ({
    item: {
      type: "todo_list",
      steps: statuses.map((status, index) => ({ id: `s${index}`, text: `Step ${index}`, status })),
    },
  }) as unknown as OrchestrationV2ProjectedTurnItem;

describe("runPlanStep", () => {
  it("reads the newest plan's running step, else its next one", () => {
    expect(runPlanStep([todo(["completed", "running", "pending"])])).toEqual({
      index: 2,
      count: 3,
    });
    expect(runPlanStep([todo(["completed", "pending"])])).toEqual({ index: 2, count: 2 });
    expect(runPlanStep([todo(["completed", "completed"])])).toEqual({ index: 2, count: 2 });
    expect(
      runPlanStep([todo(["completed", "pending"]), todo(["running", "pending", "pending"])]),
    ).toEqual({ index: 1, count: 3 });
    expect(runPlanStep([])).toBeNull();
  });
});

describe("run activity content", () => {
  const running = pickRunActivityChat(
    [chat("run", { attention: "running", runningSince: hoursAgo(1) })],
    NOW_MS,
  )!;
  const content = (overrides: Partial<Parameters<typeof runActivityContent>[0]> = {}) =>
    runActivityContent({
      chat: running,
      preview: "Codex is responding…",
      phaseLabel: null,
      step: null,
      project: undefined,
      startedAt: null,
      url: "t3code://threads/env/run",
      ...overrides,
    });

  it("says the phase while it answers, line two otherwise", () => {
    expect(content({ phaseLabel: "Running command" }).status).toBe("Running command");
    expect(content().status).toBe("Codex is responding…");
    expect(content()).toMatchObject({
      id: "env:run",
      phase: "running",
      startedAt: Date.parse(hoursAgo(1)),
      tile: { symbol: "bubble.left.fill", tint: "systemGray" },
      text: { stepOf: "Step {index} of {count}" },
    });
  });

  it("marks the run done or failed once it ends, and keeps that until it is ended", () => {
    const live = content();
    const finish = (previous: RunActivityContent) => finishedRunActivity(previous, "failed", null);
    const finished = nextRunActivity(live, null, finish);
    expect(finished).toMatchObject({ id: "env:run", phase: "failed", status: "Failed" });
    expect(nextRunActivity(finished, null, finish)).toBe(finished);
    expect(nextRunActivity(finished, live, finish)).toBe(live);
    expect(nextRunActivity(null, null, finish)).toBeNull();
    expect(nextRunActivity(live, null, () => null)).toBeNull();
  });

  it("redacts bot runs to generic working status with no identity, content, or deep link", () => {
    const botItem = chat(matterBotMainThreadId(BOT_ID), {
      title: "Aria Private Assistant",
      botId: BOT_ID,
      projectKey: "env:secret-project",
      projectName: "Personal Finances",
      providerName: "Claude",
      attention: "running",
      runningSince: hoursAgo(0.5),
    });
    const chosen = pickRunActivityChat([botItem], NOW_MS, { eligibleBotChatKey: botItem.key })!;
    const botContent = runActivityContent({
      chat: chosen,
      activityId: `${BOT_RUN_ACTIVITY_ID}:1`,
      preview: "Reading bank statements…",
      phaseLabel: "Browsing",
      step: { index: 2, count: 4 },
      project: {
        title: "Personal Finances",
        projectIcon: { kind: "lucide", name: "lock", color: "red" },
      },
      startedAt: null,
      url: `t3code://threads/env/${matterBotMainThreadId(BOT_ID)}`,
    });
    expect(botContent).toEqual({
      id: `${BOT_RUN_ACTIVITY_ID}:1`,
      title: "Matter",
      project: null,
      provider: "",
      tile: { symbol: "bubble.left.fill", tint: "systemGray" },
      phase: "running",
      status: "Working",
      step: null,
      startedAt: Date.parse(hoursAgo(0.5)),
      url: "",
      text: {
        needsYou: "Needs you",
        done: "Done",
        failed: "Failed",
        stepOf: "Step {index} of {count}",
      },
    });
    const serialized = JSON.stringify(botContent);
    expect(serialized).not.toContain(BOT_ID);
    expect(serialized).not.toContain("Aria");
    expect(serialized).not.toContain("Personal Finances");
    expect(serialized).not.toContain("Claude");
    expect(serialized).not.toContain("bank statements");
    expect(serialized).not.toContain("Browsing");
  });
});

describe("bot foreground eligibility and opt-out helpers", () => {
  it("extracts only the focused Chat or HomeTab selected chat from navigation state", () => {
    expect(
      focusedChatKeyFromState({
        index: 1,
        routes: [
          { name: "Main" },
          { name: "Chat", params: { environmentId: "env", threadId: "matter-bot-1" } },
        ],
      }),
    ).toBe("env:matter-bot-1");
    expect(
      focusedChatKeyFromState({
        index: 0,
        routes: [
          {
            name: "Main",
            state: {
              index: 0,
              routes: [
                {
                  name: "HomeTab",
                  params: { selected: { environmentId: "env", threadId: "matter-topic-1" } },
                },
                { name: "SettingsTab" },
              ],
            },
          },
        ],
      }),
    ).toBe("env:matter-topic-1");
    expect(
      focusedChatKeyFromState({
        index: 0,
        routes: [
          {
            name: "Main",
            state: {
              index: 1,
              routes: [
                {
                  name: "HomeTab",
                  params: { selected: { environmentId: "env", threadId: "matter-bot-1" } },
                },
                { name: "SettingsTab" },
              ],
            },
          },
        ],
      }),
    ).toBeNull();
    expect(
      focusedChatKeyFromState({
        index: 1,
        routes: [
          { name: "Main" },
          { name: "BotRoom", params: { environmentId: "env", roomId: ROOM_ID } },
        ],
      }),
    ).toBeNull();
  });

  it("allows new bot runs only while active in foreground and keeps an active one across background", () => {
    expect(
      eligibleBotRunChatKey({
        selectedChatKey: "env:matter-bot-1",
        appActive: true,
        activeBotChatKey: null,
      }),
    ).toBe("env:matter-bot-1");
    expect(
      eligibleBotRunChatKey({
        selectedChatKey: "env:matter-bot-1",
        appActive: false,
        activeBotChatKey: null,
      }),
    ).toBeNull();
    expect(
      eligibleBotRunChatKey({
        selectedChatKey: "env:matter-bot-1",
        appActive: false,
        activeBotChatKey: "env:matter-bot-1",
      }),
    ).toBe("env:matter-bot-1");
    expect(
      eligibleBotRunChatKey({
        selectedChatKey: null,
        appActive: true,
        activeBotChatKey: "env:matter-bot-1",
      }),
    ).toBeNull();
  });

  it("respects loading, disabled, and enabled Live Activity preference states", () => {
    expect(liveActivityPreferenceState(AsyncResult.initial(true))).toBe("loading");
    expect(liveActivityPreferenceState(AsyncResult.success({ liveActivitiesEnabled: false }))).toBe(
      "disabled",
    );
    expect(liveActivityPreferenceState(AsyncResult.success({ liveActivitiesEnabled: true }))).toBe(
      "enabled",
    );
    expect(liveActivityPreferenceState(AsyncResult.success({}))).toBe("enabled");
  });
});

function makeFeedHarness() {
  vi.useFakeTimers();
  vi.setSystemTime(NOW_MS);
  let preference: AsyncResult.AsyncResult<{ readonly liveActivitiesEnabled?: boolean }, unknown> =
    AsyncResult.success({});
  let items: ReadonlyArray<MatterThreadItem> = [];
  let shells = new Map<string, ChatPreviewShell>();
  let latestReplies = new Map<string, LatestReply>();
  let quietSince = new Map<string, string>();
  let selectedChatKey: string | null = null;
  let initialAppActive = true;
  const watchedKeys: Array<string | null> = [];
  const presented: RunActivityContent[] = [];
  let ends = 0;

  const start = () =>
    createRunActivityFeed({
      readPreference: () => preference,
      readState: () => ({
        hasThreads: items.length > 0,
        items,
        shells,
        projects: new Map(),
        latestReplies,
        quietSince,
        nowMs: NOW_MS,
      }),
      readSelectedChatKey: () => selectedChatKey,
      readInitialAppActive: () => initialAppActive,
      watchEntries: (_ref: ScopedThreadRef | null, key: string | null) => {
        watchedKeys.push(key);
      },
      readEntries: () => [],
      phaseLabel: () => "Reading",
      chatUrl: (ref) => `t3code://threads/${ref.environmentId}/${ref.threadId}`,
      present: (content) => {
        presented.push(content);
      },
      end: () => {
        ends += 1;
      },
    });

  return {
    start,
    setPreference(
      next: AsyncResult.AsyncResult<{ readonly liveActivitiesEnabled?: boolean }, unknown>,
    ) {
      preference = next;
    },
    setItems(next: ReadonlyArray<MatterThreadItem>) {
      items = next;
    },
    setShells(next: Map<string, ChatPreviewShell>) {
      shells = next;
    },
    setReplies(next: Map<string, LatestReply>) {
      latestReplies = next;
    },
    setQuiet(next: Map<string, string>) {
      quietSince = next;
    },
    setSelected(key: string | null) {
      selectedChatKey = key;
    },
    setInitialAppActive(active: boolean) {
      initialAppActive = active;
    },
    get watchedKeys() {
      return watchedKeys;
    },
    get presented() {
      return presented;
    },
    get ends() {
      return ends;
    },
  };
}

function previewShell(status: "running" | "failed", error: string | null = null): ChatPreviewShell {
  return {
    runtime: {
      activeRunId: status === "running" ? RunId.make("run-1") : null,
      providerInstanceId: ProviderInstanceId.make("claude"),
      providerName: "Claude",
      status,
      activityStartedAt: status === "running" ? hoursAgo(0.1) : null,
      lastError: error,
      lastErrorClass: null,
      updatedAt: hoursAgo(0),
    },
    latestRun: {
      runId: RunId.make("run-1"),
      status: status === "running" ? "running" : "failed",
      requestedAt: hoursAgo(0.1),
      startedAt: hoursAgo(0.1),
      completedAt: status === "running" ? null : hoursAgo(0),
      assistantMessageId: null,
      turnEnded: status !== "running",
    },
    hasActionableProposedPlan: false,
    pendingBackgroundTasks: [],
  };
}

describe("createRunActivityFeed lifecycle", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("presents generic working status for a foreground-selected bot, keeps it across background, and redacts completion", () => {
    const h = makeFeedHarness();
    const botId = matterBotMainThreadId(BOT_ID);
    const botItem = chat(botId, {
      title: "Private Bot Aria",
      botId: BOT_ID,
      providerName: "Claude",
      attention: "running",
      runningSince: hoursAgo(0.1),
    });
    h.setSelected(botItem.key);
    h.setItems([botItem]);
    h.setShells(new Map([[botItem.key, previewShell("running")]]));

    const feed = h.start();
    try {
      feed.request();
      vi.advanceTimersByTime(10);
      expect(h.presented).toHaveLength(1);
      const live = h.presented[0]!;
      expect(live).toMatchObject({
        title: "Matter",
        project: null,
        provider: "",
        tile: { symbol: "bubble.left.fill", tint: "systemGray" },
        phase: "running",
        status: "Working",
        step: null,
        url: "",
      });
      expect(JSON.stringify(live)).not.toContain(BOT_ID);
      expect(JSON.stringify(live)).not.toContain("Aria");
      // Bot runs never subscribe to turn items.
      expect(h.watchedKeys.every((key) => key === null)).toBe(true);

      // Locking or backgrounding keeps the foreground-started bot run alive.
      feed.onAppStateChange("inactive");
      feed.onAppStateChange("background");
      expect(h.ends).toBe(0);

      // Failing with a sensitive error and reply must only show generic Failed.
      h.setReplies(new Map([[botItem.key, { runId: "run-1", text: "Account balance is $9,999" }]]));
      h.setItems([{ ...botItem, attention: "idle", failed: true, runningSince: null }]);
      h.setShells(new Map([[botItem.key, previewShell("failed", "Token sk-secret-123 rejected")]]));
      feed.request();
      vi.advanceTimersByTime(1_000);
      expect(h.presented).toHaveLength(2);
      const finished = h.presented[1]!;
      expect(finished).toMatchObject({
        id: live.id,
        title: "Matter",
        phase: "failed",
        status: "Failed",
        url: "",
      });
      expect(JSON.stringify(finished)).not.toContain("sk-secret-123");
      expect(JSON.stringify(finished)).not.toContain("9,999");

      vi.advanceTimersByTime(RUN_ACTIVITY_FINISHED_MS);
      expect(h.ends).toBe(1);
    } finally {
      feed.dispose();
    }
  });

  it("says No activity while a run is silent, and its step again once it speaks", () => {
    const h = makeFeedHarness();
    const normal = chat("normal", { attention: "running", runningSince: hoursAgo(0.2) });
    const bot = chat(matterBotMainThreadId(BOT_ID), {
      title: "Private Bot",
      botId: BOT_ID,
      attention: "running",
      runningSince: hoursAgo(0.1),
    });
    const feed = h.start();
    const statusAfter = (quiet: Map<string, string>) => {
      h.setQuiet(quiet);
      feed.request();
      vi.advanceTimersByTime(1_000);
      return h.presented.at(-1)?.status;
    };
    try {
      h.setItems([normal]);
      expect(statusAfter(new Map())).toBe("Working");
      expect(statusAfter(new Map([[normal.key, hoursAgo(0.1)]]))).toBe("No activity");
      expect(statusAfter(new Map())).toBe("Working");

      h.setSelected(bot.key);
      h.setItems([bot]);
      expect(statusAfter(new Map([[bot.key, hoursAgo(0.1)]]))).toBe("No activity");
      expect(JSON.stringify(h.presented.at(-1))).not.toContain("Private Bot");
    } finally {
      feed.dispose();
    }
  });

  it("blocks unselected, room-delivery, and background-started bot runs", () => {
    const h = makeFeedHarness();
    const botTopic = chat(matterBotTopicThreadId("topic-1"), {
      title: "Private Topic",
      botId: BOT_ID,
      attention: "idle",
    });
    const botMain = chat(matterBotMainThreadId(BOT_ID), {
      title: "Private Main",
      botId: BOT_ID,
      attention: "running",
      runningSince: hoursAgo(0.1),
    });
    const room = chat(matterRoomThreadId(ROOM_ID, BOT_ID), {
      title: "Room",
      botId: BOT_ID,
      attention: "running",
      runningSince: hoursAgo(0.05),
    });
    h.setSelected(botTopic.key);
    h.setItems([botTopic]);

    const feed = h.start();
    try {
      feed.request();
      vi.advanceTimersByTime(10);
      expect(h.presented).toHaveLength(0);

      // Going to background before the bot run starts blocks a new bot Live Activity.
      feed.onAppStateChange("background");
      h.setItems([
        { ...botTopic, attention: "running", runningSince: hoursAgo(0.05) },
        botMain,
        room,
      ]);
      feed.request();
      vi.advanceTimersByTime(1_000);
      expect(h.presented).toHaveLength(0);

      // Returning to foreground on the running bot topic makes it eligible.
      feed.onAppStateChange("active");
      vi.advanceTimersByTime(1_000);
      expect(h.presented).toHaveLength(1);
      expect(h.presented[0]).toMatchObject({
        title: "Matter",
        phase: "running",
        status: "Working",
      });
    } finally {
      feed.dispose();
    }
  });

  it("flushes send-then-lock and ends immediately on deselect or bot needs-you", () => {
    const h = makeFeedHarness();
    const botItem = chat(matterBotMainThreadId(BOT_ID), {
      title: "Private Bot",
      botId: BOT_ID,
      attention: "idle",
    });
    h.setSelected(botItem.key);
    h.setItems([botItem]);

    const feed = h.start();
    try {
      feed.request();
      vi.advanceTimersByTime(10);
      const staleEnds = h.ends;

      // Run starts and user locks before the throttle timer fires.
      h.setItems([{ ...botItem, attention: "running", runningSince: hoursAgo(0.01) }]);
      feed.request();
      feed.onAppStateChange("inactive");
      expect(h.presented).toHaveLength(1);

      // Navigating away while still running ends immediately without claiming Done.
      feed.onAppStateChange("active");
      h.setSelected(null);
      feed.request();
      vi.advanceTimersByTime(1_000);
      expect(h.ends).toBe(staleEnds + 1);
      expect(h.presented).toHaveLength(1);

      // Re-selecting starts with a fresh opaque id; entering needs-you ends immediately.
      h.setSelected(botItem.key);
      feed.request();
      vi.advanceTimersByTime(1_000);
      expect(h.presented).toHaveLength(2);
      expect(h.presented[1]!.id).not.toBe(h.presented[0]!.id);

      h.setItems([{ ...botItem, attention: "needs", needsKind: "approval", runningSince: null }]);
      feed.request();
      vi.advanceTimersByTime(1_000);
      expect(h.ends).toBe(staleEnds + 2);
      expect(h.presented).toHaveLength(2);
    } finally {
      feed.dispose();
    }
  });

  it("honors liveActivitiesEnabled opt-out on launch and live toggle without flashing", () => {
    const h = makeFeedHarness();
    const normalItem = chat("normal", { attention: "running", runningSince: hoursAgo(0.2) });
    const botItem = chat(matterBotMainThreadId(BOT_ID), {
      title: "Private Bot",
      botId: BOT_ID,
      attention: "running",
      runningSince: hoursAgo(0.1),
    });
    h.setSelected(botItem.key);
    h.setItems([normalItem, botItem]);
    h.setPreference(AsyncResult.initial(true));

    const feed = h.start();
    try {
      // Loading preferences: must not flash any Live Activity.
      feed.request();
      vi.advanceTimersByTime(1_000);
      expect(h.presented).toHaveLength(0);
      expect(h.ends).toBe(0);

      // Opted out: clears stale once and never presents.
      h.setPreference(AsyncResult.success({ liveActivitiesEnabled: false }));
      feed.onPreferenceChange();
      vi.advanceTimersByTime(1_000);
      expect(h.presented).toHaveLength(0);
      expect(h.ends).toBe(1);

      // Opting back in starts; toggling off ends immediately without waiting on throttle.
      h.setPreference(AsyncResult.success({ liveActivitiesEnabled: true }));
      feed.onPreferenceChange();
      vi.advanceTimersByTime(1_000);
      expect(h.presented).toHaveLength(1);

      h.setPreference(AsyncResult.success({ liveActivitiesEnabled: false }));
      feed.onPreferenceChange();
      expect(h.ends).toBe(2);
    } finally {
      feed.dispose();
    }
  });
});
