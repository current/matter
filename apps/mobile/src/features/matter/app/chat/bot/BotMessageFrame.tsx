import type { ReactNode } from "react";
import { StyleSheet, useWindowDimensions, View } from "react-native";

import { MatterBotAvatar } from "../../bots/avatar/MatterBotAvatar";
import { MText } from "../../ui/MText";
import { useChatGround } from "../chatColors";
import { useChatTranscript } from "../ChatTranscriptContext";
import {
  BOT_AVATAR_GAP,
  BOT_AVATAR_SIZE,
  BUBBLE_INSET_X,
  BUBBLE_INSET_Y,
  type BotChatPresentation,
} from "./BotChatContext";

/**
 * A bot's message beside its avatar column. The first of a run carries the name over its bubble and
 * the avatar on its first line, so a streaming reply grows down without moving them; the rest keep
 * the column empty.
 */
export function BotMessageFrame(props: {
  readonly bot: BotChatPresentation;
  readonly lead: boolean;
  readonly children: ReactNode;
}) {
  const { hex } = useChatGround();
  const { markdownStyle } = useChatTranscript();
  const { fontScale } = useWindowDimensions();
  // Centred on the bubble's first line; the reply's text scales its line height with Dynamic Type.
  const lineHeight = markdownStyle.lineHeight * fontScale;
  const avatarTop = Math.max(0, BUBBLE_INSET_Y + lineHeight / 2 - BOT_AVATAR_SIZE / 2);
  return (
    <View>
      {props.lead ? (
        <MText
          variant="footnote"
          color="secondaryInk"
          numberOfLines={1}
          style={styles.name}
          importantForAccessibility="no"
          accessibilityElementsHidden
        >
          {props.bot.name}
        </MText>
      ) : null}
      <View style={styles.row}>
        <View
          style={[styles.avatar, { paddingTop: avatarTop }]}
          importantForAccessibility="no-hide-descendants"
          accessibilityElementsHidden
        >
          {props.lead ? (
            <MatterBotAvatar
              avatar={props.bot.avatar}
              identity={props.bot.id}
              size={BOT_AVATAR_SIZE}
              activity="idle"
              motion="static"
              ground={hex}
            />
          ) : null}
        </View>
        <View style={styles.content}>{props.children}</View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: "row", alignItems: "flex-start", gap: BOT_AVATAR_GAP },
  avatar: { width: BOT_AVATAR_SIZE },
  content: { flex: 1, minWidth: 0, alignItems: "flex-start" },
  // Messages sets the sender about 4pt over the bubble; the footnote line's own leading gives that.
  name: { paddingLeft: BOT_AVATAR_SIZE + BOT_AVATAR_GAP + BUBBLE_INSET_X },
});
