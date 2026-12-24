import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import {
  IDLE_THREAD_SELECTION,
  threadSelectionKey,
  type ThreadSelectionState,
} from "@t3tools/client-runtime/state/thread-selection";
import { useQueuedThreadKeys } from "../../../../state/use-thread-outbox";
import { useThreadListSelection } from "../../../threads/ThreadListSelectionBar";
import { useThreadListSnoozePresets } from "../../../threads/useThreadList";
import { useIsFocused } from "@react-navigation/native";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts";
import { LegendList } from "@legendapp/list/react-native";
import { useGT } from "gt-react-native";
import { useLayoutEffect, useState, type ReactElement } from "react";
import { Pressable, StyleSheet, useWindowDimensions, View, type ColorValue } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { NativeScrollView } from "../../../../native/NativeScrollViewMarker";
import { startOpeningEnvironmentThread } from "../../../../state/threads";
import { useWorkspaceConnectionState } from "../../../../state/workspace";
import { CustomSnoozeSheet } from "../../../threads/CustomSnoozeSheet";
import { PullRequestGlyph } from "../../../pull-requests/pullRequestGlyphs";
import {
  useMatterNavigation,
  useMatterRootNavigation,
  useMatterRoute,
  type ChatParams,
  type ChatsStackParamList,
} from "../navigation/matterRoutes";
import { isRegularShell } from "../navigation/regularShell";
import { useSidebarFolded, type SidebarFoldSource } from "../navigation/sidebarFold";
import { useOpenChat } from "../navigation/useOpenChat";
import { MButton } from "../ui/MButton";
import { MEmptyState } from "../ui/MEmptyState";
import { MSymbol } from "../ui/MSymbol";
import { MText } from "../ui/MText";
import { MatterColors, useLayoutMargin, usePageMargins, useUnderBarReach } from "../ui/tokens";
import { useMatterBots } from "../api/matterBots";
import { useAsideList } from "../aside/asideStore";
import { useStableCallback } from "../../../../lib/useStableCallback";
import { ChatRow, ChatRowsLoading, closeOpenChatRow, type ChatEntry } from "./ChatRow";
import { PageRows } from "./ChatRowLine";
import {
  ChatsFilterLine,
  chatsFilterName,
  ChatsPressureNotice,
  ChatsSectionHeader,
  ChatsUndoNotice,
  ShowMoreRow,
} from "./ChatsListParts";
import { useChatRowActions } from "./chatRowActions";
import { useChatsFilter, useChatsTimeline } from "./useChatsTimeline";
import { splitNowEntries } from "../barnav/barChats";
import { BarNowCards } from "../barnav/BarNowCards";

/**
 * Chats, newest state first; a chat pushes over the page. `header` scrolls with the list above
 * it (the drawer's search and sections). A host that shows chats itself (the iPad sidebar)
 * passes `onOpen` and the chat it shows as `selected`.
 */
export function ChatsScreen(props: {
  readonly header?: ReactElement;
  /** The Glass Bar's page: what needs you or runs leads as cards; the bar holds the sections. */
  readonly cards?: boolean;
  readonly onOpen?: ((chat: ChatParams) => void) | null;
  readonly selected?: ChatParams | null;
}) {
  const gt = useGT();
  const navigation = useMatterNavigation<ChatsStackParamList>();
  const root = useMatterRootNavigation();
  const openChat = useOpenChat();
  const route = useMatterRoute<ChatsStackParamList, "Chats">();
  const window = useWindowDimensions();
  const hasBots = useMatterBots().machines.length > 0;
  const hasAside = useAsideList().machines.length > 0;

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the bar's menu is a native UIMenu, set through the navigator's options
  useLayoutEffect(() => {
    // Hosted in the drawer, the list is under another page's bar; only the Chats page sets it.
    // Under the Glass Bar, the bar's menu holds these sections.
    if (route.name !== "Chats" || props.cards) return;
    navigation.setOptions({
      unstable_headerRightItems: () => [
        {
          type: "menu",
          label: gt`More`,
          icon: { type: "sfSymbol", name: "ellipsis" },
          menu: {
            items: [
              {
                type: "action",
                label: gt`Pull Requests`,
                icon: { type: "sfSymbol", name: PullRequestGlyph.pullRequest },
                onPress: () => navigation.navigate("PullRequests"),
              },
              ...(hasBots
                ? [
                    {
                      type: "action" as const,
                      label: gt`Bots`,
                      icon: { type: "sfSymbol" as const, name: "person.2" as const },
                      onPress: () => navigation.navigate("Bots"),
                    },
                  ]
                : []),
              ...(hasAside
                ? [
                    {
                      type: "action" as const,
                      label: gt`Aside`,
                      icon: { type: "sfSymbol" as const, name: "globe" as const },
                      onPress: () => navigation.navigate("Aside"),
                    },
                  ]
                : []),
              {
                type: "action",
                label: gt`Usage`,
                icon: { type: "sfSymbol", name: "gauge.with.dots.needle.33percent" },
                onPress: () => navigation.navigate("Usage"),
              },
              {
                type: "action",
                // Upstream's word: the rebrand reads "Settled" as Archived.
                label: gt({ context: "page title, settled chats" })`Settled`,
                icon: { type: "sfSymbol", name: "archivebox" },
                onPress: () => navigation.navigate("Archived"),
              },
              {
                type: "action",
                label: gt`Machines`,
                icon: { type: "sfSymbol", name: "desktopcomputer" },
                onPress: () =>
                  root.navigate("Main", {
                    screen: "SettingsTab",
                    params: { screen: "Machines", initial: false },
                  }),
              },
            ],
          },
        },
      ],
    });
  }, [navigation, root, gt, route.name, hasBots, hasAside, props.cards]);

  const open = (chat: ChatParams) => {
    startOpeningEnvironmentThread(chat.environmentId as EnvironmentId, chat.threadId as ThreadId);
    if (props.onOpen) props.onOpen(chat);
    else openChat(chat);
  };

  // The drawer and the iPad sidebar lie on the sidebar's ground; the Chats page is grouped.
  const inDrawer = route.name !== "Chats";
  const ground = inDrawer ? MatterColors.sidebar : MatterColors.groupedBackground;
  const insets = useSafeAreaInsets();
  const margin = useLayoutMargin();
  // Over the drawer's foot, or above the Chats page's foot, which already ends above the nav.
  const noticeBottom = inDrawer ? insets.bottom + 8 : 32;

  return (
    <View style={styles.fill}>
      <PageRows>
        <ChatsList
          selected={props.onOpen ? (props.selected ?? null) : null}
          onOpen={open}
          header={props.header}
          sidebar={props.onOpen != null && isRegularShell(window)}
          ground={ground}
          footer={inDrawer ? insets.bottom : 0}
          cards={props.cards === true}
        />
      </PageRows>
      <ChatsUndoNotice bottom={noticeBottom} margin={margin} />
    </View>
  );
}

function ChatsList(props: {
  readonly selected: ChatParams | null;
  readonly onOpen: (chat: ChatParams) => void;
  readonly header?: ReactElement | undefined;
  /** In the iPad sidebar, rows highlight like a sidebar's. */
  readonly sidebar: boolean;
  readonly ground: ColorValue;
  readonly footer: number;
  readonly cards: boolean;
}) {
  const gt = useGT();
  const margins = usePageMargins();
  const reach = useUnderBarReach();
  const filter = useChatsFilter();
  const timeline = useChatsTimeline(filter.scope);
  const { nowMs, projectByKey, empty, shellByKey, archived } = timeline;

  const { connectionState } = useWorkspaceConnectionState();
  const rowActions = useChatRowActions();
  const bulk = useChatSelection(
    timeline.entries.flatMap((entry) =>
      entry.type === "chat" ? (shellByKey.get(entry.key) ?? []) : [],
    ),
    nowMs,
    rowActions,
    useIsFocused(),
  );
  const split = props.cards && !bulk.selectionMode ? splitNowEntries(timeline.entries) : null;
  const entries = split ? split.rest : timeline.entries;
  const selectedKey = props.selected
    ? `${props.selected.environmentId}:${props.selected.threadId}`
    : null;
  const openEntry = useStableCallback((chat: ChatEntry) => {
    if (bulk.selectionMode) {
      const thread = shellByKey.get(chat.key);
      if (thread) bulk.toggleSelection(thread);
      return;
    }
    props.onOpen({ environmentId: chat.item.ref.environmentId, threadId: chat.item.ref.threadId });
  });
  const runAction = useStableCallback(rowActions.run);
  const selectThread = useStableCallback(bulk.startSelection);
  const offline = connectionState !== "connected" && connectionState !== "connecting";
  return (
    <>
      <LegendList
        renderScrollComponent={NativeScrollView}
        data={entries}
        estimatedItemSize={80}
        // Rows re-render only for extraData: a fold or turn that moves the margins must reach them too.
        extraData={`${bulk.selectionMode}:${JSON.stringify([...bulk.selectedThreadKeys])}:${selectedKey}:${archived.loading}:${archived.failed}:${margins.left}:${margins.right}`}
        recycleItems={false}
        keyExtractor={(entry) => entry.key}
        contentInsetAdjustmentBehavior="automatic"
        contentContainerStyle={[{ paddingBottom: props.footer }, reach.content]}
        onScrollBeginDrag={closeOpenChatRow}
        style={[styles.fill, reach.frame]}
        ListHeaderComponent={
          <>
            {props.header}
            {offline ? <OfflineNotice /> : null}
            <ChatsPressureNotice margin={margins.left} onOpenThread={props.onOpen} />
            {split ? (
              <BarNowCards
                entries={split.now}
                projectByKey={projectByKey}
                margins={margins}
                onOpen={openEntry}
              />
            ) : null}
            {empty && connectionState !== "connecting" ? null : (
              <ChatsFilterLine filter={filter} margins={margins} />
            )}
          </>
        }
        ListEmptyComponent={
          empty && connectionState === "connecting" ? (
            <ChatRowsLoading margins={margins} />
          ) : empty ? (
            <View style={styles.empty}>
              <MEmptyState
                symbol="bubble.left.and.bubble.right"
                title={gt`No Chats Yet`}
                description={gt`Chats you start on your machines show up here.`}
              />
            </View>
          ) : filter.active ? (
            <View style={styles.empty}>
              <MEmptyState
                symbol="line.3.horizontal.decrease.circle"
                title={gt`No Chats in ${{ name: chatsFilterName(filter) }}`}
                description={gt`Chats from other projects and machines are filtered out.`}
              >
                <MButton
                  title={gt`Show All Chats`}
                  variant="tinted"
                  size="small"
                  onPress={filter.clear}
                />
              </MEmptyState>
            </View>
          ) : undefined
        }
        renderItem={({ item: entry, index }) => {
          if (entry.type === "section") {
            return <ChatsSectionHeader entry={entry} margins={margins} nowMs={nowMs} />;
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
          const shell = shellByKey.get(entry.key);
          return (
            <ChatRow
              separator={entries[index + 1]?.type === "chat"}
              entry={entry}
              margins={margins}
              ground={props.ground}
              inset={props.sidebar}
              project={entry.item.projectKey ? projectByKey.get(entry.item.projectKey) : undefined}
              selecting={bulk.selectionMode}
              selected={
                bulk.selectionMode
                  ? !!shell && bulk.selectedThreadKeys.has(threadSelectionKey(shell))
                  : entry.key === selectedKey
              }
              onOpen={openEntry}
              shell={shell}
              actionsFor={rowActions.actionsFor}
              onAction={runAction}
              onSelectThread={selectThread}
            />
          );
        }}
      />
      {bulk.selectionMode ? (
        <View style={{ paddingHorizontal: 12, paddingBottom: props.footer }}>
          {bulk.selectionBar}
        </View>
      ) : null}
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
    </>
  );
}

export function OfflineNotice() {
  const gt = useGT();
  const root = useMatterRootNavigation();
  const margins = usePageMargins();
  return (
    <Pressable
      accessibilityRole="button"
      onPress={() =>
        root.navigate("Main", {
          screen: "SettingsTab",
          params: { screen: "Machines", initial: false },
        })
      }
      style={({ pressed }) => [
        styles.notice,
        { marginLeft: margins.left, marginRight: margins.right, opacity: pressed ? 0.7 : 1 },
      ]}
    >
      <MSymbol name="wifi.exclamationmark" size={20} color="orange" />
      <View style={styles.fill}>
        <MText variant="subheadline" weight="600">
          {gt`Not connected`}
        </MText>
        <MText variant="footnote" color="secondaryLabel">
          {gt`Showing saved chats. Check your machines.`}
        </MText>
      </View>
      <MSymbol name="chevron.forward" size={13} weight="semibold" color="tertiaryLabel" />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  empty: { paddingTop: 120 },
  notice: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    padding: 14,
    marginTop: 8,
    borderRadius: 20,
    borderCurve: "continuous",
    backgroundColor: MatterColors.groupedCell,
  },
});

export function useChatSelection(
  visibleThreads: EnvironmentThreadShell[],
  nowMs: number,
  rowActions: ReturnType<typeof useChatRowActions>,
  active: boolean,
  fold: SidebarFoldSource | null = null,
) {
  const [selection, setSelection] = useState<ThreadSelectionState>(IDLE_THREAD_SELECTION);
  const folded = useSidebarFolded(selection.active ? fold : null);
  const now = new Date(nowMs).toISOString();
  const { presetsByEnvironment } = useThreadListSnoozePresets(
    rowActions.environments.snoozePresetsByEnvironmentId,
    now,
  );
  const bulk = useThreadListSelection({
    selection,
    onSelectionChange: setSelection,
    visibleThreads: visibleThreads,
    active: active && !folded,
    now,
    listEnvironments: rowActions.environments,
    rowPermissionsByEnvironmentId: rowActions.permissions,
    resolvedSnoozePresets: presetsByEnvironment,
    queuedThreadKeys: useQueuedThreadKeys(),
    actions: rowActions.actions,
    onBeforeEnterSelection: closeOpenChatRow,
  });
  return bulk;
}
