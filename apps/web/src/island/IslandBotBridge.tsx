import { useAtomValue } from "@effect/atom-react";
import { matterBotAvatarColorHex } from "@t3tools/client-runtime/matter/bot-avatar";
import { threadKey } from "@t3tools/client-runtime/state/entities";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import {
  AuthOrchestrationOperateScope,
  AuthOrchestrationReadScope,
  ThreadId,
  type BotIdentity,
  type DesktopBridge,
  type EnvironmentId,
} from "@t3tools/contracts";
import { useNavigate } from "@tanstack/react-router";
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
import { matterBotsApi } from "../components/bots/matter/matterBotsApi";
import { botNeedsAttention } from "../components/sidebar/matter/matterBots.logic";
import { useClientSettings } from "../hooks/useSettings";
import { useStableCallback } from "../hooks/useStableCallback";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { readThreadShell } from "../state/entities";
import {
  readEnvironment,
  readPrimaryEnvironmentId,
  usePrimaryEnvironment,
} from "../state/environments";
import {
  readEnvironmentScope,
  readPreparedConnection,
  useEnvironmentsWithScope,
} from "../state/session";
import { liveShellEnvironmentIdsAtom } from "../state/shell";
import { threadEnvironment } from "../state/threads";
import { useAtomCommand } from "../state/use-atom-command";
import { currentBotCommand, islandBotKey, islandBotState } from "./islandBots";
import { getIslandSettings } from "./islandSettingsStore";

function botFace(bot: BotIdentity) {
  if (bot.providerId !== "matter") return null;
  const { avatar } = matterBotIdentityFace(bot);
  return avatar.kind === "mascot"
    ? { shape: avatar.shape, color: matterBotAvatarColorHex(avatar.color) }
    : null;
}

const rank = { "needs-you": 0, working: 1, waiting: 2, error: 3, idle: 4, offline: 5 };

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
  const interrupt = useAtomCommand(threadEnvironment.interruptTurn, { reportFailure: false });
  const targets = new Map<string, { bot: BotIdentity; environmentId: EnvironmentId }>();
  const rows: IslandBot[] = [];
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
    const writable = !!shell && canOperate.has(environmentId);
    const label =
      status === "needs-you"
        ? gt`Needs you`
        : status === "waiting"
          ? gt({ context: "bot state" })`Waiting`
          : status === "offline"
            ? gt`Offline`
            : status === "working"
              ? gt`Working`
              : m(BOT_ACTIVITY_LABELS[bot.status]);
    rows.push({
      key,
      name: bot.name,
      host,
      face: botFace(bot),
      state: status,
      label,
      canReply: writable && status === "idle" && bot.status === "idle",
      runId: writable && status === "working" ? (shell.runtime?.activeRunId ?? null) : null,
    });
    targets.set(key, { bot, environmentId });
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
  rows.sort((a, b) => rank[a.state] - rank[b.state]);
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
      prepared.environmentId !== environmentId ||
      !prepared.httpBaseUrl.trim() ||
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
    const command = currentBotCommand(
      action,
      environmentId,
      bot,
      fresh,
      readThreadShell({ environmentId, threadId: fresh.mainThreadId }),
    );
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
      if (!target || !getIslandSettings().enabled) return;
      const { bot, environmentId } = target;
      if (
        !readEnvironment(environmentId)?.entry.enabled ||
        !readEnvironmentScope(environmentId, AuthOrchestrationReadScope)
      )
        return;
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
