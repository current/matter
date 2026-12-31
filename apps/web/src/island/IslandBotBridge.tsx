import { useAtomValue } from "@effect/atom-react";
import { matterBotAvatarColorHex } from "@t3tools/client-runtime/matter/bot-avatar";
import { threadKey } from "@t3tools/client-runtime/state/entities";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { AuthOrchestrationOperateScope, AuthOrchestrationReadScope } from "@t3tools/contracts/auth";
import { ThreadId, type EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { DesktopBridge } from "@t3tools/contracts/ipc";
import type { BotIdentity } from "@t3tools/contracts/matterBots";
import { matterBotMainThreadId } from "@t3tools/contracts/matterNativeBots";
import { useNavigate } from "@tanstack/react-router";
import * as Option from "effect/Option";
import * as Atom from "effect/reactivity/Atom";
import { useGT, useMessages } from "gt-react";
import { useEffect, useRef } from "react";

import type {
  IslandAction,
  IslandBot,
  IslandBotCommand,
  IslandBotPanel,
  IslandBotResult,
} from "../../../../matter/island/types";
import { enabledBotProviderAddonIds, isAddonEnabled, useAddonStore } from "../addons/addonStore";
import { matterApiConfigFor } from "../addons/matterApi";
import { BOT_ACTIVITY_LABELS } from "../components/bots/botActivity";
import { useBotsState } from "../components/bots/botsStore";
import { matterBotIdentityFace } from "../components/bots/matter/MatterBotIdentityAvatar";
import { matterBotLink, useMatterBotRoster } from "../components/bots/matter/matterBotHosts";
import { useMatterBotRoomsRevision } from "../components/bots/matter/matterBotRoomsApi";
import { matterBotsApi } from "../components/bots/matter/matterBotsApi";
import { botNeedsAttention, isPrimaryBot } from "../components/sidebar/matter/matterBots.logic";
import { useClientSettings } from "../hooks/useSettings";
import { useStableCallback } from "../hooks/useStableCallback";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { readThreadShell } from "../state/entities";
import { environmentAtomList, environmentIdsKey } from "../state/environmentAtomList";
import {
  readEnvironment,
  readPrimaryEnvironmentId,
  usePrimaryEnvironment,
} from "../state/environments";
import {
  environmentSession,
  readEnvironmentScope,
  readPreparedConnection,
  sessionHasScope,
  useEnvironmentsWithScope,
} from "../state/session";
import { environmentShell, liveShellEnvironmentIdsAtom } from "../state/shell";
import { threadEnvironment } from "../state/threads";
import { useAtomCommand } from "../state/use-atom-command";
import {
  createIslandBotHost,
  currentBotCommand,
  islandBotHostMatches,
  islandBotKey,
  islandBotMain,
  islandBotState,
  islandBotTopic,
} from "./islandBots";
import { getIslandSettings } from "./islandSettingsStore";

function botFace(bot: BotIdentity) {
  if (bot.providerId !== "matter") return null;
  const { avatar } = matterBotIdentityFace(bot);
  return avatar.kind === "mascot"
    ? { shape: avatar.shape, color: matterBotAvatarColorHex(avatar.color, true) }
    : null;
}

const islandAccess = Atom.family((id: EnvironmentId) =>
  Atom.make((get) => {
    if (
      get(environmentShell.statusAtom(id)) !== "live" ||
      !sessionHasScope(get(environmentSession.sessionStateAtom(id)), AuthOrchestrationReadScope)
    )
      return null;
    return Option.getOrNull(get(environmentSession.preparedConnectionValueAtom(id)));
  }),
);

const islandHosts = Atom.family((revision: number) =>
  environmentAtomList(
    "island-bots:" + revision,
    Atom.family((id: EnvironmentId) => createIslandBotHost(id, islandAccess(id))),
  ),
);

const rank = {
  "needs-you": 0,
  working: 1,
  waiting: 2,
  paused: 2,
  error: 3,
  idle: 4,
  stopped: 4,
  offline: 5,
};

function recentChats<T extends { state: keyof typeof rank; updatedAt: string }>(chats: T[]) {
  return chats
    .sort((a, b) => rank[a.state] - rank[b.state] || b.updatedAt.localeCompare(a.updatedAt))
    .slice(0, 2);
}

/** Only mounted while the panel has focus. Crew already owns the shared store and remote rosters. */
export function IslandBotBridge({
  bridge,
  mainShells,
  onPanel,
  onResult,
}: {
  bridge: NonNullable<DesktopBridge["island"]>;
  mainShells: ReadonlyMap<string, EnvironmentThreadShell>;
  onPanel: (panel: IslandBotPanel | null) => void;
  onResult: (result: IslandBotResult) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const navigate = useNavigate();
  const primary = usePrimaryEnvironment();
  const sendShortcut = useClientSettings((settings) => settings.sendShortcut);
  const state = useBotsState();
  const native = useMatterBotRoster(state);
  const providers = enabledBotProviderAddonIds(useAddonStore());
  const live = useAtomValue(liveShellEnvironmentIdsAtom);
  const canOperate = useEnvironmentsWithScope(native.bots, AuthOrchestrationOperateScope);
  const hostIds = native.roomHosts
    .filter((host) => !(host.primary && state.error))
    .map(({ environmentId }) => environmentId);
  const roomRevision = useMatterBotRoomsRevision();
  const hosts = useAtomValue(islandHosts(roomRevision)(environmentIdsKey(hostIds)));
  const connections = new Map(
    hosts.flatMap((entry) =>
      entry ? [[entry.prepared.environmentId, entry.prepared] as const] : [],
    ),
  );
  const interrupt = useAtomCommand(threadEnvironment.interruptTurn, { reportFailure: false });
  const targets = new Map<string, { bot: BotIdentity; environmentId: EnvironmentId }>();
  const leading = new Set<string>();
  const rows: IslandBot[] = [];
  const topics: (NonNullable<ReturnType<typeof islandBotTopic>> & { bot: BotIdentity })[] = [];
  const byMain = new Map<string, EnvironmentThreadShell[]>();
  for (const shell of mainShells.values()) {
    if (!shell.id.startsWith("matter-topic-")) continue;
    const root = threadKey({
      environmentId: shell.environmentId,
      threadId: shell.lineage.rootThreadId,
    });
    const group = byMain.get(root);
    if (group) group.push(shell);
    else byMain.set(root, [shell]);
  }
  const labels = {
    "needs-you": gt`Needs you`,
    waiting: gt({ context: "bot state" })`Waiting`,
    offline: gt`Offline`,
    working: gt`Working`,
    idle: m(BOT_ACTIVITY_LABELS.idle),
    error: m(BOT_ACTIVITY_LABELS.error),
    stopped: gt`Stopped`,
    paused: gt`Paused`,
  };
  const add = (
    bot: BotIdentity,
    environmentId: EnvironmentId,
    host: string,
    disconnected: boolean,
  ) => {
    const key = islandBotKey(environmentId, bot);
    const offline =
      disconnected ||
      !live.has(environmentId) ||
      (environmentId === primary?.environmentId && !!state.error);
    const shell =
      bot.providerId === "matter" && bot.defaultConversationId
        ? (mainShells.get(
            threadKey({ environmentId, threadId: ThreadId.make(bot.defaultConversationId) }),
          ) ?? null)
        : null;
    const status = islandBotState(
      bot,
      shell,
      botNeedsAttention(bot, state.pending) || !!bot.metadata["signInSite"],
      offline,
    );
    const main =
      shell && islandBotMain(bot, shell) && connections.has(environmentId) ? shell : null;
    let display = status;
    if (main && status !== "offline") {
      for (const candidate of byMain.get(threadKey({ environmentId, threadId: main.id })) ?? []) {
        const topic = islandBotTopic(bot, main, candidate);
        if (!topic) continue;
        topics.push({ ...topic, bot });
        // The roster reports the busiest chat. Keep its command guards while showing Main's own state.
        if (status === topic.state && !bot.metadata["signInSite"]) {
          display = islandBotState({ status: "idle" }, main, false, false);
        }
      }
    }
    const writable = !!main && canOperate.has(environmentId);
    const paused =
      !offline && bot.providerId === "matter" && bot.metadata["activity"] === "offline";
    const label = paused
      ? labels.paused
      : status === "idle"
        ? m(BOT_ACTIVITY_LABELS[bot.status])
        : labels[display];
    rows.push({
      key,
      name: main ? [bot.name, gt`Main`].join(" · ") : bot.name,
      host,
      face: botFace(bot),
      state: display,
      label,
      canReply: writable && status === "idle" && bot.status === "idle",
      runId: writable && status === "working" ? (main.runtime?.activeRunId ?? null) : null,
    });
    targets.set(key, { bot, environmentId });
    if (isPrimaryBot(bot)) leading.add(key);
  };
  for (const bot of native.bots) {
    add(bot, bot.environmentId, bot.hostLabel ?? primary?.label ?? "Matter", bot.disconnected);
  }
  if (primary) {
    for (const provider of state.providers) {
      if (provider.providerId === "matter" || !providers.includes(provider.addonId)) continue;
      for (const bot of state.botsByProvider[provider.providerId] ?? []) {
        add(bot, primary.environmentId, provider.displayName, provider.status.kind !== "connected");
      }
    }
  }
  const rooms = hosts.flatMap((entry) => entry?.rooms ?? []);
  const recent = [...recentChats(topics), ...recentChats(rooms)];
  const links = new Map<string, (typeof recent)[number]>();
  for (const chat of recent) {
    const host = native.roomHosts.find((h) => h.environmentId === chat.link.search.environmentId);
    if (!host) continue;
    links.set(chat.key, chat);
    rows.push({
      key: chat.key,
      name: ["bot" in chat ? chat.bot.name : gt`Room`, chat.title].join(" · "),
      host: host.label ?? primary?.label ?? "Matter",
      face: "bot" in chat ? botFace(chat.bot) : null,
      state: chat.state === "paused" ? "waiting" : chat.state === "stopped" ? "idle" : chat.state,
      label: labels[chat.state],
      canReply: false,
      runId: null,
    });
  }
  // Each computer's primary bot leads, as in Crew; the rest keep their urgency order.
  rows.sort(
    (a, b) =>
      Number(leading.has(b.key)) - Number(leading.has(a.key)) || rank[a.state] - rank[b.state],
  );
  const disconnected =
    state.error ||
    (primary && !live.has(primary.environmentId)) ||
    state.providers.some(
      (provider) => providers.includes(provider.addonId) && provider.status.kind !== "connected",
    );
  const panel =
    providers.length || native.openNewBot || rows.length
      ? {
          rows,
          sendShortcut,
          labels: {
            bots: gt`Bots`,
            threads: gt`Threads`,
            empty: disconnected
              ? gt`Disconnected`
              : providers.length && !state.loaded
                ? gt`Connecting…`
                : gt`No bots yet`,
            reply: gt`Reply`,
            stop: gt`Stop generation`,
            send: gt`Send`,
            cancel: gt`Cancel`,
            unavailable: gt`Open the chat to continue.`,
            sent: gt`Sent`,
            stopped: gt`Stop requested`,
            failed: gt`Check the chat before trying again.`,
          },
        }
      : null;

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- publish the focused panel through the host's throttled Electron snapshot
  useEffect(() => {
    onPanel(panel);
  }, [onPanel, panel]);

  const allowed = useStableCallback((action: IslandBotCommand) => {
    const row = rows.find((r) => r.key === action.key);
    return (
      getIslandSettings().enabled &&
      (action.type === "reply-bot"
        ? row?.canReply === true
        : !!row?.runId && row.runId === action.runId)
    );
  });
  const execute = async (action: IslandBotCommand) => {
    const target = targets.get(action.key);
    if (!target || !allowed(action)) return false;
    const { bot, environmentId } = target;
    const prepared = readPreparedConnection(environmentId);
    if (
      !prepared ||
      !islandBotHostMatches(environmentId, prepared) ||
      !readEnvironmentScope(environmentId, AuthOrchestrationOperateScope)
    )
      return false;
    const config = matterApiConfigFor(prepared);
    const fresh = await matterBotsApi.get(config, bot.remoteBotId);
    if (
      !allowed(action) ||
      readPreparedConnection(environmentId) !== prepared ||
      !readEnvironmentScope(environmentId, AuthOrchestrationOperateScope) ||
      !appAtomRegistry.get(liveShellEnvironmentIdsAtom).has(environmentId) ||
      (environmentId === readPrimaryEnvironmentId() && !isAddonEnabled("matter-bots")) ||
      !fresh.mainThreadId
    )
      return false;
    const main = readThreadShell({ environmentId, threadId: fresh.mainThreadId });
    if (!islandBotMain(bot, main)) return false;
    const command = currentBotCommand(action, environmentId, bot, fresh, main);
    if (!command) return false;
    if (command.type === "stop") {
      const result = await interrupt({ environmentId, input: command.input });
      return result._tag === "Success";
    }
    // Talk's guarded send also refuses a request raised during dispatch or on a linked machine.
    await matterBotsApi.message(config, bot.remoteBotId, command.text, "voice");
    return true;
  };
  const busy = useRef(false);
  const handle = useStableCallback((raw: unknown) => {
    if (!raw || typeof raw !== "object" || !("type" in raw)) return;
    const action = raw as IslandAction;
    if (action.type === "open-bot") {
      const target = targets.get(action.key);
      const chat = links.get(action.key);
      const environmentId = chat?.link.search.environmentId ?? target?.environmentId;
      if (!environmentId || !getIslandSettings().enabled) return;
      if (
        !readEnvironment(environmentId)?.entry.enabled ||
        !readEnvironmentScope(environmentId, AuthOrchestrationReadScope)
      )
        return;
      if (chat) {
        if (
          readPreparedConnection(environmentId) !== connections.get(environmentId) ||
          !appAtomRegistry.get(liveShellEnvironmentIdsAtom).has(environmentId) ||
          (environmentId === readPrimaryEnvironmentId() && !isAddonEnabled("matter-bots"))
        )
          return;
        if ("bot" in chat) {
          const main = readThreadShell({
            environmentId,
            threadId: matterBotMainThreadId(chat.bot.remoteBotId),
          });
          const shell = readThreadShell({ environmentId, threadId: chat.link.search.topic });
          if (!main || !shell || islandBotTopic(chat.bot, main, shell)?.key !== action.key) return;
        }
        void navigate(chat.link);
        return;
      }
      if (!target) return;
      const { bot } = target;
      if (bot.providerId === "matter") {
        void navigate(matterBotLink({ environmentId, remoteBotId: bot.remoteBotId }));
      } else if (environmentId === readPrimaryEnvironmentId()) {
        void navigate({
          to: "/bots/$providerId/$botId",
          params: { providerId: bot.providerId, botId: bot.remoteBotId },
        });
      }
      return;
    }
    if (action.type !== "stop-bot" && action.type !== "reply-bot") return;
    if (busy.current) return;
    busy.current = true;
    void execute(action)
      .catch(() => false)
      .then((ok) => {
        busy.current = false;
        onResult({ requestId: action.requestId, ok });
      });
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- listen for actions only while this island is open
  useEffect(() => bridge.onAction(handle), [bridge, handle]);
  return null;
}
