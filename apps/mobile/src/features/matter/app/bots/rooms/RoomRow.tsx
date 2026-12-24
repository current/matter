import type { RoomGroup } from "@t3tools/client-runtime/matter/room-discussions";
import type { MatterBotWithActivity } from "@t3tools/contracts";
import { useGT, useLocale } from "gt-react-native";
import { Pressable, useColorScheme } from "react-native";

import type { MachineRoom } from "../../api/matterBotRooms";
import { AccessibleMenuView } from "../../ui/AccessibleMenuView";
import { menuTint, useMatterGlyphScale } from "../../ui/tokens";
import {
  CREW_CELL,
  CREW_FACE,
  CREW_ROW_PRESSED,
  CrewRowContent,
  crewRowStyle,
} from "../CrewRowContent";
import { RoomFaces } from "./RoomFaces";

export type RoomRowAction = "open" | "settings" | "archive";

/** When a row's last message came: the time today, the weekday this week, else the date. */
export function useRoomTime(): (iso: string | null) => string | null {
  const locale = useLocale();
  return (iso) => {
    if (iso === null) return null;
    const at = new Date(iso);
    if (Number.isNaN(at.getTime())) return null;
    const now = new Date();
    const days = (now.getTime() - at.getTime()) / 86_400_000;
    const options: Intl.DateTimeFormatOptions =
      at.toDateString() === now.toDateString()
        ? { hour: "numeric", minute: "2-digit" }
        : days < 6
          ? { weekday: "long" }
          : { month: "numeric", day: "numeric", year: "2-digit" };
    return new Intl.DateTimeFormat(locale, options).format(at);
  };
}

/** A room in the Bots list, on the bots' row: its members' faces, its last message and its state. */
export function RoomRow(props: {
  readonly group: RoomGroup;
  readonly writable: boolean;
  readonly members: ReadonlyArray<MatterBotWithActivity>;
  readonly machine: string | null;
  readonly nowMs: number;
  readonly onAction: (entry: MachineRoom, action: RoomRowAction) => void;
}) {
  const gt = useGT();
  const dark = useColorScheme() === "dark";
  const face = Math.round(CREW_FACE * Math.min(1.5, useMatterGlyphScale()));
  const { main, target, working, paused } = props.group;
  const { room } = main;
  // Working comes before Paused: a cap can hold some replies while another bot still answers.
  const activity = working ? "working" : paused ? "needs-you" : "idle";
  const state = working
    ? gt({ context: "bots in a room are answering now" })`Working`
    : paused
      ? gt`Paused`
      : null;
  // The preview is the message's markdown; the row shows its words without code and bold marks.
  const snippet = target.room.lastMessagePreview?.replace(/\*\*|`/g, "");
  const count = props.group.unreadCount;
  const line = [
    count > 0 ? gt`${{ count }} new` : null,
    target.room.id === room.id ? null : target.room.title,
    snippet || props.members.map((bot) => bot.name).join(", "),
  ]
    .filter(Boolean)
    .join(" · ");
  const label = [room.title, line, state, props.machine].filter(Boolean).join(", ");
  const imageColor = menuTint(dark);
  const menu = !props.writable
    ? []
    : [
        { id: "settings", title: gt`Room Settings`, image: "gearshape", imageColor },
        {
          id: "archive",
          title: gt`Archive Room`,
          image: "archivebox",
          attributes: { destructive: true },
        },
      ];
  const act = (id: string) => props.onAction(main, id as RoomRowAction);
  return (
    <AccessibleMenuView
      accessible
      accessibilityRole="button"
      accessibilityLabel={label}
      // VoiceOver's double tap opens the room, as a touch on the row does.
      onAccessibilityTap={() => props.onAction(target, "open")}
      accessibilityActions={menu.map((item) => ({ name: item.id, label: item.title }))}
      onAccessibilityAction={(event) => act(event.nativeEvent.actionName)}
      actions={menu}
      title={room.title}
      themeVariant={dark ? "dark" : "light"}
      shouldOpenOnLongPress
      onPressAction={({ nativeEvent }) => act(nativeEvent.event)}
    >
      <Pressable
        accessible={false}
        onPress={() => props.onAction(target, "open")}
        style={({ pressed }) => [
          crewRowStyle,
          pressed ? { backgroundColor: CREW_ROW_PRESSED } : null,
        ]}
      >
        {({ pressed }) => (
          <CrewRowContent
            face={
              <RoomFaces
                bots={props.members}
                size={face}
                ground={CREW_CELL[dark ? "dark" : "light"]}
                motion="static"
              />
            }
            name={room.title}
            machine={props.machine}
            at={target.room.lastMessageAt}
            nowMs={props.nowMs}
            unread={count > 0}
            activity={activity}
            line={line}
            state={state}
            pressed={pressed}
          />
        )}
      </Pressable>
    </AccessibleMenuView>
  );
}
