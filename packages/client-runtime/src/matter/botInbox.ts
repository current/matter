import type { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { MatterBotCard } from "@t3tools/contracts/matterBotCards";
import {
  MatterBotInboxReply,
  MatterBotInboxSnooze,
  MatterBotNotifyLevel,
  type MatterBotInbox,
} from "@t3tools/contracts/matterBotInbox";
import { matterBotMainThreadId } from "@t3tools/contracts/matterNativeBots";
import { matterBotFamilyBotId } from "@t3tools/contracts/orchestrationV2";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import type { EnvironmentThreadShell } from "../state/models.ts";
import type {
  PendingThreadRequests,
  ThreadPendingApproval,
  ThreadPendingUserInput,
} from "../state/threadRequests.ts";
import { botPinKey } from "./botPins.ts";

export const BOT_INBOX_PATH = "/api/mattr/native-bots/inbox";

const Envelope = Schema.Struct({
  cards: Schema.Array(Schema.Unknown),
  snoozes: Schema.Array(MatterBotInboxSnooze),
  notifications: Schema.Record(Schema.String, MatterBotNotifyLevel),
  replies: Schema.Array(MatterBotInboxReply),
});
const decodeEnvelope = Schema.decodeUnknownSync(Envelope);
const decodeCard = Schema.decodeUnknownOption(MatterBotCard);

/** A card kind this client can't draw (a newer host's) is left out, not the whole inbox. */
export function decodeBotInbox(raw: unknown): MatterBotInbox {
  const envelope = decodeEnvelope(raw);
  return {
    ...envelope,
    cards: envelope.cards.flatMap((card) => Option.toArray(decodeCard(card))),
  };
}

/** What the inbox reads of a connected bot; `bot` is the client's own richer one. */
export interface BotInboxBot<Bot> {
  readonly environmentId: EnvironmentId;
  readonly botId: string;
  /** The site its browser waits on, and since when (older hosts send no time). */
  readonly signInSite: string | null;
  readonly signInAt: string | null;
  readonly bot: Bot;
}

/** One thing a bot waits on the user for, on one computer. */
export type BotInboxItem<Bot> = {
  /** The item's identity across computers: its computer and its key. */
  readonly id: string;
  /** The snooze key, unique on its computer. */
  readonly key: string;
  readonly environmentId: EnvironmentId;
  readonly botId: string;
  readonly bot: Bot;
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

/** The bot chats with a request open, by their summaries; details come from their own streams. */
export function askingBotChats(shells: ReadonlyArray<EnvironmentThreadShell>) {
  return shells.filter(
    (thread) =>
      (thread.hasPendingApprovals || thread.hasPendingUserInput) &&
      thread.archivedAt === null &&
      matterBotFamilyBotId(thread) !== null,
  );
}

export function buildBotInboxItems<Bot>(input: {
  /** Each computer's inbox; one whose last read failed is left out, as its cards may be old. */
  readonly inboxes: ReadonlyMap<EnvironmentId, MatterBotInbox>;
  /** Snoozes hold through a failed read. */
  readonly snoozes: ReadonlyMap<EnvironmentId, MatterBotInbox["snoozes"]>;
  /** Connected bots only. */
  readonly bots: ReadonlyArray<BotInboxBot<Bot>>;
  readonly asking: ReadonlyArray<EnvironmentThreadShell>;
  /** Beside `asking`, by index. */
  readonly details: ReadonlyArray<PendingThreadRequests | null>;
  readonly nowMs: number;
}): BotInboxItem<Bot>[] {
  const botByKey = new Map(
    input.bots.map((bot) => [botPinKey(bot.environmentId, bot.botId), bot] as const),
  );
  const items: BotInboxItem<Bot>[] = [];
  const base = (bot: BotInboxBot<Bot>, key: string) => {
    const until = input.snoozes.get(bot.environmentId)?.find((snooze) => snooze.key === key)?.until;
    return {
      id: `${bot.environmentId}/${key}`,
      key,
      environmentId: bot.environmentId,
      botId: bot.botId,
      bot: bot.bot,
      snoozedUntil: until && Date.parse(until) > input.nowMs ? until : null,
    };
  };
  for (const [environmentId, inbox] of input.inboxes) {
    for (const card of inbox.cards) {
      const bot = botByKey.get(botPinKey(environmentId, card.botId));
      if (!bot) continue;
      items.push({
        ...base(bot, `card:${card.id}`),
        kind: "card",
        card,
        threadId: card.threadId as ThreadId,
        createdAt: card.createdAt,
      });
    }
  }
  input.asking.forEach((chat, index) => {
    const botId = matterBotFamilyBotId(chat);
    const bot = botId ? botByKey.get(botPinKey(chat.environmentId, botId)) : undefined;
    const details = input.details[index];
    if (!botId || !bot || !details) return;
    // In a chat under the bot's (a subagent, a room delivery) a request waits only while the run
    // that raised it goes; Main and topics always count (as the host judges, requestWaiting.ts).
    const own = chat.id === matterBotMainThreadId(botId) || chat.id.startsWith("matter-topic-");
    const started = chat.runtime?.activityStartedAt;
    const live = (createdAt: string) =>
      own || (started !== null && (!started || createdAt >= started));
    for (const approval of details.approvals.filter((entry) => live(entry.createdAt))) {
      items.push({
        ...base(bot, `request:${chat.id}:${approval.requestId}`),
        kind: "approval",
        approval,
        threadId: chat.id,
        chatTitle: chat.title,
        createdAt: approval.createdAt,
      });
    }
    for (const request of details.userInputs.filter((entry) => live(entry.createdAt))) {
      items.push({
        ...base(bot, `request:${chat.id}:${request.requestId}`),
        kind: "question",
        input: request,
        threadId: chat.id,
        chatTitle: chat.title,
        createdAt: request.createdAt,
      });
    }
  });
  for (const bot of botByKey.values()) {
    if (!bot.signInSite) continue;
    // Per hold, so a snooze of one sign-in never quiets the next.
    items.push({
      ...base(bot, `signin:${bot.botId}${bot.signInAt ? `:${bot.signInAt}` : ""}`),
      kind: "signin",
      site: bot.signInSite,
      threadId: matterBotMainThreadId(bot.botId),
      // A computer waiting on a sign-in blocks the bot's work: it leads.
      createdAt: "9999",
    });
  }
  return items.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

/**
 * Which bots the inbox marks, by pin key: `needsBots` have something that waits now, and
 * `snoozedBots` only things the user snoozed, which quiets their mark.
 */
export function botInboxMarks(
  items: ReadonlyArray<Pick<BotInboxItem<unknown>, "environmentId" | "botId" | "snoozedUntil">>,
): { readonly needsBots: ReadonlySet<string>; readonly snoozedBots: ReadonlySet<string> } {
  const keyOf = (item: (typeof items)[number]) => botPinKey(item.environmentId, item.botId);
  const needsBots = new Set(items.filter((item) => item.snoozedUntil === null).map(keyOf));
  return {
    needsBots,
    snoozedBots: new Set(items.map(keyOf).filter((key) => !needsBots.has(key))),
  };
}
