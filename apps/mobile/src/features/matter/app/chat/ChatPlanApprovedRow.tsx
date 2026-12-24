import { approvedPlanMarkdown } from "@t3tools/client-runtime/matter/plan-approval";
import { parseMatterPlanOverview } from "@t3tools/client-runtime/matter/plan-parser";
import { useGT } from "gt-react-native";
import { useState } from "react";
import { Pressable, StyleSheet } from "react-native";

import { selectionHaptic } from "../ui/haptics";
import { MSymbol } from "../ui/MSymbol";
import { MText } from "../ui/MText";
import { MatterColors } from "../ui/tokens";
import { PlanSheet } from "./cards/PlanCard";
import { BUBBLE_INSET_X, BUBBLE_INSET_Y } from "./bot/BotChatContext";
import { BUBBLE_COLOR } from "./chatColors";
import { useChatTranscript } from "./ChatTranscriptContext";

/** The message a plan's approval sends: "Approved the plan", which opens the plan it approved. */
export function ChatPlanApprovedRow(props: { readonly text: string }) {
  const gt = useGT();
  const { fontSize, lineHeight } = useChatTranscript().markdownStyle;
  const [open, setOpen] = useState(false);
  const plan = approvedPlanMarkdown(props.text);
  if (plan === null) return null;
  const title =
    parseMatterPlanOverview(plan).title ?? gt({ context: "noun, an agent's proposed plan" })`Plan`;
  return (
    <>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={gt`You: Approved the plan`}
        accessibilityHint={gt`Opens the plan`}
        onPress={() => {
          selectionHaptic();
          setOpen(true);
        }}
        style={({ pressed }) => [styles.bubble, pressed ? styles.pressed : null]}
      >
        <MText style={[styles.words, { fontSize, lineHeight }]}>{gt`Approved the plan`}</MText>
        <MSymbol name="chevron.forward" size={12} weight="semibold" color="secondaryLabel" />
      </Pressable>
      <PlanSheet
        open={open}
        title={title}
        markdown={plan}
        approve={null}
        onClose={() => setOpen(false)}
      />
    </>
  );
}

const styles = StyleSheet.create({
  bubble: {
    flexDirection: "row",
    alignItems: "center",
    alignSelf: "flex-end",
    maxWidth: "80%",
    gap: 6,
    minHeight: 44,
    paddingHorizontal: BUBBLE_INSET_X,
    paddingVertical: BUBBLE_INSET_Y,
    borderRadius: 20,
    borderCurve: "continuous",
    backgroundColor: BUBBLE_COLOR,
  },
  pressed: { opacity: 0.6 },
  words: { flexShrink: 1, color: MatterColors.label },
});
