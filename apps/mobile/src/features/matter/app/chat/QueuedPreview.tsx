import { planApprovalDisplayText } from "@t3tools/client-runtime/matter/plan-approval";
import { part, plural, useGT, useMessages } from "gt-react-native";
import { Pressable, View } from "react-native";
import { MText } from "../ui/MText";
import { MatterColors, useLayoutMargin } from "../ui/tokens";

/** Kept over the line, where the transcript ends on the dock's ground. */
export const QUEUED_EDGE = 12;
/** How many messages wait, as the row over the message box says it and as VoiceOver does. */
export interface QueuedCount {
  readonly shown: string;
  readonly spoken: string;
}

export function useQueuedCount(count: number): QueuedCount | null {
  const gt = useGT();
  if (count === 0) return null;
  return {
    shown: gt`${{ count }} queued`,
    spoken: gt`${plural(
      { count },
      {
        one: part`${{ count }} queued message`,
        other: part`${{ count }} queued messages`,
      },
    )}`,
  };
}

/** The count after what else its row says, whose own label speaks it. */
export function QueuedTrace(props: { readonly queued: QueuedCount; readonly first?: boolean }) {
  return (
    <MText
      variant="footnote"
      numberOfLines={1}
      maxFontSizeMultiplier={1.6}
      accessibilityLabel={props.queued.spoken}
      style={{ color: MatterColors.secondaryInk }}
    >
      {props.first ? props.queued.shown : `·\u2002${props.queued.shown}`}
    </MText>
  );
}

/** The next message to go, and how many wait when it isn't the only one. */
export function QueuedPreview(props: {
  text: string;
  count?: number;
  onPress?: (() => void) | undefined;
}) {
  const gt = useGT();
  const count = props.count ?? 1;
  const m = useMessages();
  const margin = useLayoutMargin();
  const line = (
    <View style={{ paddingHorizontal: margin, paddingTop: QUEUED_EDGE, paddingBottom: 8, gap: 2 }}>
      <MText variant="caption1" color="secondaryLabel" weight="600">
        {count > 1 ? gt`${{ count }} queued` : gt`Queued`}
      </MText>
      <MText variant="footnote" numberOfLines={1}>
        {planApprovalDisplayText(props.text, m)}
      </MText>
    </View>
  );
  return props.onPress ? (
    <Pressable accessibilityRole="button" onPress={props.onPress}>
      {line}
    </Pressable>
  ) : (
    line
  );
}
