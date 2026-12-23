import type { PhoneCall } from "@t3tools/contracts";
import { useGT } from "gt-react";

import { usePhoneCallsLoad } from "../../addons/phoneApi";

/** Where a live call stands, in a word or two (the row and the status bar share it). */
export function usePhoneCallStatusText(call: PhoneCall): string {
  const gt = useGT();
  // The stream dropped: the last status may be stale until it reconnects.
  if (usePhoneCallsLoad() === "error") return gt`Reconnecting…`;
  switch (call.status) {
    case "dialing":
      return gt`Dialing`;
    case "ringing":
      return gt`Ringing`;
    case "on-hold":
      return gt`On hold`;
    case "taken-over":
      // After Take over: the user's phone rings, it picked up, or it went unanswered.
      switch (call.transfer?.state) {
        case "ringing":
          return gt`Ringing your phone`;
        case "answered":
          return gt`Connected to your phone`;
        case "no-answer":
          return gt`Phone not answered`;
        case "failed":
          return gt`Transfer failed`;
        default:
          return gt`Transferred to your phone`;
      }
    default:
      return gt`On the call`;
  }
}
