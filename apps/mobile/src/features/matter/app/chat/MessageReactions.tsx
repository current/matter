import { MATTER_REACTION_EMOJI, type MatterMessageReaction } from "@t3tools/contracts";
import type { useGT } from "gt-react-native";
import { Pressable, StyleSheet, View } from "react-native";
import Animated, {
  FadeIn,
  FadeOut,
  ReduceMotion,
  useReducedMotion,
  withSpring,
  withTiming,
  type EntryExitAnimationFunction,
} from "react-native-reanimated";

import { MATTER_EASE_OUT, MATTER_REDUCED_FADE_MS, usePressScale } from "../ui/motion";
import { MText } from "../ui/MText";
import { MatterColors, MatterSpace, useMatterTintOnFill } from "../ui/tokens";
import type { ChatMessageMenuItem } from "./ChatMessageMenu";
import type { MessageReactions } from "./useMessageReactions";

const CHIP_SPRING = { duration: 240, dampingRatio: 0.9, reduceMotion: ReduceMotion.Never } as const;

const CHIP_IN: EntryExitAnimationFunction = () => {
  "worklet";
  return {
    initialValues: { opacity: 0, transform: [{ scale: 0.85 }] },
    animations: {
      opacity: withTiming(1, {
        duration: 160,
        easing: MATTER_EASE_OUT,
        reduceMotion: ReduceMotion.Never,
      }),
      transform: [{ scale: withSpring(1, CHIP_SPRING) }],
    },
  };
};

const CHIP_OUT: EntryExitAnimationFunction = () => {
  "worklet";
  const timing = { duration: 140, easing: MATTER_EASE_OUT, reduceMotion: ReduceMotion.Never };
  return {
    initialValues: { opacity: 1, transform: [{ scale: 1 }] },
    animations: {
      opacity: withTiming(0, timing),
      transform: [{ scale: withTiming(0.85, timing) }],
    },
  };
};

const CHIP_REDUCED_IN = FadeIn.duration(MATTER_REDUCED_FADE_MS).reduceMotion(ReduceMotion.Never);
const CHIP_REDUCED_OUT = FadeOut.duration(MATTER_REDUCED_FADE_MS).reduceMotion(ReduceMotion.Never);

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
  const reduced = useReducedMotion();
  return (
    <View style={styles.row}>
      {MATTER_REACTION_EMOJI.map((emoji) => {
        const item = props.counts.find((count) => count.emoji === emoji);
        if (!item) return null;
        const action = props.items.find((entry) => entry.reaction === emoji);
        return (
          <ReactionChip
            key={emoji}
            emoji={emoji}
            item={item}
            action={action}
            tint={tint}
            reduced={reduced}
          />
        );
      })}
    </View>
  );
}

function ReactionChip(props: {
  readonly emoji: string;
  readonly item: MatterMessageReaction;
  readonly action: ChatMessageMenuItem | undefined;
  readonly tint: ReturnType<typeof useMatterTintOnFill>;
  readonly reduced: boolean;
}) {
  const { emoji, item, action, tint, reduced } = props;
  const disabled = !action || action.disabled;
  const press = usePressScale({ scale: 0.95, disabled });
  return (
    <Animated.View
      entering={reduced ? CHIP_REDUCED_IN : CHIP_IN}
      exiting={reduced ? CHIP_REDUCED_OUT : CHIP_OUT}
    >
      <Pressable
        accessibilityRole={action ? "button" : "text"}
        accessibilityLabel={`${emoji}, ${item.count}`}
        accessibilityHint={action?.title}
        accessibilityState={{ selected: item.mine, disabled: action?.disabled ?? false }}
        disabled={disabled}
        onPressIn={press.onPressIn}
        onPressOut={press.onPressOut}
        onPress={action?.onPress}
        style={styles.target}
      >
        <Animated.View
          style={[
            styles.chip,
            item.mine && { backgroundColor: MatterColors.fill, borderColor: tint },
            press.style,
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
        </Animated.View>
      </Pressable>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: "row", flexWrap: "wrap", columnGap: 5, maxWidth: "100%" },
  target: { minHeight: MatterSpace.hit, minWidth: MatterSpace.hit, justifyContent: "center" },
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
