import { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { describe, expect, it } from "vite-plus/test";

import { matterUnfinishedChats, stepMatterUpdateWait } from "./updateWait.ts";

type Shell = Parameters<typeof matterUnfinishedChats>[0][number];

const thread = (id: string, overrides: Partial<Shell> = {}): Shell => ({
  environmentId: EnvironmentId.make("mac"),
  id: ThreadId.make(id),
  title: id,
  lineage: {
    rootThreadId: ThreadId.make(id),
    parentThreadId: null,
    relationshipToParent: null,
  },
  runtime: null,
  pendingBackgroundTasks: [],
  hasPendingApprovals: false,
  hasPendingUserInput: false,
  deletedAt: null,
  ...overrides,
});
const working = { remoteWorking: true } as const;
const subagentOf = (parent: string): Partial<Shell> => ({
  lineage: {
    rootThreadId: ThreadId.make(parent),
    parentThreadId: ThreadId.make(parent),
    relationshipToParent: "subagent",
  },
});
const seen = (threads: ReadonlyArray<Shell>) =>
  matterUnfinishedChats(threads).map(({ title, state }) => `${title}: ${state}`);

describe("matterUnfinishedChats", () => {
  it("counts work that is open, and names what waits on the user first", () => {
    expect(
      seen([
        thread("idle"),
        thread("deleted", { ...working, deletedAt: "2026-12-23T00:00:00.000Z" as never }),
        thread("a question an ended run left", { hasPendingUserInput: true }),
        thread("build", {
          pendingBackgroundTasks: [{ kind: "command", awaited: true } as never],
        }),
        thread("runs", working),
        thread("asks", { ...working, hasPendingApprovals: true }),
      ]),
    ).toEqual(["asks: needs", "runs: running", "build: background"]);
  });

  it("tells a subagent's work under its chat, once", () => {
    expect(
      seen([
        thread("chat"),
        thread("child", { ...working, ...subagentOf("chat") }),
        thread("grandchild", { ...working, hasPendingApprovals: true, ...subagentOf("child") }),
      ]),
    ).toEqual(["chat: needs"]);
  });
});

describe("stepMatterUpdateWait", () => {
  /** Looks every five seconds, and says after how many seconds Matter restarts. */
  const restartsAfter = (
    unfinishedAt: (second: number) => number | null,
    inUse: boolean,
    gapAt?: number,
  ) => {
    let wait: Parameters<typeof stepMatterUpdateWait>[0] = null;
    for (let second = 0, now = 0; second <= 600; second += 5, now += 5_000) {
      if (second === gapAt) now += 60 * 60_000;
      const step = stepMatterUpdateWait(wait, { now, unfinished: unfinishedAt(second), inUse });
      if (step.restart) return second;
      wait = step.wait;
    }
    return null;
  };

  it("waits two quiet minutes while the window is in use, and hardly at all otherwise", () => {
    expect(restartsAfter(() => 0, true)).toBe(120);
    expect(restartsAfter(() => 0, false)).toBe(5);
  });

  it("never restarts while a chat is unfinished or the chats can't be read", () => {
    expect(restartsAfter(() => 1, false)).toBeNull();
    expect(restartsAfter(() => null, false)).toBeNull();
  });

  it("starts over when a chat begins, and after the computer slept", () => {
    expect(restartsAfter((second) => (second === 100 ? 1 : 0), true)).toBe(225);
    expect(restartsAfter(() => 0, true, 60)).toBe(180);
  });
});
