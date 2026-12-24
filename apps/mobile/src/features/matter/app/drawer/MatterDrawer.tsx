import {
  effectiveTimelineGrouping,
  MATTER_PROJECT_SORTS,
  moveInOrder,
  type MatterProjectSort,
} from "@t3tools/client-runtime/matter/timeline-feed";
import type { MenuAction } from "@react-native-menu/menu";
import { EnvironmentId, ThreadId, type ScopedThreadRef } from "@t3tools/contracts";
import { LegendList, type LegendListRef } from "@legendapp/list/react-native";
import { useGT } from "gt-react-native";
import {
  use,
  useEffect,
  useEffectEvent,
  useMemo,
  useRef,
  useState,
  type ComponentRef,
  type ReactElement,
  type Ref,
} from "react";
import {
  AccessibilityInfo,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  useColorScheme,
  useWindowDimensions,
  View,
} from "react-native";
import Animated, { runOnJS, useAnimatedReaction } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { isDuoDevice } from "../../../../lib/device-type";
import { useDeviceType, useNativeLayoutMetrics } from "../../../../native/native-layout-metrics";
import { NativeScrollView } from "../../../../native/NativeScrollViewMarker";
import { startOpeningEnvironmentThread } from "../../../../state/threads";
import { PullRequestGlyph } from "../../../pull-requests/pullRequestGlyphs";
import {
  useFailedShellEnvironments,
  useHasSyncingConnectedEnvironment,
  useWorkspaceConnectionState,
} from "../../../../state/workspace";
import { CustomSnoozeSheet } from "../../../threads/CustomSnoozeSheet";
import { jumpToMatterAttention, useMatterNeedsYouCount } from "../../attention/useNextAttention";
import { setMatterTimelineFold, useMatterTimelineFolds } from "../../timeline/matterTimelineFolds";
import { ChatsNotLoaded } from "../chats/ChatsNotLoaded";
import { useChatRowActions } from "../chats/chatRowActions";
import { chatsFilterName, ChatsUndoNotice, useChatsFilterMenu } from "../chats/ChatsListParts";
import { threadSelectionKey } from "@t3tools/client-runtime/state/thread-selection";
import { closeOpenChatRow } from "../chats/ChatRow";
import { useMachineTrouble, useOpenMachines } from "../machines/useMachineTrouble";
import { MachineTroubleBadge } from "../machines/MachineTroubleBadge";
import { useChatSelection } from "../chats/ChatsScreen";
import { inChatsScope } from "../chats/chatsTimeline";
import { useChatsFilter, useChatsTimeline } from "../chats/useChatsTimeline";
import { openNewChat } from "../composer/newChatFocus";
import { chatKey } from "../navigation/chatPlacement";
import { useOpenChat, useOpenSearch } from "../navigation/useOpenChat";
import {
  SidebarOverlayContext,
  useShellChrome,
  type MatterSection,
} from "../navigation/shellChrome";
import { DUO_LANDSCAPE_DISCS } from "../navigation/shellLayout";
import { useShellPalette, useSidebarSurface } from "../navigation/shellPalette";
import { TABLETOP_EDGE_FADE } from "../navigation/TabletopDeck";
import { useShellLayout, useTabletopCrease, useTabletopDeck } from "../navigation/useShellLayout";
import { MMeasured } from "../ui/MMeasured";
import { GlassControl } from "../ui/GlassMaterial";
import { NATIVE_LIQUID_GLASS_SUPPORTED } from "../../../../native/native-glass";
import { usePressScale } from "../ui/motion";
import { selectionHaptic, tapHaptic } from "../ui/haptics";
import { AccessibleMenuView } from "../ui/AccessibleMenuView";
import { MSymbol } from "../ui/MSymbol";
import { MEmptyState } from "../ui/MEmptyState";
import { MText } from "../ui/MText";
import { SidebarCallButton } from "../phone/SidebarCallButton";
import { NeedsYouMenu } from "../ui/NeedsYouMenu";
import { MATTER_HAIRLINE, useMatterGlyphScale, useMatterTint } from "../ui/tokens";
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
  DrawerRowsLoading,
  ProjectMoreRow,
  SidebarNavRow,
  SidebarSectionHeader,
  type DrawerChat,
} from "./DrawerRows";
import { LatestReplyCapture } from "./latestReplies";
import { useSidebarShows } from "./useSidebarShows";
import { useStableCallback } from "../../../../lib/useStableCallback";
import { ListRows } from "../chats/ChatRowLine";
import { useRowsOnScreen } from "../chats/rowsOnScreen";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { CrewFooter, SidebarCrew } from "./SidebarCrew";
import { SidebarDestinations } from "./SidebarDestinations";
import { SidebarFoot } from "./SidebarFoot";
import { SidebarHeader, SidebarIconButton } from "./SidebarHeader";
import {
  DRAWER_GROUPINGS,
  setSidebarView,
  useSidebarView,
  type DrawerGrouping,
} from "./sidebarView";
import { withMachineTrouble, type SidebarNav } from "./SidebarRail";

/** A pinned column this narrow keeps a 16pt content edge, as UIKit's margins do; else 20. */
const NARROW_COLUMN = 320;
/** The New chat capsule, floating over the list's end where no vertical bar holds New chat. */
const CAPSULE_HEIGHT = 44;
/** The foot's 44pt row centred level with the composer beside it, flat and held sideways. */
const LANDSCAPE_FOOT = 18;
/** The destinations the Duo's vertical bar holds as its tab bar, beside Home. */
const BAR_TABS: ReadonlySet<string> = new Set(["TasksTab", "PullRequestsTab", "SettingsTab"]);
/** The bots over the flat Duo's chats, and the most any sidebar shows. */
const CREW_LIMIT = 4;
/** Held sideways the sidebar is short: two bots leave three chats in view under them. */
const LANDSCAPE_CREW = 2;
/** One bot's row: two lines beside its face. */
const CREW_ROW = 72;
/** Bots take at most a quarter of the sidebar, so the chats under them always show. */
const crewRowsThatFit = (height: number) =>
  Math.max(2, Math.min(CREW_LIMIT, Math.floor((height * 0.25) / CREW_ROW)));
/** Room over the first row, under the header. */
const LIST_LEAD = 4;
/** The most blank the bots leave over the crease; with fewer of them the chats run across it. */
const MAX_CREASE_GAP = 120;
/** Default per-project visible cap on dense project lists (active, needs-you & selected always stay visible). */
const PROJECT_CHAT_LIMIT = 4;

/**
 * The sidebar, after Apple's own (Files, Mail, Notes): a compact header like the page's bar, the
 * destinations as one row of glyphs, then the chats by activity (or by project) to the bottom edge. A drawer
 * on a phone, a column beside the page on the Duo and iPad,
 * or sliding over the page where the page must stay put.
 */
export function MatterDrawer() {
  const gt = useGT();
  const chrome = useShellChrome();
  const overlay = use(SidebarOverlayContext);
  const openChat = useOpenChat();
  const insets = useSafeAreaInsets();
  const { height: windowHeight } = useWindowDimensions();
  const railFoot = useRailFoot(insets.bottom);
  const deck = useTabletopDeck();
  const creaseHeight = useTabletopCrease();
  // On the Duo (upright and landscape), top header buttons sit in UIKit's status-tap band, which
  // would otherwise scroll the list to its top when tapped (as ChatTranscript's).
  const suppressScrollToTop = useShellLayout().suppressScrollToTop;
  const dark = useColorScheme() === "dark";
  const tint = useMatterTint();
  const glyphScale = useMatterGlyphScale();
  const title = useRef<ComponentRef<typeof Text>>(null);
  const mode = overlay ? "overlay" : chrome.sidebarMode;
  const pushes = chrome.sidebarFold !== null;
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

  // The flat Duo held sideways: its header sits level with the toggle beside it.
  const landscape = chrome.sidebarFold?.posture === "book";
  const surface = useSidebarSurface(landscape);
  const edge = landscape
    ? DUO_LANDSCAPE_DISCS.inset
    : mode !== "drawer" && chrome.sidebarWidth <= NARROW_COLUMN
      ? 16
      : 20;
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
  const view = useSidebarView();
  // A device that chose here before there were more ways keeps that choice.
  const savedGrouping: DrawerGrouping =
    view.grouping ?? ((folds[BY_PROJECT_FOLD] ?? (crew && !pushes)) ? "project" : "activity");
  const machineCount = filter.environmentId === null ? filter.environments.length : 1;
  const grouping =
    savedGrouping === "machine"
      ? (effectiveTimelineGrouping("machine", { projectScoped: false, machineCount }) as
          | "machine"
          | "activity")
      : savedGrouping;
  const groupingTitles: Record<DrawerGrouping, string> = {
    activity: gt({ context: "group sidebar chats by" })`Activity`,
    project: gt({ context: "group sidebar chats by" })`Project`,
    status: gt({ context: "group sidebar chats by" })`Status`,
    machine: gt({ context: "group sidebar chats by" })`Machine`,
  };
  const projectSortTitles: Record<MatterProjectSort, string> = {
    recent: gt({ context: "order projects by" })`Recent Activity`,
    name: gt({ context: "order projects by" })`Name`,
    manual: gt({ context: "the user orders projects by hand" })`Manual`,
  };
  const filterMenu = {
    actions: [
      {
        id: "group",
        title: gt`Group By`,
        displayInline: true,
        subactions: DRAWER_GROUPINGS.filter(
          (choice) => choice !== "machine" || filter.environments.length > 1,
        ).map((choice) => ({
          id: `group:${choice}`,
          title: groupingTitles[choice],
          state: grouping === choice ? ("on" as const) : ("off" as const),
        })),
      },
      ...(grouping === "project"
        ? [
            {
              id: "project-sort",
              title: gt`Order Projects By`,
              displayInline: true,
              subactions: MATTER_PROJECT_SORTS.map((choice) => ({
                id: `project-sort:${choice}`,
                title: projectSortTitles[choice],
                state: view.projectSort === choice ? ("on" as const) : ("off" as const),
              })),
            },
          ]
        : []),
      ...chatsFilterMenu.actions,
    ] satisfies ReadonlyArray<MenuAction>,
    onPick: (id: string) => {
      const groupBy = DRAWER_GROUPINGS.find((choice) => id === `group:${choice}`);
      const projectSort = MATTER_PROJECT_SORTS.find((choice) => id === `project-sort:${choice}`);
      if (groupBy === undefined && projectSort === undefined) return chatsFilterMenu.onPick(id);
      selectionHaptic();
      if (groupBy !== undefined) setSidebarView({ grouping: groupBy });
      if (projectSort !== undefined) {
        setSidebarView({
          projectSort,
          // By hand starts from the order on screen, so choosing it moves nothing.
          ...(projectSort === "manual" && view.projectOrder.length === 0
            ? { projectOrder: drawnProjects }
            : {}),
        });
      }
    },
  };
  const { items, nowMs, shellByKey, projectByKey, sources } = timeline;
  const scoped = useMemo(
    () => items.filter((item) => inChatsScope(item, filter.scope)),
    [items, filter.scope],
  );
  // The open chat is the selected row only while it is the page, not under another section.
  const selectedKey = chrome.section === "HomeTab" ? chatKey(chrome.chat) : null;
  const entries = useMemo(
    () =>
      buildDrawerChats({
        items: scoped,
        flat: pushes && grouping === "activity",
        nowMs,
        folds,
        grouping,
        projectSort: view.projectSort,
        projectOrder: view.projectOrder,
        machineOrder: filter.environments.map((environment) => environment.environmentId),
        projectFolders: crew,
        projectChatLimit: crew && !filter.active ? PROJECT_CHAT_LIMIT : undefined,
        selectedKey,
        sources,
      }),
    [
      crew,
      pushes,
      filter.active,
      filter.environments,
      scoped,
      nowMs,
      folds,
      grouping,
      view,
      selectedKey,
      sources,
    ],
  );
  const drawnProjects = entries.flatMap((entry) => (entry.type === "project" ? [entry.key] : []));
  // By hand, a project's long press moves it one place; a phone has no room to drag a tall group.
  const projectMoves = (key: string) => {
    if (grouping !== "project" || view.projectSort !== "manual") return undefined;
    const at = drawnProjects.indexOf(key);
    const beside = (step: -1 | 1) => {
      const target = drawnProjects[at + step];
      if (target === undefined) return undefined;
      return () => {
        selectionHaptic();
        const edge = step === 1 ? "after" : "before";
        setSidebarView({
          projectOrder: moveInOrder(view.projectOrder, drawnProjects, key, target, edge),
        });
      };
    };
    return { up: beside(-1), down: beside(1) };
  };
  usePublishChatOrder(entries);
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
    unread: gt({ context: "sidebar section: finished chats nobody has opened" })`New Replies`,
    review: gt({ context: "sidebar section: chats with an open pull request" })`In Review`,
    rest: gt({ context: "sidebar section: chats that need nothing" })`Everything Else`,
    machine: gt`Unknown Machine`,
    recents: gt`Recents`,
  };
  const rowsShow = useSidebarShows();
  const onScreen = useRowsOnScreen();
  const list = useRef<LegendListRef>(null);
  const rowActions = useChatRowActions();
  const bulk = useChatSelection(
    entries.flatMap((entry) => (entry.type === "chat" ? (shellByKey.get(entry.key) ?? []) : [])),
    nowMs,
    rowActions,
    true,
    pushes ? chrome.sidebarFold : null,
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
  const syncing = useHasSyncingConnectedEnvironment();
  const unsynced = useFailedShellEnvironments();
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
  // Stable, so a working chat's updates redraw its own row and no other.
  const runRowAction = useStableCallback((thread: EnvironmentThreadShell, id: string) =>
    id === "select-thread" ? bulk.startSelection(thread) : rowActions.run(thread, id),
  );
  const open = useStableCallback((entry: DrawerChat) => {
    if (pushes && chrome.sidebarFold?.folds.takeDrag()) return;
    if (bulk.selectionMode) {
      const thread = shellByKey.get(entry.key);
      if (thread) bulk.toggleSelection(thread);
      return;
    }
    const chat = { environmentId: entry.item.ref.environmentId, threadId: entry.item.ref.threadId };
    startOpeningEnvironmentThread(chat.environmentId as EnvironmentId, chat.threadId as ThreadId);
    openChat(chat);
  });

  const trouble = useMachineTrouble();
  const openMachines = useOpenMachines();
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
    withMachineTrouble(section("SettingsTab", gt`Settings`, "gearshape"), trouble, openMachines),
  ];
  const wrapNeedsYou = (nav: SidebarNav, button: ReactElement) => (
    <NeedsYouMenu title={nav.title} count={nav.badge ?? 0} onOpen={openWaiting}>
      {button}
    </NeedsYouMenu>
  );
  // Beside the Duo's tab bar the sidebar lists only what the bar doesn't hold, as rows.
  const rows = chrome.barTabs ? navs.filter((nav) => !BAR_TABS.has(nav.key)) : null;
  // Only grouped activity lists have their own Needs You section.
  const columnNavs = (rows ?? navs).filter(
    (nav) => pushes || grouping === "project" || nav.key !== "needs-you",
  );
  const navRow = (nav: SidebarNav) => {
    const row = (
      <SidebarNavRow
        key={nav.key}
        icon={nav.icon}
        title={nav.title}
        selected={nav.selected}
        badge={nav.badge}
        alert={nav.alert}
        edge={edge}
        flush={crew}
        conversation={crew && pushes ? (landscape ? "landscape" : "upright") : undefined}
        onPress={() => {
          selectionHaptic();
          nav.onPress();
        }}
      />
    );
    return nav.badge ? <View key={nav.key}>{wrapNeedsYou(nav, row)}</View> : row;
  };
  const newChat = () => {
    tapHaptic();
    openNewChat(chrome);
  };
  const openSearch = useOpenSearch();
  const search = () => {
    tapHaptic();
    openSearch();
  };
  // The Duo's vertical bar beside the page holds New chat in every pose that has one, and Search
  // too unless its tab bar takes the room; elsewhere the sidebar does.
  const barHoldsSearch = chrome.verticalBar && !chrome.barTabs;
  const barHoldsNewChat = chrome.verticalBar;
  const searching = chrome.section === "SearchTab";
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
        active={filter.active}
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
  const crewNavs = columnNavs.filter((nav) => !["UsageTab", "ArchivedTab"].includes(nav.key));
  const footer: SidebarNav[] = [
    {
      key: "group",
      title: grouping === "project" ? gt`Recents` : gt`Projects`,
      icon: grouping === "project" ? "bubble.left.and.bubble.right" : "folder",
      selected: false,
      onPress: () => setSidebarView({ grouping: grouping === "project" ? "activity" : "project" }),
    },
    ...navs.filter((nav) => nav.key === "UsageTab" || nav.key === "ArchivedTab"),
  ];
  // A pinned sidebar has the height to name its destinations, and has to: only a selected row says
  // which one the page beside it is.
  const listsNavs = crew && chrome.sidebar && !pushes && rows === null;
  const crewLimit = landscape
    ? LANDSCAPE_CREW
    : pushes
      ? CREW_LIMIT
      : crewRowsThatFit(windowHeight / glyphScale);
  const more =
    crew && !listsNavs && crewNavs.some((nav) => !nav.badge) ? (
      <AccessibleMenuView
        accessible
        accessibilityRole="button"
        accessibilityLabel={[gt`More`, trouble?.text].filter(Boolean).join(", ")}
        actions={crewNavs
          .filter((nav) => !nav.badge)
          .map((nav) => ({
            id: nav.key,
            title: nav.title,
            image: nav.icon,
            ...(nav.alert ? { subtitle: nav.alert } : {}),
          }))}
        onPressAction={({ nativeEvent }) =>
          crewNavs.find((nav) => nav.key === nativeEvent.event)?.onPress()
        }
      >
        <View>
          <SidebarIconButton icon="ellipsis" label={gt`More`} onPress={() => undefined} />
          {trouble ? <MachineTroubleBadge style={styles.moreAlert} /> : null}
        </View>
      </AccessibleMenuView>
    ) : null;
  const capsule = !crew && !barHoldsNewChat;
  const floor = Math.max(12, insets.bottom);
  // In tabletop the list runs over both halves, as Apple's do. The bots and rooms keep the upper one
  // and the chats start under the crease, where the two come close enough to need no blank.
  const [listTop, setListTop] = useState(0);
  const [crewHeight, setCrewHeight] = useState(0);
  const toCrease = windowHeight - deck + creaseHeight - listTop - LIST_LEAD - crewHeight;
  const creaseGap =
    deck > 0 && crewHeight > 0 && toCrease > 0 && toCrease <= MAX_CREASE_GAP ? toCrease : 0;
  // The list runs to the bottom edge, keeping only the inset the system reports there, and room
  // for the floating bottom bar/capsule so the last row scrolls completely clear above it.
  const listBottom = crew ? railFoot + 74 : insets.bottom + (capsule ? CAPSULE_HEIGHT + 16 : 8);
  const openRow = entries.findIndex((entry) => entry.key === selectedKey);
  const showOpenRow = useEffectEvent(() => {
    void list.current?.scrollIndexIntoView({
      index: openRow,
      animated: false,
      // Clear of the fades at both ends.
      viewportMargin: { start: 24, end: listBottom + 28 },
    });
  });
  // The row marked while the list sits beside its chat. Rows that move later pull nothing along.
  const besideRow = rowsShow && !slidesIn && openRow >= 0 ? selectedKey : null;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- scrolls the native list to the open chat, whose row can lie far below what needs you; one in view stays put
  useEffect(() => {
    if (besideRow !== null) showOpenRow();
  }, [besideRow]);

  return (
    <>
      {replyCapture}
      <View style={[styles.fill, { backgroundColor: surface.ground }]}>
        {pushes ? (
          <View
            style={{
              marginTop: landscape ? DUO_LANDSCAPE_DISCS.top : chrome.barTop,
              paddingHorizontal: edge,
              flexDirection: "row",
              justifyContent: "flex-end",
              gap: landscape ? 8 : 10,
              minHeight: landscape ? 44 : 48,
              alignItems: "center",
              // Over the list's top fade, which would cut the discs' shadows off at the row's foot.
              zIndex: 2,
            }}
          >
            <SidebarCallButton />
            <GlassControl radius={22}>
              <SidebarIconButton
                icon="magnifyingglass"
                label={gt`Search`}
                size={landscape ? 21.5 : undefined}
                active={searching}
                onPress={search}
              />
            </GlassControl>
            <GlassControl radius={22}>
              <SidebarIconButton
                icon="plus"
                label={gt`New chat`}
                size={landscape ? 21.5 : undefined}
                onPress={newChat}
              />
            </GlassControl>
          </View>
        ) : (
          <SidebarHeader top={chrome.barTop} edge={edge} trailing={trailing} titleRef={title}>
            <SidebarCallButton />
            {barHoldsSearch ? null : (
              <SidebarIconButton
                icon="magnifyingglass"
                label={gt`Search`}
                active={searching}
                onPress={search}
              />
            )}
            {filterButton}
            {more}
          </SidebarHeader>
        )}
        {pushes && filterTrailing ? (
          <View style={{ alignItems: "flex-end", paddingHorizontal: edge }}>{filterTrailing}</View>
        ) : null}
        {pushes && !crew ? (
          <View style={{ alignItems: "flex-end", paddingHorizontal: edge }}>{filterButton}</View>
        ) : null}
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
          <View
            style={styles.fadeAnchor}
            onLayout={({ nativeEvent }) => setListTop(nativeEvent.layout.y)}
          >
            <View
              pointerEvents="none"
              style={[
                styles.softEdge,
                { top: 0, right: crease, experimental_backgroundImage: surface.top },
              ]}
            />
          </View>
        ) : null}
        <ListRows shows={rowsShow} onScreen={onScreen}>
          <LegendList
            ref={list}
            onViewableItemsChanged={onScreen.update}
            renderScrollComponent={NativeScrollView}
            scrollsToTop={!suppressScrollToTop}
            data={noChats ? [] : entries}
            estimatedItemSize={pushes ? 74 : 42}
            onScrollBeginDrag={closeOpenChatRow}
            extraData={`${bulk.selectionMode}:${JSON.stringify([...bulk.selectedThreadKeys])}:${selectedKey}:${edge}:${filter.active}:${crew}:${grouping}:${JSON.stringify(view)}:${landscape}`}
            recycleItems={false}
            keyExtractor={(entry) => entry.key}
            contentContainerStyle={{
              paddingTop: landscape ? 10 : pushes ? 14 : LIST_LEAD,
              paddingBottom: listBottom,
            }}
            style={[styles.fill, { marginRight: crease }]}
            ListHeaderComponent={
              <>
                <MMeasured onSize={(size) => setCrewHeight(size.height)}>
                  {crew ? (
                    <SidebarCrew
                      items={items}
                      nowMs={nowMs}
                      edge={edge}
                      selectedKey={selectedKey}
                      landscape={landscape}
                      pushes={pushes}
                      limit={crewLimit}
                      // Held sideways there is no row to spare, and the foot's menu lists Bots.
                      allBots={!listsNavs && !landscape}
                      onAll={() => chrome.openSection("BotsTab")}
                    >
                      {crewNavs.filter((nav) => nav.badge).map(navRow)}
                    </SidebarCrew>
                  ) : null}
                  {(crew
                    ? crewNavs.filter((nav) => !nav.badge && listsNavs)
                    : rows === null
                      ? null
                      : columnNavs
                  )?.map(navRow)}
                </MMeasured>
                {creaseGap > 0 ? <View style={{ height: creaseGap }} /> : null}
                {crew && pushes ? (
                  <View style={[styles.crewDivider, { marginHorizontal: 24, marginVertical: 8 }]} />
                ) : crew ? (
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
                        <MText
                          accessibilityRole="header"
                          variant="sectionHeader"
                          numberOfLines={1}
                          style={styles.shrink}
                        >
                          {grouping === "project" ? gt`Projects` : gt`Recents`}
                        </MText>
                      </View>
                      {filterTrailing}
                      <SidebarIconButton
                        icon="square.and.pencil"
                        label={gt`New Chat`}
                        onPress={newChat}
                      />
                    </View>
                  </>
                ) : null}
              </>
            }
            ListEmptyComponent={
              connectionState === "connecting" || (items.length === 0 && syncing) ? (
                <DrawerRowsLoading edge={edge} messenger={pushes} />
              ) : unsynced.length > 0 &&
                (items.length === 0 || unsynced.some((id) => id === filter.environmentId)) ? (
                <View style={styles.empty}>
                  <ChatsNotLoaded failed={unsynced} />
                </View>
              ) : (
                <DrawerEmptyState
                  state={offline ? "offline" : filter.active ? "filtered" : "empty"}
                  filterName={chatsFilterName(filter)}
                  onShowAll={filter.clear}
                />
              )
            }
            renderItem={({ item: entry }: { item: DrawerChatsEntry }) => {
              if (entry.type === "section") {
                const open = entry.open;
                return (
                  <SidebarSectionHeader
                    title={
                      filter.environments.find(
                        (environment) => environment.environmentId === entry.environmentId,
                      )?.label ?? sectionTitle[entry.kind]
                    }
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
                            setMatterTimelineFold(entry.fold, !open);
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
                    projectData={entry.projectKey ? projectByKey.get(entry.projectKey) : undefined}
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
                    moves={projectMoves(entry.key)}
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
              return (
                <DrawerChatRow
                  messenger={pushes}
                  landscape={landscape}
                  outline={!pushes && crew && entry.grouped}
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
                  shell={shell}
                  actionsFor={rowActions.actionsFor}
                  onAction={runRowAction}
                  // On the flat Duo a sideways drag on the sidebar closes it, as Grok's and Claude's do.
                  swipes={!pushes}
                  onOpen={open}
                />
              );
            }}
          />
        </ListRows>
        {crew ? (
          <View
            pointerEvents="none"
            style={[
              styles.edgeFade,
              {
                bottom: 0,
                right: crease,
                height: railFoot + 114,
                experimental_backgroundImage: surface.foot,
              },
            ]}
          />
        ) : null}
        {bulk.selectionMode ? (
          <View
            style={[
              styles.floatingFoot,
              { paddingHorizontal: 8, marginRight: crease, paddingBottom: railFoot },
            ]}
          >
            {bulk.selectionBar}
          </View>
        ) : crew ? (
          <View pointerEvents="box-none" style={styles.floatingFoot}>
            {pushes ? (
              <SidebarFoot
                navs={columnNavs.filter((nav) => !nav.badge && nav.key !== "SettingsTab")}
                filter={filterMenu}
                edge={edge}
                trailing={landscape ? 11.5 + crease : trailing}
                bottom={landscape ? LANDSCAPE_FOOT : railFoot}
                trouble={trouble}
                onAccount={trouble ? openMachines : () => chrome.openSection("SettingsTab")}
              />
            ) : (
              <CrewFooter edge={edge} trailing={trailing} items={footer} bottom={railFoot} />
            )}
          </View>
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
                experimental_backgroundImage: surface.end,
              },
            ]}
          />
        ) : null}
        {capsule && !bulk.selectionMode ? (
          <NewChatCapsule bottom={floor} trailing={trailing} onPress={newChat} />
        ) : null}
        <View pointerEvents="box-none" style={[StyleSheet.absoluteFill, { right: crease }]}>
          <ChatsUndoNotice
            bottom={crew ? railFoot + 66 : !capsule ? floor : floor + CAPSULE_HEIGHT + 12}
            margin={edge}
          />
        </View>
      </View>
      {snoozeSheet}
    </>
  );
}

/**
 * What the sidebar shows with no chats to list, as the system's ContentUnavailableView: not
 * connected, filtered to nothing (with the way back), or simply none yet.
 */
function DrawerEmptyState(props: {
  readonly state: "offline" | "filtered" | "empty";
  readonly filterName: string;
  readonly onShowAll: () => void;
}) {
  const gt = useGT();
  const tint = useMatterTint();
  return (
    <View style={styles.empty}>
      {props.state === "offline" ? (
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
  const press = usePressScale({ disabled: NATIVE_LIQUID_GLASS_SUPPORTED });
  return (
    <View
      pointerEvents="box-none"
      style={[styles.capsuleSlot, { bottom: props.bottom, right: props.trailing }]}
    >
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={gt`New chat`}
        onPress={props.onPress}
        onPressIn={press.onPressIn}
        onPressOut={press.onPressOut}
      >
        <Animated.View style={press.style}>
          <GlassControl radius={CAPSULE_HEIGHT / 2} style={styles.capsule}>
            <MSymbol name="square.and.pencil" size={glyph} weight="medium" color="label" />
            <MText variant="subheadline" weight="600" numberOfLines={1}>
              {gt`New Chat`}
            </MText>
          </GlassControl>
        </Animated.View>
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

const styles = StyleSheet.create({
  moreAlert: { position: "absolute", top: 5, right: 4 },
  fill: { flex: 1 },
  shrink: { flexShrink: 1 },
  crewDivider: {
    ...MATTER_HAIRLINE,
    marginTop: 14,
  },
  crewSectionBar: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    minHeight: 38,
    marginTop: 5,
  },
  crewSectionTitleGroup: {
    flex: 1,
    minWidth: 0,
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  filterChip: { flexShrink: 1, flexDirection: "row", alignItems: "center", gap: 4 },
  capsuleSlot: { position: "absolute" },
  floatingFoot: { position: "absolute", left: 0, right: 0, bottom: 0 },
  edgeFade: { position: "absolute", left: 0, height: TABLETOP_EDGE_FADE },
  /** Takes no layout, so a soft edge can hang off it over the list beside it. */
  fadeAnchor: { height: 0, zIndex: 1 },
  softEdge: { position: "absolute", left: 0, height: 22 },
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
});
