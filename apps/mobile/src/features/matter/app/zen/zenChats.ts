import { botPinKey } from "@t3tools/client-runtime/matter/bot-pins";
import { machineNames } from "@t3tools/client-runtime/matter/host-label";
import type { MatterThreadItem } from "@t3tools/client-runtime/matter/timeline-feed";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import {
  isMatterBotTopicThreadId,
  matterBotMainThreadId,
} from "@t3tools/contracts/matterNativeBots";
import { isListedThreadLineage, isMatterBotDirectChat } from "@t3tools/contracts/orchestrationV2";

import { scopedThreadKey } from "../../../../lib/scopedEntities";
import type { MachineBot } from "../api/matterBots";
import { botConversationTarget } from "../bots/botTopics";

export const CHATS = "chats";

export interface ZenChat {
  readonly key: string;
  readonly ref: MatterThreadItem["ref"];
  readonly title: string;
  readonly detail: string;
  readonly identity: string;
  readonly snoozed: boolean;
  readonly main: boolean;
  readonly time: number;
  readonly completedRunId: string | null;
  readonly group: string;
}

export interface ZenGroup {
  readonly key: string;
  readonly name: string;
  readonly identity: string;
  readonly machine: string | null;
  readonly owner: MachineBot | null;
  readonly writable: boolean;
  readonly chats: readonly ZenChat[];
}

function normalized(text: string) {
  return text.trim().normalize().toLowerCase();
}

export function groupZenChats(input: {
  readonly items: readonly MatterThreadItem[];
  readonly shellByKey: ReadonlyMap<string, EnvironmentThreadShell>;
  readonly bots: readonly MachineBot[];
  /** Every machine this device knows: a name is told apart from all of them. */
  readonly labels: ReadonlyMap<EnvironmentId, string>;
  readonly online: ReadonlySet<EnvironmentId>;
  readonly writable: ReadonlySet<EnvironmentId>;
  readonly main: string;
  readonly chats: string;
  readonly untitled: string;
  readonly canStartChat: boolean;
}) {
  const { labels, online, shellByKey } = input;
  const bots = input.bots.filter(
    ({ bot, environmentId }) =>
      online.has(environmentId) &&
      bot.archivedAt === null &&
      bot.mainThreadId === matterBotMainThreadId(bot.id),
  );
  const hosts = machineNames(labels);
  const names = new Map<string, MachineBot[]>();
  for (const owner of bots) {
    const key = normalized(owner.bot.name);
    const others = names.get(key) ?? [];
    others.push(owner);
    names.set(key, others);
  }
  const ordinary = {
    key: CHATS,
    name: input.chats,
    identity: input.chats,
    machine: null,
    owner: null,
    writable: input.canStartChat,
    chats: new Array<ZenChat>(),
  };
  const byRoot = new Map(
    bots.map((owner) => {
      const { bot, environmentId } = owner;
      const key = botPinKey(environmentId, bot.id);
      const peers = names.get(normalized(bot.name))!;
      const handle = normalized(bot.handle);
      const showHandle =
        peers.some((other) => normalized(other.bot.handle) !== handle) ||
        normalized(bot.name) === normalized(input.chats);
      const showHost = peers.some(
        (other) => other.environmentId !== environmentId && normalized(other.bot.handle) === handle,
      );
      const host = hosts.get(environmentId)!;
      const name = [bot.name, showHandle ? "@" + bot.handle : null, showHost ? host.short : null]
        .filter(Boolean)
        .join(" · ");
      const root = scopedThreadKey(environmentId, matterBotMainThreadId(bot.id));
      return [
        root,
        {
          key,
          name,
          identity: [bot.name, "@" + bot.handle, host.full].join(", "),
          machine: host.full,
          owner,
          writable: bot.enabled && input.writable.has(environmentId),
          chats: new Array<ZenChat>(),
        },
      ];
    }),
  );
  const recent: ZenChat[] = [];
  const projects = new Map<string, Set<EnvironmentId>>();

  for (const item of input.items) {
    const { environmentId, threadId } = item.ref;
    const shell = shellByKey.get(item.key);
    if (
      !shell ||
      !online.has(environmentId) ||
      item.settled ||
      item.parentKey !== null ||
      shell.archivedAt !== null ||
      shell.deletedAt !== null ||
      !isListedThreadLineage(shell.lineage) ||
      shell.delegatedFrom != null ||
      shell.handoff?.state === "departed"
    )
      continue;

    const root = scopedThreadKey(environmentId, shell.lineage.rootThreadId);
    const group = byRoot.get(root);
    const main = group?.owner.bot.mainThreadId === threadId;
    if (group) {
      const { owner } = group;
      if (main) {
        if (
          !isMatterBotDirectChat(shell.source, threadId) ||
          (owner.bot.projectId !== null && owner.bot.projectId !== shell.projectId)
        )
          continue;
      } else if (!botConversationTarget(owner, threadId, shell, shellByKey.get(root) ?? null))
        continue;
    } else if (
      // A missing roster entry or a family still loading must never turn into an ordinary chat.
      item.botId != null ||
      isMatterBotTopicThreadId(threadId)
    )
      continue;
    const detail = group?.name ?? item.projectName ?? item.providerName ?? input.chats;
    if (!group && hosts.size > 1) {
      const machines = projects.get(detail) ?? new Set<EnvironmentId>();
      machines.add(environmentId);
      projects.set(detail, machines);
    }
    const chat: ZenChat = {
      key: item.key,
      ref: item.ref,
      main,
      snoozed: item.snoozed,
      title: main ? input.main : item.title.trim() || input.untitled,
      detail,
      identity: group?.identity ?? [detail, hosts.get(environmentId)!.full].join(", "),
      time: Date.parse(item.activityAt),
      completedRunId: shell.latestRun?.status === "completed" ? shell.latestRun.runId : null,
      group: group?.key ?? CHATS,
    };
    (group ?? ordinary).chats.push(chat);
    if (group && !item.snoozed) recent.push(chat);
  }
  if (projects.size) {
    ordinary.chats = ordinary.chats.map((chat) =>
      projects.get(chat.detail)!.size > 1
        ? { ...chat, detail: [chat.detail, hosts.get(chat.ref.environmentId)!.short].join(" · ") }
        : chat,
    );
  }
  const newest = (a: ZenChat, b: ZenChat) => b.time - a.time;
  const groups = [ordinary, ...byRoot.values()];
  for (const group of groups) group.chats.sort(newest);
  recent.sort(newest);
  return {
    groups,
    recent: recent.length ? recent : ordinary.chats.filter((chat) => !chat.snoozed),
  };
}
