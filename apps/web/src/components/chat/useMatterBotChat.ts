import type {
  EnvironmentThreadShell,
  EnvironmentThreadOutline,
} from "@t3tools/client-runtime/state/models";
import { AuthOrchestrationReadScope } from "@t3tools/contracts/auth";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { MatterBot, matterBotMainThreadId } from "@t3tools/contracts/matterNativeBots";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { useGT } from "gt-react";
import { useEffect, useState } from "react";

import { matterApiConfigFor, type MatterApiConfig } from "../../addons/matterApi";
import { useLiveRefresh } from "../../hooks/useLiveRefresh";
import { useQuietThreadShell } from "../../state/entities";
import { useEnvironment } from "../../state/environments";
import { useEnvironmentShellStatus } from "../../state/shell";
import { roomHistoryAccess } from "../bots/matter/matterBotRoomView";
import { useEnvironmentScope, usePreparedConnection } from "../../state/session";
import { subscribeBotEvents } from "../bots/botsStore";
import { botChatBelongsTo, topicsForBot } from "../bots/matter/matterBotTopics.logic";
import {
  matterBotsApi,
  useMatterBotsQuery,
  useMatterBotsRevision,
} from "../bots/matter/matterBotsApi";

const isBotId = Schema.is(MatterBot.fields.id);

export function matterBotChatTarget(thread: EnvironmentThreadShell | null) {
  const root = thread?.lineage.rootThreadId;
  if (!thread || !root?.startsWith("matter-bot-")) return null;
  const botId = root.slice("matter-bot-".length);
  const main = { environmentId: thread.environmentId, threadId: root };
  if (!isBotId(botId) || !botChatBelongsTo(thread, main, null)) return null;
  const topic = thread.id === root ? undefined : thread.id;
  if (topic !== undefined && !topic.startsWith("matter-topic-")) return null;
  return { main, botId, topic, projectId: thread.projectId };
}

type BotChatTarget = NonNullable<ReturnType<typeof matterBotChatTarget>>;

export async function readMatterBotChat(
  config: MatterApiConfig,
  target: BotChatTarget,
  signal: AbortSignal,
) {
  const { main, botId, topic, projectId } = target;
  const link = {
    to: "/bots/matter/$botId" as const,
    params: { botId },
    search: { environmentId: main.environmentId, ...(topic === undefined ? {} : { topic }) },
  };
  if (topic !== undefined) {
    const result = await matterBotsApi.topics(config, botId, signal);
    const row = topicsForBot(result, main, botId)?.find((entry) => entry.threadId === topic);
    if (!row) return null;
    return { link, paused: row.activity === "offline" };
  }
  const bot = await matterBotsApi.get(config, botId, signal);
  if (
    bot.id !== botId ||
    bot.mainThreadId !== main.threadId ||
    bot.archivedAt !== null ||
    (bot.projectId !== null && bot.projectId !== projectId)
  )
    return null;
  return { link, paused: !bot.enabled || bot.activity === "offline" };
}

export function useMatterBotChat(
  thread: EnvironmentThreadShell | null,
  discussion: {
    readonly ref: ScopedThreadRef;
    readonly canOperate: boolean;
    readonly botId: string;
    readonly detail: EnvironmentThreadOutline | null;
  } | null,
) {
  const gt = useGT();
  const target = discussion ? null : matterBotChatTarget(thread);
  const roomHost = discussion?.ref.environmentId ?? null;
  const host = roomHost ?? target?.main.environmentId ?? null;
  const connection = useEnvironment(roomHost)?.connection;
  const live = useEnvironmentShellStatus(roomHost) === "live";
  const canRead = useEnvironmentScope(host, AuthOrchestrationReadScope);
  const prepared = Option.getOrNull(usePreparedConnection(host));
  const main = useQuietThreadShell(
    discussion && canRead
      ? {
          environmentId: discussion.ref.environmentId,
          threadId: matterBotMainThreadId(discussion.botId),
        }
      : null,
  );
  const config =
    target && canRead && prepared && prepared.environmentId === host && prepared.httpBaseUrl.trim()
      ? matterApiConfigFor(prepared)
      : null;
  const revision = useMatterBotsRevision();
  const [refresh, setRefresh] = useState(0);
  useLiveRefresh(() => setRefresh((value) => value + 1), {
    enabled: config !== null,
    intervalMs: 30_000,
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the primary host's Bots stream also reports changes made on another device
  useEffect(() => {
    if (!config) return;
    return subscribeBotEvents((event) => {
      if (event.type === "bots-changed" && event.providerId === "matter")
        setRefresh((value) => value + 1);
    });
  }, [config]);

  // The query retains the last answer during refresh. Never reuse it for another chat or host.
  const key = target && config ? JSON.stringify([target, revision]) : null;
  const query = useMatterBotsQuery(key && JSON.stringify([key, refresh]), async (signal) => {
    if (!config || !target) return null;
    const chat = await readMatterBotChat(
      config,
      target,
      AbortSignal.any([signal, AbortSignal.timeout(15_000)]),
    );
    return { key, chat };
  });
  if (discussion) {
    const { ref, canOperate, detail } = discussion;
    const room = roomHistoryAccess(ref, thread, main, detail, {
      canRead:
        canRead &&
        prepared?.environmentId === ref.environmentId &&
        !!prepared.httpBaseUrl.trim() &&
        connection?.phase === "connected" &&
        !connection.awaitingApproval &&
        live,
      canOperate,
    });
    return {
      reason: gt`Send messages in the discussion.`,
      link: null,
      checking: false,
      room,
    };
  }
  if (!target) return { reason: null, link: null, checking: false, room: null };
  const chat = key && !query.error && query.data?.key === key ? query.data.chat : null;
  if (!chat)
    return {
      room: null,
      checking: query.loading,
      reason: query.loading ? gt`Checking…` : gt`This bot isn't available`,
      link: null,
    };
  return {
    checking: false,
    room: null,
    reason: chat.paused ? gt`This bot is paused.` : null,
    link: chat.link,
  };
}
