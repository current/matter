import {
  stoppedBlocked,
  timelineRaisesHand,
  type MatterThreadItem,
} from "@t3tools/client-runtime/matter/timeline-feed";
import { matterBotMainThreadId } from "@t3tools/contracts/matterNativeBots";

import { buildChatsList, type ChatRowSources, type ChatsListEntry } from "../chats/chatsTimeline";

type ChatEntry = Extract<ChatsListEntry, { type: "chat" }>;

/** A bot as the home page lists it: once, as itself. */
export interface HomeBotRef {
  /** The row's key, never a thread's. */
  readonly key: string;
  readonly botId: string;
  readonly environmentId: string;
  readonly name: string;
  /** Since when its running chats have sent nothing, once that is long enough to say so. */
  readonly quietSince?: string | null;
}

/**
 * One row per bot, filed into the Timeline's sections like a chat: its conversations' newest
 * activity, needs you while any of them waits on you, running while any runs, unread while any
 * is. Built on the bot's Main where it is loaded, so the row opens and preloads there. A bot with
 * no conversation loaded yet has no row.
 */
export function homeBotItems(
  items: ReadonlyArray<MatterThreadItem>,
  bots: ReadonlyArray<HomeBotRef>,
): MatterThreadItem[] {
  return bots.flatMap((bot) => {
    const family = items.filter(
      (item) =>
        item.botId === bot.botId && item.ref.environmentId === bot.environmentId && !item.settled,
    );
    const main = matterBotMainThreadId(bot.botId);
    const base =
      family.find((item) => item.ref.threadId === main) ??
      family.find((item) => item.parentKey === null) ??
      family[0];
    if (base === undefined) return [];
    const needs = family.find((item) => item.attention === "needs");
    const running = family.find((item) => item.attention === "running");
    const unread = family.filter((item) => item.unread);
    const newest = family.reduce((left, right) =>
      Date.parse(right.activityAt) > Date.parse(left.activityAt) ? right : left,
    );
    return [
      {
        ...base,
        key: bot.key,
        title: bot.name,
        parentKey: null,
        botId: null,
        projectKey: null,
        projectName: null,
        pinned: false,
        snoozed: false,
        attention: needs ? "needs" : running ? "running" : base.attention,
        needsKind: needs?.needsKind ?? (unread.some(stoppedBlocked) ? "blocked" : null),
        runningSince: running?.runningSince ?? null,
        waitsOnBackground: running ? running.waitsOnBackground : false,
        // A failure nobody has read is the bot's own whichever chat it is in; a read one is only
        // while nothing else is unread, or that would raise the bot's hand for it.
        failed: unread.some((item) => item.failed) || (unread.length === 0 && newest.failed),
        unread: unread.length > 0,
        activityAt: newest.activityAt,
      },
    ];
  });
}

/**
 * The home page's rows, as Messages lists conversations: one flat list with no headers. Needs you
 * and Pinned lead, Snoozed and Archived end it, and between them the newest activity comes first: a
 * running chat isn't lifted over the one just used. Every row has two lines, and Archived ends in a
 * "Show more" row while it holds more than it shows.
 */
export function buildHomeList(input: {
  readonly items: ReadonlyArray<MatterThreadItem>;
  readonly nowMs: number;
  readonly archived?: { readonly limit: number; readonly total: number };
  readonly sources?: ChatRowSources;
}): ReadonlyArray<ChatsListEntry> {
  const lead: ChatsListEntry[] = [];
  const recent: ChatEntry[] = [];
  const away: ChatsListEntry[] = [];
  let rows: Array<ChatsListEntry> = lead;
  for (const entry of buildChatsList({ ...input, folds: "open" })) {
    if (entry.type === "section") {
      const { kind } = entry.section;
      rows =
        kind === "needs" || kind === "pinned"
          ? lead
          : kind === "snoozed" || kind === "settled"
            ? away
            : recent;
    } else rows.push(entry.type === "chat" ? { ...entry, compact: false } : entry);
  }
  recent.sort(
    (left, right) => Date.parse(right.item.activityAt) - Date.parse(left.item.activityAt),
  );
  return [...lead, ...recent, ...away];
}

/** How many waiting chats Home keeps in front once the rest fold. */
const HOME_NEEDS_SHOWN = 3;
/** A row that hides one chat takes the room of that chat, so it hides two at least. */
const HOME_NEEDS_HIDDEN = 2;

export type HomeEntry =
  | ChatsListEntry
  | {
      readonly type: "needs-more";
      readonly key: string;
      /** The chats behind it. */
      readonly folded: ReadonlySet<string>;
    };

const NO_PARENTS: ReadonlySet<string> = new Set();

/**
 * Home's list with only its newest waiting chats in front, so a morning's worth of them never
 * pushes the chat just used off the first screen. Four all show. The row for the rest stays under
 * the first three; open, the rest follow it.
 */
export function foldHomeNeeds(
  entries: ReadonlyArray<ChatsListEntry>,
  open: boolean,
): ReadonlyArray<HomeEntry> {
  // Needs you leads the list, so its rows are the ones before the first that doesn't wait.
  const end = entries.findIndex(
    (entry) =>
      entry.type !== "chat" ||
      (entry.state.tone !== "needs" && !timelineRaisesHand(entry.item, NO_PARENTS)),
  );
  const count = (end === -1 ? entries.length : end) - HOME_NEEDS_SHOWN;
  if (count < HOME_NEEDS_HIDDEN) return entries;
  const folded = new Set(
    entries.slice(HOME_NEEDS_SHOWN, HOME_NEEDS_SHOWN + count).map((entry) => entry.key),
  );
  return [
    ...entries.slice(0, HOME_NEEDS_SHOWN),
    { type: "needs-more", key: "needs-more", folded },
    ...entries.slice(open ? HOME_NEEDS_SHOWN : HOME_NEEDS_SHOWN + count),
  ];
}

/**
 * The account disc's symbol: the first name's initial in a circle (SF Symbols draws a-z), else a
 * person, as an account button with no picture shows. While a machine is in trouble it wears the
 * system's badge, as Settings does for a full iPhone.
 */
export function homeAccountSymbol(firstName: string | null, trouble = false): string {
  if (trouble) return "person.crop.circle.badge.exclamationmark";
  const initial = firstName?.trim().normalize("NFD").charAt(0).toLowerCase() ?? "";
  return /^[a-z]$/.test(initial) ? `${initial}.circle` : "person.crop.circle";
}
