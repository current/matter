import { phoneResultCallId } from "@t3tools/contracts/matterPhone";
import { useGT } from "gt-react-native";
import { Pressable, StyleSheet } from "react-native";

import { useMachineCall } from "../api/matterPhone";
import { useMatterRootNavigation } from "../navigation/matterRoutes";
import { tapHaptic } from "../ui/haptics";
import { MSymbol } from "../ui/MSymbol";
import { MText } from "../ui/MText";
import { useMatterGlyphScale, useMatterTint } from "../ui/tokens";

/**
 * Under the message a finished call leaves in its chat: back to the call's record (outcome,
 * summary, recording, transcript), once the lane over the composer has gone with the call.
 * Nothing under any other message, or while the machine doesn't list the call.
 */
export function PhoneResultLink(props: {
  readonly environmentId: string;
  readonly messageId: string;
}) {
  const callId = phoneResultCallId(props.messageId);
  return callId === null ? null : (
    <ResultLink environmentId={props.environmentId} callId={callId} />
  );
}

function ResultLink(props: { readonly environmentId: string; readonly callId: string }) {
  const gt = useGT();
  const root = useMatterRootNavigation();
  const glyph = useMatterGlyphScale();
  // The theme accent as it reads at 4.5:1 on the chat's ground; systemBlue is 4:1 on white.
  const tint = useMatterTint();
  const entry = useMachineCall(props.environmentId, props.callId);
  if (entry === null) return null;
  const name = entry.call.recipientName;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={gt`View call with ${{ name }}`}
      accessibilityHint={
        entry.call.hasRecording
          ? gt`Opens its summary, recording and transcript.`
          : gt`Opens its summary and transcript.`
      }
      hitSlop={{ top: 10, bottom: 10, left: 12, right: 12 }}
      onPress={() => {
        tapHaptic();
        root.navigate("PhoneCall", { environmentId: props.environmentId, callId: props.callId });
      }}
      style={({ pressed }) => [styles.link, pressed ? styles.pressed : null]}
    >
      <MSymbol name="phone.fill" size={Math.round(12 * glyph)} tintColor={tint} />
      <MText variant="footnote" weight="600" style={{ color: tint }}>
        {gt({ context: "link under a finished phone call's message in a chat" })`View Call`}
      </MText>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  link: {
    alignSelf: "flex-end",
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    paddingTop: 4,
    paddingRight: 4,
    minHeight: 28,
  },
  pressed: { opacity: 0.5 },
});
