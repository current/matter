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
      {data.rooms
        .filter((room) => online.has(EnvironmentId.make(room.params.environmentId)))
        .slice(0, 3)
        .map((room) => {
          const source = rooms.rooms.find(
            (item) =>
              item.environmentId === room.params.environmentId &&
              item.room.id === room.params.roomId,
          );
          return (
            <Pressable
              key={room.key}
              accessibilityRole="button"
              style={styles.line}
              onPress={() => {
                selectionHaptic();
                chrome.drawer?.closeAfterMount();
                root.navigate("BotRoom", room.params);
              }}
            >
              <MSymbol name="person.2" size={20} color="label" />
              <Text numberOfLines={1} style={styles.room}>
                {room.title}
              </Text>
              {source ? (
                <Text
                  style={styles.detail}
                >{gt`${{ count: source.room.memberIds.length }} bots`}</Text>
              ) : null}
              <MSymbol name="chevron.right" size={13} color="secondaryLabel" />
            </Pressable>
          );
        })}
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
            style={({ pressed }) => [styles.action, { opacity: pressed ? 0.55 : 1 }]}
            onPress={() => {
              selectionHaptic();
              nav.onPress();
            }}
          >
            <MSymbol
              name={nav.icon}
              size={18}
              tintColor={nav.selected ? tint : MatterColors.label}
            />
            <Text
              numberOfLines={1}
              adjustsFontSizeToFit
              minimumFontScale={0.85}
              maxFontSizeMultiplier={1.3}
              style={[styles.actionLabel, { color: nav.selected ? tint : MatterColors.label }]}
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
  // As iOS 26's floating tab bar: each item's glyph over its name, so every name keeps its room.
  bar: { flexDirection: "row", paddingHorizontal: 8, paddingVertical: 3, minHeight: 50 },
  action: {
    flex: 1,
    minWidth: 0,
    justifyContent: "center",
    alignItems: "center",
    minHeight: 44,
    paddingHorizontal: 4,
    gap: 1,
  },
  actionLabel: { fontSize: 11, fontWeight: "500", letterSpacing: 0.06 },
});
