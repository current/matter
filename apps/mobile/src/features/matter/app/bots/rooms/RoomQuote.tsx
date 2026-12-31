import { extractReplyExcerpt } from "@t3tools/client-runtime/matter/message-reply";
import type { MatterBotRoomMessage } from "@t3tools/contracts/matterBotRooms";
import { useGT } from "gt-react-native";
import { Pressable, StyleSheet, useWindowDimensions } from "react-native";

import { MSymbol } from "../../ui/MSymbol";
import { MText } from "../../ui/MText";

export function RoomQuote(props: {
  readonly source: MatterBotRoomMessage | null;
  readonly author: string;
  readonly onJump: (source: MatterBotRoomMessage) => void;
  readonly composing?: boolean;
}) {
  const gt = useGT();
  const { source, author, composing } = props;
  const excerpt = source
    ? extractReplyExcerpt(source.text) || source.attachments?.[0]?.name || source.text.slice(0, 120)
    : "";
  const lines = useWindowDimensions().fontScale >= 1.6 ? 3 : 1;
  return (
    <Pressable
      accessibilityRole={source ? "button" : "text"}
      accessibilityLabel={
        source ? gt`In reply to ${{ author }}: ${{ excerpt }}` : gt`Message unavailable`
      }
      accessibilityHint={source ? gt`Shows the quoted message` : undefined}
      disabled={!source}
      hitSlop={composing ? undefined : { top: 8, bottom: 4, left: 8, right: 8 }}
      onPress={() => source && props.onJump(source)}
      style={({ pressed }) => [
        styles.quote,
        composing ? styles.composer : styles.transcript,
        pressed && styles.pressed,
      ]}
    >
      <MSymbol
        name="arrowshape.turn.up.left.fill"
        size={composing ? 15 : 13}
        color="secondaryLabel"
      />
      <MText variant="footnote" color="secondaryInk" style={styles.excerpt} numberOfLines={lines}>
        <MText variant="footnote" weight="600" color={composing ? "label" : "secondaryInk"}>
          {source ? author : gt`Message unavailable`}
        </MText>
        {excerpt ? ` · ${excerpt}` : null}
      </MText>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  quote: { flexDirection: "row", alignItems: "center", gap: 5 },
  transcript: { maxWidth: "82%", paddingVertical: 2 },
  composer: { flex: 1, minHeight: 40 },
  excerpt: { flexShrink: 1 },
  pressed: { opacity: 0.55 },
});
