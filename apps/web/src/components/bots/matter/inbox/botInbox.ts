import { useAtomValue } from "@effect/atom-react";
import {
  askingBotChats,
  botInboxMarks,
  buildBotInboxItems,
  type BotInboxItem as SharedBotInboxItem,
} from "@t3tools/client-runtime/matter/bot-inbox";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import type { PendingThreadRequests } from "@t3tools/client-runtime/state/thread-requests";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { MatterBotNotifyLevel } from "@t3tools/contracts/matterBotInbox";
import * as Atom from "effect/reactivity/Atom";

import { environmentThreadDetails, environmentThreadShells } from "../../../../state/threads";
import { useBotsState } from "../../botsStore";
import { type NativeCrewBot, useMatterBotRoster } from "../matterBotHosts";
import type { HostInbox } from "./botInboxStore";
import { useBotInboxHosts } from "./botInboxStore";

/** One thing a bot waits on the user for, on one computer. */
export type BotInboxItem = SharedBotInboxItem<NativeCrewBot>;

export function botNotifyLevel(
  hosts: ReadonlyMap<EnvironmentId, HostInbox>,
  environmentId: EnvironmentId,
  botId: string,
): MatterBotNotifyLevel {
  return hosts.get(environmentId)?.inbox?.notifications[botId] ?? "all";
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

const textOf = (value: unknown) => (typeof value === "string" && value ? value : null);

function inboxesOf(
  hosts: ReadonlyMap<EnvironmentId, HostInbox>,
  include: (host: HostInbox) => boolean,
) {
  return new Map(
    [...hosts].flatMap(([environmentId, host]) =>
      host.inbox && include(host) ? [[environmentId, host.inbox] as const] : [],
    ),
  );
}

/** The bots' inbox across every connected computer, live while its hosts are held. */
export function useBotInbox(nowMs: number): BotInboxModel {
  const hosts = useBotInboxHosts();
  const { bots } = useMatterBotRoster(useBotsState());
  const asking = askingBotChats(useAtomValue(environmentThreadShells.threadShellsAtom));
  const details = useAtomValue(requestDetails(askingKey(asking))) ?? EMPTY;
  const items = buildBotInboxItems({
    // After a failed read the cards are what the host said before; the page says it can't be read.
    inboxes: inboxesOf(hosts, (host) => host.status === "ready"),
    snoozes: new Map(
      [...inboxesOf(hosts, () => true)].map(([environmentId, inbox]) => [
        environmentId,
        inbox.snoozes,
      ]),
    ),
    bots: bots.flatMap((bot) =>
      bot.disconnected
        ? []
        : [
            {
              environmentId: bot.environmentId,
              botId: bot.remoteBotId,
              signInSite: textOf(bot.metadata["signInSite"]),
              signInAt: textOf(bot.metadata["signInAt"]),
              bot,
            },
          ],
    ),
    asking,
    details,
    nowMs,
  });
  const awake = items.filter((item) => item.snoozedUntil === null);
  const kinds = { card: 0, approval: 0, question: 0, signin: 0 };
  for (const item of awake) kinds[item.kind] += 1;
  return {
    items,
    hosts,
    bots,
    count: awake.length,
    kinds,
    ...botInboxMarks(items),
    loading: [...hosts.values()].some((host) => host.status === "loading"),
  };
}
