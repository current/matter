import { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { describe, expect, it, vi } from "vite-plus/test";

import { toastManager } from "../../ui/toast";
import { openNextAttentionThread } from "./MatterAttentionCycling.matter";
import type { MatterChildItem } from "./matterFinalSidebar.logic";
import type { MatterThreadItem } from "./matterSidebar.logic";

const environmentId = EnvironmentId.make("local");

function item(id: string, overrides: Partial<MatterThreadItem> = {}): MatterThreadItem {
  return {
    key: `local:${id}`,
    ref: { environmentId, threadId: ThreadId.make(id) },
    title: id,
    projectKey: null,
    projectName: null,
    attention: "idle",
    needsKind: null,
    failed: false,
    unread: false,
    pinned: false,
    settled: false,
    snoozed: false,
    activityAt: "2026-03-10T10:00:00.000Z",
    runningSince: null,
    waitsOnBackground: false,
    providerName: null,
    driver: null,
    pullRequest: null,
    parentKey: null,
    createdAt: "2026-03-01T10:00:00.000Z",
    branch: null,
    worktreePath: null,
    ...overrides,
  };
}

function model(
  items: ReadonlyArray<MatterThreadItem>,
  activeThreadKey: string | null,
  children: ReadonlyArray<MatterChildItem> = [],
) {
  const openThread = vi.fn<(item: MatterThreadItem) => void>();
  return {
    items,
    children,
    activeThreadKey,
    actions: {
      openThread,
      newThread: vi.fn(),
      newScratchThread: vi.fn(),
      openThreadMenu: vi.fn(),
      openProjectMenu: vi.fn(),
      closeMenu: vi.fn(),
      startRename: vi.fn(),
      cancelRename: vi.fn(),
      commitRename: vi.fn(),
      reorderPinned: vi.fn(),
    },
    openThread,
  };
}

describe("openNextAttentionThread", () => {
  const asking = item("asking", { attention: "needs", needsKind: "input" });
  const done = item("done", { attention: "review", unread: true });
  const parent = item("parent", { activityAt: "2026-03-10T11:00:00.000Z" });
  const blockedChild: MatterChildItem = {
    ...item("child", { attention: "needs", needsKind: "approval", parentKey: "local:parent" }),
    ancestorKey: "local:parent",
  };

  it("opens the chat after the open one in the Needs you order", () => {
    const state = model([done, asking, parent], "local:parent", [blockedChild]);
    openNextAttentionThread(state, "updated");
    expect(state.openThread).toHaveBeenCalledWith(asking);
  });

  it("goes on to unseen finished chats, then wraps", () => {
    const state = model([done, asking], "local:asking");
    openNextAttentionThread(state, "updated");
    expect(state.openThread).toHaveBeenCalledWith(done);
  });

  it("cycles between waiting computers and chats, including from the last computer", () => {
    const state = model([asking], null);
    const open = vi.fn();
    const scout = { environmentId, remoteBotId: "scout" };
    const remote = { ...scout, environmentId: EnvironmentId.make("remote") };
    const computers = {
      bots: [scout, remote],
      environmentId,
      activePath: "/home",
      computerTab: true,
      open,
    };
    openNextAttentionThread(state, "updated", computers);
    expect(open).toHaveBeenLastCalledWith(scout);
    openNextAttentionThread(state, "updated", { ...computers, activePath: "/bots/matter/scout" });
    expect(open).toHaveBeenLastCalledWith(remote);
    openNextAttentionThread(state, "updated", {
      ...computers,
      environmentId: remote.environmentId,
      activePath: "/bots/matter/scout",
    });
    expect(state.openThread).toHaveBeenCalledWith(asking);
    openNextAttentionThread({ ...state, activeThreadKey: asking.key }, "updated", computers);
    expect(open).toHaveBeenLastCalledWith(scout);
  });

  it("opens a waiting computer from the same bot's chat", () => {
    const open = vi.fn();
    const scout = { environmentId, remoteBotId: "scout" };
    const location = {
      bots: [scout],
      environmentId,
      activePath: "/bots/matter/scout",
      computerTab: false,
      open,
    };
    openNextAttentionThread(model([], null), "updated", location);
    expect(open).toHaveBeenCalledWith(scout);
  });

  it("queues a bot's waiting chats once, under the chat its page opens", () => {
    const main = item("matter-bot-rex", {
      attention: "needs",
      needsKind: "approval",
      botId: "rex",
      activityAt: "2026-03-10T12:00:00.000Z",
    });
    const room = item("matter-discussion-room-rex", {
      attention: "needs",
      needsKind: "input",
      botId: "rex",
    });
    const state = model([room, main, asking], "local:matter-bot-rex");
    openNextAttentionThread(state, "updated");
    expect(state.openThread).toHaveBeenCalledWith(asking);
  });

  it("says so when nothing waits", () => {
    const add = vi.spyOn(toastManager, "add");
    const state = model([item("quiet")], null);
    openNextAttentionThread(state, "updated");
    expect(state.openThread).not.toHaveBeenCalled();
    expect(add).toHaveBeenCalledWith(expect.objectContaining({ id: "matter-attention-cycle" }));
  });
});
