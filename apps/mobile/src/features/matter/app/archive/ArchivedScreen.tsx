import type { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { LegendList } from "@legendapp/list/react-native";
import { useGT } from "gt-react-native";
import { useCallback } from "react";
import { PlatformColor, Pressable, StyleSheet, View } from "react-native";

import { useStableCallback } from "../../../../lib/useStableCallback";
import { NativeScrollView } from "../../../../native/NativeScrollViewMarker";
import { startOpeningEnvironmentThread } from "../../../../state/threads";
import { useFailedShellEnvironments, useWorkspaceState } from "../../../../state/workspace";
import { useRetryEnvironment } from "../../../connection/useRetryEnvironment";
import {
  CHAT_ROW_LEAD,
  ChatRow,
  ChatRowsLoading,
  closeOpenChatRow,
  type ChatEntry,
} from "../chats/ChatRow";
import { ShowMoreRow } from "../chats/ChatsListParts";
import { useChatRowActions } from "../chats/chatRowActions";
import { useChatsTimeline } from "../chats/useChatsTimeline";
import { useMatterNavigation } from "../navigation/matterRoutes";
import { useOpenChat } from "../navigation/useOpenChat";
import { MachinesAway, useMachinesReach } from "../tasks/MachinesAway";
import { MButton } from "../ui/MButton";
import { MEmptyState } from "../ui/MEmptyState";
import { MGlyph } from "../ui/MGlyph";
import { MSymbol } from "../ui/MSymbol";
import { MText } from "../ui/MText";
import { MatterColors, usePageMargins, useUnderBarReach, type PageMargins } from "../ui/tokens";
import { archivedPageEntries } from "./archivedChats";
import type { ArchivePagesParamList } from "./routes";

type ActionsFor = ReturnType<typeof useChatRowActions>["actionsFor"];

/**
 * Archived chats, newest first, as the Timeline's Archived section lists them: older ones page in
 * from each machine with Show more. A swipe or long press unarchives one; Hidden chats are a row
 * above, since a hidden chat is put away further still. Copy uses upstream's words: the rebrand
 * reads "Settle" as Archive and "Archive" as Hide.
 */
export function ArchivedScreen() {
  const gt = useGT();
  const navigation = useMatterNavigation<ArchivePagesParamList>();
  const openChat = useOpenChat();
  const margins = usePageMargins();
  const barReach = useUnderBarReach();
  const timeline = useChatsTimeline(undefined, { archivedOpen: true });
  const { entries, archived, shellByKey, projectByKey } = timeline;
  const { rows: listed } = archivedPageEntries(entries);
  // With no chat to show yet, its Show More row alone would hide which machine is missing.
  const rows =
    (archived.loading || archived.failed) && listed.every((entry) => entry.type === "more")
      ? []
      : listed;
  const reach = useMachinesReach();
  const { state: workspace } = useWorkspaceState();
  const unsynced = useFailedShellEnvironments();
  const retry = useRetryEnvironment();
  const rowActions = useChatRowActions();
  const { actionsFor: rowActionsFor } = rowActions;
  // Rows draw at full strength here (`archivedPageEntries`), but every one is archived.
  const actionsFor = useCallback<ActionsFor>(
    (thread, state) => rowActionsFor(thread, { ...state, settled: true }),
    [rowActionsFor],
  );
  const runAction = useStableCallback(rowActions.run);
  const open = useStableCallback((chat: ChatEntry) => {
    const { environmentId, threadId } = chat.item.ref;
    startOpeningEnvironmentThread(environmentId as EnvironmentId, threadId as ThreadId);
    openChat({ environmentId, threadId });
  });

  return (
    <View style={styles.fill}>
      <LegendList
        renderScrollComponent={NativeScrollView}
        data={rows}
        estimatedItemSize={48}
        extraData={`${archived.loading}:${archived.failed}`}
        recycleItems={false}
        keyExtractor={(entry) => entry.key}
        contentInsetAdjustmentBehavior="automatic"
        onScrollBeginDrag={closeOpenChatRow}
        style={[styles.fill, barReach.frame]}
        contentContainerStyle={barReach.content}
        ListHeaderComponent={
          <HiddenChatsRow
            title={gt`Archived Chats`}
            margins={margins}
            onPress={() => navigation.navigate("Hidden")}
          />
        }
        ListEmptyComponent={
          reach.connected.length === 0 ? (
            <MachinesAway
              none={gt`Connect a machine to see its chats.`}
              offline={gt`It may be asleep. Its chats come back when it is on.`}
              loading={<ChatRowsLoading margins={margins} />}
            />
          ) : !timeline.loaded ||
            archived.loading ||
            reach.connecting ||
            workspace.hasSyncingConnectedEnvironment ? (
            <ChatRowsLoading margins={margins} />
          ) : archived.failed || unsynced.length > 0 ? (
            <View style={styles.empty}>
              <MEmptyState
                symbol="exclamationmark.triangle"
                title={gt`Couldn’t Load Settled Chats`}
                description={reach.missing(new Set([...archived.failedEnvironments, ...unsynced]))}
              >
                <MButton
                  title={gt`Try Again`}
                  variant="tinted"
                  size="small"
                  onPress={() => {
                    archived.showMore();
                    for (const environmentId of unsynced) void retry(environmentId);
                  }}
                />
              </MEmptyState>
            </View>
          ) : (
            <View style={styles.empty}>
              <MEmptyState
                symbol="archivebox"
                title={
                  reach.note === null
                    ? gt`No Settled Chats`
                    : gt`No Settled Chats on ${{ machines: reach.connectedNames }}`
                }
                description={reach.note ?? gt`Chats you settle wait here until you unsettle them.`}
              />
            </View>
          )
        }
        renderItem={({ item: entry, index }) =>
          entry.type === "more" ? (
            <ShowMoreRow
              hidden={entry.hidden}
              loading={archived.loading}
              failed={archived.failed}
              margins={margins}
              onPress={archived.showMore}
            />
          ) : (
            <ChatRow
              separator={rows[index + 1]?.type === "chat"}
              entry={entry}
              margins={margins}
              ground={MatterColors.groupedBackground}
              project={entry.item.projectKey ? projectByKey.get(entry.item.projectKey) : undefined}
              selected={false}
              onOpen={open}
              shell={shellByKey.get(entry.key)}
              actionsFor={actionsFor}
              onAction={runAction}
            />
          )
        }
      />
    </View>
  );
}

/** Hidden chats are put away further still: a row on the list's own edges, above the chats. */
function HiddenChatsRow(props: {
  readonly title: string;
  readonly margins: PageMargins;
  readonly onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      onPress={props.onPress}
      style={[
        styles.hiddenRow,
        { paddingLeft: props.margins.left, paddingRight: props.margins.right },
      ]}
    >
      {({ pressed }) => (
        <>
          {pressed ? (
            <View
              style={[StyleSheet.absoluteFill, { backgroundColor: PlatformColor("systemGray5") }]}
            />
          ) : null}
          <View style={styles.hiddenGlyph}>
            <MGlyph name="hide" size={20} color="secondaryLabel" />
          </View>
          <MText style={styles.fill} numberOfLines={1}>
            {props.title}
          </MText>
          <MSymbol name="chevron.right" size={13} weight="semibold" color="tertiaryLabel" />
        </>
      )}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  hiddenRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: CHAT_ROW_LEAD.gap,
    minHeight: 48,
    marginBottom: 16,
  },
  // The chat rows' icon column, so the title starts on their text edge.
  hiddenGlyph: { width: CHAT_ROW_LEAD.width, alignItems: "center" },
  empty: { paddingTop: 80 },
});
