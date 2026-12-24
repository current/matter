import type { EnvironmentId, ThreadId } from "@t3tools/contracts";
import { LegendList } from "@legendapp/list/react-native";
import { useFocusEffect } from "@react-navigation/native";
import { useGT } from "gt-react-native";
import { useCallback } from "react";
import { ActivityIndicator, StyleSheet, View } from "react-native";

import { RefreshControl } from "../../../../components/ui/RefreshControl";
import { useStableCallback } from "../../../../lib/useStableCallback";
import { NativeScrollView } from "../../../../native/NativeScrollViewMarker";
import { startOpeningEnvironmentThread } from "../../../../state/threads";
import { ChatRow, closeOpenChatRow, type ChatEntry } from "../chats/ChatRow";
import { useOpenChat } from "../navigation/useOpenChat";
import { MButton } from "../ui/MButton";
import { MEmptyState } from "../ui/MEmptyState";
import { MatterColors, usePageMargins, useUnderBarReach } from "../ui/tokens";
import { useHiddenChatActions, useHiddenChats } from "./useHiddenChats";

/**
 * Hidden chats from every saved machine, most recently hidden first. They are in no other list,
 * so this page reads them from the server each time it shows; a swipe or long press unhides one,
 * which sends it back to Chats. Copy uses upstream's words: the rebrand reads "Archive" as Hide.
 */
export function HiddenScreen() {
  const gt = useGT();
  const reach = useUnderBarReach();
  const openChat = useOpenChat();
  const margins = usePageMargins();
  const hidden = useHiddenChats();
  const actions = useHiddenChatActions();
  const { refresh } = hidden;
  useFocusEffect(useCallback(() => refresh(), [refresh]));

  const runAction = useStableCallback(actions.run);
  const open = useStableCallback((chat: ChatEntry) => {
    const { environmentId, threadId } = chat.item.ref;
    startOpeningEnvironmentThread(environmentId as EnvironmentId, threadId as ThreadId);
    openChat({ environmentId, threadId });
  });
  const empty =
    hidden.loading && hidden.entries.length === 0 ? (
      <View style={styles.empty}>
        <ActivityIndicator />
      </View>
    ) : hidden.failed ? (
      <View style={styles.empty}>
        <MEmptyState
          symbol="exclamationmark.triangle"
          title={gt`Couldn’t Load Archived Chats`}
          description={gt`Check that your machines are online, then try again.`}
        >
          <MButton title={gt`Try Again`} variant="tinted" size="small" onPress={refresh} />
        </MEmptyState>
      </View>
    ) : (
      <View style={styles.empty}>
        <MEmptyState
          symbol="eye.slash"
          title={gt`No Archived Chats`}
          description={gt`Chats you archive leave every list and wait here until you unarchive them.`}
        />
      </View>
    );

  return (
    <LegendList
      renderScrollComponent={NativeScrollView}
      data={hidden.entries}
      estimatedItemSize={48}
      recycleItems={false}
      keyExtractor={(entry) => entry.key}
      contentInsetAdjustmentBehavior="automatic"
      onScrollBeginDrag={closeOpenChatRow}
      refreshControl={<RefreshControl refreshing={false} onRefresh={refresh} />}
      style={[styles.fill, reach.frame]}
      contentContainerStyle={[styles.content, reach.content]}
      ListEmptyComponent={empty}
      renderItem={({ item: entry, index }) => {
        const shell = hidden.shellByKey.get(entry.key);
        return (
          <ChatRow
            separator={hidden.entries[index + 1] !== undefined}
            entry={entry}
            margins={margins}
            ground={MatterColors.groupedBackground}
            project={
              entry.item.projectKey ? hidden.projectByKey.get(entry.item.projectKey) : undefined
            }
            selected={false}
            onOpen={open}
            shell={shell && actions.allows(shell) ? shell : undefined}
            actionsFor={actions.actionsFor}
            onAction={runAction}
          />
        );
      }}
    />
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  content: { paddingTop: 8 },
  empty: { paddingTop: 120 },
});
