import { MATTER_REACTION_EMOJI, type MatterMessageReaction } from "@t3tools/contracts";
import type { useGT } from "gt-react-native";
import { Pressable, StyleSheet, View } from "react-native";

import { MText } from "../ui/MText";
import { MatterColors, MatterSpace, useMatterTintOnFill } from "../ui/tokens";
import type { ChatMessageMenuItem } from "./ChatMessageMenu";
import type { MessageReactions } from "./useMessageReactions";

export function reactionControls(
  page: MessageReactions | null,
  messageId: string,
  gt: ReturnType<typeof useGT>,
) {
  const counts = page?.byMessage.get(messageId);
  const toggle = page?.toggle;
  const items: ChatMessageMenuItem[] = toggle
    ? MATTER_REACTION_EMOJI.map<ChatMessageMenuItem>((emoji) => {
        const mine = counts?.some((item) => item.emoji === emoji && item.mine) ?? false;
        return {
          id: `reaction:${emoji}`,
          title: mine ? gt`Remove ${{ emoji }}` : gt`React with ${{ emoji }}`,
          symbol: mine ? "checkmark" : "plus",
          reaction: emoji,
          disabled: page?.pending ?? false,
          onPress: () => toggle({ messageId, emoji, on: !mine }),
        };
      })
    : [];
  return {
    items,
    chips: counts?.length ? <ReactionChips counts={counts} items={items} /> : null,
  };
}

function ReactionChips(props: {
  counts: readonly MatterMessageReaction[];
  items: readonly ChatMessageMenuItem[];
}) {
  const tint = useMatterTintOnFill();
  return (
    <View style={styles.row}>
      {MATTER_REACTION_EMOJI.map((emoji) => {
        const item = props.counts.find((count) => count.emoji === emoji);
        if (!item) return null;
        const action = props.items.find((entry) => entry.reaction === emoji);
        return (
          <Pressable
            key={emoji}
            accessibilityRole={action ? "button" : "text"}
            accessibilityLabel={`${emoji}, ${item.count}`}
            accessibilityHint={action?.title}
            accessibilityState={{ selected: item.mine, disabled: action?.disabled ?? false }}
            disabled={!action || action.disabled}
            onPress={action?.onPress}
            style={({ pressed }) => [styles.target, pressed && styles.pressed]}
          >
            <View
              style={[
                styles.chip,
                item.mine && { backgroundColor: MatterColors.fill, borderColor: tint },
              ]}
            >
              <MText variant="subheadline">{emoji}</MText>
              <MText
                variant="footnote"
                weight="600"
                tabular
                style={item.mine ? { color: tint } : undefined}
              >
                {item.count}
              </MText>
            </View>
          </Pressable>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: "row", flexWrap: "wrap", columnGap: 5, maxWidth: "100%" },
  target: { minHeight: MatterSpace.hit, minWidth: MatterSpace.hit, justifyContent: "center" },
  pressed: { opacity: 0.6 },
  chip: {
    flexDirection: "row",
    gap: 4,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderWidth: 1,
    borderColor: "transparent",
    borderRadius: 999,
    borderCurve: "continuous",
    backgroundColor: MatterColors.secondaryFill,
  },
});
