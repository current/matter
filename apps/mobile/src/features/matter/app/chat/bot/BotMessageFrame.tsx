import type { ReactNode } from "react";
import { StyleSheet, View } from "react-native";

import { MatterBotAvatar } from "../../bots/avatar/MatterBotAvatar";
import { MText } from "../../ui/MText";
import { useChatGround } from "../chatColors";
import { BOT_AVATAR_GAP, BOT_AVATAR_SIZE, type BotChatPresentation } from "./BotChatContext";

/**
 * A bot's message beside its avatar column. The first of a run carries the avatar and name, set at
 * the top so a streaming reply grows down without moving them; the rest keep the column empty.
 */
export function BotMessageFrame(props: {
  readonly bot: BotChatPresentation;
  readonly lead: boolean;
  readonly children: ReactNode;
}) {
  const { hex } = useChatGround();
  return (
    <View style={styles.row}>
      <View
        style={styles.avatar}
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
      <View style={styles.content}>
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
        {props.children}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: "row", alignItems: "flex-start", gap: BOT_AVATAR_GAP },
  avatar: { width: BOT_AVATAR_SIZE, paddingTop: 20 },
  content: { flex: 1, minWidth: 0, alignItems: "flex-start" },
  name: { paddingLeft: 14, paddingBottom: 3 },
});
