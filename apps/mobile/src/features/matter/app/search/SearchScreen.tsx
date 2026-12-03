import type { EnvironmentId, ThreadId } from "@t3tools/contracts";
import { LegendList } from "@legendapp/list/react-native";
import { useGT } from "gt-react-native";
import { useLayoutEffect, useState } from "react";
import { View } from "react-native";

import { NativeScrollView } from "../../../../native/NativeScrollViewMarker";
import { startOpeningEnvironmentThread } from "../../../../state/threads";
import { ChatRow } from "../chats/ChatRow";
import { chatEntryFor, searchChats } from "../chats/chatsTimeline";
import { useChatsTimeline } from "../chats/useChatsTimeline";
import {
  useMatterNavigation,
  useMatterRootNavigation,
  type SearchStackParamList,
} from "../navigation/matterRoutes";
import { MEmptyState } from "../ui/MEmptyState";
import { MText } from "../ui/MText";
import { useLayoutMargin } from "../ui/tokens";

const RECENT_COUNT = 8;

/** The search tab: chats by title, project or branch; recent chats before you type. */
export function SearchScreen() {
  const gt = useGT();
  const navigation = useMatterNavigation<SearchStackParamList>();
  const root = useMatterRootNavigation();
  const margin = useLayoutMargin();
  const [query, setQuery] = useState("");
  const { items, nowMs, projectByKey } = useChatsTimeline();

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the search field is the native UISearchController, configured through the navigator's options
  useLayoutEffect(() => {
    navigation.setOptions({
      headerSearchBarOptions: {
        placeholder: gt("Chats, projects and branches"),
        onChangeText: (event) => setQuery(event.nativeEvent.text),
      },
    });
  }, [navigation, gt]);

  const trimmed = query.trim();
  const found = searchChats(items, trimmed);
  const shown = trimmed ? found : found.slice(0, RECENT_COUNT);
  const entries = shown.map((item, index) =>
    chatEntryFor(item, {
      nowMs,
      childNeedsYou: false,
      compact: false,
      last: index === shown.length - 1,
    }),
  );
  const openChat = (chat: (typeof entries)[number]) => {
    const { environmentId, threadId } = chat.item.ref;
    startOpeningEnvironmentThread(environmentId as EnvironmentId, threadId as ThreadId);
    root.navigate("Chat", { environmentId, threadId });
  };

  return (
    <LegendList
      renderScrollComponent={NativeScrollView}
      data={entries}
      estimatedItemSize={66}
      recycleItems={false}
      keyExtractor={(entry) => entry.key}
      contentInsetAdjustmentBehavior="automatic"
      keyboardDismissMode="on-drag"
      keyboardShouldPersistTaps="handled"
      style={{ flex: 1 }}
      ListHeaderComponent={
        entries.length > 0 ? (
          <MText
            variant="title3"
            weight="700"
            accessibilityRole="header"
            style={{ paddingHorizontal: margin, paddingTop: 12, paddingBottom: 6 }}
          >
            {trimmed ? gt("Chats") : gt("Recent")}
          </MText>
        ) : undefined
      }
      ListEmptyComponent={
        <View style={{ paddingTop: 120 }}>
          {trimmed ? (
            <MEmptyState
              symbol="magnifyingglass"
              title={gt("No Results for “{query}”", { query: trimmed })}
              description={gt("Check the spelling or try a project or branch name.")}
            />
          ) : (
            <MEmptyState
              symbol="magnifyingglass"
              title={gt("Search Chats")}
              description={gt("Find a chat by its title, project or branch.")}
            />
          )}
        </View>
      }
      renderItem={({ item: entry }) => (
        <ChatRow
          entry={entry}
          margin={margin}
          project={entry.item.projectKey ? projectByKey.get(entry.item.projectKey) : undefined}
          selected={false}
          onOpen={openChat}
        />
      )}
    />
  );
}
