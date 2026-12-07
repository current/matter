import { useGT } from "gt-react-native";
import { useEffect } from "react";
import { AccessibilityInfo } from "react-native";

import { useMatterPhone } from "../api/matterPhone";
import { SidebarIconButton } from "../drawer/SidebarHeader";
import { useMatterRootNavigation } from "../navigation/matterRoutes";
import { useOpenChat } from "../navigation/useOpenChat";
import { callColor, useStandingWords } from "./CallParts";
import { callStanding, liveCallElsewhere } from "./phoneCalls";

/**
 * The sidebar's mark for a call on the line, in its header beside Search: every section shows the
 * sidebar, so the call is one tap away from any of them. Opens the chat the call is in, or the
 * call itself when the assistant waits on an answer. The sidebar is always mounted, so it is also
 * where VoiceOver hears a new question, wherever its focus is.
 */
export function SidebarCallButton() {
  const gt = useGT();
  const root = useMatterRootNavigation();
  const openChat = useOpenChat();
  const words = useStandingWords();
  const entry = liveCallElsewhere(useMatterPhone().calls.values(), null);
  const name = entry?.call.recipientName;
  const question = entry?.call.pendingQuestion ?? null;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- speaks each new question once; an announcement is an effect outside React
  useEffect(() => {
    if (question === null) return;
    AccessibilityInfo.announceForAccessibility(
      gt`The assistant on the call with ${{ name }} asks: ${{ question }}`,
    );
  }, [gt, name, question]);
  const threadId = entry?.call.threadId ?? null;
  if (entry === null || threadId === null) return null;
  const asking = question !== null;
  const status = words(callStanding(entry.call));
  return (
    <SidebarIconButton
      icon={asking ? "questionmark.bubble.fill" : "phone.fill"}
      label={gt`Call with ${{ name: entry.call.recipientName }}, ${{ status }}`}
      tint={callColor(entry.call)}
      onPress={() =>
        asking
          ? root.navigate("PhoneCall", {
              environmentId: entry.environmentId,
              callId: entry.call.id,
              reply: true,
            })
          : openChat({ environmentId: entry.environmentId, threadId })
      }
    />
  );
}
