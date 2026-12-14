import { ThreadId } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  deriveMatterCloudRuns,
  groupMatterCloudRuns,
  type MatterCloudRunChat,
  type MatterCloudRunChatLookup,
  matterCloudRunNeedsUser,
  matterCloudRunNudgeKey,
  matterCloudRunsForThread,
  matterCloudRunWaitsOn,
  matterCloudRunWork,
  shouldWatchMatterCloudRuns,
  type MatterCloudRunSession,
  withCloudRunsNeedingUser,
} from "./cloudRuns.ts";

const CHAT = ThreadId.make("chat");
const OTHER = ThreadId.make("other");

function session(
  id: string,
  overrides: Partial<MatterCloudRunSession> & {
    readonly source?: ThreadId | null;
    readonly teleported?: ThreadId | null;
    readonly lastMessageAt?: string | null;
  } = {},
): MatterCloudRunSession {
  const { source = CHAT, teleported = null, lastMessageAt = null, ...rest } = overrides;
  return {
    id,
    title: `Run ${id}`,
    state: "running",
    instanceId: "claudeAgent" as never,
    needsAction: null,
    createdAt: `2026-11-27T10:0${id.length % 10}:00.000Z`,
    updatedAt: "2026-11-27T11:00:00.000Z",
    tracked:
      source === null && teleported === null
        ? null
        : { sourceThreadId: source, teleportedThreadId: teleported, lastMessageAt },
    ...rest,
  } as MatterCloudRunSession;
}

describe("deriveMatterCloudRuns", () => {
  it("keeps running and waiting runs a chat started, newest first", () => {
    const runs = deriveMatterCloudRuns([
      session("cse_old", { createdAt: "2026-11-27T09:00:00.000Z" }),
      session("cse_new", { createdAt: "2026-11-27T10:00:00.000Z", state: "needs_input" }),
      session("cse_done", { state: "idle" }),
      session("cse_failed", { state: "failed" }),
      session("cse_archived", { state: "archived" }),
    ]);
    expect(runs.map((run) => [run.id, run.state])).toEqual([
      ["cse_new", "needs_input"],
      ["cse_old", "running"],
    ]);
  });

  it("leaves out sessions no chat started, ones Matter doesn't track, and teleported ones", () => {
    expect(
      deriveMatterCloudRuns([
        session("cse_web", { source: null }),
        { ...session("cse_untracked"), tracked: null },
        session("cse_home", { teleported: ThreadId.make("local") }),
      ]),
    ).toEqual([]);
    expect(deriveMatterCloudRuns(null)).toEqual([]);
  });

  it("dates a resumed run from its last message, not its launch", () => {
    const [run] = deriveMatterCloudRuns([
      session("cse_again", {
        createdAt: "2026-11-25T10:00:00.000Z",
        lastMessageAt: "2026-11-27T10:30:00.000Z",
      }),
    ]);
    expect(run?.startedAt).toBe("2026-11-27T10:30:00.000Z");
  });
});

describe("matterCloudRunsForThread", () => {
  it("lists one chat's runs with the one waiting on input first", () => {
    const runs = deriveMatterCloudRuns([
      session("cse_a", { createdAt: "2026-11-27T10:00:00.000Z" }),
      session("cse_b", { createdAt: "2026-11-27T09:00:00.000Z", state: "needs_input" }),
      session("cse_c", { source: OTHER }),
    ]);
    expect(matterCloudRunsForThread(runs, CHAT).map((run) => run.id)).toEqual(["cse_b", "cse_a"]);
    expect(matterCloudRunsForThread(runs, OTHER).map((run) => run.id)).toEqual(["cse_c"]);
  });
});

describe("groupMatterCloudRuns", () => {
  it("files runs under the row their chat nests under and drops unlisted chats", () => {
    const runs = deriveMatterCloudRuns([
      session("cse_a"),
      session("cse_b", { source: OTHER }),
      session("cse_c", { source: ThreadId.make("gone") }),
    ]);
    const rows = groupMatterCloudRuns(runs, (threadId) =>
      threadId === CHAT ? "env:chat" : threadId === OTHER ? "env:chat" : null,
    );
    expect([...rows.keys()]).toEqual(["env:chat"]);
    expect(
      rows
        .get("env:chat")
        ?.map((run) => run.id)
        .toSorted(),
    ).toEqual(["cse_a", "cse_b"]);
  });
});

const WAITING_SINCE = "2026-11-27T11:00:00.000Z";
const chats =
  (chat: MatterCloudRunChat | null): MatterCloudRunChatLookup =>
  (threadId) =>
    threadId === CHAT ? chat : null;
const busy = chats({ running: true, lastRunEndedAt: null });

describe("matterCloudRunWork", () => {
  it("keeps the chat busy while its run works or waits on its agent, not on the user", () => {
    const runs = deriveMatterCloudRuns(
      [
        session("cse_a", { createdAt: "2026-11-27T10:00:00.000Z" }),
        session("cse_b", { state: "needs_input", createdAt: "2026-11-27T09:00:00.000Z" }),
        session("cse_c", { state: "needs_input", source: OTHER }),
      ],
      busy,
    );
    expect(matterCloudRunWork(runs, (threadId) => `env:${threadId}`)).toEqual([
      { parentKey: "env:chat", since: "2026-11-27T10:00:00.000Z" },
      { parentKey: "env:chat", since: "2026-11-27T09:00:00.000Z" },
    ]);
  });
});

describe("matterCloudRunWaitsOn", () => {
  const waiting = (source: ThreadId | null, teleported: ThreadId | null = null) => ({
    state: "needs_input" as const,
    updatedAt: WAITING_SINCE,
    tracked: { sourceThreadId: source, teleportedThreadId: teleported },
  });

  it("leaves a waiting run to the agent of the chat that launched it while that chat runs", () => {
    expect(matterCloudRunWaitsOn(waiting(CHAT), busy)).toBe("agent");
    expect(matterCloudRunNeedsUser(waiting(CHAT), busy)).toBe(false);
    // The chat's run ended before the run began waiting: Matter's wake-up is on its way.
    const idleBefore = chats({ running: false, lastRunEndedAt: "2026-11-27T10:59:00.000Z" });
    expect(matterCloudRunWaitsOn(waiting(CHAT), idleBefore)).toBe("agent");
  });

  it("hands it to the user once the chat's run ends with it still open, or when no chat owns it", () => {
    const leftIt = chats({ running: false, lastRunEndedAt: "2026-11-27T11:02:00.000Z" });
    expect(matterCloudRunWaitsOn(waiting(CHAT), leftIt)).toBe("user");
    // Launched by the user, its chat archived or gone, brought back, or never tracked.
    expect(matterCloudRunWaitsOn(waiting(null), busy)).toBe("user");
    expect(matterCloudRunWaitsOn(waiting(OTHER), busy)).toBe("user");
    expect(matterCloudRunWaitsOn(waiting(CHAT, OTHER), busy)).toBe("user");
    expect(
      matterCloudRunNeedsUser(
        { state: "needs_input", updatedAt: WAITING_SINCE, tracked: null },
        busy,
      ),
    ).toBe(true);
    expect(matterCloudRunWaitsOn({ ...waiting(CHAT), state: "running" }, busy)).toBeNull();
  });

  it("marks the chat a run left to the user as needing you", () => {
    const leftIt = chats({ running: false, lastRunEndedAt: "2026-11-27T11:02:00.000Z" });
    const runs = deriveMatterCloudRuns(
      [session("cse_ask", { state: "needs_input", updatedAt: WAITING_SINCE })],
      leftIt,
    );
    const item = { key: "env:chat", attention: "idle", needsKind: null } as never;
    const [marked] = withCloudRunsNeedingUser([item], runs, (threadId) => `env:${threadId}`);
    expect(marked).toMatchObject({ attention: "needs", needsKind: "input" });
    expect(matterCloudRunWork(runs, (threadId) => `env:${threadId}`)).toEqual([]);
  });
});

describe("shouldWatchMatterCloudRuns", () => {
  it("keeps reading only while a chat's run was last seen running or waiting", () => {
    expect(shouldWatchMatterCloudRuns(null)).toBe(false);
    expect(shouldWatchMatterCloudRuns([session("cse_done", { state: "idle" })])).toBe(false);
    expect(shouldWatchMatterCloudRuns([session("cse_web", { source: null })])).toBe(false);
    expect(shouldWatchMatterCloudRuns([session("cse_live")])).toBe(true);
    expect(shouldWatchMatterCloudRuns([session("cse_ask", { state: "needs_input" })])).toBe(true);
  });
});

describe("matterCloudRunNudgeKey", () => {
  it("changes when a chat's run starts or ends", () => {
    const started = matterCloudRunNudgeKey({ runId: "run-1", status: "running" });
    const ended = matterCloudRunNudgeKey({ runId: "run-1", status: "completed" });
    expect(started).not.toBe(ended);
    expect(matterCloudRunNudgeKey(null)).toBe("");
  });
});
