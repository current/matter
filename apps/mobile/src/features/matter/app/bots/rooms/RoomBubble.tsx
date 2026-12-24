import type { ReactNode } from "react";
import { StyleSheet, View, useColorScheme } from "react-native";

import { BOT_BUBBLE, BOT_BUBBLE_INSET_X, BOT_BUBBLE_INSET_Y } from "../../chat/bot/BotChatContext";
import { MatterColors } from "../../ui/tokens";

/** A bot chat's corners. */
const ROUND = 19;
const JOINED = 6;

/**
 * A bot's words in a room, in the bubble its own chat gives them: it hugs the
 * text, and a wrapped reply takes the full width, so its width is known before it first shows.
 */
export function RoomBubble(props: {
  /** The widest the bubble's text may go. */
  readonly maxTextWidth: number;
  readonly matched: boolean;
  /** Whether it opens and closes the bot's run: the corners between two of its bubbles tighten. */
  readonly lead: boolean;
  readonly last: boolean;
  readonly children: ReactNode;
}) {
  const { fill } = BOT_BUBBLE[useColorScheme() === "dark" ? "dark" : "light"];
  return (
    <View
      style={[
        styles.bubble,
        {
          backgroundColor: fill,
          maxWidth: props.maxTextWidth + 2 * BOT_BUBBLE_INSET_X,
          borderTopLeftRadius: props.lead ? ROUND : JOINED,
          borderBottomLeftRadius: props.last ? ROUND : JOINED,
        },
        props.matched ? styles.match : null,
      ]}
    >
      {props.children}
    </View>
  );
}

const styles = StyleSheet.create({
  bubble: {
    alignSelf: "flex-start",
    borderRadius: ROUND,
    borderCurve: "continuous",
    paddingHorizontal: BOT_BUBBLE_INSET_X,
    paddingVertical: BOT_BUBBLE_INSET_Y,
  },
  match: { outlineWidth: 2, outlineColor: MatterColors.ink, outlineOffset: 3 },
});
