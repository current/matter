import type { NativeStackHeaderItem } from "@react-navigation/native-stack";
import { useGT, useLocale } from "gt-react-native";
import { useLayoutEffect, useState } from "react";
import { useColorScheme } from "react-native";

import * as Dialog from "../../../../../components/ui/Dialog";
import { useMatterBots } from "../../api/matterBots";
import {
  matterBotRoomsActions,
  useMatterBotRooms,
  type MachineRoom,
} from "../../api/matterBotRooms";
import { useMatterNavigation } from "../../navigation/matterRoutes";
import { errorHaptic, successHaptic } from "../../ui/haptics";
import { MButton } from "../../ui/MButton";
import { MEmptyState } from "../../ui/MEmptyState";
import { MRow, MSection } from "../../ui/MList";
import { MGroupedScreen } from "../../ui/MScreen";
import { useMatterTintFill } from "../../ui/tokens";
import { describeBotError } from "../botErrors";
import { RoomFaces } from "./RoomFaces";

const FACES = 40;

/** Archived rooms, newest first, each with Restore, as Mail keeps its archive a tap away. */
export function ArchivedRoomsSheet() {
  const gt = useGT();
  const locale = useLocale();
  const navigation = useMatterNavigation();
  const tintFill = useMatterTintFill();
  const dark = useColorScheme() === "dark";
  const roster = useMatterBots();
  const { archived } = useMatterBotRooms();
  const [restoring, setRestoring] = useState<string | null>(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Done is a native bar item
  useLayoutEffect(() => {
    navigation.setOptions({
      unstable_headerRightItems: (): NativeStackHeaderItem[] => [
        {
          type: "button",
          label: gt`Done`,
          variant: "done",
          tintColor: tintFill,
          onPress: () => navigation.goBack(),
        },
      ],
    });
  }, [navigation, gt, tintFill]);

  const day = new Intl.DateTimeFormat(locale, { month: "short", day: "numeric" });
  const several = roster.machines.length > 1;
  const restore = (entry: MachineRoom) => {
    setRestoring(entry.room.id);
    const last = archived.length === 1;
    matterBotRoomsActions.restore(entry.environmentId, entry.room.id).then(
      () => {
        successHaptic();
        setRestoring(null);
        // Nothing is left to list, and the room is back under Rooms.
        if (last) navigation.goBack();
      },
      (error: unknown) => {
        errorHaptic();
        setRestoring(null);
        Dialog.alert(gt`Couldn’t Restore the Room`, describeBotError(error, gt));
      },
    );
  };

  if (archived.length === 0) {
    return (
      <MGroupedScreen>
        <MEmptyState
          symbol="archivebox"
          title={gt`No Archived Rooms`}
          description={gt`A room you archive is kept here with its transcript.`}
        />
      </MGroupedScreen>
    );
  }
  return (
    <MGroupedScreen>
      <MSection footer={gt`A restored room keeps its transcript and takes messages again.`}>
        {archived.map((entry) => {
          const { room } = entry;
          const machine = several
            ? roster.machines.find((host) => host.environmentId === entry.environmentId)?.label
            : null;
          const when = room.archivedAt
            ? gt`Archived ${{ date: day.format(Date.parse(room.archivedAt)) }}`
            : null;
          return (
            <MRow
              key={`${entry.environmentId}:${room.id}`}
              title={room.title}
              subtitle={[when, machine].filter(Boolean).join(" · ")}
              leading={
                <RoomFaces
                  bots={room.memberIds.flatMap((id) => {
                    const match = roster.bots.find(
                      (bot) => bot.environmentId === entry.environmentId && bot.bot.id === id,
                    );
                    return match ? [match.bot] : [];
                  })}
                  size={FACES}
                  // A sheet's cells sit one step lighter in dark mode.
                  ground={dark ? "#2C2C2E" : "#FFFFFF"}
                />
              }
              accessory={
                <MButton
                  title={gt`Restore`}
                  variant="tinted"
                  size="small"
                  loading={restoring === room.id}
                  disabled={restoring !== null}
                  accessibilityHint={gt`Puts ${{ title: room.title }} back under Rooms`}
                  onPress={() => restore(entry)}
                />
              }
            />
          );
        })}
      </MSection>
    </MGroupedScreen>
  );
}
