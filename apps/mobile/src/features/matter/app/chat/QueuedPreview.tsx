import { planApprovalDisplayText } from "@t3tools/client-runtime/matter/plan-approval";
import { useGT, useMessages } from "gt-react-native";
import { Pressable, View } from "react-native";
import { MText } from "../ui/MText";
import { useLayoutMargin } from "../ui/tokens";

/** Kept over the line, where the transcript ends on the dock's ground. */
export const QUEUED_EDGE = 12;
export function QueuedPreview(props: { text: string; onPress?: (() => void) | undefined }) {
  const gt = useGT();
  const m = useMessages();
  const margin = useLayoutMargin();
  const line = (
    <View style={{ paddingHorizontal: margin, paddingTop: QUEUED_EDGE, paddingBottom: 8, gap: 2 }}>
      <MText variant="caption1" color="secondaryLabel" weight="600">{gt`Queued`}</MText>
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
