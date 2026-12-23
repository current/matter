import type { MatterThreadItem } from "@t3tools/client-runtime/matter/timeline-feed";
import { EnvironmentId } from "@t3tools/contracts";
import { useGT } from "gt-react-native";
import { Pressable, StyleSheet, Text, View, useColorScheme } from "react-native";
import {
  CONVERSATION_PRESSED,
  ConversationContent,
  RunningBadge,
  conversationRow,
  landscapeConversationRow,
  useConversationSelectionFill,
} from "./DrawerRows";
import { chatRowTime } from "./chatPreview";
import { useBotModeContext } from "../botmode/useBotModeData";
import { MatterBotAvatar } from "../bots/avatar/MatterBotAvatar";
import { chatKey } from "../navigation/chatPlacement";
import { useMatterRootNavigation } from "../navigation/matterRoutes";
import { useShellChrome } from "../navigation/shellChrome";
import { useSidebarSurface } from "../navigation/shellPalette";
import { preloadChat, useOpenChat } from "../navigation/useOpenChat";
import { AccessibleMenuView } from "../ui/AccessibleMenuView";
import { GlassControl, useGlassPlatter } from "../ui/GlassMaterial";
import { MSymbol } from "../ui/MSymbol";
import { MText } from "../ui/MText";
import { selectionHaptic } from "../ui/haptics";
import { MatterColors, useAccessibilityTextSize, useMatterTint } from "../ui/tokens";
import type { SidebarNav } from "./SidebarRail";

export function SidebarCrew({
  edge,
  selectedKey,
  items,
  nowMs,
  landscape,
  limit,
  allBots,
  onAll,
}: {
  edge: number;
  selectedKey: string | null;
  items: readonly MatterThreadItem[];
  nowMs: number;
  /** The flat Duo held sideways, where the primary bot heads the list as a tile. */
  landscape: boolean;
  /** How many bots show; one that waits on the user always does. */
  limit: number;
  /** Whether a row under them opens every bot: off where the sidebar lists Bots itself. */
  allBots: boolean;
  onAll: () => void;
}) {
  const gt = useGT();
  const selectedFill = useConversationSelectionFill(landscape);
  const ground = useSidebarSurface(landscape).ground;
  const accessibilitySize = useAccessibilityTextSize();
  const dark = useColorScheme() === "dark";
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
  const bots = data.crew.filter(
    (bot, index) => index < limit || (bot.online && bot.activity === "needs-you"),
  );
  const hasMoreBots = allBots && data.crew.length > bots.length;
  const timeline = new Map(items.map((item) => [item.key, item]));
  return (
    <View>
      {bots.map((bot, index) => {
        const chat = bot.chat;
        const key = chatKey(chat);
        const item = key ? timeline.get(key) : undefined;
        const selected = key !== null && key === selectedKey;
        const duplicate = data.crew.some(
          (other) => other.name === bot.name && other.key !== bot.key,
        );
        const machine = labels.get(bot.entry.environmentId) ?? bot.entry.machineLabel;
        const { detail } = bot;
        const attention = bot.online && bot.activity === "needs-you";
        const running = bot.online && (bot.activity === "working" || bot.activity === "waiting");
        // Each computer has a primary bot of its own; the first alone heads the list.
        const tile =
          landscape && !accessibilitySize && index === 0 && bot.entry.bot.primary === true;
        return (
          <Pressable
            key={bot.key}
            accessibilityRole="button"
            accessibilityLabel={tile ? [bot.name, gt`Primary bot`, detail].join(", ") : undefined}
            accessibilityState={{ selected }}
            onPressIn={() => {
              if (chat) preloadChat(chat);
            }}
            onPress={() => {
              if (chrome.sidebarFold?.folds.takeDrag()) return;
              selectionHaptic();
              if (!chat) return onAll();
              open(chat);
            }}
            style={({ pressed }) => [
              tile ? styles.tile : conversationRow,
              landscape && !tile && landscapeConversationRow,
              {
                backgroundColor: selected
                  ? selectedFill
                  : pressed
                    ? CONVERSATION_PRESSED
                    : "transparent",
              },
            ]}
          >
            {tile ? (
              <>
                <View>
                  <MatterBotAvatar
                    avatar={bot.entry.bot.avatar}
                    identity={bot.entry.bot.id}
                    size={71}
                    bleed
                    // The working row's face, whose expression the two share.
                    activity={bot.activity === "waiting" ? "working" : bot.activity}
                  />
                  <View style={[styles.star, { borderColor: dark ? "#3A3A3C" : "#F8F8FA" }]}>
                    <MSymbol name="star.fill" size={11} weight="semibold" color="white" />
                  </View>
                  {attention ? (
                    <View style={[styles.attention, styles.tileAttention]} />
                  ) : running ? (
                    <View style={styles.tileRunning}>
                      <RunningBadge
                        ground={selected ? (dark ? "#3A3A3C" : "#F8F8FA") : ground}
                        waiting={bot.activity === "waiting"}
                      />
                    </View>
                  ) : null}
                </View>
                <MText variant="footnote" numberOfLines={1} style={styles.tileName}>
                  {bot.name}
                </MText>
              </>
            ) : (
              <ConversationContent
                landscape={landscape}
                avatar={
                  <MatterBotAvatar
                    avatar={bot.entry.bot.avatar}
                    identity={bot.entry.bot.id}
                    size={landscape ? 45 : 46}
                    bleed={landscape}
                    // The badge says a run goes; a still face would freeze its typing dots.
                    activity={running ? "idle" : bot.activity}
                    motion="static"
                  />
                }
                status={
                  attention ? (
                    <View style={[styles.attention, { borderColor: ground }]} />
                  ) : running ? (
                    <RunningBadge ground={ground} waiting={bot.activity === "waiting"} />
                  ) : null
                }
                title={bot.name}
                unread={item?.unread ?? false}
                preview={duplicate ? machine + " · " + detail : detail}
                detailColor={attention ? (dark ? "#ffbe38" : "#794300") : undefined}
                time={item ? chatRowTime(item.activityAt, nowMs) : null}
              />
            )}
          </Pressable>
        );
      })}
      {hasMoreBots ? (
        <Pressable
          accessibilityHint={gt`My bots`}
          accessibilityRole="button"
          onPress={() => {
            selectionHaptic();
            onAll();
          }}
          style={({ pressed }) => [
            styles.allBotsRow,
            { paddingRight: edge, opacity: pressed ? 0.55 : 1 },
          ]}
        >
          <MText variant="subheadline" color="secondaryLabel" style={styles.allBotsLabel}>
            {gt`All Bots`}
          </MText>
          <MSymbol name="chevron.right" size={11} weight="semibold" color="tertiaryLabel" />
        </Pressable>
      ) : null}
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
          <View style={[styles.line, styles.rooms, { paddingHorizontal: edge }]}>
            <MSymbol name="bubble.left.and.bubble.right" size={19} color="label" />
            <Text style={styles.room}>{gt`Rooms`}</Text>
            <Text style={styles.detail}>{availableRooms.length}</Text>
            <MSymbol name="chevron.up.chevron.down" size={12} color="secondaryLabel" />
          </View>
        </AccessibleMenuView>
      ) : firstRoom ? (
        <Pressable
          accessibilityRole="button"
          style={[styles.line, styles.rooms, { paddingHorizontal: edge }]}
          onPress={() => openRoom(firstRoom.key)}
        >
          <MSymbol name="bubble.left.and.bubble.right" size={19} color="label" />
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
  const platter = useGlassPlatter();
  const stacked = useAccessibilityTextSize();
  return (
    <View
      pointerEvents="box-none"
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
              nav.selected && { backgroundColor: platter },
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
  tile: {
    alignSelf: "center",
    alignItems: "center",
    width: 96,
    minHeight: 120,
    paddingTop: 11,
    paddingBottom: 7,
    paddingHorizontal: 6,
    marginBottom: 9.5,
    borderRadius: 16,
    borderCurve: "continuous",
  },
  tileName: { marginTop: 9.6 },
  tileRunning: { position: "absolute", top: 0, right: 0 },
  tileAttention: { position: "absolute", top: 2, right: 2 },
  star: {
    position: "absolute",
    right: -3.7,
    bottom: -4,
    width: 27.3,
    height: 27.3,
    borderRadius: 14,
    borderWidth: 3,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "#FF8D01",
  },
  line: { flexDirection: "row", alignItems: "center", minHeight: 44, gap: 7 },
  allBotsRow: {
    flexDirection: "row",
    alignItems: "center",
    minHeight: 40,
    gap: 5,
    paddingLeft: 84,
  },
  allBotsLabel: { fontSize: 14, lineHeight: 19 },
  attention: {
    width: 13,
    height: 13,
    borderRadius: 7,
    backgroundColor: "#F58C00",
    borderWidth: 2,
    borderColor: "transparent",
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
    borderRadius: 22,
    borderCurve: "continuous",
    paddingHorizontal: 2,
    gap: 5,
  },
  stacked: { flexDirection: "column", gap: 1 },
  stackedLabel: { fontSize: 11 },
  actionLabel: { flexShrink: 1, fontSize: 12, fontWeight: "500", letterSpacing: 0.06 },
});
