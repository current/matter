import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import {
  matterAttentionChats,
  nextAttentionKey,
  stoppedBlocked,
} from "@t3tools/client-runtime/matter/timeline-feed";
import type { BotInboxItem } from "@t3tools/client-runtime/matter/bot-inbox";
import { botPinKey } from "@t3tools/client-runtime/matter/bot-pins";
import { needsYouChats } from "@t3tools/client-runtime/matter/needs-you";
import type { MatterOrchestratorRowSummary } from "@t3tools/client-runtime/matter/timeline-feed";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { msg } from "gt-react-native";

import { mSource as m } from "gt-react-native";
import type { CommandPaletteItem } from "../../keyboard/commandPaletteItems";

import {
  buildMatterTimelineItems,
  parentsWithNeedsDescendant,
} from "../timeline/matterTimelineList";

export interface MatterNextAttention {
  /** The chat to open next, or null when nothing but the open chat is queued. */
  readonly next: ScopedThreadRef | null;
  /** Queued chats other than the open one. */
  readonly waiting: number;
  /** Nothing is queued at all, not even the open chat. */
  readonly empty: boolean;
}

/**
 * Desktop's Thread: Next That Needs You over the threads Home lists: the Needs you section in
 * the Timeline's order, then finished chats nobody has opened, wrapping past the open one. A bot's
 * conversations queue as the bot's chat they open in (Main, or a topic), once each.
 */
export function matterNextAttention(
  threads: ReadonlyArray<EnvironmentThreadShell>,
  activeKey: string | null,
  nowIso: string,
  orchestrator?: OrchestratorSummaries,
): MatterNextAttention {
  const chats = matterAttentionChatsOf(itemsOf(threads, nowIso, orchestrator, undefined));
  const queue = chats.map((chat) => chat.key);
  const nextKey = nextAttentionKey(queue, activeKey);
  const next =
    nextKey === null || nextKey === activeKey
      ? null
      : (chats.find((chat) => chat.key === nextKey)?.ref ?? null);
  return {
    next,
    waiting: queue.filter((key) => key !== activeKey).length,
    empty: queue.length === 0,
  };
}

type OrchestratorSummaries = ReadonlyMap<string, MatterOrchestratorRowSummary>;
/** Machines out of reach: what waits there counts once they are back. */
type MachinesAway = ReadonlySet<EnvironmentId>;

function itemsOf(
  threads: ReadonlyArray<EnvironmentThreadShell>,
  nowIso: string,
  orchestrator: OrchestratorSummaries | undefined,
  away: MachinesAway | undefined,
) {
  return buildMatterTimelineItems({
    threads,
    projectNameByKey: new Map(),
    nowIso,
    ...(orchestrator === undefined ? {} : { orchestrator }),
    ...(away === undefined ? {} : { away }),
  });
}

function matterAttentionChatsOf(items: ReturnType<typeof buildMatterTimelineItems>) {
  return matterAttentionChats(items, {
    needsChildParents: parentsWithNeedsDescendant(items),
    sort: "updated",
  });
}

/**
 * The queued chats' keys in visiting order, for counting what waits without picking the next. A
 * bot chat with an open card leads: its shell doesn't say that it waits.
 */
export function matterAttentionKeys(
  threads: ReadonlyArray<EnvironmentThreadShell>,
  nowIso: string,
  orchestrator?: OrchestratorSummaries,
  inbox: MatterNeedsYouInbox = NO_INBOX,
  away?: MachinesAway,
): ReadonlyArray<string> {
  const cards = inboxCards(inbox, away).flatMap((item) =>
    item.kind === "card"
      ? [scopedThreadKey({ environmentId: item.environmentId, threadId: item.threadId })]
      : [],
  );
  const chats = matterAttentionChatsOf(itemsOf(threads, nowIso, orchestrator, away));
  return [...new Set([...cards, ...chats.map((chat) => chat.key)])];
}

export interface MatterNeedsYouChat {
  /** One per waiting thing: a bot's three cards are three, in one chat. */
  readonly key: string;
  readonly ref: ScopedThreadRef;
  readonly title: string;
  readonly failed: boolean;
  readonly blocked: boolean;
  /** A bot that waits; the list names it, not the thread. */
  readonly botId: string | null;
}

/** What the bots' inboxes say, for the lists that count it beside the chats. */
export interface MatterNeedsYouInbox {
  readonly items: ReadonlyArray<BotInboxItem<unknown>>;
  readonly needsBots: ReadonlySet<string>;
  readonly snoozedBots: ReadonlySet<string>;
}
const NO_INBOX: MatterNeedsYouInbox = {
  items: [],
  needsBots: new Set(),
  snoozedBots: new Set(),
};

const inboxCards = (inbox: MatterNeedsYouInbox, away: MachinesAway | undefined) =>
  inbox.items.filter(
    (item) =>
      item.kind !== "signin" && item.snoozedUntil === null && !away?.has(item.environmentId),
  );

/**
 * What waits on the user, by the rule the Mac's Needs you page counts with: each waiting chat, and
 * each thing in the bots' inbox. A bot its inbox doesn't name still counts once, by its chats. A
 * browser sign-in is left to the lists that open the bot's computer.
 */
export function matterNeedsYouChats(
  threads: ReadonlyArray<EnvironmentThreadShell>,
  nowIso: string,
  orchestrator?: OrchestratorSummaries,
  inbox: MatterNeedsYouInbox = NO_INBOX,
  away?: MachinesAway,
): ReadonlyArray<MatterNeedsYouChat> {
  const items = itemsOf(threads, nowIso, orchestrator, away);
  const chats = needsYouChats(items, parentsWithNeedsDescendant(items)).flatMap(
    ({ key, ref, item, botId }) => {
      const bot = botId === null ? null : botPinKey(ref.environmentId, botId);
      if (bot !== null && (inbox.needsBots.has(bot) || inbox.snoozedBots.has(bot))) return [];
      return [
        { key, ref, title: item.title, failed: item.failed, blocked: stoppedBlocked(item), botId },
      ];
    },
  );
  const bots = inboxCards(inbox, away).map((item) => ({
    key: item.id,
    ref: { environmentId: item.environmentId, threadId: item.threadId },
    title:
      item.kind === "card"
        ? (item.card.title ?? "")
        : "chatTitle" in item
          ? item.chatTitle
          : item.botId,
    failed: item.kind === "card" && item.card.state === "failed",
    blocked: false,
    botId: item.botId,
  }));
  return [...bots, ...chats];
}

export function matterNeedsYouCount(
  threads: ReadonlyArray<EnvironmentThreadShell>,
  nowIso: string,
  orchestrator?: OrchestratorSummaries,
): number {
  return matterNeedsYouChats(threads, nowIso, orchestrator).length;
}

export function matterActiveThreadKey(ref: ScopedThreadRef | null): string | null {
  return ref === null ? null : scopedThreadKey(ref);
}

/** The palette's entry; it runs the same command as ⌘⇧U, which says when nothing waits. */
export function matterNextAttentionPaletteItem(run: () => void): CommandPaletteItem {
  return {
    key: "matterNextAttention",
    kind: "action",
    title: m(msg("Next thread that needs you")),
    searchTerms: ["needs you", "attention", "next", "unread", "waiting", "inbox", "review"],
    run,
  };
}
