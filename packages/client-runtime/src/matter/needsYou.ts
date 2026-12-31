import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import type { MatterDecision } from "@t3tools/contracts/matterDecisions";
import type {
  WorkflowQuestion,
  WorkflowRun,
  WorkflowRunsSnapshot,
} from "@t3tools/contracts/workflow";

import { scopedThreadKey, scopeThreadRef } from "../environment/index.ts";
import {
  matterAttentionChats,
  timelineRaisesHand,
  withMachinesAway,
  type MatterAttentionChat,
  type MatterThreadItem,
} from "./timelineFeed.ts";

/** What the feed reads of a bot inbox item; the client keeps its own richer type. */
export interface NeedsYouBotItem {
  /** Its computer and its key there. */
  readonly id: string;
  readonly environmentId: EnvironmentId;
  readonly createdAt: string;
  readonly snoozedUntil: string | null;
}

/** A bot that says it waits though its computer's inbox names no item for it. */
export interface NeedsYouWaitingBot {
  readonly key: string;
  readonly environmentId: EnvironmentId;
}

interface EntryBase {
  /** One key per waiting thing, across computers. */
  readonly key: string;
  readonly environmentId: EnvironmentId;
  /** When it began to wait, for the order. */
  readonly at: string;
  readonly snoozedUntil: string | null;
}

export type NeedsYouEntry<
  Chat extends MatterThreadItem,
  Bot extends NeedsYouBotItem,
  WaitingBot extends NeedsYouWaitingBot,
> = EntryBase &
  (
    | { readonly kind: "chat"; readonly item: Chat }
    | { readonly kind: "bot"; readonly item: Bot }
    | { readonly kind: "waitingBot"; readonly bot: WaitingBot }
    | {
        readonly kind: "decision";
        readonly decision: MatterDecision;
        /** The listed chat it belongs to. */
        readonly chat: Chat;
      }
    | {
        readonly kind: "question";
        readonly question: WorkflowQuestion;
        /** Null when the list leaves its run out. */
        readonly run: WorkflowRun | null;
      }
    | { readonly kind: "run"; readonly run: WorkflowRun }
  );

export interface NeedsYouFeed<Entry> {
  /** What waits now, newest first; its length is the count every surface shows. */
  readonly waiting: ReadonlyArray<Entry>;
  /** Decisions nobody is blocked on. They never count. */
  readonly optional: ReadonlyArray<Entry>;
  /** Replies in their Undo window. They never count. */
  readonly sending: ReadonlyArray<Entry>;
  /** Snoozed or dismissed. They never count. */
  readonly later: ReadonlyArray<Entry>;
}

const atMs = (at: string) => {
  const ms = Date.parse(at);
  return Number.isFinite(ms) ? ms : 0;
};

/**
 * Everything that waits on the user, across chats, bots, decisions and workflows, each once.
 * A chat's blocking decision stands in for the chat, also while it is snoozed or its reply is on
 * its way, and a bot's item for the bot's chats.
 */
export function buildNeedsYou<
  Chat extends MatterThreadItem,
  Bot extends NeedsYouBotItem = never,
  WaitingBot extends NeedsYouWaitingBot = never,
>(input: {
  readonly chats: ReadonlyArray<Chat>;
  readonly needsChildParents: ReadonlySet<string>;
  readonly bots?: ReadonlyArray<Bot>;
  readonly waitingBots?: ReadonlyArray<WaitingBot>;
  readonly decisions?: ReadonlyArray<{
    readonly environmentId: EnvironmentId;
    readonly decisions: ReadonlyArray<MatterDecision>;
  }>;
  readonly workflows?: ReadonlyArray<{
    readonly environmentId: EnvironmentId;
    readonly snapshot: Pick<WorkflowRunsSnapshot, "runs" | "questions">;
  }>;
  /** Machines out of reach: nothing on them can be answered, so nothing there waits yet. */
  readonly away?: ReadonlySet<EnvironmentId>;
}): NeedsYouFeed<NeedsYouEntry<Chat, Bot, WaitingBot>> {
  type Entry = NeedsYouEntry<Chat, Bot, WaitingBot>;
  const reachable = <T extends { readonly environmentId: EnvironmentId }>(
    entries: ReadonlyArray<T> = [],
  ) => entries.filter((entry) => !input.away?.has(entry.environmentId));
  const waiting: Entry[] = [];
  const optional: Entry[] = [];
  const sending: Entry[] = [];
  const later: Entry[] = [];

  const chats = withMachinesAway(input.chats, input.away ?? new Set());
  const chatByKey = new Map(chats.map((item) => [item.key, item]));
  const covered = new Set<string>();
  for (const { environmentId, decisions } of reachable(input.decisions)) {
    for (const decision of decisions) {
      const root = scopedThreadKey(scopeThreadRef(environmentId, decision.rootThreadId));
      const target = scopedThreadKey(scopeThreadRef(environmentId, decision.targetThreadId));
      const chat = chatByKey.get(root) ?? chatByKey.get(target);
      // A bot's requests come from its own inbox, which can answer them.
      if (chat === undefined || chat.botId != null) continue;
      const quiet = decision.urgency === "optional" || decision.source.kind === "merge_settle";
      const put = decision.pendingDispatch
        ? sending
        : decision.dismissed || decision.snoozedUntil
          ? later
          : quiet
            ? optional
            : waiting;
      if (!quiet) covered.add(chat.key);
      put.push({
        kind: "decision",
        key: `${environmentId}/decision:${decision.id}`,
        environmentId,
        at: decision.createdAt,
        snoozedUntil: decision.snoozedUntil,
        decision,
        chat,
      });
    }
  }

  for (const item of chats) {
    if (item.botId != null || covered.has(item.key)) continue;
    if (!timelineRaisesHand(item, input.needsChildParents)) continue;
    waiting.push({
      kind: "chat",
      key: item.key,
      environmentId: item.ref.environmentId,
      at: item.activityAt,
      snoozedUntil: null,
      item,
    });
  }

  for (const item of reachable(input.bots)) {
    (item.snoozedUntil === null ? waiting : later).push({
      kind: "bot",
      key: item.id,
      environmentId: item.environmentId,
      at: item.createdAt,
      snoozedUntil: item.snoozedUntil,
      item,
    });
  }
  for (const bot of reachable(input.waitingBots)) {
    waiting.push({
      kind: "waitingBot",
      key: bot.key,
      environmentId: bot.environmentId,
      // Its computer doesn't say since when.
      at: "",
      snoozedUntil: null,
      bot,
    });
  }

  for (const { environmentId, snapshot } of reachable(input.workflows)) {
    const runs = new Map(snapshot.runs.map((run) => [run.runId, run]));
    for (const question of snapshot.questions) {
      waiting.push({
        kind: "question",
        key: `${environmentId}/workflow:${question.runId}:${question.name}`,
        environmentId,
        at: question.askedAt,
        snoozedUntil: null,
        run: runs.get(question.runId) ?? null,
        question,
      });
    }
    for (const run of snapshot.runs) {
      // One with a time to resume goes on by itself.
      if (run.status !== "paused" || run.resumesAt !== null) continue;
      waiting.push({
        kind: "run",
        key: `${environmentId}/workflow:${run.runId}`,
        environmentId,
        at: run.updatedAt,
        snoozedUntil: null,
        run,
      });
    }
  }

  const newestFirst = (left: Entry, right: Entry) =>
    atMs(right.at) - atMs(left.at) || left.key.localeCompare(right.key);
  return {
    waiting: waiting.sort(newestFirst),
    optional: optional.sort(newestFirst),
    sending: sending.sort(newestFirst),
    later: later.sort(newestFirst),
  };
}

export interface NeedsYouChat {
  readonly key: string;
  readonly ref: ScopedThreadRef;
  readonly item: MatterThreadItem;
  /** A bot that waits; lists name it, not the thread. */
  readonly botId: string | null;
}

/**
 * The waiting chats for a client without the bots' inbox: `buildNeedsYou`'s chats, and each bot
 * once, however many of its conversations wait, in the attention queue's order. `items` may hold
 * subagents too; their requests count as their chat's.
 */
export function needsYouChats(
  items: ReadonlyMap<string, MatterThreadItem>,
  needsChildParents: ReadonlySet<string>,
): ReadonlyArray<NeedsYouChat> {
  const chats = new Set(
    buildNeedsYou({
      chats: [...items.values()].filter((item) => item.parentKey === null),
      needsChildParents,
    }).waiting.map((entry) => entry.key),
  );
  const bots = new Set<string>();
  const isWaiting = ({ item, ref, botId }: MatterAttentionChat) => {
    if (botId === null) return chats.has(item.key);
    if (!timelineRaisesHand(item, needsChildParents)) return false;
    const bot = `${ref.environmentId}:${botId}`;
    if (bots.has(bot)) return false;
    bots.add(bot);
    return true;
  };
  return matterAttentionChats(items, { needsChildParents, sort: "updated" })
    .filter(isWaiting)
    .map(({ key, ref, item, botId }) => ({ key, ref, item, botId }));
}
