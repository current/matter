import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts";
import { LegendList } from "@legendapp/list/react-native";
import { useGT } from "gt-react-native";
import { useLayoutEffect } from "react";
import { StyleSheet, View } from "react-native";

import { NativeScrollView } from "../../../../native/NativeScrollViewMarker";
import { environmentThreadDetails, useEnvironmentThread } from "../../../../state/threads";
import { MATTER_CHAT_CARDS, type MatterChatCard } from "./cards";
import {
  useMatterNavigation,
  useMatterRoute,
  type ChatParams,
  type MatterRootParamList,
} from "../navigation/matterRoutes";
import { MEmptyState } from "../ui/MEmptyState";
import { MPlaceholderNote } from "../ui/MPlaceholder";
import { MText } from "../ui/MText";
import { MatterColors, useLayoutMargin } from "../ui/tokens";

/** The pushed chat. Phase 2 (package B) replaces the body with the native timeline and composer. */
export function ChatScreen() {
  const route = useMatterRoute<MatterRootParamList, "Chat">();
  const navigation = useMatterNavigation();
  const title = useChatTitle(route.params);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the native bar's title follows the loaded thread
  useLayoutEffect(() => {
    navigation.setOptions({ title: title ?? "" });
  }, [navigation, title]);

  return <ChatView chat={route.params} />;
}

function useChatTitle(chat: ChatParams): string | null {
  const thread = useAtomValue(
    environmentThreadDetails.threadAtom({
      environmentId: chat.environmentId as EnvironmentId,
      threadId: chat.threadId as ThreadId,
    }),
  );
  return thread?.projection.thread.title ?? null;
}

/**
 * A chat's messages, read only, until the native timeline lands. Shared by the pushed screen and
 * the regular-width split, which has no bar of its own.
 */
export function ChatView(props: { readonly chat: ChatParams }) {
  const gt = useGT();
  const margin = useLayoutMargin();
  const environmentId = props.chat.environmentId as EnvironmentId;
  const threadId = props.chat.threadId as ThreadId;
  // Subscribing keeps the thread loaded and streaming while it is open.
  useEnvironmentThread(environmentId, threadId);
  const items = useAtomValue(
    environmentThreadDetails.visibleTurnItemsAtom({ environmentId, threadId }),
  );
  const messages = items.flatMap((entry): ReadonlyArray<ChatRowValue> => {
    const item = entry.item;
    const Card = MATTER_CHAT_CARDS[item.type];
    if (Card) return [{ id: item.id, mine: false, text: "", Card }];
    if (item.type === "user_message" && item.text.trim().length > 0) {
      return [{ id: item.id, mine: true, text: item.text, Card: null }];
    }
    if (item.type === "assistant_message" && item.text.trim().length > 0) {
      return [{ id: item.id, mine: false, text: item.text, Card: null }];
    }
    return [];
  });
  return (
    <LegendList
      renderScrollComponent={NativeScrollView}
      data={messages}
      estimatedItemSize={80}
      recycleItems={false}
      keyExtractor={(message) => message.id}
      contentInsetAdjustmentBehavior="automatic"
      initialScrollAtEnd
      maintainScrollAtEnd
      style={{ flex: 1, backgroundColor: MatterColors.background }}
      contentContainerStyle={{ paddingHorizontal: margin, paddingVertical: 12 }}
      ListEmptyComponent={
        <View style={styles.empty}>
          <MEmptyState
            symbol="bubble.left"
            title={gt("No Messages Yet")}
            description={gt("Messages in this chat show up here.")}
          />
        </View>
      }
      ListFooterComponent={
        <MPlaceholderNote
          description={gt("Replying, approvals and the work log are coming to this interface.")}
        />
      }
      renderItem={({ item: message }) =>
        message.Card ? (
          <message.Card itemId={message.id} />
        ) : (
          <View style={message.mine ? styles.mine : styles.theirs}>
            <MText selectable color="label">
              {message.text}
            </MText>
          </View>
        )
      }
    />
  );
}

type ChatRowValue = {
  readonly id: string;
  readonly mine: boolean;
  readonly text: string;
  readonly Card: MatterChatCard | null;
};

const styles = StyleSheet.create({
  mine: {
    alignSelf: "flex-end",
    marginBottom: 12,
    maxWidth: "85%",
    paddingHorizontal: 14,
    paddingVertical: 9,
    borderRadius: 20,
    borderCurve: "continuous",
    backgroundColor: MatterColors.secondaryFill,
  },
  theirs: { alignSelf: "stretch", marginBottom: 12 },
  empty: { paddingTop: 120, paddingBottom: 24 },
});
