import type { PhoneCallOutcome, PhoneCallStatus } from "@t3tools/contracts";

/** What moves a call along: the provider's status callbacks, the media stream and the agent. */
export type PhoneCallEvent =
  | { readonly type: "provider"; readonly status: string }
  | { readonly type: "stream-start" }
  | { readonly type: "hold"; readonly on: boolean }
  | { readonly type: "take-over" }
  | { readonly type: "hangup" }
  | { readonly type: "error" };

const TERMINAL: ReadonlySet<PhoneCallStatus> = new Set(["completed", "failed", "canceled"]);

export const isTerminalStatus = (status: PhoneCallStatus) => TERMINAL.has(status);

/** The call's next status. Ended calls stay ended; a taken-over call only ends. */
export function nextCallStatus(current: PhoneCallStatus, event: PhoneCallEvent): PhoneCallStatus {
  if (TERMINAL.has(current)) return current;
  switch (event.type) {
    case "error":
      return "failed";
    case "hangup":
      return current === "dialing" || current === "ringing" ? "canceled" : "completed";
    case "take-over":
      return "taken-over";
    case "stream-start":
      return current === "taken-over" ? current : "in-progress";
    case "hold":
      if (current !== "in-progress" && current !== "on-hold") return current;
      return event.on ? "on-hold" : "in-progress";
    case "provider":
      switch (event.status) {
        case "queued":
        case "initiated":
          return current;
        case "ringing":
          return current === "dialing" ? "ringing" : current;
        case "answered":
        case "in-progress":
          return current === "dialing" || current === "ringing" ? "in-progress" : current;
        case "completed":
          return "completed";
        case "busy":
        case "no-answer":
        case "failed":
          return "failed";
        case "canceled":
          return "canceled";
        default:
          return current;
      }
  }
}

/** The outcome a call ends with when the agent never named one. */
export function fallbackOutcome(input: {
  readonly status: PhoneCallStatus;
  readonly providerStatus: string | null;
  readonly answered: boolean;
  readonly tookOver: boolean;
}): PhoneCallOutcome {
  if (input.tookOver) return "taken-over";
  if (input.providerStatus === "busy") return "busy";
  if (input.providerStatus === "no-answer" || (!input.answered && input.status === "completed"))
    return "no-answer";
  if (input.status === "canceled") return "canceled";
  if (input.status === "failed") return "failed";
  return "partial";
}
