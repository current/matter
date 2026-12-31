import type { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { LegendList } from "@legendapp/list/react-native";
import { useFocusEffect } from "@react-navigation/native";
import { useGT } from "gt-react-native";
import { useCallback } from "react";
import { StyleSheet, View } from "react-native";

import { RefreshControl } from "../../../../components/ui/RefreshControl";
import { useStableCallback } from "../../../../lib/useStableCallback";
import { NativeScrollView } from "../../../../native/NativeScrollViewMarker";
import { startOpeningEnvironmentThread } from "../../../../state/threads";
import { ChatRow, ChatRowsLoading, closeOpenChatRow, type ChatEntry } from "../chats/ChatRow";
import { useOpenChat } from "../navigation/useOpenChat";
import { MachineNotes } from "../tasks/MachineNotes";
import { MachinesAway, useMachinesReach } from "../tasks/MachinesAway";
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
  const barReach = useUnderBarReach();
  const reach = useMachinesReach();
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
  // A machine that is away never answers, so only the connected ones hold the list back.
  const unread = (state: "loading" | "failed") =>
    reach.connected.flatMap(({ environmentId }) =>
      hidden.unanswered.get(environmentId) === state ? [environmentId] : [],
    );
  const failed = unread("failed");
  const missing = reach.missingLines(new Set(failed));
  const empty =
    reach.connected.length === 0 ? (
      <MachinesAway
        none={gt`Connect a machine to see its chats.`}
        offline={gt`It may be asleep. Its chats come back when it is on.`}
        loading={<ChatRowsLoading margins={margins} />}
      />
    ) : reach.connecting || unread("loading").length > 0 ? (
      <ChatRowsLoading margins={margins} />
    ) : failed.length > 0 ? (
      <View style={styles.empty}>
        <MEmptyState
          symbol="exclamationmark.triangle"
          title={gt`Couldn’t Load Archived Chats`}
          description={reach.missing(new Set(failed))}
        >
          <MButton title={gt`Try Again`} variant="tinted" size="small" onPress={refresh} />
        </MEmptyState>
      </View>
    ) : (
      <View style={styles.empty}>
        <MEmptyState
          symbol="eye.slash"
          title={
            reach.note === null
              ? gt`No Archived Chats`
              : gt`No Archived Chats on ${{ machines: reach.connectedNames }}`
          }
          description={
            reach.note ??
            gt`Chats you archive leave every list and wait here until you unarchive them.`
          }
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
      style={[styles.fill, barReach.frame]}
      contentContainerStyle={[styles.content, barReach.content]}
      ListEmptyComponent={empty}
      // Under the rows: a machine that drops out must not move them.
      ListFooterComponent={
        hidden.entries.length > 0 && missing.length > 0 ? (
          <View style={styles.notes}>
            <MachineNotes notes={missing.map((text) => ({ key: text, text }))} />
          </View>
        ) : null
      }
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
  notes: { paddingTop: 20 },
});
