import type { ThreadId } from "@t3tools/contracts/baseSchemas";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { isMatterBotTopicThreadId } from "@t3tools/contracts/matterNativeBots";
import { matterBotFamilyBotId } from "@t3tools/contracts/orchestrationV2";
import { backgroundWorkHoldsCompletion } from "@t3tools/shared/orchestrationV2PendingBackgroundWork";

import { type EnvironmentThreadShell, threadRuntimeIsActive } from "../state/models.ts";

export type MatterUnfinishedState = "needs" | "running" | "background";

export interface MatterUnfinishedChat {
  readonly key: string;
  readonly title: string;
  readonly state: MatterUnfinishedState;
  readonly ref: ScopedThreadRef;
  /** A bot's conversation opens on the bot's page, on this topic when it is one. */
  readonly bot: { readonly id: string; readonly topic: ThreadId | null } | null;
}

type Shell = Pick<
  EnvironmentThreadShell,
  | "environmentId"
  | "id"
  | "title"
  | "lineage"
  | "runtime"
  | "remoteWorking"
  | "pendingBackgroundTasks"
  | "hasPendingApprovals"
  | "hasPendingUserInput"
  | "pendingSubagentRequest"
  | "deletedAt"
>;

/** An answer only matters to work that is still open; a plan or question left by an ended run keeps. */
function unfinishedState(thread: Shell): MatterUnfinishedState | null {
  const held = backgroundWorkHoldsCompletion(thread.pendingBackgroundTasks);
  const active = threadRuntimeIsActive(thread.runtime) || thread.remoteWorking === true;
  if (!active && !held) return null;
  if (
    thread.hasPendingApprovals ||
    thread.hasPendingUserInput ||
    (thread.pendingSubagentRequest ?? null) !== null
  ) {
    return "needs";
  }
  return active ? "running" : "background";
}

const URGENCY: Record<MatterUnfinishedState, number> = { needs: 0, running: 1, background: 2 };

/**
 * The chats a restart would cut off: every thread at work, bots, rooms and routines included, with
 * a subagent's work told under the chat it works for.
 */
export function matterUnfinishedChats(
  threads: ReadonlyArray<Shell>,
): ReadonlyArray<MatterUnfinishedChat> {
  const byId = new Map<ThreadId, Shell>(threads.map((thread) => [thread.id, thread]));
  const chats = new Map<string, MatterUnfinishedChat>();
  for (const thread of threads) {
    if (thread.deletedAt !== null) continue;
    const state = unfinishedState(thread);
    if (state === null) continue;
    let chat = thread;
    const seen = new Set([chat.id]);
    while (chat.lineage.relationshipToParent === "subagent" && chat.lineage.parentThreadId) {
      const parent = byId.get(chat.lineage.parentThreadId);
      if (parent === undefined || seen.has(parent.id)) break;
      seen.add(parent.id);
      chat = parent;
    }
    const key = `${chat.environmentId}:${chat.id}`;
    const known = chats.get(key);
    if (known === undefined || URGENCY[state] < URGENCY[known.state]) {
      const botId = matterBotFamilyBotId(chat);
      chats.set(key, {
        key,
        title: chat.title,
        state,
        ref: { environmentId: chat.environmentId, threadId: chat.id },
        bot:
          botId === null
            ? null
            : { id: botId, topic: isMatterBotTopicThreadId(chat.id) ? chat.id : null },
      });
    }
  }
  return [...chats.values()].sort((a, b) => URGENCY[a.state] - URGENCY[b.state]);
}

/** How long nothing may run before Matter restarts while its window is in use. */
const QUIET_MS = 2 * 60_000;
/** Otherwise one more look is enough: a room or a queue can start its next turn a moment later. */
const AWAY_MS = 5_000;
export const MATTER_UPDATE_CHECK_MS = 5_000;
/**
 * Checks this far apart mean the computer slept, so the last one says nothing about now. A hidden
 * window's timers fire once a minute, which must not read as sleep.
 */
const SLEPT_MS = 90_000;

export interface MatterUpdateWait {
  readonly checkedAt: number;
  readonly quietSince: number | null;
}

/**
 * One look at whether an update may restart Matter. `unfinished` is null while this computer's
 * chats can't be read. Time asleep never counts as quiet, so waking up starts the wait over.
 */
export function stepMatterUpdateWait(
  previous: MatterUpdateWait | null,
  look: { readonly now: number; readonly unfinished: number | null; readonly inUse: boolean },
): { readonly wait: MatterUpdateWait; readonly restart: boolean } {
  const { now } = look;
  if (look.unfinished !== 0) {
    return { wait: { checkedAt: now, quietSince: null }, restart: false };
  }
  const elapsed = previous === null ? 0 : now - previous.checkedAt;
  const slept = elapsed > SLEPT_MS || elapsed < 0;
  const quietSince = slept ? now : (previous?.quietSince ?? now);
  return {
    wait: { checkedAt: now, quietSince },
    restart: now - quietSince >= (look.inUse ? QUIET_MS : AWAY_MS),
  };
}
