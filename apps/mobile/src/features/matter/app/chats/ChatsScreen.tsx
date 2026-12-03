import type { EnvironmentId, ThreadId } from "@t3tools/contracts";
import { LegendList } from "@legendapp/list/react-native";
import { useGT, useLocale, useMessages } from "gt-react-native";
import { useLayoutEffect, useState, type ReactElement } from "react";
import { Pressable, StyleSheet, useWindowDimensions, View } from "react-native";

import { NativeScrollView } from "../../../../native/NativeScrollViewMarker";
import { startOpeningEnvironmentThread } from "../../../../state/threads";
import { useWorkspaceConnectionState } from "../../../../state/workspace";
import { matterTimelineSectionLabel } from "../../timeline/matterTimelineCopy";
import { setMatterTimelineFold } from "../../timeline/matterTimelineFolds";
import { PullRequestGlyph } from "../../../pull-requests/pullRequestGlyphs";
import { ChatView } from "../chat/ChatScreen";
import {
  useMatterNavigation,
  useMatterRootNavigation,
  useMatterRoute,
  type ChatParams,
  type ChatsStackParamList,
} from "../navigation/matterRoutes";
import { selectionHaptic } from "../ui/haptics";
import { MEmptyState } from "../ui/MEmptyState";
import { MSymbol } from "../ui/MSymbol";
import { MText } from "../ui/MText";
import { MatterColors, MATTER_REGULAR_WIDTH, useLayoutMargin } from "../ui/tokens";
import { ChatRow } from "./ChatRow";
import type { ChatsListEntry } from "./chatsTimeline";
import { useChatsTimeline } from "./useChatsTimeline";

const LIST_COLUMN_WIDTH = 360;

/**
 * Chats, newest state first. On a compact window a chat pushes over the tabs; at regular width
 * it opens beside the list, kept in the route's `selected` param so rotation keeps it.
 * `header` scrolls with the list above it (the drawer's search and sections). A host that shows
 * chats itself (the iPad sidebar) passes `onOpen` and the chat it shows as `selected`.
 */
export function ChatsScreen(props: {
  readonly header?: ReactElement;
  readonly onOpen?: ((chat: ChatParams) => void) | null;
  readonly selected?: ChatParams | null;
}) {
  const gt = useGT();
  const navigation = useMatterNavigation<ChatsStackParamList>();
  const root = useMatterRootNavigation();
  const route = useMatterRoute<ChatsStackParamList, "Chats">();
  // The window's width until the screen's own arrives, so a wide launch starts split.
  const windowWidth = useWindowDimensions().width;
  const [width, setWidth] = useState(windowWidth);
  const hosted = props.onOpen != null;
  const split = !hosted && width >= MATTER_REGULAR_WIDTH;
  const selected = hosted
    ? (props.selected ?? null)
    : split
      ? (route.params?.selected ?? null)
      : null;

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the bar's menu is a native UIMenu, set through the navigator's options
  useLayoutEffect(() => {
    // Hosted in the drawer, the list is under another page's bar; only the Chats page sets it.
    if (route.name !== "Chats") return;
    navigation.setOptions({
      unstable_headerRightItems: () => [
        {
          type: "menu",
          label: gt("More"),
          icon: { type: "sfSymbol", name: "ellipsis" },
          menu: {
            items: [
              {
                type: "action",
                label: gt("Pull Requests"),
                icon: { type: "sfSymbol", name: PullRequestGlyph.pullRequest },
                onPress: () => navigation.navigate("PullRequests"),
              },
              {
                type: "action",
                label: gt("Usage"),
                icon: { type: "sfSymbol", name: "gauge.with.dots.needle.33percent" },
                onPress: () => navigation.navigate("Usage"),
              },
              {
                type: "action",
                label: gt("Machines"),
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
  }, [navigation, root, gt, route.name]);

  const open = (chat: ChatParams) => {
    startOpeningEnvironmentThread(chat.environmentId as EnvironmentId, chat.threadId as ThreadId);
    if (props.onOpen) props.onOpen(chat);
    else if (split) navigation.setParams({ selected: chat });
    else root.navigate("Chat", chat);
  };

  // One tree for both widths, so the list keeps its place when the split comes or goes.
  return (
    <View
      style={split ? styles.split : styles.fill}
      onLayout={(event) => setWidth(event.nativeEvent.layout.width)}
    >
      <View style={split ? [styles.listColumn, { width: LIST_COLUMN_WIDTH }] : styles.fill}>
        <ChatsList selected={selected} onOpen={open} header={props.header} />
      </View>
      {split ? (
        <View style={styles.fill}>
          {selected ? (
            <ChatView key={`${selected.environmentId}:${selected.threadId}`} chat={selected} />
          ) : (
            <View style={styles.noSelection}>
              <MEmptyState
                symbol="bubble.left.and.bubble.right"
                title={gt("No Chat Selected")}
                description={gt("Choose a chat to read it here.")}
              />
            </View>
          )}
        </View>
      ) : null}
    </View>
  );
}

function ChatsList(props: {
  readonly selected: ChatParams | null;
  readonly onOpen: (chat: ChatParams) => void;
  readonly header?: ReactElement | undefined;
}) {
  const gt = useGT();
  const margin = useLayoutMargin();
  const { entries, nowMs, projectByKey, empty } = useChatsTimeline();
  const { connectionState } = useWorkspaceConnectionState();
  const selectedKey = props.selected
    ? `${props.selected.environmentId}:${props.selected.threadId}`
    : null;
  const openEntry = (chat: Extract<ChatsListEntry, { type: "chat" }>) =>
    props.onOpen({ environmentId: chat.item.ref.environmentId, threadId: chat.item.ref.threadId });
  return (
    <LegendList
      renderScrollComponent={NativeScrollView}
      data={entries}
      estimatedItemSize={66}
      extraData={selectedKey}
      recycleItems={false}
      keyExtractor={(entry) => entry.key}
      contentInsetAdjustmentBehavior="automatic"
      style={styles.fill}
      ListHeaderComponent={
        <>
          {props.header}
          {connectionState === "connected" || connectionState === "connecting" ? null : (
            <OfflineNotice />
          )}
        </>
      }
      ListEmptyComponent={
        empty ? (
          <View style={styles.empty}>
            <MEmptyState
              symbol="bubble.left.and.bubble.right"
              title={gt("No Chats Yet")}
              description={gt("Chats you start in Matter on your Mac show up here.")}
            />
          </View>
        ) : undefined
      }
      renderItem={({ item: entry }) =>
        entry.type === "section" ? (
          <SectionHeader entry={entry} margin={margin} nowMs={nowMs} />
        ) : (
          <ChatRow
            entry={entry}
            margin={margin}
            project={entry.item.projectKey ? projectByKey.get(entry.item.projectKey) : undefined}
            selected={entry.key === selectedKey}
            onOpen={openEntry}
          />
        )
      }
    />
  );
}

function SectionHeader(props: {
  readonly entry: Extract<ChatsListEntry, { type: "section" }>;
  readonly margin: number;
  readonly nowMs: number;
}) {
  const gt = useGT();
  const m = useMessages();
  const locale = useLocale();
  const { section, open, hiddenUnread } = props.entry;
  const showYear =
    section.monthStartMs !== null &&
    new Date(section.monthStartMs).getFullYear() !== new Date(props.nowMs).getFullYear();
  const title = matterTimelineSectionLabel(
    { kind: section.kind, monthStartMs: section.monthStartMs, showYear },
    locale,
    m,
  );
  const content = (
    <>
      <MText variant="title3" weight="700" style={styles.fill} accessibilityRole="header">
        {title}
      </MText>
      {hiddenUnread ? (
        <View accessibilityLabel={gt("Unread chats inside")} style={styles.sectionUnread} />
      ) : null}
      {section.foldable ? (
        <MText variant="subheadline" color="secondaryLabel" tabular>
          {open ? null : String(section.items.length)}
        </MText>
      ) : null}
      {section.foldable ? (
        <MSymbol
          name={open ? "chevron.down" : "chevron.forward"}
          size={13}
          weight="semibold"
          color="tertiaryLabel"
        />
      ) : null}
    </>
  );
  const style = [styles.section, { paddingHorizontal: props.margin }];
  if (!section.foldable) return <View style={style}>{content}</View>;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={title}
      accessibilityState={{ expanded: open }}
      onPress={() => {
        selectionHaptic();
        setMatterTimelineFold(section.id, !open);
      }}
      style={style}
    >
      {content}
    </Pressable>
  );
}

function OfflineNotice() {
  const gt = useGT();
  const root = useMatterRootNavigation();
  const margin = useLayoutMargin();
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
        { marginHorizontal: margin, opacity: pressed ? 0.7 : 1 },
      ]}
    >
      <MSymbol name="wifi.exclamationmark" size={20} color="orange" />
      <View style={styles.fill}>
        <MText variant="subheadline" weight="600">
          {gt("Not connected")}
        </MText>
        <MText variant="footnote" color="secondaryLabel">
          {gt("Showing saved chats. Check your machines.")}
        </MText>
      </View>
      <MSymbol name="chevron.forward" size={13} weight="semibold" color="tertiaryLabel" />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  split: { flex: 1, flexDirection: "row" },
  listColumn: {
    borderRightWidth: StyleSheet.hairlineWidth,
    borderRightColor: MatterColors.separator,
  },
  noSelection: { flex: 1, justifyContent: "center" },
  empty: { paddingTop: 120 },
  section: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingTop: 20,
    paddingBottom: 6,
    minHeight: 44,
  },
  sectionUnread: { width: 8, height: 8, borderRadius: 4, backgroundColor: MatterColors.blue },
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
