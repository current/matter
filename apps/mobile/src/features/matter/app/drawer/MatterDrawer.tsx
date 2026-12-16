import type { MenuAction } from "@react-native-menu/menu";
import { EnvironmentId, ThreadId, type ScopedThreadRef } from "@t3tools/contracts";
import { LegendList } from "@legendapp/list/react-native";
import { part, plural, useGT } from "gt-react-native";
import {
  use,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ComponentRef,
  type ReactElement,
  type Ref,
} from "react";
import {
  AccessibilityInfo,
  ActivityIndicator,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  useColorScheme,
  View,
} from "react-native";
import Animated, {
  runOnJS,
  useAnimatedReaction,
  useAnimatedStyle,
  Easing,
  ReduceMotion,
  useSharedValue,
  withTiming,
  type WithTimingConfig,
} from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { isDuoDevice } from "../../../../lib/device-type";
import { useDeviceType, useNativeLayoutMetrics } from "../../../../native/native-layout-metrics";
import { NativeScrollView } from "../../../../native/NativeScrollViewMarker";
import { startOpeningEnvironmentThread } from "../../../../state/threads";
import { PullRequestGlyph } from "../../../pull-requests/pullRequestGlyphs";
import { useWorkspaceConnectionState } from "../../../../state/workspace";
import { CustomSnoozeSheet } from "../../../threads/CustomSnoozeSheet";
import { jumpToMatterAttention, useMatterNeedsYouCount } from "../../attention/useNextAttention";
import { setMatterTimelineFold, useMatterTimelineFolds } from "../../timeline/matterTimelineFolds";
import { useChatRowActions } from "../chats/chatRowActions";
import { chatsFilterName, ChatsUndoNotice, useChatsFilterMenu } from "../chats/ChatsListParts";
import { threadSelectionKey } from "@t3tools/client-runtime/state/thread-selection";
import { ChatSwipe, closeOpenChatRow } from "../chats/ChatRow";
import { OfflineNotice, useChatSelection } from "../chats/ChatsScreen";
import { inChatsScope } from "../chats/chatsTimeline";
import { useChatsFilter, useChatsTimeline } from "../chats/useChatsTimeline";
import { chatKey } from "../navigation/chatPlacement";
import { useOpenChat, useOpenSearch } from "../navigation/useOpenChat";
import {
  SidebarOverlayContext,
  useShellChrome,
  type MatterSection,
} from "../navigation/shellChrome";
import { useShellPalette } from "../navigation/shellPalette";
import { TABLETOP_EDGE_FADE, useTabletopBarBottom } from "../navigation/TabletopDeck";
import { SIDEBAR_RAIL_WIDTH } from "../navigation/shellLayout";
import { useTabletopDeck } from "../navigation/useShellLayout";
import { GlassControl } from "../ui/GlassMaterial";
import { GlassOpaqueContext } from "../ui/GlassSurface";
import { withSteadyClock } from "../ui/steadyClock";
import { selectionHaptic } from "../ui/haptics";
import { AccessibleMenuView } from "../ui/AccessibleMenuView";
import { MSymbol } from "../ui/MSymbol";
import { MEmptyState } from "../ui/MEmptyState";
import { MText } from "../ui/MText";
import { SidebarCallButton } from "../phone/SidebarCallButton";
import { NeedsYouMenu } from "../ui/NeedsYouMenu";
import { MatterColors, useMatterGlyphScale, useMatterTint } from "../ui/tokens";
import { useScreenReaderEnabled } from "../ui/useScreenReaderEnabled";
import { usePublishChatOrder } from "../keyboard/chatOrderStore";
import {
  buildDrawerChats,
  BY_PROJECT_FOLD,
  type DrawerChatsEntry,
  type DrawerSectionKind,
} from "./drawerChats";
import {
  chatPillMargin,
  DrawerChatRow,
  ProjectMoreRow,
  SidebarNavRow,
  SidebarSectionHeader,
  type DrawerChat,
} from "./DrawerRows";
import { LatestReplyCapture, useLatestReplies } from "./latestReplies";
import { CrewFooter, SidebarCrew } from "./SidebarCrew";
import { SidebarDestinations } from "./SidebarDestinations";
import { SidebarHeader, SidebarIconButton } from "./SidebarHeader";
import { SidebarRail, type SidebarNav } from "./SidebarRail";

/** A pinned column this narrow keeps a 16pt content edge, as UIKit's margins do; else 20. */
const NARROW_COLUMN = 320;
/** The New chat capsule, floating over the list's end where no vertical bar holds New chat. */
const CAPSULE_HEIGHT = 44;
/** The destinations the Duo's vertical bar holds as its tab bar, beside Home. */
const BAR_TABS: ReadonlySet<string> = new Set(["TasksTab", "PullRequestsTab", "SettingsTab"]);
/** Default per-project visible cap on dense project lists (active, needs-you & selected always stay visible). */
const PROJECT_CHAT_LIMIT = 4;
const NO_ENTRIES: ReadonlyArray<DrawerChatsEntry> = [];

/**
 * The sidebar, after Apple's own (Files, Mail, Notes): a compact header like the page's bar, the
 * destinations as one row of glyphs, then the chats by activity (or by project) to the bottom edge. A drawer
 * on a phone, a column beside the page on the Duo and iPad (folded on the Duo to its icon rail),
 * or sliding over the page where the page must stay put.
 */
export function MatterDrawer() {
  const gt = useGT();
  const chrome = useShellChrome();
  const overlay = use(SidebarOverlayContext);
  const openChat = useOpenChat();
  const insets = useSafeAreaInsets();
  const railFoot = useRailFoot(insets.bottom);
  const deck = useTabletopDeck();
  const deckBar = useTabletopBarBottom();
  const palette = useShellPalette();
  const dark = useColorScheme() === "dark";
  const tint = useMatterTint();
  const glyphScale = useMatterGlyphScale();
  const title = useRef<ComponentRef<typeof Text>>(null);
  const mode = overlay ? "overlay" : chrome.sidebarMode;
  // A foldable pinned sidebar keeps its column and rail mounted, never showing both: unfolding, the
  // column rides the page's edge in over the rail; folding, the reverse. Under Reduce Motion the
  // page's edge moves at once, and the column cross-fades in place.
  const fold =
    chrome.menu?.kind === "sidebar" && (mode === "rail" || mode === "column") ? chrome.menu : null;
  const foldable = fold !== null;
  const foldReduced = fold?.reducedMotion ?? false;
  const flat = useSharedValue(0);
  const foldOffset = fold?.offset ?? flat;
  const foldWidth = fold?.width ?? 1;
  const showColumn = mode !== "rail" || foldable;
  const showRail = mode === "rail" || foldable;
  const folding = mode === "rail";
  // The column covers the rail, which never fades, so its glass stays whole. Folding, the column's
  // rows fade out while its ground still covers the rail, then the bare ground fades over the
  // rail's glyphs as the spring settles, so the two never show at once; unfolding, the reverse.
  // Under Reduce Motion the page's edge moves at once and the column cross-fades over the rail.
  const reducedShown = useSharedValue(folding ? 0 : 1);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the cross-fade runs on the UI thread, started in the commit whose layout moves the page's edge, not after the page's relayout
  useLayoutEffect(() => {
    const to = folding ? 0 : 1;
    reducedShown.set(foldReduced ? withSteadyClock(withTiming(to, SIDEBAR_CROSSFADE)) : to);
  }, [reducedShown, folding, foldReduced]);
  const columnFade = useAnimatedStyle(() => {
    if (!foldable) return { opacity: 1, transform: [{ translateX: 0 }] };
    if (foldReduced) return { opacity: reducedShown.get(), transform: [{ translateX: 0 }] };
    const at = foldOffset.get();
    return {
      opacity: Math.min(1, at / FOLD_FADE),
      transform: [{ translateX: at - foldWidth }],
    };
  });
  const rowsFade = useAnimatedStyle(() => {
    if (!foldable || foldReduced) return { opacity: 1 };
    return { opacity: Math.min(1, Math.max(0, (foldOffset.get() - FOLD_FADE) / (2 * FOLD_FADE))) };
  });
  // Glass that appears under a fade never draws, and glass that leaves during one draws outside
  // it, so the column's glass comes once its rows are whole and goes only once it has folded.
  const parentWhole = use(GlassOpaqueContext);
  const [columnWhole, setColumnWhole] = useState(!foldable || !folding);
  useAnimatedReaction(
    () =>
      !foldable ||
      (foldReduced
        ? folding
          ? reducedShown.get() > 0
          : reducedShown.get() >= 1
        : folding
          ? foldOffset.get() > 0
          : foldOffset.get() >= 3 * FOLD_FADE),
    (now, before) => {
      if (now !== before) runOnJS(setColumnWhole)(now);
    },
  );
  // Touches follow whichever of the two shows, so the toggle still showing mid-fold turns it back.
  const [railTouched, setRailTouched] = useState(mode === "rail");
  useAnimatedReaction(
    () => (foldable ? foldOffset.get() < foldWidth / 2 : mode === "rail"),
    (now, before) => {
      if (now !== before) runOnJS(setRailTouched)(now);
    },
  );
  const slidesIn = mode === "drawer" || mode === "overlay";
  // Moves VoiceOver into the drawer as it opens, without a render: one of the whole drawer kept a
  // tap sent while it slid waiting until the slide had ended. Only while VoiceOver runs: the event
  // lands on the slide's first frame and costs one.
  const screenReader = useScreenReaderEnabled();
  const drawerOffset = slidesIn && screenReader ? (chrome.drawer?.offset ?? null) : null;
  const focusTitle = () => {
    if (title.current) AccessibilityInfo.sendAccessibilityEvent(title.current, "focus");
  };
  useAnimatedReaction(
    () => drawerOffset !== null && drawerOffset.get() > 0.5,
    (now, before) => {
      if (now && before === false) runOnJS(focusTitle)();
    },
    [drawerOffset],
  );

  const edge = mode !== "drawer" && chrome.sidebarWidth <= NARROW_COLUMN ? 16 : 20;
  // Half-open as a book the sidebar reaches across the crease, whose band stands in for its
  // trailing margin: a selected row's pill ends where the band starts.
  const crease = Math.max(0, insets.right - chatPillMargin(edge));
  const trailing = edge + crease;

  const filter = useChatsFilter();
  const chatsFilterMenu = useChatsFilterMenu(filter);
  const timeline = useChatsTimeline(filter.scope, { pageArchived: false });
  const { folds } = useMatterTimelineFolds();
  const crew =
    Platform.OS === "ios" && chrome.sections.includes("BotsTab") && !chrome.botMode && !chrome.zen;
  const grouping = (folds[BY_PROJECT_FOLD] ?? crew) ? "project" : "activity";
  // The crew starts with projects until the user picks a grouping.
  const filterMenu = {
    actions: [
      {
        id: "group",
        title: gt`Group By`,
        displayInline: true,
        subactions: [
          {
            id: "group:activity",
            title: gt({ context: "group sidebar chats by" })`Activity`,
            state: grouping === "activity" ? "on" : "off",
          },
          {
            id: "group:project",
            title: gt({ context: "group sidebar chats by" })`Project`,
            state: grouping === "project" ? "on" : "off",
          },
        ],
      },
      ...chatsFilterMenu.actions,
    ] satisfies ReadonlyArray<MenuAction>,
    onPick: (id: string) => {
      if (!id.startsWith("group:")) return chatsFilterMenu.onPick(id);
      selectionHaptic();
      setMatterTimelineFold(BY_PROJECT_FOLD, id === "group:project");
    },
  };
  const { items, nowMs, shellByKey, projectByKey } = timeline;
  const scoped = useMemo(
    () => items.filter((item) => inChatsScope(item, filter.scope)),
    [items, filter.scope],
  );
  // The open chat is the selected row only while it is the page, not under another section.
  const selectedKey = chrome.section === "HomeTab" ? chatKey(chrome.chat) : null;
  const activeChatsCount = useMemo(
    () =>
      scoped.filter(
        (item) =>
          item.parentKey === null && !item.settled && !item.snoozed && item.attention === "running",
      ).length,
    [scoped],
  );
  const replies = useLatestReplies();
  // The column honours each fold; folded to its rail, the keyboard walks every chat.
  const entries = useMemo(
    () =>
      showColumn
        ? buildDrawerChats({
            items: scoped,
            nowMs,
            folds,
            grouping,
            projectFolders: crew,
            projectChatLimit: crew && !filter.active ? PROJECT_CHAT_LIMIT : undefined,
            selectedKey,
            shells: shellByKey,
            replies,
          })
        : NO_ENTRIES,
    [
      crew,
      filter.active,
      showColumn,
      scoped,
      nowMs,
      folds,
      grouping,
      selectedKey,
      shellByKey,
      replies,
    ],
  );
  const unfolded = useMemo(
    () =>
      showRail
        ? buildDrawerChats({
            items: scoped,
            nowMs,
            folds: {},
            projectFolders: crew,
            grouping,
            shells: shellByKey,
            replies,
          })
        : NO_ENTRIES,
    [crew, showRail, scoped, nowMs, grouping, shellByKey, replies],
  );
  // Folded to the Duo's rail no list shows, so the keyboard walks them all; over a phone's page
  // this is the only list.
  usePublishChatOrder(overlay && chrome.sidebar ? null : mode === "rail" ? unfolded : entries);
  // Nothing at all to list: the list gives way to the system's empty state.
  const noChats = entries.length === 0;
  // The first header past Pinned carries the filter's chip.
  const firstGroup = entries.find(
    (entry) => entry.type === "project" || (entry.type === "section" && entry.kind !== "pinned"),
  );
  const sectionTitle: Record<DrawerSectionKind, string> = {
    needs: gt`Needs You`,
    pinned: gt`Pinned`,
    active: gt({ context: "sidebar section: chats whose agents are working" })`Active`,
    today: gt({ context: "sidebar section" })`Today`,
    yesterday: gt({ context: "sidebar section" })`Yesterday`,
    week: gt({ context: "sidebar section" })`Previous 7 Days`,
    earlier: gt({ context: "sidebar section: chats older than a week" })`Earlier`,
    recents: gt`Recents`,
  };
  const rowActions = useChatRowActions();
  const bulk = useChatSelection(
    entries.flatMap((entry) => (entry.type === "chat" ? (shellByKey.get(entry.key) ?? []) : [])),
    nowMs,
    rowActions,
    mode !== "rail",
  );
  const cancelSelection = bulk.cancelSelection;
  const selectionOffset = slidesIn && bulk.selectionMode ? chrome.drawer?.offset : undefined;
  useAnimatedReaction(
    () => selectionOffset != null && selectionOffset.get() <= 0,
    (closed, before) => {
      if (closed && !before) runOnJS(cancelSelection)();
    },
  );
  const { connectionState } = useWorkspaceConnectionState();
  const offline = connectionState !== "connected" && connectionState !== "connecting";
  // The open chat's latest reply becomes its row's preview; never while a run streams into it.
  const selectedItem = items.find((item) => item.key === selectedKey);
  const replyCapture =
    selectedItem !== undefined && selectedItem.attention !== "running" ? (
      <LatestReplyCapture key={selectedItem.key} threadRef={selectedItem.ref} />
    ) : null;

  // The chats waiting on the user, in the attention queue's order: each tap opens the next.
  const needsYou = useMatterNeedsYouCount();
  const openWaiting = (ref: ScopedThreadRef) => {
    startOpeningEnvironmentThread(ref.environmentId, ref.threadId);
    openChat({ environmentId: ref.environmentId, threadId: ref.threadId });
  };
  const openNextNeedsYou = () => {
    const open = chrome.chat;
    const { next } = jumpToMatterAttention(
      open === null
        ? null
        : {
            environmentId: EnvironmentId.make(open.environmentId),
            threadId: ThreadId.make(open.threadId),
          },
    );
    if (next === null) return chrome.drawer?.close();
    openWaiting(next);
  };
  const open = (entry: DrawerChat) => {
    if (bulk.selectionMode) {
      const thread = shellByKey.get(entry.key);
      if (thread) bulk.toggleSelection(thread);
      return;
    }
    const chat = { environmentId: entry.item.ref.environmentId, threadId: entry.item.ref.threadId };
    startOpeningEnvironmentThread(chat.environmentId as EnvironmentId, chat.threadId as ThreadId);
    openChat(chat);
  };

  const section = (name: MatterSection, label: string, icon: SidebarNav["icon"]): SidebarNav => ({
    key: name,
    icon,
    title: label,
    // Beside the Duo's tab bar its tab marks the page, the holder's for a section it holds, so
    // one selection shows at a time.
    selected: chrome.section === name && !chrome.barTabs,
    onPress: () => chrome.openSection(name),
  });
  const navs: ReadonlyArray<SidebarNav> = [
    ...(needsYou > 0
      ? [
          {
            key: "needs-you",
            icon: "exclamationmark.bubble" as const,
            title: gt`Needs You`,
            selected: false,
            badge: needsYou,
            onPress: openNextNeedsYou,
          },
        ]
      : []),
    section("TasksTab", gt`Tasks`, "list.bullet.clipboard"),
    ...(chrome.sections.includes("BotsTab") ? [section("BotsTab", gt`Bots`, "person.2")] : []),
    ...(chrome.sections.includes("AsideTab") ? [section("AsideTab", gt`Aside`, "globe")] : []),
    section("PullRequestsTab", gt`Pull Requests`, PullRequestGlyph.pullRequest),
    ...(chrome.sections.includes("CanvasTab")
      ? [section("CanvasTab", gt`Canvas`, "square.on.square.dashed")]
      : []),
    section("UsageTab", gt`Usage`, "gauge.with.dots.needle.33percent"),
    ...(chrome.sections.includes("ArchivedTab")
      ? [
          section(
            "ArchivedTab",
            gt({ context: "page title, settled chats" })`Settled`,
            "archivebox",
          ),
        ]
      : []),
    section("SettingsTab", gt`Settings`, "gearshape"),
  ];
  const wrapNeedsYou = (nav: SidebarNav, button: ReactElement) => (
    <NeedsYouMenu title={nav.title} count={nav.badge ?? 0} onOpen={openWaiting}>
      {button}
    </NeedsYouMenu>
  );
  // Beside the Duo's tab bar the sidebar lists only what the bar doesn't hold, as rows.
  const rows = chrome.barTabs ? navs.filter((nav) => !BAR_TABS.has(nav.key)) : null;
  // By activity the list leads with its own Needs You section, so the column drops the
  // destination; the folded rail, which lists no chats, keeps it.
  const columnNavs = (rows ?? navs).filter(
    (nav) => grouping === "project" || nav.key !== "needs-you",
  );
  const newChat = () => chrome.openSection("HomeTab");
  const search = useOpenSearch();
  // The Duo's vertical bar beside the page holds New chat in every pose that has one, and Search
  // too unless its tab bar takes the room; elsewhere the sidebar does.
  const barHoldsSearch = chrome.verticalBar && !chrome.barTabs;
  const barHoldsNewChat = chrome.verticalBar;
  const searching = chrome.section === "SearchTab";
  // A pinned sidebar carries its own toggle at its top, as Files' and Reminders' do; a drawer's is
  // the page's menu disc, or a bar item on the Duo's vertical bar.
  const toggle =
    mode === "column" && chrome.menu !== null
      ? { label: gt`Hide Sidebar`, onPress: chrome.toggleSidebar }
      : mode === "rail" && chrome.menu !== null
        ? { label: gt`Show Sidebar`, onPress: chrome.toggleSidebar }
        : mode === "overlay" && !chrome.verticalBar
          ? { label: gt`Hide Sidebar`, onPress: chrome.toggleSidebar }
          : null;

  const snoozeSheet = rowActions.customSnooze ? (
    <CustomSnoozeSheet
      onClose={rowActions.closeCustomSnooze}
      onSnooze={(until) => {
        const thread = rowActions.customSnooze;
        rowActions.closeCustomSnooze();
        if (thread) rowActions.snooze(thread, until);
      }}
    />
  ) : null;
  const rail = showRail ? (
    <Animated.View
      key="rail"
      pointerEvents={railTouched ? "auto" : "none"}
      // The column covers the rail without fading it, so VoiceOver must be told it is gone.
      accessibilityElementsHidden={mode !== "rail"}
      importantForAccessibility={mode === "rail" ? "auto" : "no-hide-descendants"}
      style={[StyleSheet.absoluteFill, { backgroundColor: MatterColors.sidebar }]}
    >
      <SidebarRail
        barTop={chrome.barTop}
        bottom={railFoot}
        toggle={toggle}
        navs={rows ?? navs}
        onSearch={barHoldsSearch ? null : search}
        searching={searching}
        onNewChat={barHoldsNewChat ? null : newChat}
        wrap={wrapNeedsYou}
      />
    </Animated.View>
  ) : null;
  if (!showColumn) {
    return (
      <>
        {replyCapture}
        {rail}
        {snoozeSheet}
      </>
    );
  }

  const filterButton = (
    <AccessibleMenuView
      accessible
      accessibilityRole="button"
      accessibilityLabel={gt`Filter chats`}
      actions={filterMenu.actions}
      themeVariant={dark ? "dark" : "light"}
      onPressAction={({ nativeEvent }) => filterMenu.onPick(nativeEvent.event)}
    >
      {/* The menu's own button takes the tap; the button only draws it. Not decreasing lines:
          beside the menu disc's lines they read as a second menu. */}
      <SidebarIconButton
        icon="slider.horizontal.3"
        label={gt`Filter chats`}
        tint={filter.active ? tint : undefined}
        onPress={() => undefined}
      />
    </AccessibleMenuView>
  );
  const filterTrailing = filter.active ? (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={gt`Show All Chats`}
      accessibilityHint={chatsFilterName(filter)}
      onPress={() => {
        selectionHaptic();
        filter.clear();
      }}
      hitSlop={{ top: 12, bottom: 12, left: 8, right: 12 }}
      style={({ pressed }) => [styles.filterChip, { opacity: pressed ? 0.6 : 1 }]}
    >
      <MText
        variant="footnote"
        weight="600"
        numberOfLines={1}
        style={[styles.shrink, { color: tint }]}
      >
        {chatsFilterName(filter)}
      </MText>
      <MSymbol name="xmark.circle.fill" size={13 * glyphScale} tintColor={tint} />
    </Pressable>
  ) : null;
  const crewNavs = columnNavs.filter(
    (nav) => !["BotsTab", "UsageTab", "ArchivedTab"].includes(nav.key),
  );
  const footer: SidebarNav[] = [
    {
      key: "group",
      title: grouping === "project" ? gt`Recents` : gt`Projects`,
      icon: grouping === "project" ? "bubble.left.and.bubble.right" : "folder",
      selected: false,
      onPress: () => setMatterTimelineFold(BY_PROJECT_FOLD, grouping !== "project"),
    },
    ...navs.filter((nav) => nav.key === "UsageTab" || nav.key === "ArchivedTab"),
  ];
  const capsule = !crew && !barHoldsNewChat;
  // The list runs to the bottom edge, keeping only the inset the system reports there, and room
  // for the New chat capsule where it floats. In the Duo's tabletop pose it ends at the crease,
  // and New chat joins the page's bar under it.
  const listBottom = crew ? 16 : deck > 0 ? 8 : insets.bottom + (capsule ? CAPSULE_HEIGHT + 16 : 8);
  const floor = Math.max(12, insets.bottom);
  const crewFoot = deck > 0 ? deck + 8 : railFoot;

  return (
    <>
      {replyCapture}
      {rail}
      <Animated.View
        key="column"
        pointerEvents={railTouched ? "none" : "auto"}
        accessibilityElementsHidden={mode === "rail"}
        importantForAccessibility={mode === "rail" ? "no-hide-descendants" : "auto"}
        style={[
          styles.fill,
          { backgroundColor: MatterColors.sidebar },
          // Unfolded width throughout, under the page past the rail: rows laid out at the rail's
          // width would wrap mid-word as they fade, then rewrap as the sidebar comes back.
          foldable ? { width: foldWidth + SIDEBAR_RAIL_WIDTH } : null,
          columnFade,
        ]}
      >
        <GlassOpaqueContext value={parentWhole && columnWhole}>
          {/* Paints nothing itself, so only `collapsable` keeps the view its fade lands on. */}
          <Animated.View collapsable={false} style={[styles.fill, rowsFade]}>
            <SidebarHeader top={chrome.barTop} edge={edge} trailing={trailing} titleRef={title}>
              <SidebarCallButton />
              {barHoldsSearch ? null : (
                <SidebarIconButton
                  icon="magnifyingglass"
                  label={gt`Search`}
                  tint={searching ? tint : undefined}
                  onPress={search}
                />
              )}
              {filterButton}
              {crew && crewNavs.some((nav) => !nav.badge) ? (
                <AccessibleMenuView
                  accessible
                  accessibilityRole="button"
                  accessibilityLabel={gt`More`}
                  actions={crewNavs
                    .filter((nav) => !nav.badge)
                    .map((nav) => ({ id: nav.key, title: nav.title, image: nav.icon }))}
                  onPressAction={({ nativeEvent }) =>
                    crewNavs.find((nav) => nav.key === nativeEvent.event)?.onPress()
                  }
                >
                  <SidebarIconButton icon="ellipsis" label={gt`More`} onPress={() => undefined} />
                </AccessibleMenuView>
              ) : null}

              {toggle ? (
                <SidebarIconButton
                  icon="sidebar.left"
                  label={toggle.label}
                  onPress={toggle.onPress}
                />
              ) : null}
            </SidebarHeader>
            {!crew && rows === null ? (
              <SidebarDestinations
                items={columnNavs}
                edge={edge}
                trailing={trailing}
                wrap={wrapNeedsYou}
              />
            ) : null}
            {crew ? (
              // Rows scrolling up under the header fade out instead of being cut at its foot.
              <View style={styles.fadeAnchor}>
                <View
                  pointerEvents="none"
                  style={[
                    styles.softEdge,
                    { top: 0, right: crease, experimental_backgroundImage: palette.sidebarFadeTop },
                  ]}
                />
              </View>
            ) : null}
            <LegendList
              renderScrollComponent={NativeScrollView}
              data={noChats ? [] : entries}
              estimatedItemSize={42}
              onScrollBeginDrag={closeOpenChatRow}
              extraData={`${bulk.selectionMode}:${JSON.stringify([...bulk.selectedThreadKeys])}:${selectedKey}:${edge}:${filter.active}:${crew}:${grouping}`}
              recycleItems={false}
              keyExtractor={(entry) => entry.key}
              contentContainerStyle={{ paddingBottom: listBottom }}
              style={[styles.fill, { marginRight: crease, marginBottom: crew ? 0 : deck }]}
              ListHeaderComponent={
                <>
                  {crew ? (
                    <SidebarCrew
                      edge={edge}
                      selectedKey={selectedKey}
                      onAll={() => chrome.openSection("BotsTab")}
                    />
                  ) : null}
                  {(crew
                    ? crewNavs.filter((nav) => nav.badge)
                    : rows === null
                      ? null
                      : columnNavs
                  )?.map((nav) => {
                    const row = (
                      <SidebarNavRow
                        key={nav.key}
                        icon={nav.icon}
                        title={nav.title}
                        selected={nav.selected}
                        badge={nav.badge}
                        edge={edge}
                        onPress={() => {
                          selectionHaptic();
                          nav.onPress();
                        }}
                      />
                    );
                    return nav.badge ? <View key={nav.key}>{wrapNeedsYou(nav, row)}</View> : row;
                  })}
                  {crew ? (
                    <>
                      <View style={[styles.crewDivider, { marginHorizontal: edge }]} />
                      <View
                        style={[
                          styles.crewSectionBar,
                          {
                            paddingLeft: edge,
                            paddingRight: Math.max(0, edge - 15),
                          },
                        ]}
                      >
                        <View style={styles.crewSectionTitleGroup}>
                          <Text
                            accessibilityRole="header"
                            numberOfLines={1}
                            style={styles.crewSectionTitle}
                          >
                            {grouping === "project" ? gt`Projects` : gt`Recents`}
                          </Text>
                          {activeChatsCount > 0 ? (
                            <View
                              accessible
                              accessibilityLabel={gt({
                                context: "number of agents working",
                              })`${plural(
                                { count: activeChatsCount },
                                {
                                  one: part`${{ count: activeChatsCount }} active`,
                                  other: part`${{ count: activeChatsCount }} active`,
                                },
                              )}`}
                              style={[
                                styles.activeSummaryChip,
                                {
                                  backgroundColor: dark
                                    ? "rgba(50, 215, 75, 0.16)"
                                    : "rgba(21, 122, 52, 0.11)",
                                },
                              ]}
                            >
                              <View style={styles.activeSummaryDot} />
                              <MText
                                variant="caption2"
                                weight="600"
                                tabular
                                numberOfLines={1}
                                style={{
                                  color: dark ? "#32D74B" : "#157A34",
                                  fontSize: 11,
                                  lineHeight: 14,
                                }}
                              >
                                {gt({
                                  context: "number of agents working",
                                })`${plural(
                                  { count: activeChatsCount },
                                  {
                                    one: part`${{ count: activeChatsCount }} active`,
                                    other: part`${{ count: activeChatsCount }} active`,
                                  },
                                )}`}
                              </MText>
                            </View>
                          ) : null}
                        </View>
                        {filterTrailing}
                        <SidebarIconButton
                          icon="plus"
                          label={gt`New Chat`}
                          tint={tint}
                          onPress={newChat}
                        />
                      </View>
                    </>
                  ) : null}
                  {offline && !noChats ? <OfflineNotice /> : null}
                </>
              }
              ListEmptyComponent={
                <DrawerEmptyState
                  state={
                    offline
                      ? "offline"
                      : connectionState === "connecting"
                        ? "loading"
                        : filter.active
                          ? "filtered"
                          : "empty"
                  }
                  filterName={chatsFilterName(filter)}
                  onShowAll={filter.clear}
                />
              }
              renderItem={({ item: entry }: { item: DrawerChatsEntry }) => {
                if (entry.type === "section") {
                  const open = entry.open;
                  return (
                    <SidebarSectionHeader
                      title={sectionTitle[entry.kind]}
                      edge={edge}
                      open={open ?? undefined}
                      count={entry.count}
                      activeCount={entry.activeCount}
                      unreadCount={entry.unreadCount}
                      tone={
                        entry.kind === "needs"
                          ? "needs"
                          : entry.kind === "active"
                            ? "active"
                            : undefined
                      }
                      first={entry.first}
                      onToggle={
                        open === null
                          ? undefined
                          : () => {
                              selectionHaptic();
                              setMatterTimelineFold(entry.key, !open);
                            }
                      }
                      trailing={!crew && entry.key === firstGroup?.key ? filterTrailing : null}
                    />
                  );
                }
                if (entry.type === "project") {
                  return (
                    <SidebarSectionHeader
                      project={crew}
                      projectData={
                        entry.projectKey ? projectByKey.get(entry.projectKey) : undefined
                      }
                      title={entry.name ?? gt`No Project`}
                      edge={edge}
                      open={entry.open}
                      count={entry.count}
                      activeCount={entry.activeCount}
                      needsCount={entry.needsCount}
                      unreadCount={entry.unreadCount}
                      workingSubagents={entry.workingSubagents}
                      selected={entry.hasSelected}
                      first={entry.first}
                      onToggle={() => {
                        selectionHaptic();
                        setMatterTimelineFold(entry.key, !entry.open);
                      }}
                      trailing={!crew && entry.key === firstGroup?.key ? filterTrailing : null}
                    />
                  );
                }
                if (entry.type === "project-more") {
                  return (
                    <ProjectMoreRow
                      edge={edge}
                      hidden={entry.hidden}
                      onPress={() => {
                        selectionHaptic();
                        setMatterTimelineFold(entry.expandKey, entry.hidden > 0);
                      }}
                    />
                  );
                }
                const shell = shellByKey.get(entry.key);
                const actionSet =
                  shell && !bulk.selectionMode
                    ? rowActions.actionsFor(shell, entry.item)
                    : undefined;
                const act = (id: string) => {
                  closeOpenChatRow();
                  if (!shell) return;
                  if (id === "select-thread") bulk.startSelection(shell);
                  else rowActions.run(shell, id);
                };
                const row = (
                  <DrawerChatRow
                    outline={crew && entry.grouped}
                    entry={entry}
                    selecting={bulk.selectionMode}
                    selected={
                      bulk.selectionMode
                        ? !!shell && bulk.selectedThreadKeys.has(threadSelectionKey(shell))
                        : entry.key === selectedKey
                    }
                    edge={edge}
                    project={
                      entry.item.projectKey ? projectByKey.get(entry.item.projectKey) : undefined
                    }
                    actionSet={actionSet}
                    act={act}
                    onOpen={open}
                  />
                );
                return actionSet ? (
                  <ChatSwipe ground={MatterColors.sidebar} actionSet={actionSet} act={act}>
                    {row}
                  </ChatSwipe>
                ) : (
                  row
                );
              }}
            />
            {crew ? (
              <View style={styles.fadeAnchor}>
                <View
                  pointerEvents="none"
                  style={[
                    styles.softEdge,
                    { bottom: 0, right: crease, experimental_backgroundImage: palette.sidebarFade },
                  ]}
                />
              </View>
            ) : null}
            {bulk.selectionMode ? (
              <View style={{ paddingHorizontal: 8, marginRight: crease, paddingBottom: crewFoot }}>
                {bulk.selectionBar}
              </View>
            ) : crew ? (
              <CrewFooter edge={edge} trailing={trailing} items={footer} bottom={crewFoot} />
            ) : deck > 0 ? (
              // Rows scrolling down to the crease fade out there instead of being cut.
              <View
                pointerEvents="none"
                style={[
                  styles.edgeFade,
                  {
                    bottom: deck,
                    right: insets.right,
                    experimental_backgroundImage: palette.sidebarFade,
                  },
                ]}
              />
            ) : capsule ? (
              // Rows scrolling under the floating capsule fade out behind it, as UIKit's soft
              // scroll edge does under a bottom bar.
              <View
                pointerEvents="none"
                style={[
                  styles.edgeFade,
                  {
                    bottom: 0,
                    right: insets.right,
                    height: floor + CAPSULE_HEIGHT + 12,
                    experimental_backgroundImage: palette.sidebarFade,
                  },
                ]}
              />
            ) : null}
            {capsule && !bulk.selectionMode ? (
              <NewChatCapsule bottom={deckBar ?? floor} trailing={trailing} onPress={newChat} />
            ) : null}
            <View pointerEvents="box-none" style={[StyleSheet.absoluteFill, { right: crease }]}>
              <ChatsUndoNotice
                bottom={
                  crew
                    ? crewFoot + 66
                    : deckBar !== null || !capsule
                      ? floor
                      : floor + CAPSULE_HEIGHT + 12
                }
                margin={edge}
              />
            </View>
          </Animated.View>
        </GlassOpaqueContext>
      </Animated.View>
      {snoozeSheet}
    </>
  );
}

/**
 * What the sidebar shows with no chats to list, as the system's ContentUnavailableView: still
 * loading, not connected, filtered to nothing (with the way back), or simply none yet.
 */
function DrawerEmptyState(props: {
  readonly state: "loading" | "offline" | "filtered" | "empty";
  readonly filterName: string;
  readonly onShowAll: () => void;
}) {
  const gt = useGT();
  const tint = useMatterTint();
  return (
    <View style={styles.empty}>
      {props.state === "loading" ? (
        <View style={styles.loading}>
          <ActivityIndicator color={MatterColors.secondaryLabel} />
          <MText variant="headline" color="secondaryLabel" align="center">
            {gt`Loading Chats`}
          </MText>
        </View>
      ) : props.state === "offline" ? (
        <MEmptyState
          symbol="wifi.exclamationmark"
          title={gt`Not Connected`}
          description={gt`Your chats show up once a machine connects.`}
        />
      ) : props.state === "filtered" ? (
        <MEmptyState
          symbol="line.3.horizontal.decrease.circle"
          title={gt`No Chats`}
          description={gt`Nothing in ${{ name: props.filterName }}.`}
        >
          <Pressable
            accessibilityRole="button"
            onPress={() => {
              selectionHaptic();
              props.onShowAll();
            }}
            hitSlop={8}
            style={({ pressed }) => ({ opacity: pressed ? 0.6 : 1, paddingVertical: 6 })}
          >
            <MText variant="subheadline" weight="600" style={{ color: tint }}>
              {gt`Show All Chats`}
            </MText>
          </Pressable>
        </MEmptyState>
      ) : (
        <MEmptyState
          symbol="bubble.left.and.bubble.right"
          title={gt`No Chats`}
          description={gt`Chats you start show up here.`}
        />
      )}
    </View>
  );
}

/**
 * New chat where no vertical bar holds it: a glass capsule floating over the list's end, in thumb
 * reach, as Claude's drawer keeps it.
 */
function NewChatCapsule(props: {
  readonly bottom: number;
  readonly trailing: number;
  readonly onPress: () => void;
}) {
  const gt = useGT();
  const glyph = 17 * Math.min(1.4, useMatterGlyphScale());
  return (
    <View
      pointerEvents="box-none"
      style={[styles.capsuleSlot, { bottom: props.bottom, right: props.trailing }]}
    >
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={gt`New chat`}
        onPress={props.onPress}
        style={({ pressed }) => ({ opacity: pressed ? 0.75 : 1 })}
      >
        <GlassControl radius={CAPSULE_HEIGHT / 2} style={styles.capsule}>
          <MSymbol name="square.and.pencil" size={glyph} weight="medium" color="label" />
          <MText variant="subheadline" weight="600" numberOfLines={1}>
            {gt`New Chat`}
          </MText>
        </GlassControl>
      </Pressable>
    </View>
  );
}

/** Sleeve's search capsule over the Chats tab's list; it opens Search. */
export function ChatsSearchCapsule({ ref }: { readonly ref?: Ref<ComponentRef<typeof View>> }) {
  const gt = useGT();
  const openSearch = useOpenSearch();
  const palette = useShellPalette();
  const glyph = 17 * useMatterGlyphScale();
  return (
    <Pressable
      ref={ref}
      accessibilityRole="button"
      accessibilityLabel={gt`Search chats`}
      onPress={openSearch}
      style={({ pressed }) => [
        styles.searchCapsule,
        {
          backgroundColor: palette.field,
          boxShadow: palette.fieldShadow,
          opacity: pressed ? 0.7 : 1,
        },
      ]}
    >
      <View style={[styles.searchIcon, { width: Math.max(20, glyph) }]}>
        <MSymbol name="magnifyingglass" size={glyph} weight="medium" color="secondaryLabel" />
      </View>
      <MText color="secondaryLabel" numberOfLines={1} style={styles.shrink}>
        {gt`Search`}
      </MText>
    </Pressable>
  );
}

/**
 * The rail's foot: on the Duo its New chat rests where UIKit floats a bottom bar, level with the
 * composer card beside it, which rests there too.
 */
function useRailFoot(safeBottom: number): number {
  const deviceType = useDeviceType();
  const inset = useNativeLayoutMetrics()?.bottomBarInset;
  return isDuoDevice(deviceType) && inset !== undefined && inset > 0
    ? inset
    : Math.max(8, safeBottom);
}

/** Reduce Motion's fold: the column cross-fades over the rail. It plays under Reduce Motion. */
const SIDEBAR_CROSSFADE = {
  duration: 220,
  easing: Easing.inOut(Easing.quad),
  reduceMotion: ReduceMotion.Never,
} satisfies WithTimingConfig;

/** How far the folding column slides while its bare ground fades; its rows fade over twice that. */
const FOLD_FADE = 32;

const styles = StyleSheet.create({
  fill: { flex: 1 },
  shrink: { flexShrink: 1 },
  crewDivider: {
    height: StyleSheet.hairlineWidth,
    backgroundColor: MatterColors.separator,
    marginTop: 6,
    opacity: 0.65,
  },
  crewSectionBar: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    minHeight: 38,
    marginTop: 2,
  },
  crewSectionTitleGroup: {
    flex: 1,
    minWidth: 0,
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  crewSectionTitle: {
    fontWeight: "600",
    fontSize: 16,
    color: MatterColors.label,
    flexShrink: 1,
  },
  activeSummaryChip: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    paddingHorizontal: 6.5,
    paddingVertical: 2,
    borderRadius: 999,
    borderCurve: "continuous",
    flexShrink: 0,
  },
  activeSummaryDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
    backgroundColor: MatterColors.green,
  },
  filterChip: { flexShrink: 1, flexDirection: "row", alignItems: "center", gap: 4 },
  capsuleSlot: { position: "absolute" },
  edgeFade: { position: "absolute", left: 0, height: TABLETOP_EDGE_FADE },
  /** Takes no layout, so a soft edge can hang off it over the list beside it. */
  fadeAnchor: { height: 0, zIndex: 1 },
  softEdge: { position: "absolute", left: 0, height: 18 },
  capsule: {
    minHeight: CAPSULE_HEIGHT,
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingLeft: 14,
    paddingRight: 18,
  },
  searchCapsule: {
    minHeight: 48,
    borderRadius: 999,
    borderCurve: "continuous",
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    paddingLeft: 12,
    paddingRight: 16,
    paddingVertical: 8,
  },
  searchIcon: { alignItems: "center" },
  empty: { paddingTop: 72 },
  loading: { alignItems: "center", gap: 10 },
});
