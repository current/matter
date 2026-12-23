import type { MatterBotActivity } from "@t3tools/contracts";
import { useGT } from "gt-react-native";
import {
  use,
  useRef,
  useState,
  type ComponentProps,
  type ComponentRef,
  type ReactNode,
} from "react";
import {
  ActivityIndicator,
  Pressable,
  StyleSheet,
  useColorScheme,
  useWindowDimensions,
  View,
  type ColorValue,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import * as Dialog from "../../../../components/ui/Dialog";
import { RefreshControl } from "../../../../components/ui/RefreshControl";
import { NativeScrollView } from "../../../../native/NativeScrollViewMarker";
import { matterBotsActions } from "../api/matterBots";
import { MatterBotAvatar } from "../bots/avatar/MatterBotAvatar";
import { botColorHex } from "../bots/avatar/spec";
import { BotDayBrief } from "../bots/BotDayBrief";
import { BotHealth } from "../bots/BotHealth";
import { useChatGround } from "../chat/chatColors";
import { useMatterRootNavigation } from "../navigation/matterRoutes";
import { ShellChromeContext } from "../navigation/shellChrome";
import { preloadChat, useOpenChat } from "../navigation/useOpenChat";
import { AccessibleMenuView } from "../ui/AccessibleMenuView";
import { tapHaptic } from "../ui/haptics";
import { MButton } from "../ui/MButton";
import { MEmptyState } from "../ui/MEmptyState";
import { MSymbol } from "../ui/MSymbol";
import { MText } from "../ui/MText";
import { MatterColors, MatterSpace, useMatterTint, usePageMargins } from "../ui/tokens";
import { BAR_CARD } from "../barnav/BarNowCards";
import { BOT_BAR, BOT_BAR_RESERVED } from "./botModeLayout";
import type { BotModeBot } from "./botModeTypes";
import type { BotModeContext } from "./useBotModeData";

const MARGIN = 12;
const GAP = BAR_CARD.gap;
const RADIUS = BAR_CARD.radius;
const PAD = BAR_CARD.pad;
const DOT = 7;
/** The narrowest a card gets before the grid drops a column: two on a phone, three on the book. */
const MIN_CARD = 150;
const FACE = 0.52;
const MIN_ASPECT = 1.1;

/**
 * The Glass Bar's Bots header: the segmented control and its spacing. SwiftUI draws the track 1pt
 * inside its host, so the content lands a card's padding below it.
 */
/** What a Bots page pads under its last row while the header shows. */
const PAGE_FOOT = 24;
/** ContentUnavailableView sets its glyph this far below its own top (measured at 2x). */
const GLYPH_INSET = 18;

export const BOT_PAGE_HEADER = { top: 4, control: 32, bottom: BAR_CARD.pad + 1 } as const;

/**
 * A page's empty state; under the Bots header it centres between the segmented control and the
 * bar, measured where it starts, since the navigation bar above it differs by posture.
 */
export function BotModeEmptyState(
  props: Omit<ComponentProps<typeof MEmptyState>, "page"> & { readonly underHeader: boolean },
) {
  const { underHeader, ...rest } = props;
  const { height } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  // A pinned bar is the sidebar, so the page runs to the window's foot.
  const pinned = use(ShellChromeContext)?.sidebar === true;
  const box = useRef<ComponentRef<typeof View>>(null);
  const [top, setTop] = useState<number | null>(null);
  if (!underHeader) return <MEmptyState {...rest} page />;
  const bottom = pinned ? height - insets.bottom : height - BOT_BAR.bottom - BOT_BAR.height;
  // The page ends above the bar's fade and pads its foot; the box stops there so nothing scrolls,
  // and pads its top by the rest so its centre stays the control's and the bar's midpoint.
  const limit = (pinned ? bottom : height - BOT_BAR_RESERVED) - PAGE_FOOT;
  return (
    <View
      ref={box}
      onLayout={() => box.current?.measureInWindow((_x, y) => setTop(Math.round(y)))}
      style={{
        // From the segmented control's foot, not the header's padding under it.
        marginTop: -BOT_PAGE_HEADER.bottom,
        minHeight: top === null ? 0 : Math.max(0, limit - top),
        justifyContent: "center",
        paddingTop: PAGE_FOOT + bottom - limit,
        // Given back at the foot, so the glyph-to-button group is what centres.
        paddingBottom: PAGE_FOOT + GLYPH_INSET,
        opacity: top === null ? 0 : 1,
      }}
    >
      <MEmptyState {...rest} />
    </View>
  );
}

type CrewAction = "open" | "routines" | "memory" | "settings" | "primary" | "unprimary";

/** A page's large title, in the scroll content as a bar's would be. */
export function BotModeTitle(props: {
  readonly title: string;
  readonly subtitle?: string | null;
  readonly inset: number;
}) {
  return (
    <View style={{ paddingHorizontal: props.inset, paddingTop: 8, paddingBottom: 12 }}>
      <MText variant="largeTitle" accessibilityRole="header">
        {props.title}
      </MText>
      {props.subtitle ? (
        <MText variant="subheadline" color="secondaryInk">
          {props.subtitle}
        </MText>
      ) : null}
    </View>
  );
}

function columnsFor(inner: number) {
  return Math.max(2, Math.floor((inner + GAP) / (MIN_CARD + GAP)));
}

function mix(color: string, ground: string, amount: number) {
  const channel = (hex: string, at: number) => Number.parseInt(hex.slice(at, at + 2), 16);
  const out = [1, 3, 5].map((at) =>
    Math.round(channel(color, at) * amount + channel(ground, at) * (1 - amount))
      .toString(16)
      .padStart(2, "0"),
  );
  return `#${out.join("")}`;
}

/** The bot's colour washed into the page; the white mascot gets a neutral tile it shows on. */
function cardGround(bot: BotModeBot, dark: boolean) {
  const avatar = bot.entry.bot.avatar;
  if (avatar.kind !== "mascot") return dark ? "#1C1C1E" : "#F2F2F4";
  if (avatar.color === "white") return dark ? "#2C2C2E" : "#E9E9EC";
  return dark
    ? mix(botColorHex(avatar.color), "#0B0B0C", 0.24)
    : mix(botColorHex(avatar.color), "#FFFFFF", 0.16);
}

function dotColor(activity: MatterBotActivity): ColorValue {
  switch (activity) {
    case "needs-you":
      return MatterColors.orange;
    case "working":
    case "waiting":
      return MatterColors.green;
    case "failed":
      return MatterColors.red;
    case "idle":
    case "offline":
      return MatterColors.tertiaryLabel;
  }
}

/** A guess at a card's height, only to pick the shorter column; the card lays itself out. */
function estimate(bot: BotModeBot | null, width: number) {
  const base = Math.max(width * MIN_ASPECT, width * (FACE + 0.2) + 2 * PAD + 22 + 18);
  if (!bot?.lastLine) return base;
  const perLine = Math.max(1, (width - 2 * PAD) / 7);
  return base + Math.min(3, Math.ceil(bot.lastLine.length / perLine)) * 18;
}

/** The crew as a gallery of big faces, each opening its bot's main chat, over its day and health. */
export function BotModeCrew(props: {
  readonly context: BotModeContext;
  /** Under a native large title (the Glass Bar's Bots page): this leads the page instead. */
  readonly header?: ReactNode;
}) {
  const gt = useGT();
  const { context } = props;
  const { data, roster, machines, online, writable } = context;
  const dark = useColorScheme() === "dark";
  const ground = useChatGround();
  const insets = useSafeAreaInsets();
  const root = useMatterRootNavigation();
  const openChat = useOpenChat();
  const [width, setWidth] = useState(0);
  // Under a page's own header (the Glass Bar's Bots) the grid keeps the page's margins, as its
  // title and segmented control do; Bot Mode's full-bleed gallery keeps its own.
  const pageMargins = usePageMargins();
  const side = props.header
    ? { left: pageMargins.left, right: pageMargins.right }
    : { left: MARGIN, right: MARGIN };

  const act = (bot: BotModeBot, action: CrewAction) => {
    const { environmentId, bot: value } = bot.entry;
    if (!online.has(environmentId)) {
      Dialog.alert(
        gt`Disconnected`,
        gt`Reconnect to ${{ machine: bot.entry.machineLabel }} to open this bot.`,
      );
      return;
    }
    const params = { environmentId, botId: value.id };
    switch (action) {
      case "primary":
      case "unprimary":
        void matterBotsActions
          .setPrimary(environmentId, action === "primary" ? value.id : null)
          .catch(() => Dialog.alert(gt`Couldn’t Save the Bot`, gt`Try again.`));
        return;
      case "open": {
        if (bot.chat === null) {
          Dialog.alert(
            gt`Chat Not Ready`,
            gt`This bot’s chat is still being set up. Try again in a moment.`,
          );
          return;
        }
        tapHaptic();
        preloadChat(bot.chat);
        openChat(bot.chat);
        return;
      }
      case "routines":
      case "memory":
      case "settings":
        if (!writable.has(environmentId)) return;
        return root.navigate(
          action === "routines" ? "BotRoutines" : action === "memory" ? "BotMemory" : "BotSettings",
          params,
        );
    }
  };

  const empty = (() => {
    if (machines.length === 0) {
      return (
        <BotModeEmptyState
          underHeader={props.header !== undefined}
          symbol="person.2"
          title={gt`No Bots Available`}
          description={gt`Connect to a machine with Matter Bots turned on.`}
        />
      );
    }
    if (!roster.loaded && data.crew.length === 0) {
      return (
        <View accessible accessibilityLabel={gt`Loading Bots…`} style={styles.loading}>
          <ActivityIndicator color={MatterColors.secondaryLabel} />
        </View>
      );
    }
    if (data.crew.length === 0 && (online.size === 0 || roster.failed.length > 0)) {
      return (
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
      );
    }
    if (data.crew.length === 0) {
      return (
        <BotModeEmptyState
          underHeader={props.header !== undefined}
          symbol="person.2"
          title={gt`No Bots Yet`}
          description={
            data.canAddBot
              ? gt`A bot is a teammate with its own chat, memory and routines. Add one to get started.`
              : undefined
          }
        >
          {data.canAddBot ? (
            <MButton
              size="small"
              variant="tinted"
              title={gt`New Bot`}
              onPress={() => root.navigate("NewBot")}
            />
          ) : null}
        </BotModeEmptyState>
      );
    }
    return null;
  })();

  const needYou = data.crew.filter((bot) => bot.activity === "needs-you").length;
  const working = data.crew.filter(
    (bot) => bot.activity === "working" || bot.activity === "waiting",
  ).length;
  const subtitle = [
    working ? gt`${{ count: working }} working` : null,
    needYou ? gt`${{ count: needYou }} need you` : null,
  ]
    .filter(Boolean)
    .join(" · ");

  const inner = width - side.left - side.right;
  const count = columnsFor(inner);
  const cardWidth = width > 0 ? (inner - GAP * (count - 1)) / count : 0;
  const tiles: (BotModeBot | null)[] = [...data.crew, ...(data.canAddBot ? [null] : [])];
  const columns = Array.from({ length: count }, (_, place) => ({
    id: `column-${place}`,
    height: 0,
    tiles: new Array<BotModeBot | null>(),
  }));
  for (const tile of tiles) {
    const shortest = columns.reduce((low, column) => (column.height < low.height ? column : low));
    shortest.tiles.push(tile);
    shortest.height += estimate(tile, cardWidth) + GAP;
  }

  return (
    <NativeScrollView
      contentInsetAdjustmentBehavior={props.header ? "automatic" : "never"}
      style={[
        styles.fill,
        { backgroundColor: props.header ? MatterColors.groupedBackground : ground.hex },
      ]}
      contentContainerStyle={{
        paddingTop: props.header ? 0 : insets.top,
        paddingBottom: props.header ? PAGE_FOOT : BOT_BAR_RESERVED,
      }}
      refreshControl={
        <RefreshControl refreshing={context.refreshing} onRefresh={context.refresh} />
      }
      onLayout={(event) => setWidth(event.nativeEvent.layout.width)}
    >
      {props.header ?? (
        <BotModeTitle title={gt`Crew`} subtitle={empty ? null : subtitle} inset={MARGIN} />
      )}
      {empty ??
        (cardWidth > 0 ? (
          <View style={[styles.grid, { paddingLeft: side.left, paddingRight: side.right }]}>
            {columns.map((column) => (
              <View key={column.id} style={styles.column}>
                {column.tiles.map((tile) =>
                  tile ? (
                    <CrewCard
                      key={tile.key}
                      bot={tile}
                      width={cardWidth}
                      ground={cardGround(tile, dark)}
                      canEdit={tile.online && writable.has(tile.entry.environmentId)}
                      onAction={act}
                    />
                  ) : (
                    <NewBotTile
                      key="new-bot"
                      width={cardWidth}
                      onPress={() => root.navigate("NewBot")}
                    />
                  ),
                )}
              </View>
            ))}
          </View>
        ) : null)}
      {empty === null ? (
        <View style={styles.sections}>
          <BotDayBrief
            machines={context.hosts.flatMap((id) =>
              online.has(id) && context.readable.has(id)
                ? [{ value: id, label: context.labels.get(id)! }]
                : [],
            )}
            bots={context.bots}
            generation={context.generation}
          />
        </View>
      ) : null}
      <BotHealth
        machines={machines
          .filter((machine) => online.has(machine.environmentId))
          .map(({ environmentId: id }) => ({ value: id, label: context.labels.get(id)! }))}
        hasBots={(id) => context.hosts.includes(id)}
        generation={context.generation}
      />
    </NativeScrollView>
  );
}

function CrewCard(props: {
  readonly bot: BotModeBot;
  readonly width: number;
  readonly ground: string;
  readonly canEdit: boolean;
  readonly onAction: (bot: BotModeBot, action: CrewAction) => void;
}) {
  const gt = useGT();
  const dark = useColorScheme() === "dark";
  const { bot, width } = props;
  const value = bot.entry.bot;
  const menu: { id: CrewAction; title: string; image: string }[] = [
    { id: "open", title: gt`Open`, image: "bubble.left" },
  ];
  if (bot.online) {
    if (props.canEdit) {
      menu.push(
        { id: "routines", title: gt`Routines`, image: "calendar.badge.clock" },
        { id: "memory", title: gt`Memory`, image: "brain" },
        value.primary === true
          ? { id: "unprimary", title: gt`Remove as Primary Bot`, image: "star.slash" }
          : { id: "primary", title: gt`Make Primary Bot`, image: "star" },
        { id: "settings", title: gt`Bot Settings`, image: "gearshape" },
      );
    }
  }
  // UIKit draws these symbols only when tinted, and only with a plain colour.
  const imageColor = dark ? "#FFFFFF" : "#000000";
  const act = (id: string) => {
    const action = menu.find((item) => item.id === id);
    if (action) props.onAction(bot, action.id);
  };
  return (
    <AccessibleMenuView
      accessible
      accessibilityRole="button"
      accessibilityLabel={[bot.name, value.primary === true ? gt`Primary bot` : null, bot.status]
        .filter(Boolean)
        .join(", ")}
      accessibilityHint={bot.lastLine ?? undefined}
      onAccessibilityTap={() => props.onAction(bot, "open")}
      accessibilityActions={menu.map((item) => ({ name: item.id, label: item.title }))}
      onAccessibilityAction={(event) => act(event.nativeEvent.actionName)}
      actions={menu.map((item) => ({ ...item, imageColor }))}
      title={bot.name}
      themeVariant={dark ? "dark" : "light"}
      shouldOpenOnLongPress
      onPressAction={({ nativeEvent }) => act(nativeEvent.event)}
    >
      <Pressable
        accessible={false}
        onPress={() => props.onAction(bot, "open")}
        style={({ pressed }) => [
          styles.card,
          { backgroundColor: props.ground, minHeight: width * MIN_ASPECT },
          pressed ? styles.pressed : null,
        ]}
      >
        <View style={[styles.face, { paddingTop: width * 0.1, paddingBottom: width * 0.06 }]}>
          <MatterBotAvatar
            avatar={value.avatar}
            identity={value.id}
            size={Math.round(width * FACE)}
            activity={bot.activity}
            motion="lazy"
            ground={props.ground}
          />
        </View>
        <View style={styles.words}>
          <View style={styles.status}>
            <MText variant="headline" numberOfLines={1} style={styles.shrink}>
              {bot.name}
            </MText>
            {value.primary === true ? (
              <MSymbol name="star.fill" size={13} color="secondaryLabel" />
            ) : null}
          </View>
          <View style={styles.status}>
            <View style={[styles.dot, { backgroundColor: dotColor(bot.activity) }]} />
            <MText variant="footnote" color="secondaryInk" numberOfLines={1} style={styles.shrink}>
              {bot.status}
            </MText>
          </View>
          {bot.lastLine ? (
            <MText variant="footnote" color="secondaryInk" numberOfLines={3}>
              {bot.lastLine}
            </MText>
          ) : null}
        </View>
      </Pressable>
    </AccessibleMenuView>
  );
}

/** Adding a bot is a plain tile in the gallery, its glyph filled in the tint, as Shortcuts adds one. */
function NewBotTile(props: { readonly width: number; readonly onPress: () => void }) {
  const gt = useGT();
  const tint = useMatterTint();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={gt`New Bot`}
      onPress={props.onPress}
      style={({ pressed }) => [
        styles.card,
        styles.newBot,
        { minHeight: props.width * MIN_ASPECT },
        pressed ? styles.pressed : null,
      ]}
    >
      <MSymbol name="plus.circle.fill" size={44} tintColor={tint} />
      <MText variant="headline" style={{ color: tint }}>
        {gt`New Bot`}
      </MText>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  loading: { paddingVertical: 96, alignItems: "center" },
  grid: { flexDirection: "row", gap: GAP, alignItems: "flex-start" },
  column: { flex: 1, gap: GAP },
  card: { borderRadius: RADIUS, borderCurve: "continuous", overflow: "hidden" },
  pressed: { opacity: 0.85 },
  sections: { marginTop: MatterSpace.sectionGap },
  face: { alignItems: "center" },
  words: {
    flexGrow: 1,
    justifyContent: "flex-end",
    paddingHorizontal: PAD,
    paddingBottom: PAD,
    gap: 2,
  },
  status: { flexDirection: "row", alignItems: "center", gap: 6 },
  dot: { width: DOT, height: DOT, borderRadius: DOT / 2 },
  shrink: { flexShrink: 1 },
  newBot: {
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
    backgroundColor: MatterColors.groupedCell,
  },
});
