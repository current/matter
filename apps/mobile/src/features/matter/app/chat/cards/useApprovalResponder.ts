import { isAtomCommandInterrupted } from "@t3tools/client-runtime/state/runtime";
import type { RuntimeRequestId } from "@t3tools/contracts/baseSchemas";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import type { ProviderApprovalDecision } from "@t3tools/contracts/providerPolicy";
import { useGT } from "gt-react-native";
import { useState } from "react";

import { threadEnvironment } from "../../../../../state/threads";
import { useAtomCommand } from "../../../../../state/use-atom-command";
import { errorHaptic, successHaptic } from "../../ui/haptics";
import { sendRequestAnswer, useRequestResponse } from "./answeredRequests";

/** Sends one approval's answer; once it lands, `sent` holds the decision until the card goes. */
export function useApprovalResponder(thread: ScopedThreadRef, requestId: RuntimeRequestId) {
  const gt = useGT();
  const respond = useAtomCommand(threadEnvironment.respondToApproval, { reportFailure: false });
  const response = useRequestResponse(thread, requestId);
  const choice = response && response.answer !== "answered" ? response.answer : null;
  const responding = response?.pending ? choice : null;
  const [error, setError] = useState<string | null>(null);
  const sent = response?.pending ? null : choice;
  const onRespond = async (decision: ProviderApprovalDecision) => {
    const pending = sendRequestAnswer(thread, requestId, decision, () =>
      respond({
        environmentId: thread.environmentId,
        input: { threadId: thread.threadId, requestId, decision },
      }),
    );
    if (!pending) return;
    setError(null);
    const result = await pending;
    if (result._tag === "Success") {
      successHaptic();
      return;
    }
    if (isAtomCommandInterrupted(result)) return;
    errorHaptic();
    setError(gt`Couldn't send your answer. Try again.`);
  };
  return { responding, sent, error, onRespond };
}
