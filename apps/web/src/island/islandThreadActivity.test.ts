import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import { threadKey } from "@t3tools/client-runtime/state/entities";
import {
  BearerConnectionTarget,
  type PreparedConnection,
} from "@t3tools/client-runtime/connection";
import {
  EnvironmentId,
  MessageId,
  PlanId,
  ProjectId,
  ThreadId,
} from "@t3tools/contracts/baseSchemas";
import type { MatterBotRoom } from "@t3tools/contracts/matterBotRooms";
import type { MatterLiveStatusEntry } from "@t3tools/contracts/matterLiveStatus";
import { matterBotMainThreadId, matterBotTopicThreadId } from "@t3tools/contracts/matterNativeBots";
import type {
  OrchestrationV2AppThreadLineage,
  OrchestrationV2TurnItem,
} from "@t3tools/contracts/orchestrationV2";
import * as Atom from "effect/reactivity/Atom";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import { describe, expect, it, vi } from "vite-plus/test";

import { matterBotRoomsApi } from "../components/bots/matter/matterBotRoomsApi";
import { makeStreamingTimelineFixture, makeThreadFixture } from "../test-fixtures";
import {
  createIslandBotHost,
  currentBotCommand,
  islandBotKey,
  islandBotRooms,
  islandBotState,
  islandBotTopic,
} from "./islandBots";
import {
  deriveIslandThreadActivity,
  isIslandMainThread,
  islandShellState,
  lookupIslandLiveStatus,
  orderIslandThreads,
} from "./islandThreadActivity";

const { base, runId, historyRunId } = makeStreamingTimelineFixture();

function projection(items: ReadonlyArray<OrchestrationV2TurnItem>, runs = [{ id: runId }]) {
  return { runs, visibleTurnItems: items.map((item) => ({ item })) };
}

const todoList = (id: string, run: typeof runId): OrchestrationV2TurnItem => ({
  ...base(id, run, 1),
  type: "todo_list",
  planId: PlanId.make("plan"),
  steps: [
    { id: "a", text: "Springs", status: "completed" },
    { id: "b", text: "Carousel", status: "running" },
    { id: "c", text: "Tests", status: "pending" },
  ],
});

describe("isIslandMainThread", () => {
  const parent = ThreadId.make("parent");
  const lineage = (
    overrides: Partial<OrchestrationV2AppThreadLineage>,
  ): OrchestrationV2AppThreadLineage => ({
    parentThreadId: null,
    relationshipToParent: null,
    rootThreadId: parent,
    ...overrides,
  });

  it.each([
    ["a top-level thread", { lineage: lineage({}) }, true],
    [
      "a fork",
      { lineage: lineage({ parentThreadId: parent, relationshipToParent: "fork" }) },
      true,
    ],
    [
      "a subagent",
      { lineage: lineage({ parentThreadId: parent, relationshipToParent: "subagent" }) },
      false,
    ],
    ["a side chat", { lineage: lineage({ parentThreadId: parent, sideChat: true }) }, false],
    [
      "a workflow step",
      { lineage: lineage({ parentThreadId: parent, workflowStep: true }) },
      false,
    ],
    ["a child without a relationship", { lineage: lineage({ parentThreadId: parent }) }, false],
    [
      "a delegated task",
      {
        lineage: lineage({}),
        delegatedFrom: { environmentId: EnvironmentId.make("env"), threadId: parent },
      },
      false,
    ],
    ["an archived thread", { lineage: lineage({}), archivedAt: "2026-01-01T00:00:00Z" }, false],
  ] as const)("%s → %s", (_name, thread, expected) => {
    expect(isIslandMainThread({ archivedAt: null, ...thread })).toBe(expected);
  });
});

describe("islandShellState", () => {
  it.each([
    ["approval", undefined, "needs-you"],
    ["request", undefined, "needs-you"],
    ["preparing", "preparing", "running"],
    ["waiting", "running", "running"],
    ["ready", "completed", "done"],
    ["ready", "failed", "failed"],
    ["limited", "failed", "limited"],
    ["ready", "interrupted", "idle"],
  ] as const)("%s with a %s run → %s", (sidebarStatus, runStatus, expected) => {
    expect(islandShellState(sidebarStatus, runStatus)).toBe(expected);
  });
});

describe("orderIslandThreads", () => {
  it("puts needs-you first, then running, then finished, newest first and capped", () => {
    const ordered = orderIslandThreads(
      [
        { id: "done-old", status: "done", sortAt: 5 },
        { id: "run-old", status: "running", sortAt: 1 },
        { id: "ask", status: "needs-you", sortAt: 0 },
        { id: "failed-new", status: "failed", sortAt: 9 },
        { id: "run-new", status: "running", sortAt: 3 },
      ] as const,
      4,
    );
    expect(ordered.map((entry) => entry.id)).toEqual(["ask", "run-new", "run-old", "failed-new"]);
  });
});

describe("deriveIslandThreadActivity", () => {
  const idle = { awaitingUser: false, preparingWorktree: false };

  it("reads the running tool's phase and label, and the newest plan from any run", () => {
    expect(
      deriveIslandThreadActivity(
        projection([
          todoList("plan", historyRunId),
          { ...base("edit", runId, 2), type: "file_change", fileName: "/repo/done.ts" },
          {
            ...base("cmd", runId, 3),
            type: "command_execution",
            status: "running",
            input: "vp test run",
          },
        ]),
        idle,
      ),
    ).toEqual({
      phase: "running",
      detail: "Running tests",
      plan: { completed: 1, total: 3, currentStep: "Carousel" },
    });
  });

  it("falls back to the plan step while thinking or writing", () => {
    expect(
      deriveIslandThreadActivity(
        projection([
          todoList("plan", runId),
          {
            ...base("reply", runId, 2),
            type: "assistant_message",
            messageId: MessageId.make("reply"),
            text: "Almost",
            streaming: true,
            status: "running",
          },
        ]),
        idle,
      ),
    ).toMatchObject({ phase: "writing", detail: "Carousel" });
    expect(
      deriveIslandThreadActivity(
        projection([{ ...base("think", runId, 2), type: "reasoning", text: "", streaming: true }]),
        idle,
      ),
    ).toEqual({ phase: "thinking", detail: null, plan: null });
  });

  it("ignores work still marked running in an older run", () => {
    expect(
      deriveIslandThreadActivity(
        projection([
          {
            ...base("stale", historyRunId, 1),
            type: "command_execution",
            status: "running",
            input: "stale",
          },
        ]),
        idle,
      ).phase,
    ).toBe("thinking");
  });

  it("puts waiting on the user and worktree setup ahead of the work", () => {
    const running = projection([
      { ...base("cmd", runId, 1), type: "command_execution", status: "running", input: "ls" },
    ]);
    expect(
      deriveIslandThreadActivity(running, { awaitingUser: true, preparingWorktree: false }).phase,
    ).toBe("input");
    expect(
      deriveIslandThreadActivity(null, { awaitingUser: false, preparingWorktree: true }).phase,
    ).toBe("setup");
  });

  it("reads Tier 2 narrated phrases via canonical scopedThreadKey (not NUL-delimited threadKey)", () => {
    const ref = {
      environmentId: EnvironmentId.make("env:remote"),
      threadId: ThreadId.make("thread:42"),
    };
    const entry: MatterLiveStatusEntry = {
      threadId: ref.threadId,
      runId,
      phrase: "Auditing SDK reconnect path",
      updatedAt: "2026-12-18T12:00:00.000Z",
    };
    const entries = new Map<string, MatterLiveStatusEntry>([[scopedThreadKey(ref), entry]]);
    expect(scopedThreadKey(ref)).not.toBe(threadKey(ref));
    const narratedStatus = lookupIslandLiveStatus(entries, ref);
    expect(narratedStatus).toEqual(entry);

    const genericRun = projection([
      {
        ...base("cmd", runId, 1),
        type: "command_execution",
        status: "running",
        input: "node -e '1+1'",
      },
    ]);
    expect(
      deriveIslandThreadActivity(genericRun, {
        ...idle,
        narratedStatus,
      }).detail,
    ).toBe("Auditing SDK reconnect path");
  });
});

describe("Island bot commands", () => {
  const environmentId = EnvironmentId.make("remote");
  const botId = "c49645f7-7e59-44e8-83c5-c15f065cd6a2";
  const id = matterBotMainThreadId(botId);
  const projectId = ProjectId.make("original");
  const bot = {
    providerId: "matter",
    accountScopeId: environmentId,
    remoteBotId: botId,
    defaultConversationId: id,
  };
  const fresh = {
    id: bot.remoteBotId,
    projectId,
    enabled: true,
    archivedAt: null,
    mainThreadId: id,
    activity: "idle" as const,
  };
  const shell = {
    environmentId,
    id,
    projectId,
    archivedAt: null,
    hasPendingApprovals: false,
    hasPendingUserInput: false,
    hasActionableProposedPlan: false,
    runtime: null,
  };
  const key = islandBotKey(environmentId, bot);
  const requestId = "island-1";

  it("links only a live direct topic in the same host, family and project, never as Main", () => {
    const main = makeThreadFixture({ environmentId, projectId, id });
    const topic = matterBotTopicThreadId("19cb4c20-876a-4bbd-a64f-3c5a679ca9e1");
    const thread = makeThreadFixture({
      environmentId,
      projectId,
      id: topic,
      title: "Review",
      lineage: main.lineage,
    });
    const link = islandBotTopic(bot, main, { ...thread, hasPendingApprovals: true });
    expect(link).toMatchObject({
      state: "needs-you",
      link: { to: "/bots/matter/$botId", params: { botId }, search: { environmentId, topic } },
    });
    expect(islandBotTopic(bot, main, { ...thread, remoteWorking: true })?.state).toBe("working");
    expect(islandBotTopic(bot, main, makeThreadFixture({ environmentId, projectId }))).toBeNull();
    expect(
      islandBotTopic(bot, main, makeThreadFixture({ environmentId, projectId, id: topic })),
    ).toBeNull();
    expect(
      islandBotTopic(bot, main, { ...thread, environmentId: EnvironmentId.make("local") }),
    ).toBeNull();
    expect(islandBotTopic(bot, main, { ...thread, projectId: ProjectId.make("moved") })).toBeNull();
    expect(islandBotTopic(bot, main, { ...thread, settledOverride: "settled" })).toBeNull();
    expect(islandBotTopic({ ...bot, accountScopeId: "local" }, main, thread)).toBeNull();
    const reply = { type: "reply-bot" as const, key: link!.key, requestId, text: "Follow up" };
    expect(currentBotCommand(reply, environmentId, bot, fresh, main)).toBeNull();
    const wrong = { ...bot, defaultConversationId: topic };
    expect(
      currentBotCommand(
        { ...reply, key: islandBotKey(environmentId, wrong) },
        environmentId,
        wrong,
        { ...fresh, mainThreadId: topic },
        thread,
      ),
    ).toBeNull();
  });

  it("drops room metadata on access loss or reconnection and never exposes a message preview", async () => {
    const local = EnvironmentId.make("local");
    const connection: PreparedConnection = {
      environmentId,
      label: "Remote",
      httpBaseUrl: "https://remote.example.test",
      socketUrl: "wss://remote.example.test/ws",
      httpAuthorization: null,
      target: new BearerConnectionTarget({
        environmentId,
        label: "Remote",
        connectionId: environmentId,
      }),
    };
    const room: MatterBotRoom = {
      id: "178739dd-20fd-46b7-8fb2-42bf71643251",
      title: "Planning",
      memberIds: [botId, "73a40762-05f5-4c42-8d2e-8065c34dd19a"],
      state: "paused",
      maxMessages: 10,
      maxRounds: 3,
      used: 2,
      inFlight: 1,
      held: 1,
      lastSeq: 3,
      lastMessageAt: "2026-12-11T00:00:00Z",
      lastMessagePreview: "Private room message",
      createdAt: "2026-12-10T00:00:00Z",
      archivedAt: null,
    };
    const access = Atom.make<PreparedConnection | null>(null);
    const host = createIslandBotHost(environmentId, access);
    const registry = AtomRegistry.make();
    const stale = Promise.withResolvers<MatterBotRoom[]>();
    const loaded = Promise.withResolvers<void>();
    using list = vi
      .spyOn(matterBotRoomsApi, "list")
      .mockReturnValueOnce(stale.promise)
      .mockResolvedValue([room, { ...room, archivedAt: room.createdAt }]);
    try {
      registry.subscribe(
        host,
        (result) => {
          if (result?.rooms.length) loaded.resolve();
        },
        { immediate: true },
      );
      expect(registry.get(host)).toBeNull();
      registry.set(access, { ...connection, environmentId: local });
      expect(registry.get(host)).toBeNull();
      expect(list).not.toHaveBeenCalled();
      registry.set(access, connection);
      expect(registry.get(host)?.rooms).toEqual([]);
      registry.set(access, { ...connection, httpBaseUrl: "https://reconnected.example.test" });
      await loaded.promise;
      stale.resolve([{ ...room, title: "Old" }]);
      await stale.promise;
      const rooms = registry.get(host)?.rooms;
      expect(rooms).toMatchObject([
        {
          title: "Planning",
          state: "working",
          link: {
            to: "/bots/matter/rooms/$roomId",
            params: { roomId: room.id },
            search: { environmentId },
          },
        },
      ]);
      expect(JSON.stringify(rooms)).not.toContain("Private room message");
      expect(rooms?.[0]?.key).not.toBe(islandBotRooms(local, [room])[0]?.key);
      registry.set(access, null);
      expect(registry.get(host)).toBeNull();
      expect(list).toHaveBeenCalledTimes(2);
    } finally {
      registry.dispose();
    }
  });

  it("never retargets Stop when the run or the host changed", () => {
    const stop = { type: "stop-bot" as const, key, runId, requestId };
    const working = { ...fresh, activity: "working" as const };
    const active = { ...shell, runtime: { status: "running" as const, activeRunId: runId } };
    expect(currentBotCommand(stop, environmentId, bot, working, active)).toEqual({
      type: "stop",
      input: { threadId: id, runId },
    });
    expect(
      currentBotCommand({ ...stop, runId: historyRunId }, environmentId, bot, working, active),
    ).toBeNull();
    const other = EnvironmentId.make("primary");
    expect(
      currentBotCommand(stop, other, { ...bot, accountScopeId: other }, working, {
        ...active,
        environmentId: other,
      }),
    ).toBeNull();
    expect(islandBotState({ status: "working" }, active, true, true)).toBe("offline");
  });

  it("withholds a draft if a request appeared, the bot was disabled or the chat changed", () => {
    const reply = { type: "reply-bot" as const, key, requestId, text: "Follow up" };
    expect(currentBotCommand(reply, environmentId, bot, fresh, shell)).toEqual({
      type: "reply",
      text: reply.text,
    });
    expect(
      currentBotCommand(reply, environmentId, bot, fresh, { ...shell, hasPendingApprovals: true }),
    ).toBeNull();
    expect(
      currentBotCommand(reply, environmentId, bot, { ...fresh, activity: "needs-you" }, shell),
    ).toBeNull();
    expect(
      currentBotCommand(reply, environmentId, bot, { ...fresh, enabled: false }, shell),
    ).toBeNull();
    expect(
      currentBotCommand(
        reply,
        environmentId,
        bot,
        { ...fresh, mainThreadId: ThreadId.make("new") },
        shell,
      ),
    ).toBeNull();
    expect(
      currentBotCommand(reply, environmentId, bot, fresh, {
        ...shell,
        projectId: ProjectId.make("moved"),
      }),
    ).toBeNull();
    expect(currentBotCommand(reply, environmentId, bot, fresh, null)).toBeNull();
  });
});
