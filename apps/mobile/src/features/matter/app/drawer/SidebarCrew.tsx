import { EnvironmentId, ThreadId } from "@t3tools/contracts";
import { useGT } from "gt-react-native";
import { Pressable, StyleSheet, Text, View, useColorScheme } from "react-native";
import { startOpeningEnvironmentThread } from "../../../../state/threads";
import type { BotModeBot } from "../botmode/botModeTypes";
import { useBotModeContext } from "../botmode/useBotModeData";
import { MatterBotAvatar } from "../bots/avatar/MatterBotAvatar";
import { chatKey } from "../navigation/chatPlacement";
import { useMatterRootNavigation } from "../navigation/matterRoutes";
import { useShellChrome } from "../navigation/shellChrome";
import { useOpenChat } from "../navigation/useOpenChat";
import { AccessibleMenuView } from "../ui/AccessibleMenuView";
import { GlassControl } from "../ui/GlassMaterial";
import { MSymbol } from "../ui/MSymbol";
import { selectionHaptic } from "../ui/haptics";
import { MatterColors, useAccessibilityTextSize, useMatterTint } from "../ui/tokens";
import type { SidebarNav } from "./SidebarRail";

function Tile({
  bot,
  selected,
  detail,
  onPress,
}: {
  bot: BotModeBot;
  selected: boolean;
  detail: string;
  onPress: () => void;
}) {
  const dark = useColorScheme() === "dark";
  const color = bot.face?.color ?? "#448bff";
  const attention = bot.online && bot.activity === "needs-you";
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected }}
      onPress={onPress}
      style={({ pressed }) => [
        styles.tile,
        {
          backgroundColor: color + (dark ? "24" : "19"),
          borderColor: selected ? color : "transparent",
          opacity: pressed ? 0.65 : 1,
        },
      ]}
    >
      <MatterBotAvatar
        avatar={bot.entry.bot.avatar}
        identity={bot.entry.bot.id}
        size={34}
        activity={bot.activity}
        motion="static"
      />
      <Text numberOfLines={1} style={styles.name}>
        {bot.name}
      </Text>
      <Text
        numberOfLines={1}
        style={[styles.detail, attention ? { color: dark ? "#ffbe38" : "#875000" } : null]}
      >
        {detail}
      </Text>
    </Pressable>
  );
}

export function SidebarCrew({
  edge,
  selectedKey,
  onAll,
}: {
  edge: number;
  selectedKey: string | null;
  onAll: () => void;
}) {
  const gt = useGT();
  const tint = useMatterTint();
  const stacked = useAccessibilityTextSize();
  const { data, rooms, online, labels } = useBotModeContext();
  const root = useMatterRootNavigation();
  const chrome = useShellChrome();
  const open = useOpenChat();
  const availableRooms = data.rooms.filter((room) =>
    online.has(EnvironmentId.make(room.params.environmentId)),
  );
  const [firstRoom] = availableRooms;
  const openRoom = (key: string) => {
    const target = availableRooms.find((room) => room.key === key);
    if (!target) return;
    selectionHaptic();
    chrome.drawer?.closeAfterMount();
    root.navigate("BotRoom", target.params);
  };
  const counts = new Map(
    rooms.rooms.map(({ environmentId, room }) => [
      environmentId + ":" + room.id,
      room.memberIds.length,
    ]),
  );
  const countLabel = (room: (typeof availableRooms)[number]) => {
    const count = counts.get(room.params.environmentId + ":" + room.params.roomId);
    return count === undefined ? undefined : gt`${{ count }} bots`;
  };
  const bots = data.crew.slice(0, 4);
  const stride = stacked ? 1 : 2;
  return (
    <View style={{ paddingHorizontal: edge }}>
      <View style={styles.line}>
        <Text accessibilityRole="header" style={styles.heading}>{gt`My bots`}</Text>
        <Pressable accessibilityRole="button" onPress={onAll} style={styles.line}>
          <Text style={{ color: tint, fontSize: 14 }}>{gt`All bots`}</Text>
          <MSymbol name="chevron.right" size={12} tintColor={tint} />
        </Pressable>
      </View>
      {bots.map((first, index) =>
        index % stride ? null : (
          <View key={first.key} style={[styles.pair, index > 0 ? { marginTop: 8 } : null]}>
            {bots.slice(index, index + stride).map((bot) => {
              const chat = bot.chat;
              const duplicate = data.crew.some(
                (other) => other.name === bot.name && other.key !== bot.key,
              );
              const machine = labels.get(bot.entry.environmentId) ?? bot.entry.machineLabel;
              const detail =
                bot.activity === "idle" && bot.online ? (bot.lastLine ?? bot.status) : bot.status;
              return (
                <Tile
                  key={bot.key}
                  bot={bot}
                  selected={chat !== null && chatKey(chat) === selectedKey}
                  detail={duplicate ? machine + " · " + detail : detail}
                  onPress={() => {
                    selectionHaptic();
                    if (!chat) return onAll();
                    startOpeningEnvironmentThread(
                      bot.entry.environmentId,
                      ThreadId.make(chat.threadId),
                    );
                    open(chat);
                  }}
                />
              );
            })}
            {stride === 2 && !bots[index + 1] ? <View style={styles.emptyTile} /> : null}
          </View>
        ),
      )}
      {availableRooms.length > 1 ? (
        <AccessibleMenuView
          accessible
          accessibilityRole="button"
          accessibilityLabel={gt`Rooms`}
          actions={availableRooms.map((room) => ({
            id: room.key,
            title: room.title,
            subtitle: countLabel(room),
          }))}
          onPressAction={({ nativeEvent }) => openRoom(nativeEvent.event)}
        >
          <View style={[styles.line, styles.rooms]}>
            <MSymbol name="person.2" size={19} color="label" />
            <Text style={styles.room}>{gt`Rooms`}</Text>
            <Text style={styles.detail}>{availableRooms.length}</Text>
            <MSymbol name="chevron.up.chevron.down" size={12} color="secondaryLabel" />
          </View>
        </AccessibleMenuView>
      ) : firstRoom ? (
        <Pressable
          accessibilityRole="button"
          style={[styles.line, styles.rooms]}
          onPress={() => openRoom(firstRoom.key)}
        >
          <MSymbol name="person.2" size={19} color="label" />
          <Text numberOfLines={1} style={styles.room}>
            {firstRoom.title}
          </Text>
          <Text style={styles.detail}>{countLabel(firstRoom)}</Text>
          <MSymbol name="chevron.right" size={12} color="secondaryLabel" />
        </Pressable>
      ) : null}
    </View>
  );
}

export function CrewFooter({
  items,
  edge,
  trailing,
  bottom,
}: {
  items: readonly SidebarNav[];
  edge: number;
  trailing: number;
  bottom: number;
}) {
  const tint = useMatterTint();
  const stacked = useAccessibilityTextSize();
  return (
    <View
      style={{ paddingLeft: edge, paddingRight: trailing, paddingBottom: bottom, paddingTop: 8 }}
    >
      <GlassControl radius={25} style={styles.bar}>
        {items.map((nav) => (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={nav.title}
            accessibilityState={{ selected: nav.selected }}
            key={nav.key}
            style={({ pressed }) => [
              styles.action,
              stacked && styles.stacked,
              { opacity: pressed ? 0.55 : 1 },
            ]}
            onPress={() => {
              selectionHaptic();
              nav.onPress();
            }}
          >
            <MSymbol
              name={nav.icon}
              size={stacked ? 18 : 15}
              tintColor={nav.selected ? tint : MatterColors.label}
            />
            <Text
              numberOfLines={1}
              adjustsFontSizeToFit
              minimumFontScale={0.85}
              maxFontSizeMultiplier={1.3}
              style={[
                styles.actionLabel,
                stacked && styles.stackedLabel,
                { color: nav.selected ? tint : MatterColors.label },
              ]}
            >
              {nav.title}
            </Text>
          </Pressable>
        ))}
      </GlassControl>
    </View>
  );
}

const styles = StyleSheet.create({
  line: { flexDirection: "row", alignItems: "center", minHeight: 44, gap: 7 },
  heading: { fontSize: 17, fontWeight: "600", color: MatterColors.label, flex: 1 },
  pair: { flexDirection: "row", gap: 8 },
  emptyTile: { flex: 1, paddingHorizontal: 10, borderWidth: 1.5, borderColor: "transparent" },
  tile: {
    flex: 1,
    minWidth: 0,
    minHeight: 91,
    borderRadius: 16,
    borderCurve: "continuous",
    borderWidth: 1.5,
    paddingHorizontal: 10,
    paddingVertical: 7,
  },
  name: {
    fontSize: 15,
    fontWeight: "600",
    color: MatterColors.label,
    marginTop: 6,
    marginBottom: 2,
  },
  detail: { fontSize: 12, color: MatterColors.secondaryLabel },
  room: { flex: 1, fontSize: 15, color: MatterColors.label },
  rooms: { marginTop: 8, gap: 10 },
  bar: { flexDirection: "row", paddingHorizontal: 5, paddingVertical: 3, minHeight: 50 },
  action: {
    flex: 1,
    minWidth: 0,
    flexDirection: "row",
    justifyContent: "center",
    alignItems: "center",
    minHeight: 44,
    paddingHorizontal: 2,
    gap: 5,
  },
  stacked: { flexDirection: "column", gap: 1 },
  stackedLabel: { fontSize: 11 },
  actionLabel: { flexShrink: 1, fontSize: 12, fontWeight: "500", letterSpacing: 0.06 },
});
