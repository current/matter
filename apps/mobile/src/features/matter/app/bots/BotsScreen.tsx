import type { NativeStackHeaderItem } from "@react-navigation/native-stack";
import { ThreadId, type MatterBotActivity } from "@t3tools/contracts";
import { useGT } from "gt-react-native";
import { useLayoutEffect, useState } from "react";
import { ActivityIndicator, StyleSheet, View } from "react-native";

import * as Dialog from "../../../../components/ui/Dialog";
import { RefreshControl } from "../../../../components/ui/RefreshControl";
import { useStableCallback } from "../../../../lib/useStableCallback";
import { useThreadShells } from "../../../../state/entities";
import { startOpeningEnvironmentThread } from "../../../../state/threads";
import {
  botNeedsYouReason,
  liveBotActivity,
  matterBotsActions,
  useMatterBots,
  type MachineBot,
} from "../api/matterBots";
import {
  matterBotRoomsActions,
  useLoadMatterBotRooms,
  useMatterBotRooms,
  type MachineRoom,
} from "../api/matterBotRooms";
import { useMatterNavigation, useMatterRootNavigation } from "../navigation/matterRoutes";
import { useOpenChat } from "../navigation/useOpenChat";
import { MEmptyState } from "../ui/MEmptyState";
import { MRow, MSection } from "../ui/MList";
import { MGroupedScreen } from "../ui/MScreen";
import { MatterColors } from "../ui/tokens";
import { BotFleetHealth } from "./BotFleetHealth";
import { BotRow, type BotRowAction } from "./BotRow";
import { RoomRow, type RoomRowAction } from "./rooms/RoomRow";

/**
 * Every bot on every connected machine with Matter Bots on, as a grouped list: one section, or
 * one per machine when several host bots. A row opens the bot's main chat where chats open here.
 */
export function BotsScreen() {
  const gt = useGT();
  const navigation = useMatterNavigation();
  const root = useMatterRootNavigation();
  const openChat = useOpenChat();
  const roster = useMatterBots();
  const shells = useThreadShells();
  const [generation, setGeneration] = useState(0);
  const [refreshing, setRefreshing] = useState(false);
  // Rooms live on the machines that host bots; a room needs two bots on one machine.
  const hosts = [...new Set(roster.bots.map((entry) => entry.environmentId))];
  useLoadMatterBotRooms(hosts);
  const rooms = useMatterBotRooms();
  const canRoom = hosts.some(
    (id) =>
      roster.bots.filter((entry) => entry.environmentId === id && entry.bot.enabled).length >= 2,
  );

  const canAdd = roster.machines.length > 0;
  const newBot = useStableCallback(() => root.navigate("NewBot"));
  const newRoom = useStableCallback(() => root.navigate("NewBotRoom"));
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- New Bot is a native bar item, set through the navigator's options
  useLayoutEffect(() => {
    navigation.setOptions({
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
  }, [navigation, gt, canAdd, canRoom, newBot, newRoom]);

  const onRoomAction = useStableCallback((entry: MachineRoom, action: RoomRowAction) => {
    const params = { environmentId: entry.environmentId, roomId: entry.room.id };
    switch (action) {
      case "open":
        return root.navigate("BotRoom", params);
      case "settings":
        return root.navigate("BotRoomSettings", params);
      case "archive":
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
    const params = { environmentId: entry.environmentId, botId: entry.bot.id };
    switch (action) {
      case "computer":
        return root.navigate("BotComputer", params);
      case "open": {
        if (entry.bot.signInSite) return root.navigate("BotComputer", params);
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
      case "memory":
        return root.navigate("BotMemory", params);
      case "routines":
        return root.navigate("BotRoutines", params);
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

  const several = roster.machines.length > 1;
  const rows = roster.bots
    .map((entry) => ({
      entry,
      activity: liveBotActivity(entry, shells),
      reason: botNeedsYouReason(entry, shells),
    }))
    .sort(
      (left, right) =>
        RANK[left.activity] - RANK[right.activity] ||
        left.entry.bot.name.localeCompare(right.entry.bot.name),
    );

  const empty = (() => {
    if (!roster.loaded && roster.bots.length === 0) {
      return (
        <View accessible accessibilityLabel={gt`Loading Bots…`} style={styles.loading}>
          <ActivityIndicator color={MatterColors.secondaryLabel} />
        </View>
      );
    }
    if (roster.bots.length === 0) {
      return (
        <MEmptyState
          page
          symbol="person.2"
          title={gt`No Bots Yet`}
          // The bar's + adds one, as in Contacts.
          description={gt`A bot is a teammate with its own chat, memory and routines. Add one to get started.`}
        />
      );
    }
    return null;
  })();

  return (
    <MGroupedScreen refreshControl={<RefreshControl refreshing={refreshing} onRefresh={refresh} />}>
      {empty ?? (
        <MSection>
          {rows.map(({ entry, activity, reason }) => (
            <BotRow
              key={`${entry.environmentId}:${entry.bot.id}`}
              entry={entry}
              activity={activity}
              reason={reason}
              machine={several ? entry.machineLabel : null}
              onAction={onAction}
            />
          ))}
        </MSection>
      )}
      {empty === null && (canRoom || rooms.rooms.length > 0 || rooms.archived.length > 0) ? (
        <MSection
          header={gt`Rooms`}
          footer={
            rooms.rooms.length === 0 && rooms.archived.length === 0
              ? gt`A room is a group chat with two to six of your bots, where they hand work to each other.`
              : undefined
          }
        >
          {[...rooms.rooms]
            .sort((left, right) =>
              (right.room.lastMessageAt ?? right.room.createdAt).localeCompare(
                left.room.lastMessageAt ?? left.room.createdAt,
              ),
            )
            .map((entry) => (
              <RoomRow
                key={`${entry.environmentId}:${entry.room.id}`}
                entry={entry}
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
                onAction={onRoomAction}
              />
            ))}
          {canRoom ? <MRow title={gt`New Room`} action accessory="none" onPress={newRoom} /> : null}
          {rooms.archived.length > 0 ? (
            <MRow
              title={gt`Archived Rooms`}
              value={String(rooms.archived.length)}
              onPress={() => root.navigate("ArchivedBotRooms")}
            />
          ) : null}
        </MSection>
      ) : null}
      {roster.machines.map((machine) => (
        <BotFleetHealth
          key={machine.environmentId}
          environmentId={machine.environmentId}
          label={machine.label}
          generation={generation}
        />
      ))}
      {roster.failed.length > 0 && roster.bots.length > 0 ? (
        <MSection
          footer={gt`Couldn’t reach ${{ machines: roster.failed.join(", ") }}. Bots there show as they last were.`}
        >
          {null}
        </MSection>
      ) : null}
    </MGroupedScreen>
  );
}

/** Bots that need you lead, then those at work, then the rest by name. */
const RANK: Record<MatterBotActivity, number> = {
  "needs-you": 0,
  failed: 1,
  working: 2,
  waiting: 3,
  idle: 4,
  offline: 5,
};

const styles = StyleSheet.create({
  loading: { paddingVertical: 96, alignItems: "center" },
});
