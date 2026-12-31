import { threadSelectionKey } from "@t3tools/client-runtime/state/thread-selection";
import { useIsFocused } from "@react-navigation/native";
import { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { AnimatedLegendList } from "@legendapp/list/reanimated";
import { useGT } from "gt-react-native";
import { Fragment, use, useEffectEvent, useLayoutEffect, useMemo } from "react";
import {
  Pressable,
  StyleSheet,
  useColorScheme,
  useWindowDimensions,
  View,
  type ColorValue,
} from "react-native";
import Svg, { Path } from "react-native-svg";
import {
  MATTER_MARK_ASPECT,
  MATTER_MARK_PATH,
  MATTER_MARK_VIEW_BOX,
} from "@t3tools/shared/matterMark";

import { NativeScrollView } from "../../../../native/NativeScrollViewMarker";
import { startOpeningEnvironmentThread } from "../../../../state/threads";
import {
  useFailedShellEnvironments,
  useHasSyncingConnectedEnvironment,
  useWorkspaceConnectionState,
} from "../../../../state/workspace";
import { CustomSnoozeSheet } from "../../../threads/CustomSnoozeSheet";
import { PullRequestGlyph } from "../../../pull-requests/pullRequestGlyphs";
import { jumpToMatterAttention, useMatterNeedsYouCount } from "../../attention/useNextAttention";
import { useMatterBots } from "../api/matterBots";
import { useAsideList } from "../aside/asideStore";
import { MatterBotAvatar } from "../bots/avatar/MatterBotAvatar";
import { useStableCallback } from "../../../../lib/useStableCallback";
import { useBotRestingText } from "../bots/useBotRestingText";
import { ChatRow, ChatRowsLoading, closeOpenChatRow, type ChatEntry } from "../chats/ChatRow";
import { PageRows, type RowState, rowStateInk } from "../chats/ChatRowLine";
import { useRowsOnScreen } from "../chats/rowsOnScreen";
import { botRowLine } from "../drawer/botRowLine";
import { useChatSelection } from "../chats/ChatsScreen";
import { useMachineTrouble, useOpenMachines } from "../machines/useMachineTrouble";
import { ChatsUndoNotice, ShowMoreRow } from "../chats/ChatsListParts";
import { ChatsNotLoaded } from "../chats/ChatsNotLoaded";
import { useChatRowActions } from "../chats/chatRowActions";
import { useChatsTimeline } from "../chats/useChatsTimeline";
import { useBotModeContext } from "../botmode/useBotModeData";
import type { BotModeBot } from "../botmode/botModeTypes";
import type {
  NativeStackHeaderItem,
  NativeStackNavigationOptions,
} from "@react-navigation/native-stack";
import { openNewChat } from "../composer/newChatFocus";
import { ShellChromeContext, type MatterSection } from "../navigation/shellChrome";
import {
  useMatterNavigation,
  type ChatParams,
  type ChatsStackParamList,
} from "../navigation/matterRoutes";
import { useOpenChat, useOpenSearch } from "../navigation/useOpenChat";
import { MEmptyState } from "../ui/MEmptyState";
import { MSymbol } from "../ui/MSymbol";
import { MText } from "../ui/MText";
import { useNeedsYouText } from "../ui/NeedsYouBadge";
import {
  MatterColors,
  MatterTile,
  useAccessibilityTextSize,
  useLayoutMargin,
  usePageMargins,
  useUnderBarReach,
} from "../ui/tokens";
import { useAccountFirstName } from "./accountName";
import { HomeFoldedRow, HomeNeedsMoreRow, useHomeNeedsFold } from "./HomeNeedsMoreRow";
import { foldHomeNeeds, homeAccountSymbol, type HomeBotRef, type HomeEntry } from "./homeList";

type MenuAction = Extract<
  Extract<NativeStackHeaderItem, { type: "menu" }>["menu"]["items"][number],
  { type: "action" }
>;

/** A chat row's height at the default text size. */
const ROW_ESTIMATE = 80;
const HERO_FACE = 88;
const HERO_FOOT = 18;

/**
 * The Home navigation's root page, as Messages lays out a list of conversations: the primary
 * bot's face over one flat list of the chats and the other bots. Every chat pushes over it with
 * Back; New chat and Search lead the bar (the Duo's vertical bar, or the iPhone's toolbar), the
 * destinations and the account disc end it.
 */
export function HomeNavPage() {
  const gt = useGT();
  const navigation = useMatterNavigation<ChatsStackParamList>();
  const chrome = use(ShellChromeContext);
  const openChat = useOpenChat();
  const openSearch = useOpenSearch();
  const margins = usePageMargins();
  const reach = useUnderBarReach();
  const hasBots = useMatterBots().machines.length > 0;
  const hasAside = useAsideList().machines.length > 0;
  const needsYou = useMatterNeedsYouCount();
  const needsYouText = useNeedsYouText(needsYou);

  const crew = useBotModeContext().data.crew;
  const primary = crew.find((bot) => bot.entry.bot.primary) ?? null;
  const botByKey = new Map(crew.map((bot) => [rowKey(bot), bot]));
  // The primary bot heads the page, so the list never repeats it.
  const botsKey = JSON.stringify(
    crew
      .filter((bot) => bot !== primary)
      .map((bot) => [
        rowKey(bot),
        bot.entry.bot.id,
        bot.entry.environmentId,
        bot.name,
        bot.quietSince,
      ]),
  );
  const bots = useMemo(
    () =>
      (JSON.parse(botsKey) as [string, string, string, string, string | null][]).map(
        ([key, botId, environmentId, name, quietSince]): HomeBotRef => ({
          key,
          botId,
          environmentId,
          name,
          quietSince,
        }),
      ),
    [botsKey],
  );
  const timeline = useChatsTimeline(undefined, { bots });
  const primaryUnread =
    primary !== null &&
    timeline.items.some(
      (item) =>
        item.unread &&
        item.botId === primary.entry.bot.id &&
        item.ref.environmentId === primary.entry.environmentId,
    );
  const fold = useHomeNeedsFold();
  const entries = useMemo(
    () => foldHomeNeeds(timeline.entries, fold.lists),
    [timeline.entries, fold.lists],
  );
  const moreAt = entries.findIndex((entry) => entry.type === "needs-more");
  const more = entries[moreAt];
  const folded = entries.filter(
    (entry): entry is ChatEntry =>
      entry.type === "chat" && more?.type === "needs-more" && more.folded.has(entry.key),
  );
  const { height } = useWindowDimensions();
  const belowFold = fold.holdsBelow
    ? entries
        .slice(moreAt + 1 + folded.length)
        .slice(0, Math.ceil(height / ROW_ESTIMATE) + 1)
        .map((entry) => entry.key)
    : [];
  const { nowMs, projectByKey, shellByKey, archived } = timeline;

  const restingText = useBotRestingText();

  const openWaiting = (ref: ScopedThreadRef) => {
    startOpeningEnvironmentThread(ref.environmentId, ref.threadId);
    openChat({ environmentId: ref.environmentId, threadId: ref.threadId });
  };
  const openNextNeedsYou = () => {
    const { next } = jumpToMatterAttention(null);
    if (next !== null) openWaiting(next);
  };
  const openBot = (bot: BotModeBot) => {
    if (bot.chat) openWaiting(botRef(bot.chat));
  };

  // The bar's buttons outlive the render that set them, so they call through effect events.
  const onNeedsYou = useEffectEvent(openNextNeedsYou);
  const onSearch = useEffectEvent(openSearch);
  const onSection = useEffectEvent((name: MatterSection) => chrome?.openSection(name));
  const onNewChat = useEffectEvent(() => chrome && openNewChat(chrome));
  const onPage = useEffectEvent((name: "Bots" | "Aside" | "PullRequests" | "Usage" | "Archived") =>
    navigation.navigate(name),
  );
  const hasCanvas = chrome?.sections.includes("CanvasTab") ?? false;
  const machineTrouble = useMachineTrouble();
  const trouble = machineTrouble?.text ?? null;
  const accountSymbol = homeAccountSymbol(useAccountFirstName(), trouble !== null);
  const openMachines = useOpenMachines();
  // Machines says what is wrong and offers what helps; Back leads on to Settings.
  const onAccount = useEffectEvent(() => {
    if (trouble === null) return chrome?.openSection("SettingsTab");
    openMachines();
  });

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the bar's items are native UIBarButtonItems, set through the navigator's options
  useLayoutEffect(() => {
    const action = (
      label: string,
      icon: string,
      onPress: () => void,
      description?: string,
    ): MenuAction => ({
      type: "action",
      label,
      icon: { type: "sfSymbol", name: icon as never },
      onPress,
      ...(description ? { description } : {}),
    });
    // Trailing items, which the vertical bar stacks from the clock down in reverse order.
    const top: NativeStackHeaderItem[] = [
      {
        type: "button",
        label: "",
        accessibilityLabel: gt`Search`,
        icon: { type: "sfSymbol", name: "magnifyingglass" },
        identifier: "home-search",
        onPress: () => onSearch(),
      },
      { type: "spacing", spacing: 14 },
      {
        type: "button",
        label: "",
        accessibilityLabel: gt`New chat`,
        icon: { type: "sfSymbol", name: "plus" },
        identifier: "home-new-chat",
        onPress: () => onNewChat(),
      },
    ];
    // Toolbar items end the bar; a fixed space parts them into two discs instead of one capsule.
    const toolbar: NativeStackHeaderItem[] = [
      {
        type: "menu",
        label: "",
        accessibilityLabel: [gt`More`, needsYouText].filter(Boolean).join(", "),
        icon: { type: "sfSymbol", name: "square.grid.2x2" },
        // Each tint is its own native item: a reused one kept its old tint through a turn.
        identifier: needsYou > 0 ? "home-destinations-badged" : "home-destinations",
        ...(needsYou > 0 ? { tintColor: MatterColors.orange } : {}),
        menu: {
          items: [
            ...(needsYou > 0
              ? [
                  action(
                    gt`Needs You`,
                    "exclamationmark.bubble",
                    () => onNeedsYou(),
                    needsYouText ?? undefined,
                  ),
                ]
              : []),
            action(gt`Tasks`, "list.bullet.clipboard", () => onSection("TasksTab")),
            ...(hasBots ? [action(gt`Bots`, "person.2", () => onPage("Bots"))] : []),
            ...(hasAside ? [action(gt`Aside`, "globe", () => onPage("Aside"))] : []),
            action(gt`Pull Requests`, PullRequestGlyph.pullRequest, () => onPage("PullRequests")),
            ...(hasCanvas
              ? [action(gt`Canvas`, "square.on.square.dashed", () => onSection("CanvasTab"))]
              : []),
            action(gt`Usage`, "gauge.with.dots.needle.33percent", () => onPage("Usage")),
            action(
              // Upstream's word: the rebrand reads "Settled" as Archived.
              gt({ context: "page title, settled chats" })`Settled`,
              "archivebox",
              () => onPage("Archived"),
            ),
          ],
        },
      },
      // The toolbar adds its own gap, so this only parts the capsule: discs sit 60pt apart, as at the top.
      { type: "spacing", spacing: 2 },
      {
        type: "button",
        label: "",
        accessibilityLabel: [gt`Settings`, trouble].filter(Boolean).join(", "),
        icon: { type: "sfSymbol", name: accountSymbol as never },
        identifier: trouble === null ? "home-settings" : "home-settings-badged",
        onPress: () => onAccount(),
      },
    ];
    const options: NativeStackNavigationOptions & {
      readonly unstable_headerToolbarItems: () => NativeStackHeaderItem[];
    } = {
      // The hero (the primary bot, else the Agent) heads the page in place of a title, as a contact heads Messages.
      title: "",
      headerLargeTitle: false,
      contentStyle: { backgroundColor: MatterColors.background },
      unstable_headerRightItems: () => top,
      unstable_headerToolbarItems: () => toolbar,
    };
    navigation.setOptions(options);
  }, [
    navigation,
    gt,
    hasBots,
    hasAside,
    hasCanvas,
    needsYou,
    needsYouText,
    accountSymbol,
    trouble,
  ]);

  const { connectionState } = useWorkspaceConnectionState();
  const syncing = useHasSyncingConnectedEnvironment();
  const unsynced = useFailedShellEnvironments();
  const rowActions = useChatRowActions();
  const bulk = useChatSelection(
    entries.flatMap((entry) => (entry.type === "chat" ? (shellByKey.get(entry.key) ?? []) : [])),
    nowMs,
    rowActions,
    useIsFocused(),
  );
  // Stable, so a working chat's updates redraw its own row and no other.
  const openEntry = useStableCallback((entry: ChatEntry) => {
    const bot = botByKey.get(entry.key);
    if (bot) {
      if (!bulk.selectionMode) openBot(bot);
      return;
    }
    if (bulk.selectionMode) {
      const thread = shellByKey.get(entry.key);
      if (thread) bulk.toggleSelection(thread);
      return;
    }
    openWaiting(botRef(entry.item.ref));
  });
  const runAction = useStableCallback(rowActions.run);
  const selectThread = useStableCallback(bulk.startSelection);
  const ground = MatterColors.background;
  const margin = useLayoutMargin();
  const noticeBottom = 32;
  const onScreen = useRowsOnScreen<HomeEntry>();

  const chatRow = (entry: ChatEntry, below: HomeEntry | undefined) => {
    const shell = shellByKey.get(entry.key);
    const bot = botByKey.get(entry.key);
    return bot ? (
      <ChatRow
        separator={hasRowBelow(below)}
        entry={entry}
        margins={margins}
        ground={ground}
        project={undefined}
        selected={false}
        onOpen={openEntry}
        bot={{
          id: bot.entry.bot.id,
          avatar: bot.entry.bot.avatar,
          activity: bot.quietSince === null ? bot.activity : "idle",
          ...botRowLine(bot, restingText(bot.entry)),
        }}
      />
    ) : (
      <ChatRow
        separator={hasRowBelow(below)}
        entry={entry}
        margins={margins}
        ground={ground}
        project={entry.item.projectKey ? projectByKey.get(entry.item.projectKey) : undefined}
        selecting={bulk.selectionMode}
        selected={
          bulk.selectionMode && !!shell && bulk.selectedThreadKeys.has(threadSelectionKey(shell))
        }
        onOpen={openEntry}
        shell={shell}
        actionsFor={rowActions.actionsFor}
        onAction={runAction}
        onSelectThread={selectThread}
      />
    );
  };

  return (
    <PageRows onScreen={onScreen}>
      <View style={styles.fill}>
        <AnimatedLegendList
          onViewableItemsChanged={onScreen.update}
          itemLayoutAnimation={fold.layout}
          renderScrollComponent={NativeScrollView}
          data={entries}
          estimatedItemSize={ROW_ESTIMATE}
          // Sizes are averaged by type, so a row not measured yet takes a chat's height at once.
          getItemType={(entry) => entry.type}
          alwaysRender={{ keys: belowFold }}
          // Rows re-render only for extraData: a fold or turn that moves the margins must reach them too.
          extraData={`${bulk.selectionMode}:${JSON.stringify([...bulk.selectedThreadKeys])}:${archived.loading}:${archived.failed}:${fold.open}:${margins.left}:${margins.right}:${botsKey}`}
          recycleItems={false}
          keyExtractor={(entry) => entry.key}
          contentInsetAdjustmentBehavior="automatic"
          contentContainerStyle={reach.content}
          onScrollBeginDrag={closeOpenChatRow}
          style={[styles.fill, reach.frame]}
          ListHeaderComponent={
            <View>
              {primary ? (
                <HomeHero
                  bot={primary}
                  line={botRowLine(primary, restingText(primary.entry))}
                  unread={primaryUnread}
                  onOpen={() => openBot(primary)}
                />
              ) : (
                <AgentHero onOpen={() => chrome && openNewChat(chrome)} />
              )}
              {machineTrouble?.kind === "not-connected" ? (
                <HeroNotConnected
                  ground={ground}
                  text={machineTrouble.text}
                  onOpen={openMachines}
                />
              ) : null}
            </View>
          }
          ListEmptyComponent={
            timeline.empty && (connectionState === "connecting" || syncing) ? (
              <ChatRowsLoading margins={margins} />
            ) : timeline.empty && unsynced.length > 0 ? (
              <View style={styles.empty}>
                <ChatsNotLoaded failed={unsynced} />
              </View>
            ) : timeline.empty && crew.length === 0 ? (
              <View style={styles.empty}>
                <MEmptyState
                  symbol="bubble.left.and.bubble.right"
                  title={gt`No Chats Yet`}
                  description={gt`Chats you start on your machines show up here.`}
                />
              </View>
            ) : undefined
          }
          renderItem={({ item: entry, index }: { item: HomeEntry; index: number }) => {
            // The home list has no section headers.
            if (entry.type === "section") return null;
            if (entry.type === "needs-more") {
              return (
                <HomeNeedsMoreRow
                  count={entry.folded.size}
                  open={fold.open}
                  margins={margins}
                  leaving={
                    fold.leaves
                      ? folded.map((row, place) => (
                          <Fragment key={row.key}>
                            {chatRow(row, entries[moreAt + place + 2])}
                          </Fragment>
                        ))
                      : null
                  }
                  onToggle={fold.toggle}
                />
              );
            }
            if (entry.type === "more") {
              return (
                <ShowMoreRow
                  hidden={entry.hidden}
                  loading={archived.loading}
                  failed={archived.failed}
                  margins={margins}
                  onPress={archived.showMore}
                />
              );
            }
            const row = chatRow(entry, entries[index + 1]);
            const place = folded.findIndex((row) => row.key === entry.key);
            return place === -1 ? (
              row
            ) : (
              <HomeFoldedRow arrives={fold.arrives} place={place} of={folded.length}>
                {row}
              </HomeFoldedRow>
            );
          }}
        />
        {bulk.selectionMode ? <View style={styles.selection}>{bulk.selectionBar}</View> : null}
        {rowActions.customSnooze ? (
          <CustomSnoozeSheet
            onClose={rowActions.closeCustomSnooze}
            onSnooze={(until) => {
              const thread = rowActions.customSnooze;
              rowActions.closeCustomSnooze();
              if (thread) rowActions.snooze(thread, until);
            }}
          />
        ) : null}
        <ChatsUndoNotice bottom={noticeBottom} margin={margin} />
      </View>
    </PageRows>
  );
}

/**
 * The primary bot over the list: its face, its name, and under it what its row would say, in the
 * same words and inks. The line is always there, so the list below never moves for it.
 */
function HomeHero(props: {
  readonly bot: BotModeBot;
  readonly line: { readonly text: string; readonly state: RowState | null };
  readonly unread: boolean;
  readonly onOpen: () => void;
}) {
  const gt = useGT();
  const stacked = useAccessibilityTextSize();
  const { bot, line, unread } = props;
  return (
    <View style={styles.hero}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={[
          bot.name,
          gt`Primary bot`,
          line.state?.word,
          unread ? gt`Unread` : null,
          line.text,
        ]
          .filter(Boolean)
          .join(", ")}
        accessibilityHint={gt`Opens the chat`}
        disabled={bot.chat === null}
        onPress={props.onOpen}
        style={({ pressed }) => [styles.heroButton, { opacity: pressed ? 0.6 : 1 }]}
      >
        <View>
          <MatterBotAvatar
            avatar={bot.entry.bot.avatar}
            identity={bot.entry.bot.id}
            size={HERO_FACE}
            activity={bot.activity}
            motion="static"
          />
          <View style={styles.star}>
            <MSymbol name="star.fill" size={13} weight="semibold" color="white" />
          </View>
        </View>
        <View style={styles.heroWords}>
          <MText variant="rowTitle" weight={unread ? "600" : "500"} numberOfLines={1}>
            {bot.name}
          </MText>
          <MText
            variant="rowDetail"
            weight={line.state ? "500" : undefined}
            color={line.state ? rowStateInk(line.state) : undefined}
            align="center"
            numberOfLines={stacked ? 3 : 1}
          >
            {line.state ? bot.detail : line.text}
          </MText>
        </View>
      </Pressable>
    </View>
  );
}

/**
 * "Not connected" on the hero's second line, over the words that rest there, so it comes and goes
 * without moving a row. It leads to Machines.
 */
function HeroNotConnected(props: {
  readonly ground: ColorValue;
  readonly text: string;
  readonly onOpen: () => void;
}) {
  const gt = useGT();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityHint={gt`Showing saved chats. Check your machines.`}
      hitSlop={{ top: 6, bottom: 16, left: 16, right: 16 }}
      onPress={props.onOpen}
      style={({ pressed }) => [
        styles.notConnected,
        { backgroundColor: props.ground, opacity: pressed ? 0.6 : 1 },
      ]}
    >
      <MText variant="rowDetail" weight="500" color="secondaryInk" align="center" numberOfLines={1}>
        {props.text}
      </MText>
      <MSymbol name="chevron.forward" size={11} weight="semibold" color="secondaryLabel" />
    </Pressable>
  );
}

/** With no primary bot, the Agent heads the page in its place; a tap starts a new chat. */
function AgentHero(props: { readonly onOpen: () => void }) {
  const gt = useGT();
  const dark = useColorScheme() === "dark";
  const name = gt({ context: "the app's own agent, shown where a bot's name would be" })`Matter`;
  return (
    <View style={styles.hero}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={name}
        accessibilityHint={gt`Starts a new chat`}
        onPress={props.onOpen}
        style={({ pressed }) => [styles.heroButton, { opacity: pressed ? 0.6 : 1 }]}
      >
        <View style={[styles.agentFace, { backgroundColor: dark ? "#ffffff" : "#000000" }]}>
          <Svg
            width={AGENT_MARK * MATTER_MARK_ASPECT}
            height={AGENT_MARK}
            viewBox={MATTER_MARK_VIEW_BOX}
          >
            <Path fill={dark ? "#000000" : "#ffffff"} fillRule="evenodd" d={MATTER_MARK_PATH} />
          </Svg>
        </View>
        <View style={styles.heroWords}>
          <MText variant="rowTitle" weight="500" numberOfLines={1}>
            {name}
          </MText>
          <MText variant="rowDetail" numberOfLines={1}>
            {gt`New Chat`}
          </MText>
        </View>
      </Pressable>
    </View>
  );
}

/** Messages parts two rows with a hairline, and draws none under the last. */
function hasRowBelow(next: HomeEntry | undefined): boolean {
  return next?.type === "chat" || next?.type === "needs-more";
}

function rowKey(bot: BotModeBot): string {
  return `bot:${bot.key}`;
}

function botRef(chat: ChatParams | { readonly environmentId: string; readonly threadId: string }) {
  return {
    environmentId: EnvironmentId.make(chat.environmentId),
    threadId: ThreadId.make(chat.threadId),
  };
}

const STAR = 26;
const AGENT_MARK = 40;

const styles = StyleSheet.create({
  fill: { flex: 1 },
  empty: { paddingTop: 120 },
  selection: { paddingHorizontal: 12 },
  hero: { alignItems: "center", paddingTop: 8, paddingBottom: HERO_FOOT },
  // As wide as the hero's words, so none show beside it.
  notConnected: {
    position: "absolute",
    bottom: HERO_FOOT,
    alignSelf: "center",
    minWidth: 300,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 4,
  },
  heroWords: { alignItems: "center", gap: 1, maxWidth: 300 },
  heroButton: { alignItems: "center", gap: 8, paddingHorizontal: 16 },
  agentFace: {
    width: HERO_FACE,
    height: HERO_FACE,
    borderRadius: HERO_FACE / 2,
    alignItems: "center",
    justifyContent: "center",
  },
  star: {
    position: "absolute",
    right: -2,
    bottom: -2,
    width: STAR,
    height: STAR,
    borderRadius: STAR / 2,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: MatterTile.amber,
    borderWidth: 2,
    borderColor: MatterColors.background,
  },
});
