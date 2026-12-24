import {
  roomArchiveKind,
  roomGroups,
  roomNeedsDiscussionArchive,
} from "@t3tools/client-runtime/matter/room-discussions";
import { useGT } from "gt-react-native";
import type { ReactNode } from "react";
import { StyleSheet } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import * as Dialog from "../../../../components/ui/Dialog";
import { RefreshControl } from "../../../../components/ui/RefreshControl";
import { useNowMinuteMs } from "../../../../lib/clock";
import { NativeScrollView } from "../../../../native/NativeScrollViewMarker";
import { matterBotRoomsActions, type MachineRoom } from "../api/matterBotRooms";
import { RoomRow, type RoomRowAction } from "../bots/rooms/RoomRow";
import { useMatterRootNavigation } from "../navigation/matterRoutes";
import { CREW_FACE } from "../bots/CrewRowContent";
import { MachinesAway } from "../tasks/MachinesAway";
import { MButton } from "../ui/MButton";
import { MRow, MSection } from "../ui/MList";
import { MSkeletonSection } from "../ui/MSkeleton";
import { MatterColors, useLayoutMargin } from "../ui/tokens";
import { BotModeEmptyState, BotModeTitle } from "./BotModeCrew";
import { BOT_BAR_RESERVED } from "./botModeLayout";
import type { BotModeContext } from "./useBotModeData";

/** The rooms as the Bots roster lists them, on a page of their own. */
export function BotModeRooms(props: {
  readonly context: BotModeContext;
  /** Under a native large title (the Glass Bar's Bots page): this leads the page instead. */
  readonly header?: ReactNode;
}) {
  const gt = useGT();
  const { context } = props;
  const { roster, machines, online, writable, bots, hosts, rooms } = context;
  const root = useMatterRootNavigation();
  const insets = useSafeAreaInsets();
  const margin = useLayoutMargin();
  const nowMs = useNowMinuteMs();
  const several = machines.length > 1;
  const archiveKind = roomArchiveKind(rooms.archived.map(({ room }) => room));
  // A room needs two enabled bots on one machine this device may operate.
  const canRoom = hosts.some(
    (id) =>
      online.has(id) &&
      writable.has(id) &&
      bots.filter((entry) => entry.environmentId === id && entry.bot.enabled).length >= 2,
  );
  const newRoom = () => root.navigate("NewBotRoom");
  const about = gt`A room is a group chat with two to six of your bots, where they hand work to each other.`;

  const onRoomAction = (entry: MachineRoom, action: RoomRowAction) => {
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
  };

  const groups = roomGroups(rooms.rooms);
  const loadingRows = (
    <MSkeletonSection rows={3} face={{ size: CREW_FACE, radius: CREW_FACE / 2 }} />
  );
  const body =
    context.empty === "away" ? (
      <MachinesAway
        none={gt`Connect a machine to see its rooms.`}
        offline={gt`It may be asleep. Its rooms come back when it is on.`}
        loading={loadingRows}
      />
    ) : context.empty === "loading" ||
      (hosts.some((id) => online.has(id)) && !rooms.loaded && groups.length === 0) ? (
      loadingRows
    ) : context.empty === "failed" ? (
      <BotModeEmptyState
        underHeader={props.header !== undefined}
        symbol="exclamationmark.triangle"
        title={gt`Couldn’t Load Bots`}
      >
        <MButton
          size="small"
          variant="tinted"
          title={gt`Try Again`}
          loading={context.refreshing}
          onPress={context.refresh}
        />
      </BotModeEmptyState>
    ) : context.empty === "unavailable" ? (
      <BotModeEmptyState
        underHeader={props.header !== undefined}
        symbol="person.2"
        title={gt`No Bots Available`}
        description={context.reach.note ?? gt`Connect to a machine with Matter Bots turned on.`}
      />
    ) : groups.length === 0 && rooms.archived.length === 0 ? (
      <BotModeEmptyState
        underHeader={props.header !== undefined}
        symbol="bubble.left.and.bubble.right"
        title={gt`No Rooms`}
        description={context.reach.note ?? about}
      >
        {canRoom ? (
          <MButton size="small" variant="tinted" title={gt`New Room`} onPress={newRoom} />
        ) : null}
      </BotModeEmptyState>
    ) : (
      <MSection footer={groups.length === 0 ? about : undefined}>
        {groups.map((group) => {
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
    );

  return (
    <NativeScrollView
      contentInsetAdjustmentBehavior={props.header ? "automatic" : "never"}
      style={styles.fill}
      contentContainerStyle={{
        paddingTop: props.header ? 0 : insets.top,
        paddingBottom: props.header ? 24 : BOT_BAR_RESERVED,
      }}
      refreshControl={
        <RefreshControl refreshing={context.refreshing} onRefresh={context.refresh} />
      }
    >
      {props.header ?? <BotModeTitle title={gt`Rooms`} inset={margin} />}
      {body}
    </NativeScrollView>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1, backgroundColor: MatterColors.groupedBackground },
});
