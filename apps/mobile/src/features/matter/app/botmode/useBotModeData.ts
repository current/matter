import { AuthOrchestrationOperateScope, AuthOrchestrationReadScope } from "@t3tools/contracts/auth";
import type { MatterBotActivity } from "@t3tools/contracts/matterNativeBots";
import { quietRunSince } from "@t3tools/client-runtime/state/thread-execution";
import { useAtomValue } from "@effect/atom-react";
import { useGT, useMessages } from "gt-react-native";
import { useState } from "react";
import { useColorScheme } from "react-native";

import { useMachineNames } from "../machines/useMachineNames";
import { useThreadShells } from "../../../../state/entities";
import { environmentServerConfigsAtom } from "../../../../state/server";
import { useEnvironmentsWithScope } from "../../../../state/session";
import { useWorkspaceEnvironments } from "../../../../state/workspace";
import {
  botQuietSince,
  liveBotActivity,
  matterBotsActions,
  useMatterBots,
} from "../api/matterBots";
import { BOT_STATE } from "../bots/CrewRowContent";
import { botsEmpty } from "../bots/botsEmpty";
import { useAddonMachines } from "../api/matterHttp";
import { useMachinesReach } from "../tasks/MachinesAway";
import { useMatterBotInbox } from "../api/matterBotInbox";
import { matterBotRoomsActions, useMatterBotRooms } from "../api/matterBotRooms";
import { useBotPins } from "../bots/botPins";
import { useBotRestingWords } from "../bots/useBotRestingText";
import { useChatsTimeline } from "../chats/useChatsTimeline";
import { useLatestReplies } from "../drawer/latestReplies";
import { matterStateWord } from "../ui/stateWords";
import { buildBotModeData } from "./botModeData";
import type { BotModeData } from "./botModeTypes";

/**
 * Everything Bot Mode's pages read, from one roster, one rooms poller and one timeline. The
 * machines follow the Bots roster's rules, so a page shows what that list would.
 */
export function useBotModeContext() {
  const gt = useGT();
  const m = useMessages();
  const configs = useAtomValue(environmentServerConfigsAtom);
  const dark = useColorScheme() === "dark";
  const roster = useMatterBots();
  const shells = useThreadShells();
  const resting = useBotRestingWords();
  const inbox = useMatterBotInbox();
  const pins = useBotPins();
  const replies = useLatestReplies();
  const environments = useWorkspaceEnvironments();
  const readable = useEnvironmentsWithScope(roster.machines, AuthOrchestrationReadScope);
  const writable = useEnvironmentsWithScope(roster.machines, AuthOrchestrationOperateScope);
  const available = new Map(
    environments
      .filter(
        (env) =>
          env.isEnabled && env.connectionState !== "unsupported" && env.connectionState !== "error",
      )
      .map((env) => [env.environmentId, env.connectionState]),
  );
  const machines = roster.machines.filter(
    ({ environmentId: id }) =>
      available.has(id) && (available.get(id) !== "connected" || readable.has(id)),
  );
  const labels = useMachineNames();
  const listed = new Set(machines.map((machine) => machine.environmentId));
  const online = new Set(
    machines
      .filter(
        ({ environmentId: id }) =>
          available.get(id) === "connected" && !roster.failedIds.includes(id),
      )
      .map((machine) => machine.environmentId),
  );
  const connecting = new Set(
    [...roster.awaiting].filter((id) => {
      const phase = available.get(id);
      return phase === "available" || phase === "connecting";
    }),
  );
  const bots = roster.bots.filter((entry) => listed.has(entry.environmentId));
  const hosts = [...new Set(bots.map((entry) => entry.environmentId))];
  const rooms = useMatterBotRooms(hosts);
  const { items, shellByKey } = useChatsTimeline(undefined, { pageArchived: false });
  const reach = useMachinesReach();
  const addons = useAddonMachines();
  const [generation, setGeneration] = useState(0);
  const [refreshing, setRefreshing] = useState(false);

  const status = (activity: MatterBotActivity, connected: boolean, quiet: boolean) => {
    if (!connected) return gt`Disconnected`;
    if (quiet) return matterStateWord("quiet", m);
    const state = BOT_STATE[activity];
    if (state !== null) return matterStateWord(state, m);
    return activity === "offline"
      ? gt({ context: "a bot that is switched off" })`Paused`
      : gt({ context: "bot state: nothing running, can take work" })`Ready`;
  };

  const data: BotModeData = buildBotModeData({
    bots,
    online,
    connecting,
    writable,
    activity: (entry) => liveBotActivity(entry, shells, inbox),
    quietSince: (entry) =>
      botQuietSince(entry, shells, (shell) =>
        quietRunSince(configs.get(shell.environmentId), shell),
      ),
    items,
    shellByKey,
    labels: new Map(
      machines.flatMap(({ environmentId: id, label }) =>
        online.has(id) && readable.has(id) ? [[id, label] as const] : [],
      ),
    ),
    machineNames: labels,
    replies,
    rooms: rooms.rooms,
    pins,
    ground: dark ? "dark" : "light",
    loaded: roster.loaded,
    canAddBot: machines.some(({ environmentId: id }) => online.has(id) && writable.has(id)),
    status,
    text: {
      main: gt({ context: "a bot’s primary conversation" })`Main`,
      chats: gt`Chats`,
      untitled: gt`New Chat`,
      resting,
      signIn: (site) => gt`Sign in needed on ${{ site }}`,
    },
  });

  const refresh = () => {
    setGeneration((n) => n + 1);
    setRefreshing(true);
    void Promise.allSettled([matterBotsActions.refresh(), matterBotRoomsActions.refresh()]).finally(
      () => setRefreshing(false),
    );
  };

  return {
    data,
    reach,
    empty: botsEmpty({
      bots: data.crew.length,
      online: online.size,
      loaded: roster.loaded,
      failed: roster.failed.length > 0,
      reach,
      addonsLoading: addons.loading,
    }),
    roster,
    machines,
    labels,
    online,
    readable,
    writable,
    bots,
    hosts,
    rooms,
    generation,
    refreshing,
    refresh,
  };
}

export type BotModeContext = ReturnType<typeof useBotModeContext>;

export function useBotModeData(): BotModeData {
  return useBotModeContext().data;
}
