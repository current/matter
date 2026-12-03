import { isAtomCommandInterrupted } from "@t3tools/client-runtime/state/runtime";
import type {
  ProviderApprovalDecision,
  RuntimeRequestId,
  ScopedThreadRef,
} from "@t3tools/contracts";
import { useGT } from "gt-react-native";
import { useState } from "react";

import { threadEnvironment } from "../../../../../state/threads";
import { useAtomCommand } from "../../../../../state/use-atom-command";
import { errorHaptic, successHaptic } from "../../ui/haptics";
import { markRequestAnswered, useRequestAnswer } from "./answeredRequests";

/** Sends one approval's answer; once it lands, `sent` holds the decision until the card goes. */
export function useApprovalResponder(thread: ScopedThreadRef, requestId: RuntimeRequestId) {
  const gt = useGT();
  const respond = useAtomCommand(threadEnvironment.respondToApproval, { reportFailure: false });
  const answer = useRequestAnswer(thread, requestId);
  const [responding, setResponding] = useState<ProviderApprovalDecision | null>(null);
  const [error, setError] = useState<string | null>(null);
  const sent = answer === null || answer === "answered" ? null : answer;
  const onRespond = async (decision: ProviderApprovalDecision) => {
    if (responding !== null || sent !== null) return;
    setResponding(decision);
    setError(null);
    const result = await respond({
      environmentId: thread.environmentId,
      input: { threadId: thread.threadId, requestId, decision },
    });
    setResponding(null);
    if (result._tag === "Success") {
      markRequestAnswered(thread, requestId, decision);
      successHaptic();
      return;
    }
    if (isAtomCommandInterrupted(result)) return;
    errorHaptic();
    setError(gt("Couldn't send your answer. Try again."));
  };
  return { responding, sent, error, onRespond };
}
