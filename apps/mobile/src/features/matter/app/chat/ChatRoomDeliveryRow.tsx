import { parseMatterBotRoomDelivery } from "@t3tools/contracts";
import { useGT } from "gt-react-native";
import { useState } from "react";
import { DynamicColorIOS, Pressable, StyleSheet, View } from "react-native";

import { useMatterRootNavigation } from "../navigation/matterRoutes";
import { selectionHaptic, tapHaptic } from "../ui/haptics";
import { MSymbol } from "../ui/MSymbol";
import { MText } from "../ui/MText";
import { MatterColors, useMatterTint } from "../ui/tokens";
import { BUBBLE_COLOR } from "./chatColors";
import { useChatTranscript } from "./ChatTranscriptContext";

/** The prompt's ink on the bubble: quieter than the message, and 4.5:1 on both bubble greys. */
const CONTEXT_INK = DynamicColorIOS({ light: "#5A5A5E", dark: "#B0B0B5" });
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
  const root = useMatterRootNavigation();
  const tint = useMatterTint();
  const transcript = useChatTranscript();
  const [expanded, setExpanded] = useState(false);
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
  const openRoom = () => {
    tapHaptic();
    root.navigate("BotRoom", {
      environmentId: transcript.environmentId,
      roomId: delivery.roomId,
    });
  };
  const maxWidth = Math.round(transcript.columnWidth * BUBBLE_MAX_FRACTION);
  return (
    <View style={styles.row}>
      <Pressable
        accessibilityRole="link"
        accessibilityLabel={gt`${{ from }}. Open room`}
        hitSlop={{ top: 14, bottom: 8, left: 16, right: 12 }}
        onPress={openRoom}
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
      <View
        accessible
        // To VoiceOver the bubble is one button whose double tap shows or hides the context.
        accessibilityRole="button"
        accessibilityLabel={latest ? gt`${{ from }}: ${{ message: latest }}` : from}
        accessibilityHint={toggleTitle}
        accessibilityState={{ expanded }}
        accessibilityActions={[{ name: "activate" }]}
        onAccessibilityAction={toggle}
        style={[styles.bubble, { maxWidth }, expanded ? { width: maxWidth } : null]}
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
            numberOfLines={expanded ? undefined : LATEST_LINES}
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
        {expanded ? (
          <MText selectable variant="footnote" style={styles.context}>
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
  latest: { color: MatterColors.label },
  context: {
    color: CONTEXT_INK,
    marginTop: 2,
    paddingTop: 8,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: MatterColors.separator,
  },
  toggle: { alignSelf: "flex-start" },
});
