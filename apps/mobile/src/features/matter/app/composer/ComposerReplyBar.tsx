import {
  extractReplyExcerpt,
  resolveReplyRole,
} from "@t3tools/client-runtime/matter/message-reply";
import type { ResponseContextRecord } from "@t3tools/contracts";
import { useGT } from "gt-react-native";
import { useState } from "react";
import { Pressable, StyleSheet, View } from "react-native";

import { clearMatterReply, jumpToMatterReplyTarget } from "../../replies/matterReplies";
import { MSymbol } from "../ui/MSymbol";
import { MText } from "../ui/MText";
import { MatterColors } from "../ui/tokens";
import { COMPOSER_HIT } from "./composerLogic";
import { ComposerFold } from "./ComposerFold";
import { useComposerQuietInk } from "./ComposerRow";
import type { ComposerMetrics } from "./useComposerMetrics";

// The bar's block sits this far inside the card, so its corners stay concentric with it.
const REPLY_INSET = 6;
// The rule's leading edge inside the block; the text then starts on the card's 20pt text rail.
const RULE_INSET = 5;
const RULE_WIDTH = 3;

/**
 * Who the next message replies to, as a block across the top of the card: a row of its own, so
 * it never covers the placeholder. Tap the text to jump to the message; × cancels the reply. It
 * folds in and out with the card's height, so the transcript moves with it.
 */
export function ComposerReplyBar(props: {
  readonly draftKey: string;
  readonly reply: ResponseContextRecord | null;
  readonly metrics: ComposerMetrics;
}) {
  const gt = useGT();
  const quietInk = useComposerQuietInk();
  // The last reply stays drawn while the bar folds away.
  const [shown, setShown] = useState(props.reply);
  if (props.reply !== null && props.reply !== shown) setShown(props.reply);
  const record = props.reply ?? shown;
  const open = props.reply !== null;
  const radius = props.metrics.radius - REPLY_INSET;
  let body = null;
  if (record !== null) {
    const role = resolveReplyRole(record);
    const subagentTitles = record.subagents?.length
      ? record.subagents.map((subagent) => subagent.title).join(", ")
      : null;
    const heading = subagentTitles
      ? gt("Replying to {titles}", { titles: subagentTitles })
      : role === "user"
        ? gt("Replying to yourself")
        : gt("Replying to Assistant");
    const excerpt = extractReplyExcerpt(record.citation.text) || record.label;
    body = (
      <View style={styles.inset}>
        <View style={[styles.block, { borderRadius: radius }]}>
          <View style={[styles.rule, { borderRadius: 1.5 }]} />
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={gt("{heading}: {excerpt}", { heading, excerpt })}
            accessibilityHint={gt("Shows the message in the chat")}
            onPress={() => jumpToMatterReplyTarget(record)}
            style={({ pressed }) => [
              styles.text,
              {
                paddingLeft: props.metrics.textInset - REPLY_INSET - RULE_INSET - RULE_WIDTH,
                opacity: pressed ? 0.6 : 1,
              },
            ]}
          >
            <MText variant="footnote" weight="600" numberOfLines={1} style={{ color: quietInk }}>
              {heading}
            </MText>
            {excerpt ? (
              <MText variant="footnote" color="label" numberOfLines={1}>
                {excerpt}
              </MText>
            ) : null}
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={gt("Cancel reply")}
            hitSlop={{ top: REPLY_INSET, bottom: 0, left: 0, right: REPLY_INSET }}
            onPress={() => clearMatterReply(props.draftKey)}
            style={({ pressed }) => [styles.close, { opacity: pressed ? 0.5 : 1 }]}
          >
            <MSymbol
              name="xmark.circle.fill"
              size={props.metrics.glyph}
              type="hierarchical"
              color="secondaryLabel"
            />
          </Pressable>
        </View>
      </View>
    );
  }
  return (
    <ComposerFold open={open} anchor="bottom">
      {body}
    </ComposerFold>
  );
}

const styles = StyleSheet.create({
  inset: { paddingTop: REPLY_INSET, paddingHorizontal: REPLY_INSET },
  block: {
    flexDirection: "row",
    alignItems: "center",
    minHeight: COMPOSER_HIT,
    backgroundColor: MatterColors.secondaryFill,
    borderCurve: "continuous",
    paddingLeft: RULE_INSET,
  },
  rule: {
    alignSelf: "stretch",
    width: RULE_WIDTH,
    marginVertical: 8,
    backgroundColor: MatterColors.tertiaryLabel,
  },
  text: { flex: 1, minWidth: 0, paddingVertical: 6, gap: 1 },
  close: {
    width: COMPOSER_HIT,
    alignSelf: "stretch",
    minHeight: COMPOSER_HIT,
    alignItems: "center",
    justifyContent: "center",
  },
});
