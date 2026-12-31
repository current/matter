import { AuthOrchestrationReadScope } from "@t3tools/contracts/auth";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import {
  MATTER_ROOM_THREAD_PREFIX,
  parseMatterBotRoomDelivery,
} from "@t3tools/contracts/matterBotRooms";
import { useGT } from "gt-react-native";
import { use, useEffect, useRef, useState, type ComponentRef } from "react";
import { Pressable, StyleSheet, View } from "react-native";

import { readEnvironmentScope } from "../../../../state/session";
import { useMatterRootNavigation } from "../navigation/matterRoutes";
import { selectionHaptic, tapHaptic } from "../ui/haptics";
import { MSymbol } from "../ui/MSymbol";
import { MText } from "../ui/MText";
import { MatterColors, useMatterTint } from "../ui/tokens";
import { BUBBLE_COLOR } from "./chatColors";
import { ChatColumnContext, useChatTranscript } from "./ChatTranscriptContext";

export function useOpenDiscussion(environmentId: EnvironmentId) {
  const root = useMatterRootNavigation();
  return (roomId: string) => {
    if (!readEnvironmentScope(environmentId, AuthOrchestrationReadScope)) return;
    tapHaptic();
    const state = root.getState();
    const previous = state?.routes[state.index - 1];
    if (
      previous?.name === "BotRoom" &&
      previous.params &&
      "environmentId" in previous.params &&
      "roomId" in previous.params &&
      previous.params.environmentId === environmentId &&
      previous.params.roomId === roomId
    ) {
      root.goBack();
      return;
    }
    root.navigate("BotRoom", { environmentId, roomId });
  };
}

const BUBBLE_MAX_FRACTION = 0.8;
const LATEST_LINES = 4;

/** Whether a user message is a room's turn as its bot received it, which the chat shows folded. */
export function isRoomDelivery(text: string): boolean {
  return text.startsWith("<matter_room ") && parseMatterBotRoomDelivery(text) !== null;
}

/**
 * A room's turn in its bot's chat, as the Mac folds it: "From <room>" over the newest room
 * message, with the whole prompt (transcript and instructions) behind Show Context. The room's
 * name opens the room.
 */
export function ChatRoomDeliveryRow(props: { readonly text: string }) {
  const gt = useGT();
  const tint = useMatterTint();
  const transcript = useChatTranscript();
  const openDiscussion = useOpenDiscussion(transcript.environmentId);
  const [expanded, setExpanded] = useState(false);
  const row = useRef<ComponentRef<typeof View>>(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- scrolls the native list once the context has opened
  useEffect(() => {
    // The prompt is long: its start and Hide Context stay in view, the rest reads on down.
    if (expanded && row.current) transcript.onReveal(row.current);
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- once per opening
  }, [expanded]);
  const delivery = parseMatterBotRoomDelivery(props.text);
  if (delivery === null) return null;
  // The room's own words for the reader of this chat.
  const latest = delivery.latest?.startsWith("the user: ")
    ? gt`You: ${{ text: delivery.latest.slice("the user: ".length) }}`
    : delivery.latest;
  const from = gt`From ${{ room: delivery.title }}`;
  const toggleTitle = expanded ? gt`Hide Context` : gt`Show Context`;
  const toggle = () => {
    selectionHaptic();
    setExpanded((open) => !open);
  };
  const roomId = transcript.threadId.startsWith(MATTER_ROOM_THREAD_PREFIX)
    ? transcript.discussionId
    : delivery.roomId;
  const maxWidth = Math.round(use(ChatColumnContext).width * BUBBLE_MAX_FRACTION);
  return (
    <View ref={row} collapsable={false} style={styles.row}>
      <Pressable
        accessibilityRole="link"
        accessibilityLabel={gt`${{ from }}. Open room`}
        hitSlop={{ top: 14, bottom: 8, left: 16, right: 12 }}
        disabled={!roomId}
        onPress={() => roomId && openDiscussion(roomId)}
        style={({ pressed }) => [styles.from, { maxWidth }, pressed ? styles.pressed : null]}
      >
        <MSymbol name="person.2.fill" size={12} tintColor={tint} />
        <MText
          variant="footnote"
          weight="500"
          numberOfLines={1}
          style={[styles.shrink, { color: tint }]}
        >
          {from}
        </MText>
        <MSymbol name="chevron.forward" size={10} weight="semibold" tintColor={tint} />
      </Pressable>
      <View style={[styles.bubble, { maxWidth }, expanded ? { width: maxWidth } : null]}>
        {/* To VoiceOver the message and its control are one button whose double tap shows or
            hides the context; the context it opens is the next element, read on its own, as the
            Mac's disclosure leaves its prompt outside the button. */}
        <View
          accessible
          accessibilityRole="button"
          accessibilityLabel={latest ? gt`${{ from }}: ${{ message: latest }}` : from}
          accessibilityHint={toggleTitle}
          accessibilityState={{ expanded }}
          onAccessibilityTap={toggle}
          style={styles.head}
        >
          {latest ? (
            <MText
              style={[
                styles.latest,
                {
                  fontSize: transcript.markdownStyle.fontSize,
                  lineHeight: transcript.markdownStyle.lineHeight,
                },
              ]}
              // Capped open too: the context below holds the whole message, and a long one would
              // push Hide Context and the context's start out of view.
              numberOfLines={LATEST_LINES}
            >
              {latest}
            </MText>
          ) : null}
          {/* Above the prompt, so the control stays where it was pressed when the prompt opens. */}
          <Pressable
            accessible={false}
            hitSlop={{ top: 12, bottom: 12, left: 16, right: 16 }}
            onPress={toggle}
            style={styles.toggle}
          >
            <MText variant="subheadline" weight="600" style={{ color: tint }}>
              {toggleTitle}
            </MText>
          </Pressable>
        </View>
        {expanded ? (
          <MText
            selectable
            accessible
            accessibilityLabel={gt`Context the bot received: ${{ text: props.text }}`}
            variant="footnote"
            style={styles.context}
          >
            {props.text}
          </MText>
        ) : null}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  row: { alignItems: "flex-end", gap: 6 },
  from: { flexDirection: "row", alignItems: "center", gap: 5, paddingRight: 4 },
  pressed: { opacity: 0.5 },
  shrink: { flexShrink: 1 },
  bubble: {
    backgroundColor: BUBBLE_COLOR,
    borderRadius: 20,
    borderCurve: "continuous",
    paddingHorizontal: 14,
    paddingVertical: 9,
    gap: 6,
  },
  head: { gap: 6 },
  latest: { color: MatterColors.label },
  context: {
    // Quieter than the message, and 4.5:1 on both bubble greys.
    color: MatterColors.secondaryInk,
    marginTop: 2,
    paddingTop: 8,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: MatterColors.separator,
  },
  toggle: { alignSelf: "flex-start" },
});
