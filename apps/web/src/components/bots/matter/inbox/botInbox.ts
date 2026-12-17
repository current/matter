import { useAtomValue } from "@effect/atom-react";
import { botPinKey } from "@t3tools/client-runtime/matter/bot-pins";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import type {
  PendingThreadRequests,
  ThreadPendingApproval,
  ThreadPendingUserInput,
} from "@t3tools/client-runtime/state/thread-requests";
import {
  matterBotFamilyBotId,
  matterBotMainThreadId,
  type EnvironmentId,
  type MatterBotCard,
  type MatterBotNotifyLevel,
  type ThreadId,
} from "@t3tools/contracts";
import { Atom } from "effect/reactivity";

import { environmentThreadDetails, environmentThreadShells } from "../../../../state/threads";
import { useBotsState } from "../../botsStore";
import { type NativeCrewBot, useMatterBotRoster } from "../matterBotHosts";
import type { HostInbox } from "./botInboxStore";
import { useBotInboxHosts } from "./botInboxStore";

/** One thing a bot waits on the user for, on one computer. */
export type BotInboxItem = {
  /** The item's identity across computers: its computer and its key. */
  readonly id: string;
  /** The snooze key, unique on its computer. */
  readonly key: string;
  readonly environmentId: EnvironmentId;
  readonly botId: string;
  readonly bot: NativeCrewBot;
  /** The chat that asks; Open in chat goes there. */
  readonly threadId: ThreadId;
  readonly createdAt: string;
  readonly snoozedUntil: string | null;
} & (
  | { readonly kind: "card"; readonly card: MatterBotCard }
  | {
      readonly kind: "approval";
      readonly approval: ThreadPendingApproval;
      readonly chatTitle: string;
    }
  | {
      readonly kind: "question";
      readonly input: ThreadPendingUserInput;
      readonly chatTitle: string;
    }
  | { readonly kind: "signin"; readonly site: string }
);

const botInboxItemId = (environmentId: EnvironmentId, key: string) => `${environmentId}/${key}`;

const inboxBotKey = (item: Pick<BotInboxItem, "environmentId" | "botId">) =>
  botPinKey(item.environmentId, item.botId);

export function botNotifyLevel(
  hosts: ReadonlyMap<EnvironmentId, HostInbox>,
  environmentId: EnvironmentId,
  botId: string,
): MatterBotNotifyLevel {
  return hosts.get(environmentId)?.inbox?.notifications[botId] ?? "all";
}

/** The bot chats with a request open, by their summaries; details come from their own streams. */
function askingChats(shells: ReadonlyArray<EnvironmentThreadShell>) {
  return shells.filter(
    (thread) =>
      (thread.hasPendingApprovals || thread.hasPendingUserInput) &&
      thread.archivedAt === null &&
      matterBotFamilyBotId(thread) !== null,
  );
}

const askingKey = (chats: ReadonlyArray<EnvironmentThreadShell>) =>
  chats.map((chat) => `${chat.environmentId}\u0000${chat.id}`).join("\u0001");

// The details of every asking chat, as one value: one subscription however many chats ask.
const requestDetails = Atom.family((key: string) =>
  Atom.make((get) =>
    key === ""
      ? []
      : key.split("\u0001").map((part) => {
          const [environmentId, threadId] = part.split("\u0000") as [EnvironmentId, ThreadId];
          return get(environmentThreadDetails.pendingRequestsAtom({ environmentId, threadId }));
        }),
  ),
);

const EMPTY: ReadonlyArray<PendingThreadRequests | null> = [];

export interface BotInboxModel {
  readonly items: ReadonlyArray<BotInboxItem>;
  readonly hosts: ReadonlyMap<EnvironmentId, HostInbox>;
  readonly bots: ReadonlyArray<NativeCrewBot>;
  /** Items not snoozed. */
  readonly count: number;
  /** Items not snoozed, by kind. */
  readonly kinds: Readonly<Record<BotInboxItem["kind"], number>>;
  /** Bots with an item not snoozed, by their pin key. */
  readonly needsBots: ReadonlySet<string>;
  /** Bots whose every item is snoozed, by their pin key: Crew quiets their mark too. */
  readonly snoozedBots: ReadonlySet<string>;
  readonly loading: boolean;
}

function buildBotInboxItems(input: {
  readonly hosts: ReadonlyMap<EnvironmentId, HostInbox>;
  readonly bots: ReadonlyArray<NativeCrewBot>;
  readonly asking: ReadonlyArray<EnvironmentThreadShell>;
  readonly details: ReadonlyArray<PendingThreadRequests | null>;
  readonly nowMs: number;
}): BotInboxItem[] {
  const botByKey = new Map(
    input.bots
      .filter((bot) => !bot.disconnected)
      .map((bot) => [botPinKey(bot.environmentId, bot.remoteBotId), bot] as const),
  );
  const items: BotInboxItem[] = [];
  const snoozed = (environmentId: EnvironmentId, key: string) => {
    const until = input.hosts.get(environmentId)?.inbox?.snoozes.find((s) => s.key === key)?.until;
    return until && Date.parse(until) > input.nowMs ? until : null;
  };
  for (const [environmentId, host] of input.hosts) {
    // After a failed read the cards are what the host said before; the page says it can't be read.
    for (const card of host.status === "ready" ? (host.inbox?.cards ?? []) : []) {
      const bot = botByKey.get(botPinKey(environmentId, card.botId));
      if (!bot) continue;
      const key = `card:${card.id}`;
      items.push({
        id: botInboxItemId(environmentId, key),
        key,
        kind: "card",
        card,
        environmentId,
        botId: card.botId,
        bot,
        threadId: card.threadId as ThreadId,
        createdAt: card.createdAt,
        snoozedUntil: snoozed(environmentId, key),
      });
    }
  }
  input.asking.forEach((chat, index) => {
    const botId = matterBotFamilyBotId(chat);
    const bot = botId ? botByKey.get(botPinKey(chat.environmentId, botId)) : undefined;
    const details = input.details[index];
    if (!botId || !bot || !details) return;
    const base = { environmentId: chat.environmentId, botId, bot, threadId: chat.id };
    // In a chat under the bot's (a subagent, a room delivery) a request waits only while the run
    // that raised it goes; Main and topics always count (as the host judges, requestWaiting.ts).
    const own = chat.id === matterBotMainThreadId(botId) || chat.id.startsWith("matter-topic-");
    const started = chat.runtime?.activityStartedAt;
    const live = (createdAt: string) =>
      own || (started !== null && (!started || createdAt >= started));
    for (const approval of details.approvals.filter((entry) => live(entry.createdAt))) {
      const key = `request:${chat.id}:${approval.requestId}`;
      items.push({
        ...base,
        id: botInboxItemId(chat.environmentId, key),
        key,
        kind: "approval",
        approval,
        chatTitle: chat.title,
        createdAt: approval.createdAt,
        snoozedUntil: snoozed(chat.environmentId, key),
      });
    }
    for (const request of details.userInputs.filter((entry) => live(entry.createdAt))) {
      const key = `request:${chat.id}:${request.requestId}`;
      items.push({
        ...base,
        id: botInboxItemId(chat.environmentId, key),
        key,
        kind: "question",
        input: request,
        chatTitle: chat.title,
        createdAt: request.createdAt,
        snoozedUntil: snoozed(chat.environmentId, key),
      });
    }
  });
  for (const bot of botByKey.values()) {
    const site = bot.metadata["signInSite"];
    if (typeof site !== "string" || !site) continue;
    // Per hold, so a snooze of one sign-in never quiets the next (older hosts send no time).
    const at = bot.metadata["signInAt"];
    const key = `signin:${bot.remoteBotId}${typeof at === "string" && at ? `:${at}` : ""}`;
    items.push({
      id: botInboxItemId(bot.environmentId, key),
      key,
      kind: "signin",
      site,
      environmentId: bot.environmentId,
      botId: bot.remoteBotId,
      bot,
      threadId: matterBotMainThreadId(bot.remoteBotId),
      // A computer waiting on a sign-in blocks the bot's work: it leads.
      createdAt: "9999",
      snoozedUntil: snoozed(bot.environmentId, key),
    });
  }
  return items.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

/** The bots' inbox across every connected computer, live while its hosts are held. */
export function useBotInbox(nowMs: number): BotInboxModel {
  const hosts = useBotInboxHosts();
  const { bots } = useMatterBotRoster(useBotsState());
  const asking = askingChats(useAtomValue(environmentThreadShells.threadShellsAtom));
  const details = useAtomValue(requestDetails(askingKey(asking))) ?? EMPTY;
  const items = buildBotInboxItems({ hosts, bots, asking, details, nowMs });
  const awake = items.filter((item) => item.snoozedUntil === null);
  const needsBots = new Set(awake.map(inboxBotKey));
  const kinds = { card: 0, approval: 0, question: 0, signin: 0 };
  for (const item of awake) kinds[item.kind] += 1;
  return {
    items,
    hosts,
    bots,
    count: awake.length,
    kinds,
    needsBots,
    snoozedBots: new Set(items.map(inboxBotKey).filter((key) => !needsBots.has(key))),
    loading: [...hosts.values()].some((host) => host.status === "loading"),
  };
}
