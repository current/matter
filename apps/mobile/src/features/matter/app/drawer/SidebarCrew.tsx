import type { MatterThreadItem } from "@t3tools/client-runtime/matter/timeline-feed";
import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { useGT } from "gt-react-native";
import type { ReactNode } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import {
  CONVERSATION_PRESSED,
  ConversationContent,
  conversationFace,
  conversationRow,
  conversationPlaceRow,
  conversationText,
  useConversationStacked,
  SidebarNavRow,
  useConversationSelectionFill,
} from "./DrawerRows";
import { botRowLine, botState } from "./botRowLine";
import type { BotModeBot } from "../botmode/botModeTypes";
import { useBotModeContext } from "../botmode/useBotModeData";
import { MatterBotAvatar } from "../bots/avatar/MatterBotAvatar";
import { useBotRestingText } from "../bots/useBotRestingText";
import { chatRowTime } from "../chats/chatRowTime";
import { RowLine } from "../chats/ChatRowLine";
import { chatKey } from "../navigation/chatPlacement";
import { useMatterRootNavigation } from "../navigation/matterRoutes";
import { useShellChrome } from "../navigation/shellChrome";
import { useSidebarSurface } from "../navigation/shellPalette";
import { preloadChat, useOpenChat } from "../navigation/useOpenChat";
import { AccessibleMenuView } from "../ui/AccessibleMenuView";
import { GlassControl, useGlassPlatter } from "../ui/GlassMaterial";
import { matterSymbol } from "../ui/matterGlyphs";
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
  pushes,
  limit,
  allBots,
  onAll,
  children,
}: {
  edge: number;
  selectedKey: string | null;
  items: readonly MatterThreadItem[];
  nowMs: number;
  /** The flat Duo held sideways, too short for more bots than `limit`: one that waits goes first. */
  landscape: boolean;
  /** The flat Duo, whose rows under the bots keep the bots' columns. */
  pushes: boolean;
  /** How many bots show; elsewhere one that waits on the user always does. */
  limit: number;
  /** Whether a row under them opens every bot: off where the sidebar lists Bots itself. */
  allBots: boolean;
  onAll: () => void;
  /** Rows between the bots and the rooms. */
  children?: ReactNode;
}) {
  const gt = useGT();
  const selectedFill = useConversationSelectionFill(pushes);
  const ground = useSidebarSurface(pushes).ground;
  const { data, rooms, online, labels } = useBotModeContext();
  const restingText = useBotRestingText();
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
  const place = !pushes ? "drawer" : landscape ? "landscape" : "upright";
  const stacked = useConversationStacked(place);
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
  const waits = (bot: BotModeBot) => bot.online && bot.activity === "needs-you";
  const [first, ...others] = data.crew;
  const bots = !landscape
    ? data.crew.filter((bot, index) => index < limit || waits(bot))
    : first === undefined
      ? []
      : [first, ...others.filter(waits), ...others.filter((bot) => !waits(bot))].slice(0, limit);
  const hasMoreBots = allBots && data.crew.length > bots.length;
  const timeline = new Map(items.map((item) => [item.key, item]));
  const line = {
    icon: matterSymbol("rooms"),
    selected: false,
    edge,
    flush: true,
    conversation: pushes ? place : undefined,
  } as const;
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
        const line = botRowLine(bot, restingText(bot.entry));
        const mark = botState(bot) ?? (item?.unread ? "unread" : null);
        // Each computer has a primary bot of its own; the first alone heads the list.
        const heads = index === 0 && bot.entry.bot.primary === true;
        return (
          <Pressable
            key={bot.key}
            accessibilityRole="button"
            accessibilityLabel={[
              bot.name,
              heads ? gt`Primary bot` : null,
              duplicate ? machine : null,
              line.state?.word,
              mark === "unread" ? gt`Unread` : null,
              line.text,
            ]
              .filter(Boolean)
              .join(", ")}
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
              conversationRow,
              conversationPlaceRow(place),
              {
                backgroundColor: selected
                  ? selectedFill
                  : pressed
                    ? CONVERSATION_PRESSED
                    : "transparent",
              },
            ]}
          >
            <ConversationContent
              avatar={
                <MatterBotAvatar
                  avatar={bot.entry.bot.avatar}
                  identity={bot.entry.bot.id}
                  size={conversationFace(place)}
                  bleed={landscape}
                  // The badge says a run goes; a still face would freeze its typing dots.
                  activity={
                    mark === "running" || mark === "background" || mark === "quiet"
                      ? "idle"
                      : bot.activity
                  }
                  motion="static"
                />
              }
              mark={mark}
              ground={ground}
              stacked={stacked}
              title={bot.name}
              unread={item?.unread ?? false}
              time={item ? chatRowTime(item.activityAt, nowMs) : null}
            >
              <RowLine
                variant="rowDetail"
                stacked={stacked}
                text={duplicate ? machine + " · " + line.text : line.text}
                state={line.state}
              />
            </ConversationContent>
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
            {
              paddingLeft: conversationText(place),
              paddingRight: edge,
              opacity: pressed ? 0.55 : 1,
            },
          ]}
        >
          <MText variant="rowDetail">{gt`All Bots`}</MText>
          <MSymbol name="chevron.right" size={11} weight="semibold" color="secondaryLabel" />
        </Pressable>
      ) : null}
      {children}
      {availableRooms.length > 1 ? (
        <AccessibleMenuView
          accessible
          accessibilityRole="button"
          accessibilityLabel={gt`Rooms`}
          actions={availableRooms.map((room) => ({
            id: room.key,
            title: room.title,
            subtitle: [room.machine, countLabel(room)].filter(Boolean).join(" · ") || undefined,
          }))}
          onPressAction={({ nativeEvent }) => openRoom(nativeEvent.event)}
        >
          <SidebarNavRow
            {...line}
            title={gt`Rooms`}
            trailing={
              <>
                <MText variant="rowTime">{availableRooms.length}</MText>
                <MSymbol name="chevron.up.chevron.down" size={12} color="secondaryLabel" />
              </>
            }
          />
        </AccessibleMenuView>
      ) : firstRoom ? (
        <SidebarNavRow
          {...line}
          title={firstRoom.title}
          onPress={() => openRoom(firstRoom.key)}
          trailingLabel={countLabel(firstRoom)}
          trailing={
            <>
              <MText variant="rowTime">{countLabel(firstRoom)}</MText>
              <MSymbol name="chevron.right" size={12} color="secondaryLabel" />
            </>
          }
        />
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
  allBotsRow: {
    flexDirection: "row",
    alignItems: "center",
    minHeight: 40,
    gap: 5,
  },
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
