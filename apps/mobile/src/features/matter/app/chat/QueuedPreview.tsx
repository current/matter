import { planApprovalDisplayText } from "@t3tools/client-runtime/matter/plan-approval";
import { useGT, useMessages } from "gt-react-native";
import { Pressable, StyleSheet, View } from "react-native";
import { MText } from "../ui/MText";
import { useLayoutMargin } from "../ui/tokens";
import { useChatGround } from "./chatColors";

/** How softly the transcript ends above the line. */
const EDGE_FADE = 12;
/** Past the line, behind the composer card's round corners. */
const UNDER_CARD = 24;

/** Read above the end, the transcript runs on behind the line, so it stands on the chat's ground. */
function QueuedGround() {
  const { rgb } = useChatGround();
  return (
    <View pointerEvents="none" style={[StyleSheet.absoluteFill, { bottom: -UNDER_CARD }]}>
      <View
        style={{
          height: EDGE_FADE,
          experimental_backgroundImage: `linear-gradient(to bottom, rgba(${rgb}, 0), rgb(${rgb}))`,
        }}
      />
      <View style={{ flexGrow: 1, backgroundColor: `rgb(${rgb})` }} />
    </View>
  );
}

export function QueuedPreview(props: { text: string; onPress?: (() => void) | undefined }) {
  const gt = useGT();
  const m = useMessages();
  const margin = useLayoutMargin();
  const line = (
    <View style={{ paddingHorizontal: margin, paddingTop: EDGE_FADE, paddingBottom: 8, gap: 2 }}>
      <QueuedGround />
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
