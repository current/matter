import {
  roomMachineLabels,
  roomArchiveKind,
  roomGroups,
  roomNeedsDiscussionArchive,
} from "@t3tools/client-runtime/matter/room-discussions";
import type { NativeStackHeaderItem } from "@react-navigation/native-stack";
import { useAtomValue } from "@effect/atom-react";
import { quietRunSince } from "@t3tools/client-runtime/state/thread-execution";
import { botDigests, NO_BOT_DIGEST } from "@t3tools/client-runtime/matter/bot-digest";
import { shortHostLabel } from "@t3tools/client-runtime/matter/host-label";
import {
  botNamesakes,
  botPinKey,
  pinnedBotsFirst,
  primaryBotsFirst,
} from "@t3tools/client-runtime/matter/bot-pins";
import {
  AuthOrchestrationOperateScope,
  AuthOrchestrationReadScope,
  ThreadId,
  type EnvironmentId,
  type MatterBotActivity,
} from "@t3tools/contracts";
import { useGT } from "gt-react-native";
import { useLayoutEffect, useState } from "react";

import * as Dialog from "../../../../components/ui/Dialog";
import { RefreshControl } from "../../../../components/ui/RefreshControl";
import { useNowMinuteMs } from "../../../../lib/clock";
import { useStableCallback } from "../../../../lib/useStableCallback";
import { environmentServerConfigsAtom } from "../../../../state/server";
import { useThreadShells } from "../../../../state/entities";
import { useEnvironmentsWithScope } from "../../../../state/session";
import { startOpeningEnvironmentThread } from "../../../../state/threads";
import { useWorkspaceEnvironments } from "../../../../state/workspace";
import {
  botQuietSince,
  liveBotActivity,
  matterBotsActions,
  useMatterBots,
  type MachineBot,
} from "../api/matterBots";
import { useMatterBotInbox } from "../api/matterBotInbox";
import { matterBotRoomsActions, useMatterBotRooms, type MachineRoom } from "../api/matterBotRooms";
import { useAddonMachines } from "../api/matterHttp";
import { useMatterNavigation, useMatterRootNavigation } from "../navigation/matterRoutes";
import { searchFieldOptions, useLargeTitle } from "../navigation/matterScreenOptions";
import { useOpenChat } from "../navigation/useOpenChat";
import { MachinesAway, useMachinesReach } from "../tasks/MachinesAway";
import { MButton } from "../ui/MButton";
import { MEmptyState } from "../ui/MEmptyState";
import { MSkeletonSection } from "../ui/MSkeleton";
import { MRow, MSection } from "../ui/MList";
import { MGroupedScreen } from "../ui/MScreen";
import { setBotPinned, useBotPins } from "./botPins";
import { useBotRestingText } from "./useBotRestingText";
import { BotDayBrief } from "./BotDayBrief";
import { BotHealth } from "./BotHealth";
import { botsEmpty } from "./botsEmpty";
import { CREW_FACE } from "./CrewRowContent";
import { BotRow, type BotRowAction } from "./BotRow";
import { RoomRow, type RoomRowAction } from "./rooms/RoomRow";

/** One roster across machines, with their day and health. A row opens its bot's main chat where chats open here. */
export function BotsScreen() {
  const gt = useGT();
  const navigation = useMatterNavigation();
  const root = useMatterRootNavigation();
  const openChat = useOpenChat();
  const large = useLargeTitle();
  const roster = useMatterBots();
  const shells = useThreadShells();
  const inbox = useMatterBotInbox();
  const configs = useAtomValue(environmentServerConfigsAtom);
  const resting = useBotRestingText();
  const digests = botDigests(shells);
  const nowMs = useNowMinuteMs();
  const [query, setQuery] = useState("");
  const pins = useBotPins();
  const environments = useWorkspaceEnvironments();
  const addons = useAddonMachines();
  const reach = useMachinesReach();
  const emailHosts = new Set(
    addons.enabled("matter-email").machines.map((machine) => machine.environmentId),
  );
  const callHosts = new Set(
    addons.enabled("matter-phone").machines.map((machine) => machine.environmentId),
  );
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
  const labels = roomMachineLabels(machines);
  const online = new Set(
    machines
      .filter(
        ({ environmentId: id }) =>
          available.get(id) === "connected" && !roster.failedIds.includes(id),
      )
      .map((machine) => machine.environmentId),
  );
  // Their sections keep their last answer while a machine comes back, so the page holds still.
  const settled = (id: EnvironmentId) =>
    online.has(id) || (available.get(id) === "reconnecting" && !roster.failedIds.includes(id));
  const bots = roster.bots.filter((entry) => labels.has(entry.environmentId));
  const [generation, setGeneration] = useState(0);
  const [refreshing, setRefreshing] = useState(false);
  // Rooms live on the machines that host bots; a room needs two bots on one machine.
  const hosts = [...new Set(bots.map((entry) => entry.environmentId))];
  const rooms = useMatterBotRooms(hosts);
  const archiveKind = roomArchiveKind(rooms.archived.map(({ room }) => room));
  const canRoom = hosts.some(
    (id) =>
      online.has(id) &&
      writable.has(id) &&
      bots.filter((entry) => entry.environmentId === id && entry.bot.enabled).length >= 2,
  );

  const canAdd = machines.some(({ environmentId: id }) => online.has(id) && writable.has(id));
  const newBot = useStableCallback(() => root.navigate("NewBot"));
  const newRoom = useStableCallback(() => root.navigate("NewBotRoom"));
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- New Bot is a native bar item, set through the navigator's options
  useLayoutEffect(() => {
    navigation.setOptions({
      headerSearchBarOptions: {
        ...searchFieldOptions(gt`Search Bots`, large),
        onChangeText: (event) => setQuery(event.nativeEvent.text),
        onCancelButtonPress: () => setQuery(""),
      },
      unstable_headerRightItems: (): NativeStackHeaderItem[] =>
        !canAdd
          ? []
          : canRoom
            ? [
                {
                  type: "menu",
                  label: gt`New`,
                  icon: { type: "sfSymbol", name: "plus" },
                  menu: {
                    items: [
                      {
                        type: "action",
                        label: gt`New Bot`,
                        icon: { type: "sfSymbol", name: "person.badge.plus" },
                        onPress: () => newBot(),
                      },
                      {
                        type: "action",
                        label: gt`New Room`,
                        icon: { type: "sfSymbol", name: "bubble.left.and.bubble.right" },
                        onPress: () => newRoom(),
                      },
                    ],
                  },
                },
              ]
            : [
                {
                  type: "button",
                  label: gt`New Bot`,
                  icon: { type: "sfSymbol", name: "plus" },
                  onPress: () => newBot(),
                },
              ],
    });
  }, [navigation, gt, large, canAdd, canRoom, newBot, newRoom]);

  const onRoomAction = useStableCallback((entry: MachineRoom, action: RoomRowAction) => {
    if (
      action !== "open" &&
      (!online.has(entry.environmentId) || !writable.has(entry.environmentId))
    )
      return;
    const params = { environmentId: entry.environmentId, roomId: entry.room.id };
    switch (action) {
      case "open":
        return root.navigate("BotRoom", params);
      case "settings":
        return root.navigate("BotRoomSettings", params);
      case "archive":
        if (roomNeedsDiscussionArchive(entry.room))
          return Dialog.alert(gt`Archive Room`, gt`Archive the other discussions first.`);
        return Dialog.confirm({
          title: gt`Archive This Room?`,
          message: gt`Its bots stop talking here. Their own chats keep everything they did.`,
          cancelText: gt`Cancel`,
          confirmText: gt`Archive Room`,
          destructive: true,
          onConfirm: () =>
            matterBotRoomsActions
              .archive(entry.environmentId, entry.room.id)
              .catch(() => Dialog.alert(gt`Couldn’t Archive the Room`, gt`Try again in a moment.`)),
        });
    }
  });

  const onAction = useStableCallback((entry: MachineBot, action: BotRowAction) => {
    if (action === "pin" || action === "unpin") {
      setBotPinned(botPinKey(entry.environmentId, entry.bot.id), action === "pin");
      return;
    }
    if (action === "primary" || action === "unprimary") {
      void matterBotsActions
        .setPrimary(entry.environmentId, action === "primary" ? entry.bot.id : null)
        .catch(() => Dialog.alert(gt`Couldn’t Save the Bot`, gt`Try again.`));
      return;
    }
    if (!online.has(entry.environmentId)) {
      Dialog.alert(
        gt`Disconnected`,
        gt`Reconnect to ${{ machine: entry.machineLabel }} to open this bot.`,
      );
      return;
    }
    if (
      action !== "open" &&
      action !== "artifacts" &&
      action !== "files" &&
      !writable.has(entry.environmentId)
    )
      return;
    const params = { environmentId: entry.environmentId, botId: entry.bot.id };
    switch (action) {
      case "computer":
        return root.navigate("BotComputer", params);
      case "open": {
        const main = entry.bot.mainThreadId;
        if (main === null) {
          Dialog.alert(
            gt`Chat Not Ready`,
            gt`This bot’s chat is still being set up. Try again in a moment.`,
          );
          return;
        }
        startOpeningEnvironmentThread(entry.environmentId, ThreadId.make(main));
        openChat({ environmentId: entry.environmentId, threadId: main });
        return;
      }
      case "artifacts":
        return root.navigate("BotArtifacts", params);
      case "files":
        return root.navigate("BotConversationFiles", params);
      case "memory":
        return root.navigate("BotMemory", params);
      case "routines":
        return root.navigate("BotRoutines", params);
      case "email":
        return root.navigate("BotEmail", params);
      case "calls":
        return root.navigate("BotCalls", params);
      case "settings":
        return root.navigate("BotSettings", params);
    }
  });

  const refresh = () => {
    setGeneration((n) => n + 1);
    setRefreshing(true);
    void Promise.allSettled([matterBotsActions.refresh(), matterBotRoomsActions.refresh()]).finally(
      () => setRefreshing(false),
    );
  };

  const several = machines.length > 1;
  const duplicates = botNamesakes(
    bots.map(({ environmentId, bot }) => ({ environmentId, botId: bot.id, name: bot.name })),
  );
  const shortLabels = new Set([...labels.values()].map(shortHostLabel));
  const term = query.trim().toLocaleLowerCase();
  const ranked = bots
    .filter(
      ({ bot, machineLabel, environmentId }) =>
        !term ||
        [bot.name, `@${bot.handle}`, labels.get(environmentId) ?? machineLabel].some((text) =>
          text.toLocaleLowerCase().includes(term),
        ),
    )
    .map((entry) => ({
      key: botPinKey(entry.environmentId, entry.bot.id),
      entry,
      activity: online.has(entry.environmentId)
        ? liveBotActivity(entry, shells, inbox)
        : ("offline" as const),
      quiet:
        botQuietSince(entry, shells, (shell) =>
          quietRunSince(configs.get(shell.environmentId), shell),
        ) !== null,
    }))
    .sort(
      (left, right) =>
        RANK[left.activity] - RANK[right.activity] ||
        left.entry.bot.name.localeCompare(right.entry.bot.name),
    );

  const rows = primaryBotsFirst(
    pinnedBotsFirst(ranked, pins),
    (row) => row.entry.bot.primary === true,
  );
  const state = botsEmpty({
    bots: bots.length,
    online: online.size,
    loaded: roster.loaded,
    failed: roster.failed.length > 0,
    reach,
    addonsLoading: addons.loading,
  });
  const loadingRows = (
    <MSkeletonSection
      rows={4}
      face={{ size: CREW_FACE, radius: CREW_FACE / 2 }}
      title="rowTitle"
      detail="rowDetail"
    />
  );
  const empty = (() => {
    if (state === "away") {
      return (
        <MachinesAway
          none={gt`Connect a machine to see its bots.`}
          offline={gt`It may be asleep. Its bots come back when it is on.`}
          loading={loadingRows}
        />
      );
    }
    if (state === "unavailable") {
      return (
        <MEmptyState
          page
          symbol="person.2"
          title={gt`No Bots Available`}
          description={reach.note ?? gt`Connect to a machine with Matter Bots turned on.`}
        />
      );
    }
    if (state === "loading") {
      return loadingRows;
    }
    if (state === "failed") {
      return (
        <MEmptyState page symbol="exclamationmark.triangle" title={gt`Couldn’t Load Bots`}>
          <MButton
            size="small"
            variant="tinted"
            title={gt`Try Again`}
            loading={refreshing}
            onPress={refresh}
          />
        </MEmptyState>
      );
    }
    if (state === "none") {
      return (
        <MEmptyState
          page
          symbol="person.2"
          title={gt`No Bots Yet`}
          description={
            reach.note !== null
              ? reach.note
              : canAdd
                ? gt`A bot is a teammate with its own chat, memory and routines. Add one to get started.`
                : undefined
          }
        />
      );
    }
    if (rows.length === 0) {
      return (
        <MEmptyState page symbol="magnifyingglass" title={gt`No Results`} description={query} />
      );
    }
    return null;
  })();

  return (
    <MGroupedScreen
      // Off at rest, or the list scrolls when the app comes back (see MGroupedScreen).
      keyboard={query !== ""}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={refresh} />}
    >
      {empty ?? (
        <MSection>
          {rows.map(({ key, entry, activity, quiet, pinned }) => (
            <BotRow
              key={key}
              pinned={pinned}
              disconnected={!online.has(entry.environmentId)}
              canEdit={online.has(entry.environmentId) && writable.has(entry.environmentId)}
              emailOn={emailHosts.has(entry.environmentId)}
              callsOn={callHosts.has(entry.environmentId)}
              entry={entry}
              namesake={duplicates.has(key)}
              compactMachine={shortLabels.size === labels.size}
              activity={activity}
              quiet={quiet && activity === "working"}
              digest={digests.get(key) ?? NO_BOT_DIGEST}
              nowMs={nowMs}
              resting={resting(entry)}
              machine={several ? (labels.get(entry.environmentId) ?? entry.machineLabel) : null}
              onAction={onAction}
            />
          ))}
        </MSection>
      )}
      {!term && empty === null ? (
        <BotDayBrief
          machines={hosts.flatMap((id) =>
            settled(id) && readable.has(id) ? [{ value: id, label: labels.get(id)! }] : [],
          )}
          bots={bots}
          generation={generation}
        />
      ) : null}
      {!term ? (
        <BotHealth
          machines={machines
            .filter((machine) => settled(machine.environmentId))
            .map(({ environmentId: id }) => ({ value: id, label: labels.get(id)! }))}
          hasBots={(id) => hosts.includes(id)}
          generation={generation}
        />
      ) : null}
      {!term &&
      empty === null &&
      (canRoom || rooms.rooms.length > 0 || rooms.archived.length > 0) ? (
        <MSection
          header={gt`Rooms`}
          footer={
            rooms.rooms.length === 0 && rooms.archived.length === 0
              ? gt`A room is a group chat with two to six of your bots, where they hand work to each other.`
              : undefined
          }
        >
          {roomGroups(rooms.rooms).map((group) => {
            const entry = group.main;
            return (
              <RoomRow
                group={group}
                writable={online.has(entry.environmentId) && writable.has(entry.environmentId)}
                key={`${entry.environmentId}:${entry.room.id}`}
                members={entry.room.memberIds.flatMap((id) => {
                  const match = roster.bots.find(
                    (bot) => bot.environmentId === entry.environmentId && bot.bot.id === id,
                  );
                  return match ? [match.bot] : [];
                })}
                machine={
                  several
                    ? (roster.machines.find(
                        (machine) => machine.environmentId === entry.environmentId,
                      )?.label ?? null)
                    : null
                }
                nowMs={nowMs}
                onAction={onRoomAction}
              />
            );
          })}
          {canRoom ? <MRow title={gt`New Room`} action accessory="none" onPress={newRoom} /> : null}
          {rooms.archived.length > 0 ? (
            <MRow
              title={
                archiveKind === "discussions"
                  ? gt`Archived Discussions`
                  : archiveKind === "mixed"
                    ? gt`Room Archive`
                    : gt`Archived Rooms`
              }
              value={String(rooms.archived.length)}
              onPress={() => root.navigate("ArchivedBotRooms")}
            />
          ) : null}
        </MSection>
      ) : null}
      {!term && roster.failed.length > 0 && bots.length > 0 ? (
        <MSection
          footer={gt`Couldn’t reach ${{ machines: roster.failed.join(", ") }}. Bots there show as they last were.`}
        >
          {null}
        </MSection>
      ) : null}
    </MGroupedScreen>
  );
}

/** Within each pin group, show bots that need you first. */
const RANK: Record<MatterBotActivity, number> = {
  "needs-you": 0,
  failed: 1,
  working: 2,
  waiting: 3,
  idle: 4,
  offline: 5,
};
