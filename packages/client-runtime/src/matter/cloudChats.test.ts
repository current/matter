import { EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  buildMatterCloudChatItems,
  cloudChatSessionId,
  cloudChatThreadId,
  EMPTY_MATTER_CLOUD_CHAT_MARKS,
  githubRepositoryOf,
  isCloudChatUnread,
  matterCloudChatActions,
  type MatterCloudChatSession,
  parseMatterCloudChatMarks,
  withCloudChatPinned,
  withCloudChatSeen,
  withCloudChatUnread,
} from "./cloudChats.ts";
import type { MatterCloudRunChatLookup } from "./cloudRuns.ts";
import { buildTimelineSections } from "./timelineFeed.ts";

const ENV = EnvironmentId.make("local");
const CHAT = ThreadId.make("chat");
const NOW = Date.parse("2026-12-16T12:00:00.000Z");

function session(
  id: string,
  overrides: Partial<MatterCloudChatSession> & {
    readonly source?: ThreadId | null;
    readonly teleported?: ThreadId | null;
    readonly projectId?: ProjectId | null;
  } = {},
): MatterCloudChatSession {
  const { source = null, teleported = null, projectId = null, ...rest } = overrides;
  return {
    id,
    url: `https://claude.ai/code/${id}`,
    title: `Session ${id}`,
    instanceId: "claudeAgent" as never,
    state: "idle",
    unread: false,
    repository: null,
    branch: null,
    createdAt: "2026-12-16T09:00:00.000Z",
    updatedAt: "2026-12-16T11:00:00.000Z",
    tracked:
      source === null && teleported === null && projectId === null
        ? null
        : {
            sourceThreadId: source,
            teleportedThreadId: teleported,
            lastMessageAt: null,
            projectId,
          },
    ...rest,
  };
}

const chatListed: MatterCloudRunChatLookup = (id) =>
  id === CHAT ? { running: false, lastRunEndedAt: null } : null;
const projects = [
  {
    key: "p1",
    name: "Matter",
    projectIds: [ProjectId.make("proj-1")],
    repositories: ["current/matter"],
  },
];

const build = (
  sessions: ReadonlyArray<MatterCloudChatSession>,
  marks = EMPTY_MATTER_CLOUD_CHAT_MARKS,
) =>
  buildMatterCloudChatItems(sessions, {
    environmentId: ENV,
    projects,
    marks,
    chatFor: chatListed,
  });

describe("cloud chat ids", () => {
  it("round-trips a session id through the synthetic thread id", () => {
    expect(cloudChatSessionId(cloudChatThreadId("cse_abcd"))).toBe("cse_abcd");
    expect(cloudChatSessionId("thread-1")).toBeNull();
  });
});

describe("buildMatterCloudChatItems", () => {
  it("lists sessions of their own and leaves out runs a listed chat owns or that came back", () => {
    const items = build([
      session("cse_own"),
      session("cse_child", { source: CHAT, state: "running" }),
      session("cse_orphan", { source: ThreadId.make("gone"), state: "running" }),
      session("cse_back", { teleported: ThreadId.make("local") }),
    ]);
    expect(items.map((item) => item.cloud?.sessionId)).toEqual(["cse_own", "cse_orphan"]);
  });

  it("reads states the way a chat row does", () => {
    const [running, waiting, failed, archived] = build([
      session("cse_run", { state: "running" }),
      session("cse_wait", { state: "needs_input" }),
      session("cse_fail", { state: "failed" }),
      session("cse_arch", { state: "archived", unread: true }),
    ]);
    expect(running?.attention).toBe("running");
    expect(running?.runningSince).toBe("2026-12-16T09:00:00.000Z");
    expect(waiting).toMatchObject({ attention: "needs", needsKind: "input" });
    expect(failed).toMatchObject({ attention: "review", failed: true });
    expect(archived).toMatchObject({ settled: true, unread: false });
  });

  it("files cloud chats in the Timeline's own sections", () => {
    const pinned = withCloudChatPinned(
      EMPTY_MATTER_CLOUD_CHAT_MARKS,
      "cse_pin",
      "2026-12-16T10:00:00Z",
    );
    const items = build(
      [
        session("cse_wait", { state: "needs_input" }),
        session("cse_pin"),
        session("cse_run", { state: "running" }),
        session("cse_today"),
      ],
      pinned,
    );
    const sections = buildTimelineSections(items, {
      nowMs: NOW,
      sort: "updated",
      projectFilter: null,
      filter: "all",
    });
    expect(sections.map((section) => [section.kind, section.items.map((i) => i.title)])).toEqual([
      ["needs", ["Session cse_wait"]],
      ["pinned", ["Session cse_pin"]],
      ["working", ["Session cse_run"]],
      ["today", ["Session cse_today"]],
    ]);
  });

  it("maps a session to the project it was launched from, else its repository", () => {
    const [launched, byRepo, none] = build([
      session("cse_a", { projectId: ProjectId.make("proj-1") }),
      session("cse_b", { repository: "Current/Matter" }),
      session("cse_c", { repository: "other/repo" }),
    ]);
    expect(launched?.projectKey).toBe("p1");
    expect(byRepo?.projectName).toBe("Matter");
    expect(none?.projectKey).toBeNull();
  });
});

describe("cloud chat marks", () => {
  it("clears claude.ai's unread once this device showed that update", () => {
    const unread = session("cse_u", { unread: true });
    expect(isCloudChatUnread(unread, EMPTY_MATTER_CLOUD_CHAT_MARKS)).toBe(true);
    const seen = withCloudChatSeen(EMPTY_MATTER_CLOUD_CHAT_MARKS, "cse_u", unread.updatedAt);
    expect(isCloudChatUnread(unread, seen)).toBe(false);
    expect(isCloudChatUnread({ ...unread, updatedAt: "2026-12-16T11:30:00.000Z" }, seen)).toBe(
      true,
    );
  });

  it("keeps Mark as unread until the chat is shown again", () => {
    const marked = withCloudChatUnread(
      EMPTY_MATTER_CLOUD_CHAT_MARKS,
      "cse_m",
      "2026-12-16T11:00:00Z",
    );
    expect(isCloudChatUnread(session("cse_m"), marked)).toBe(true);
    const shown = withCloudChatSeen(marked, "cse_m", "2026-12-16T11:00:00.000Z");
    expect(isCloudChatUnread(session("cse_m"), shown)).toBe(false);
    expect(withCloudChatSeen(shown, "cse_m", "2026-12-16T11:00:00.000Z")).toBe(shown);
  });

  it("parses only well-formed marks", () => {
    expect(parseMatterCloudChatMarks({ seen: { a: "x", b: 1 }, pinned: null })).toEqual({
      seen: { a: "x" },
      unread: {},
      pinned: {},
    });
    expect(parseMatterCloudChatMarks("nope")).toBe(EMPTY_MATTER_CLOUD_CHAT_MARKS);
  });
});

describe("matterCloudChatActions", () => {
  it("offers only what the session's state allows", () => {
    expect(matterCloudChatActions("running")).toEqual({
      stop: true,
      bringBack: true,
      archive: true,
      unarchive: false,
    });
    expect(matterCloudChatActions("archived")).toEqual({
      stop: false,
      bringBack: false,
      archive: false,
      unarchive: true,
    });
  });
});

describe("githubRepositoryOf", () => {
  it("reads owner/repo from remotes and canonical keys", () => {
    expect(githubRepositoryOf("git@github.com:current/matter.git")).toBe("current/matter");
    expect(githubRepositoryOf("https://github.com/current/matter")).toBe("current/matter");
    expect(githubRepositoryOf("github.com/t3tools/t3code")).toBe("t3tools/t3code");
    expect(githubRepositoryOf("gitlab.com/a/b")).toBeNull();
  });
});
