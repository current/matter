import { useState, type ReactNode } from "react";
import { StyleSheet, View, useColorScheme, useWindowDimensions } from "react-native";

import {
  ACCESSIBILITY_FONT_SCALE,
  BOT_BUBBLE,
  BOT_BUBBLE_INSET_X,
  BOT_BUBBLE_INSET_Y,
} from "../../chat/bot/BotChatContext";
import { bubbleMeasureRuns, canFitBubble } from "../../chat/bot/botChatRows";
import { BubbleFit, fittedBubbleWidth, ProseFit } from "../../chat/bot/BubbleFit";
import { useChatMarkdownStyle } from "../../chat/chatMarkdown";
import { MMeasured } from "../../ui/MMeasured";
import { MatterColors } from "../../ui/tokens";

/** A bot chat's corners. */
const ROUND = 19;
const JOINED = 6;

/**
 * A bot's words in a room, in the bubble its own chat gives them: it hugs the text, a wrapped
 * reply down to its longest line. `children` draws the text and is laid out again to find that line.
 */
export function RoomBubble(props: {
  readonly text: string;
  /** The widest the bubble's text may go. */
  readonly maxTextWidth: number;
  readonly matched: boolean;
  /** Whether it opens and closes the bot's run: the corners between two of its bubbles tighten. */
  readonly lead: boolean;
  readonly last: boolean;
  readonly children: ReactNode;
}) {
  const { text, maxTextWidth } = props;
  const { fontScale } = useWindowDimensions();
  const { fill } = BOT_BUBBLE[useColorScheme() === "dark" ? "dark" : "light"];
  const style = useChatMarkdownStyle();
  const fitKey = `${fontScale}:${maxTextWidth}:${text}`;
  const [shown, setShown] = useState<number | null>(null);
  const [fit, setFit] = useState<{ readonly key: string; readonly width: number } | null>(null);
  const width = fittedBubbleWidth(fitKey) ?? (fit?.key === fitKey ? fit.width : undefined);
  // Only a reply that took the full width wraps; a shorter one already hugs its line.
  const fitting =
    width === undefined && shown !== null && shown >= maxTextWidth - 1 && canFitBubble(text);
  const measured = fitting ? bubbleMeasureRuns(text) : null;
  const runs =
    fontScale > ACCESSIBILITY_FONT_SCALE && measured?.some((run) => run.code) ? null : measured;
  const onFit = (next: number) => setFit({ key: fitKey, width: next });
  return (
    <View>
      {!fitting ? null : runs !== null ? (
        <ProseFit
          fitKey={fitKey}
          maxWidth={maxTextWidth}
          runs={runs}
          textStyle={{
            fontSize: style.fontSize,
            lineHeight: style.lineHeight,
            fontFamily: style.fontFamily,
          }}
          codeStyle={{ fontFamily: style.monoFontFamily, fontSize: style.fontSize * 0.9 }}
          onFit={onFit}
        />
      ) : (
        <BubbleFit fitKey={fitKey} maxWidth={maxTextWidth} onFit={onFit}>
          {props.children}
        </BubbleFit>
      )}
      <MMeasured
        onSize={(size) => {
          if (width === undefined) setShown(Math.ceil(size.width) - 2 * BOT_BUBBLE_INSET_X);
        }}
        style={[
          styles.bubble,
          {
            backgroundColor: fill,
            borderTopLeftRadius: props.lead ? ROUND : JOINED,
            borderBottomLeftRadius: props.last ? ROUND : JOINED,
          },
          { maxWidth: maxTextWidth + 2 * BOT_BUBBLE_INSET_X },
          width === undefined ? null : { width: width + 2 * BOT_BUBBLE_INSET_X },
          props.matched ? styles.match : null,
        ]}
      >
        {/* A point of room past the ink, so the text never wraps a line the measure fit. */}
        <View style={width === undefined ? null : styles.slack}>{props.children}</View>
      </MMeasured>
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
  slack: { marginRight: -1 },
});
