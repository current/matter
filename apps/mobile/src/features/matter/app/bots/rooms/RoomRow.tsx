import type { RoomGroup } from "@t3tools/client-runtime/matter/room-discussions";
import type { MatterBotWithActivity } from "@t3tools/contracts";
import { useGT, useLocale } from "gt-react-native";
import { PlatformColor, Pressable, StyleSheet, useColorScheme, View } from "react-native";

import type { MachineRoom } from "../../api/matterBotRooms";
import { AccessibleMenuView } from "../../ui/AccessibleMenuView";
import { MChevron, useMatterRowTextEdge } from "../../ui/MList";
import { MText } from "../../ui/MText";
import { useAccessibilityTextSize, useMatterGlyphScale } from "../../ui/tokens";
import { BotStatusMark } from "../BotRow";
import { RoomFaces } from "./RoomFaces";

const PRESSED = PlatformColor("systemGray4");
const FACES = 40;
const GUTTER = 12;
const DOT = 9;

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

/**
 * A room in the Bots list, drawn as a Messages group conversation: the members' faces, the room's
 * name and its last message, with the room's state in the gutter as a bot's is.
 */
export function RoomRow(props: {
  readonly group: RoomGroup;
  readonly writable: boolean;
  readonly members: ReadonlyArray<MatterBotWithActivity>;
  readonly machine: string | null;
  readonly onAction: (entry: MachineRoom, action: RoomRowAction) => void;
}) {
  const gt = useGT();
  const dark = useColorScheme() === "dark";
  const scale = useMatterGlyphScale();
  const stacked = useAccessibilityTextSize();
  const onTextLayout = useMatterRowTextEdge();
  const time = useRoomTime();
  const { main, target, working, paused } = props.group;
  const { room } = main;
  const state =
    paused && !working
      ? gt`Paused at its limit`
      : working
        ? gt({ context: "bots in a room are answering" })`Answering…`
        : null;
  // The preview is the message's markdown; the row shows its words without code and bold marks.
  const snippet = target.room.lastMessagePreview?.replace(/\*\*|`/g, "");
  const preview =
    target.room.id === room.id ? snippet : [target.room.title, snippet].filter(Boolean).join(" · ");
  const lineTwo = state ?? preview ?? props.members.map((bot) => bot.name).join(", ");
  const count = props.group.unreadCount;
  const when = count ? gt`${{ count }} new` : time(target.room.lastMessageAt);
  const label = [room.title, state ?? preview, when, props.machine].filter(Boolean).join(", ");
  const imageColor = dark ? "#FFFFFF" : "#000000";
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
  const ground = dark ? "#1C1C1E" : "#FFFFFF";
  return (
    <AccessibleMenuView
      accessible
      accessibilityRole="button"
      accessibilityLabel={label}
      // VoiceOver's double tap opens the room, as a touch on the row does.
      accessibilityActions={[
        { name: "activate" },
        ...menu.map((item) => ({ name: item.id, label: item.title })),
      ]}
      onAccessibilityAction={(event) =>
        event.nativeEvent.actionName === "activate"
          ? props.onAction(target, "open")
          : act(event.nativeEvent.actionName)
      }
      actions={menu}
      title={room.title}
      themeVariant={dark ? "dark" : "light"}
      shouldOpenOnLongPress
      onPressAction={({ nativeEvent }) => act(nativeEvent.event)}
    >
      <Pressable
        accessible={false}
        onPress={() => props.onAction(target, "open")}
        style={({ pressed }) => [styles.row, pressed ? { backgroundColor: PRESSED } : null]}
      >
        <View style={[styles.gutter, { width: Math.round(GUTTER * Math.min(1.6, scale)) }]}>
          <BotStatusMark
            activity={room.state === "paused" ? "needs-you" : working ? "working" : "idle"}
            size={Math.round(DOT * Math.min(1.6, scale))}
          />
        </View>
        <RoomFaces
          bots={props.members}
          size={Math.round(FACES * Math.min(1.5, scale))}
          ground={ground}
          activity={working ? "working" : "idle"}
        />
        <View style={styles.text} onLayout={onTextLayout}>
          <View style={styles.titleLine}>
            <MText
              weight={count ? "700" : "600"}
              numberOfLines={stacked ? 3 : 1}
              style={styles.title}
            >
              {room.title}
            </MText>
            {when && !stacked ? (
              <MText variant="footnote" color="secondaryLabel" numberOfLines={1}>
                {when}
              </MText>
            ) : null}
          </View>
          {lineTwo ? (
            <MText variant="subheadline" color="secondaryLabel" numberOfLines={stacked ? 3 : 2}>
              {lineTwo}
            </MText>
          ) : null}
          {props.machine ? (
            <MText variant="footnote" color="secondaryLabel" numberOfLines={1}>
              {props.machine}
            </MText>
          ) : null}
        </View>
        <MChevron />
      </Pressable>
    </AccessibleMenuView>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: "row",
    alignItems: "center",
    paddingLeft: 6,
    paddingRight: 16,
    paddingVertical: 10,
    gap: 10,
    minHeight: 64,
  },
  gutter: { alignItems: "center", justifyContent: "center", marginRight: -4 },
  text: { flex: 1, minWidth: 0, gap: 1 },
  titleLine: { flexDirection: "row", alignItems: "baseline", gap: 8 },
  title: { flex: 1, minWidth: 0 },
});
