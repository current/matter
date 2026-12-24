import { useAtomValue } from "@effect/atom-react";
import { Host, Picker, Text as SwiftText } from "@expo/ui/swift-ui";
import { pickerStyle, tag } from "@expo/ui/swift-ui/modifiers";
import { LegendList } from "@legendapp/list/react-native";
import { matterBotChat } from "@t3tools/client-runtime/matter/timeline-feed";
import type { EnvironmentProject } from "@t3tools/client-runtime/state/shell";
import type { EnvironmentId, MessageId, ThreadId } from "@t3tools/contracts";
import { useGT } from "gt-react-native";
import { use, useLayoutEffect, useMemo, useRef, useState } from "react";
import { ActivityIndicator, Pressable, StyleSheet, View } from "react-native";
import type { SearchBarCommands } from "react-native-screens";

import { scopedThreadKey } from "../../../../lib/scopedEntities";
import { NativeScrollView } from "../../../../native/NativeScrollViewMarker";
import {
  startOpeningEnvironmentThread,
  steadyNavigationThreadShellsAtom,
} from "../../../../state/threads";
import { useWorkspaceEnvironments } from "../../../../state/workspace";
import { requestThreadMessageJump } from "../../../threads/threadMessageJump";
import { useThreadListSearchMatches } from "../../../threads/useThreadListSearchMatches";
import { CustomSnoozeSheet } from "../../../threads/CustomSnoozeSheet";
import { useStableCallback } from "../../../../lib/useStableCallback";
import { CHAT_ROW_LEAD, ChatRow, closeOpenChatRow, type ChatEntry } from "../chats/ChatRow";
import { PageRows } from "../chats/ChatRowLine";
import { useChatRowActions } from "../chats/chatRowActions";
import { chatEntries, searchChats } from "../chats/chatsTimeline";
import { useChatsTimeline } from "../chats/useChatsTimeline";
import { PageHomeContext } from "../navigation/shellChrome";
import { useOpenChat } from "../navigation/useOpenChat";
import {
  useMatterNavigation,
  type ChatParams,
  type SearchStackParamList,
} from "../navigation/matterRoutes";
import { selectionHaptic } from "../ui/haptics";
import { MEmptyState } from "../ui/MEmptyState";
import { MSymbol } from "../ui/MSymbol";
import { MText } from "../ui/MText";
import {
  MatterColors,
  MatterSpace,
  useAccessibilityTextSize,
  useMatterGlyphScale,
  useMatterTint,
  usePageMargins,
  useUnderBarReach,
  type PageMargins,
} from "../ui/tokens";
import {
  addRecentSearch,
  clearRecentSearches,
  removeRecentSearch,
  useRecentSearches,
} from "./recentSearches";
import {
  buildSearchEntries,
  highlightParts,
  snippetText,
  type SearchEntry,
  type SearchHeaderKind,
  type SearchMessageHit,
  type SearchScope,
} from "./searchEntries";

const RECENT_CHATS = 8;
const NO_PROJECTS: ReadonlyArray<EnvironmentProject> = [];
const NO_ENVIRONMENT_LABELS: ReadonlyMap<EnvironmentId, string> = new Map();

/**
 * Search, opened from the chats' search capsule: chats by title, project or branch, and the
 * messages inside them from every connected machine. Before typing it lists recent searches
 * and recent chats; while typing, a scope picks chats, messages or both.
 */
export function SearchScreen() {
  const gt = useGT();
  const reach = useUnderBarReach();
  const navigation = useMatterNavigation<SearchStackParamList>();
  const openChat = useOpenChat();
  const margins = usePageMargins();
  const searchBar = useRef<SearchBarCommands>(null);
  // As a section opened from the drawer it mounts again once the page is home; only then the field
  // takes the keyboard, so it doesn't rise and drop during the slide.
  const focusOnOpen = use(PageHomeContext);
  const [query, setQuery] = useState("");
  const [scope, setScope] = useState<SearchScope>("all");
  const recentSearches = useRecentSearches();
  const { items, sources, nowMs, projectByKey, shellByKey } = useChatsTimeline(undefined, {
    pageArchived: false,
  });
  // A found chat offers what it does in the list, so an archived one can be unarchived here.
  const rowActions = useChatRowActions();
  const shells = useAtomValue(steadyNavigationThreadShellsAtom);
  const environments = useWorkspaceEnvironments();
  const environmentIds = useMemo(
    () =>
      environments
        .filter((environment) => environment.connectionState === "connected")
        .map((environment) => environment.environmentId),
    [environments],
  );
  const trimmed = query.trim();
  // Ranked by title alone, as Search shows no project or machine beside a match.
  const { search, searchMatches: matchByKey } = useThreadListSearchMatches({
    threads: shells,
    projects: NO_PROJECTS,
    environmentLabelsById: NO_ENVIRONMENT_LABELS,
    environmentIds,
    projectRefs: null,
    selectedThreadKey: null,
    query: scope === "chats" ? "" : trimmed,
  });

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the search field is the native UISearchController, configured through the navigator's options
  useLayoutEffect(() => {
    navigation.setOptions({
      // On the Chats page's grey, so the same rows sit on the same ground in both places.
      contentStyle: { backgroundColor: MatterColors.groupedBackground },
      headerSearchBarOptions: {
        ref: searchBar,
        placeholder: gt`Chats and Messages`,
        placement: "stacked",
        hideWhenScrolling: false,
        autoFocus: focusOnOpen,
        onChangeText: (event) => setQuery(event.nativeEvent.text),
        onSearchButtonPress: (event) => addRecentSearch(event.nativeEvent.text),
        // iOS clears the field without a text change when the search ends, by Cancel or its ×.
        onCancelButtonPress: () => setQuery(""),
        onClose: () => setQuery(""),
      },
    });
  }, [navigation, gt, focusOnOpen]);

  const itemByKey = useMemo(() => new Map(items.map((item) => [item.key, item])), [items]);
  const messages = useMemo(
    () =>
      [...matchByKey.values()].flatMap((match): SearchMessageHit[] => {
        const item = itemByKey.get(scopedThreadKey(match.environmentId, match.threadId));
        // A match in a bot's Main or topic opens that chat, which is the bot's own page; one in a
        // room delivery or a bot's subagent has no page of its own and is left out.
        return item &&
          item.parentKey === null &&
          (item.botId == null || matterBotChat(item)?.key === item.key)
          ? [
              {
                item,
                snippet: snippetText(match.snippet),
                messageId: match.messageId ?? null,
              },
            ]
          : [];
      }),
    [matchByKey, itemByKey],
  );
  const recentChats = useMemo(() => searchChats(items, "").slice(0, RECENT_CHATS), [items]);
  const entries = buildSearchEntries({
    query: trimmed,
    scope,
    recentSearches,
    recentChats,
    chats: trimmed ? searchChats(items, trimmed) : [],
    messages,
    messagesPending: search.isPending,
    messagesFailed: search.failed,
  });

  const open = (chat: ChatParams, messageId: string | null) => {
    if (trimmed) addRecentSearch(trimmed);
    const environmentId = chat.environmentId as EnvironmentId;
    const threadId = chat.threadId as ThreadId;
    if (messageId) {
      requestThreadMessageJump(scopedThreadKey(environmentId, threadId), messageId as MessageId);
    }
    startOpeningEnvironmentThread(environmentId, threadId);
    // Beside the sidebar or under the drawer the chat replaces this page; under the Tab Bar it
    // pushes over it.
    openChat(chat);
  };
  const { entryFor } = useMemo(() => chatEntries(items, nowMs, sources), [items, nowMs, sources]);
  const messageIds = new Map(messages.map((hit) => [hit.item.key, hit.messageId]));
  const openChatRow = useStableCallback((chat: ChatEntry) => open(chat.item.ref, null));
  const openMessage = useStableCallback((chat: ChatEntry) =>
    open(chat.item.ref, messageIds.get(chat.key) ?? null),
  );
  const runAction = useStableCallback(rowActions.run);
  const projectFor = (item: SearchMessageHit["item"]) =>
    item.projectKey ? projectByKey.get(item.projectKey) : undefined;
  const searchAgain = (recent: string) => {
    selectionHaptic();
    searchBar.current?.setText(recent);
    setQuery(recent);
  };

  return (
    <PageRows>
      <LegendList
        renderScrollComponent={NativeScrollView}
        data={entries}
        estimatedItemSize={80}
        extraData={`${trimmed}:${scope}`}
        recycleItems={false}
        keyExtractor={(entry) => entry.key}
        contentInsetAdjustmentBehavior="automatic"
        keyboardDismissMode="on-drag"
        keyboardShouldPersistTaps="handled"
        onScrollBeginDrag={closeOpenChatRow}
        style={[styles.fill, reach.frame]}
        contentContainerStyle={reach.content}
        ListHeaderComponent={
          trimmed ? <ScopePicker scope={scope} onChange={setScope} margins={margins} /> : undefined
        }
        ListEmptyComponent={
          <View style={styles.empty}>
            {trimmed ? (
              <MEmptyState
                symbol="magnifyingglass"
                title={gt`No Results for “${{ query: trimmed }}”`}
                description={gt`Check the spelling or try a project or branch name.`}
              />
            ) : (
              <MEmptyState
                symbol="magnifyingglass"
                title={gt`Search Chats`}
                description={gt`Find a chat by its title, project, branch or messages.`}
              />
            )}
          </View>
        }
        renderItem={({
          item: entry,
          index,
        }: {
          readonly item: SearchEntry;
          readonly index: number;
        }) => {
          switch (entry.type) {
            case "header":
              return <SearchHeader kind={entry.kind} margins={margins} />;
            case "recent":
              return (
                <RecentSearchRow
                  query={entry.query}
                  margins={margins}
                  onPress={() => searchAgain(entry.query)}
                  onRemove={() => removeRecentSearch(entry.query)}
                />
              );
            case "status":
              return <SearchStatusRow kind={entry.kind} margins={margins} />;
            case "chat":
              return (
                <ChatRow
                  separator={entries[index + 1]?.type === entry.type}
                  entry={entryFor(entry.item, false)}
                  margins={margins}
                  ground={MatterColors.groupedBackground}
                  project={projectFor(entry.item)}
                  selected={false}
                  onOpen={openChatRow}
                  shell={shellByKey.get(entry.item.key)}
                  actionsFor={rowActions.actionsFor}
                  onAction={runAction}
                />
              );
            case "message":
              return (
                <ChatRow
                  separator={entries[index + 1]?.type === entry.type}
                  entry={entryFor(entry.hit.item, false)}
                  margins={margins}
                  ground={MatterColors.groupedBackground}
                  project={projectFor(entry.hit.item)}
                  selected={false}
                  shell={shellByKey.get(entry.hit.item.key)}
                  // A bot's chat is managed from the bot, never pinned or archived as a chat.
                  actionsFor={entry.hit.item.botId == null ? rowActions.actionsFor : undefined}
                  onAction={runAction}
                  detail={<Snippet text={entry.hit.snippet} query={search.query} />}
                  detailLabel={entry.hit.snippet}
                  onOpen={openMessage}
                />
              );
          }
        }}
      />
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
    </PageRows>
  );
}

/** Mail's scope bar under the search field: a native segmented control. */
function ScopePicker(props: {
  readonly scope: SearchScope;
  readonly onChange: (scope: SearchScope) => void;
  readonly margins: PageMargins;
}) {
  const gt = useGT();
  const tint = useMatterTint();
  const choices: ReadonlyArray<{ readonly value: SearchScope; readonly label: string }> = [
    { value: "all", label: gt({ context: "search scope: chats and messages" })`All` },
    { value: "chats", label: gt({ context: "search scope: chat titles" })`Chats` },
    { value: "messages", label: gt({ context: "search scope: message text" })`Messages` },
  ];
  return (
    <View
      style={[styles.scope, { paddingLeft: props.margins.left, paddingRight: props.margins.right }]}
    >
      <Host matchContents={{ vertical: true }} seedColor={tint} style={styles.stretch}>
        <Picker
          label={gt`Search in`}
          selection={props.scope}
          onSelectionChange={(value: SearchScope | null) => {
            if (value === null) return;
            selectionHaptic();
            props.onChange(value);
          }}
          modifiers={[pickerStyle("segmented")]}
        >
          {choices.map((choice) => (
            <SwiftText key={choice.value} modifiers={[tag(choice.value)]}>
              {choice.label}
            </SwiftText>
          ))}
        </Picker>
      </Host>
    </View>
  );
}

function SearchHeader(props: { readonly kind: SearchHeaderKind; readonly margins: PageMargins }) {
  const gt = useGT();
  const tint = useMatterTint();
  const title =
    props.kind === "recentSearches"
      ? gt`Recent Searches`
      : props.kind === "recentChats"
        ? gt`Recent Chats`
        : props.kind === "chats"
          ? gt({ context: "search results section: chats by title" })`Chats`
          : gt({ context: "search results section: messages" })`Messages`;
  return (
    <View
      style={[
        styles.header,
        { paddingLeft: props.margins.left, paddingRight: props.margins.right },
      ]}
    >
      <MText variant="headline" accessibilityRole="header" style={styles.fill}>
        {title}
      </MText>
      {props.kind === "recentSearches" ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={gt`Clear Recent Searches`}
          onPress={() => {
            selectionHaptic();
            clearRecentSearches();
          }}
          style={styles.headerAction}
        >
          <MText variant="subheadline" style={{ color: tint }}>
            {gt({ context: "removes every recent search" })`Clear`}
          </MText>
        </Pressable>
      ) : null}
    </View>
  );
}

function RecentSearchRow(props: {
  readonly query: string;
  readonly margins: PageMargins;
  readonly onPress: () => void;
  readonly onRemove: () => void;
}) {
  const gt = useGT();
  const glyph = 17 * useMatterGlyphScale();
  const tint = useMatterTint();
  return (
    <View style={[styles.recent, { paddingLeft: props.margins.left }]}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={props.query}
        accessibilityHint={gt`Searches for this again`}
        onPress={props.onPress}
        style={({ pressed }) => [styles.recentMain, { opacity: pressed ? 0.6 : 1 }]}
      >
        <View style={[styles.recentIcon, { width: Math.max(CHAT_ROW_LEAD.width, glyph) }]}>
          <MSymbol name="clock.arrow.circlepath" size={glyph} tintColor={tint} />
        </View>
        <MText style={[styles.fill, { color: tint }]}>{props.query}</MText>
      </Pressable>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={gt`Remove “${{ query: props.query }}”`}
        onPress={props.onRemove}
        style={[styles.remove, { marginRight: props.margins.right - 13 }]}
      >
        <MSymbol name="xmark" size={13} weight="semibold" color="tertiaryLabel" />
      </Pressable>
    </View>
  );
}

function SearchStatusRow(props: {
  readonly kind: "searching" | "failed";
  readonly margins: PageMargins;
}) {
  const gt = useGT();
  return (
    <View
      style={[
        styles.status,
        { paddingLeft: props.margins.left, paddingRight: props.margins.right },
      ]}
    >
      {props.kind === "searching" ? <ActivityIndicator /> : null}
      <MText variant="subheadline" color="secondaryLabel" style={styles.fill}>
        {props.kind === "searching"
          ? gt`Searching messages…`
          : gt`Couldn’t search messages. Check that your machines are connected.`}
      </MText>
    </View>
  );
}

/** A message snippet with the searched words in the primary ink and semibold. */
function Snippet(props: { readonly text: string; readonly query: string }) {
  const large = useAccessibilityTextSize();
  return (
    <MText variant="rowDetail" numberOfLines={large ? 4 : 2}>
      {highlightParts(props.text, props.query).map((part) =>
        part.match ? (
          <MText key={part.start} variant="rowDetail" weight="600" color="label">
            {part.text}
          </MText>
        ) : (
          part.text
        ),
      )}
    </MText>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  stretch: { flex: 1, alignSelf: "stretch" },
  // Above the keyboard search keeps up, not the middle of the page.
  empty: { paddingTop: 120 },
  scope: { flexDirection: "row", paddingTop: 4, paddingBottom: 8 },
  header: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingTop: 18,
    paddingBottom: 4,
    minHeight: MatterSpace.hit,
  },
  headerAction: {
    minHeight: MatterSpace.hit,
    minWidth: MatterSpace.hit,
    justifyContent: "center",
    alignItems: "flex-end",
  },
  recent: { flexDirection: "row", alignItems: "center", minHeight: MatterSpace.hit },
  recentMain: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    gap: CHAT_ROW_LEAD.gap,
    minHeight: MatterSpace.hit,
    paddingVertical: 8,
  },
  recentIcon: { alignItems: "center" },
  remove: {
    width: MatterSpace.hit,
    height: MatterSpace.hit,
    alignItems: "center",
    justifyContent: "center",
  },
  status: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    minHeight: MatterSpace.hit,
    paddingVertical: 8,
  },
});
