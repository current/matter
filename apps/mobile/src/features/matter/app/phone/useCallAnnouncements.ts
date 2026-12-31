import type { PhoneCall } from "@t3tools/contracts/matterPhone";
import { useGT } from "gt-react-native";
import { useEffect, useRef } from "react";
import { AccessibilityInfo } from "react-native";

import { useMatterPhone } from "../api/matterPhone";
import { useOutcomeWords, useStandingWords } from "./CallParts";
import { callAnnouncement, callStanding, isCallCutOff } from "./phoneCalls";

/**
 * Tells VoiceOver how every call moves on (answered, a transfer's result, its end) wherever its
 * focus is, as the Phone app speaks a call's state. The shell mounts it once beside the store.
 */
export function useCallAnnouncements() {
  const gt = useGT();
  const standing = useStandingWords();
  const outcome = useOutcomeWords();
  const { calls } = useMatterPhone();
  const seen = useRef<ReadonlyMap<string, PhoneCall>>(new Map());
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- an announcement is an effect outside React, spoken once per change
  useEffect(() => {
    const before = seen.current;
    seen.current = new Map([...calls].map(([key, entry]) => [key, entry.call]));
    calls.forEach(({ call }, key) => {
      const kind = callAnnouncement(before.get(key), call);
      if (kind === null) return;
      const name = call.recipientName;
      AccessibilityInfo.announceForAccessibility(
        kind === "ended" && isCallCutOff(call)
          ? // No outcome to word: what cut it off is all there is to say.
            gt({
              context:
                "read by VoiceOver when a phone call was cut off, then the reason as the machine gave it",
            })`Call with ${{ name }} was cut off. ${{ reason: call.error ?? "" }}`
          : kind === "trouble"
            ? gt({
                context:
                  "read by VoiceOver when something goes wrong on a phone call still on the line, then the problem as the machine gave it",
              })`Call with ${{ name }}: ${{ problem: call.error ?? "" }}`
            : kind === "ended"
              ? gt({
                  context: "read by VoiceOver when a phone call ends, then how it went",
                })`Call with ${{ name }} ended: ${{ outcome: outcome(call) }}`
              : callStanding(call) === "talking"
                ? gt({
                    context: "read by VoiceOver when the business a call rang picks up",
                  })`${{ name }} answered`
                : gt({
                    context: "read by VoiceOver when a phone call moves on, then where it stands",
                  })`Call with ${{ name }}: ${{ status: standing(callStanding(call)) }}`,
      );
    });
  }, [calls, gt, outcome, standing]);
}
