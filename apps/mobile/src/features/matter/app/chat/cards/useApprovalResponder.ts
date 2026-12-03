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

/**
 * Sends one approval's answer. After a success the buttons stay disabled until the request
 * leaves the pending list (which unmounts the card), so a second tap can't answer it again.
 */
export function useApprovalResponder(thread: ScopedThreadRef, requestId: RuntimeRequestId) {
  const gt = useGT();
  const respond = useAtomCommand(threadEnvironment.respondToApproval, { reportFailure: false });
  const [responding, setResponding] = useState<ProviderApprovalDecision | null>(null);
  const [error, setError] = useState<string | null>(null);
  const onRespond = async (decision: ProviderApprovalDecision) => {
    if (responding !== null) return;
    setResponding(decision);
    setError(null);
    const result = await respond({
      environmentId: thread.environmentId,
      input: { threadId: thread.threadId, requestId, decision },
    });
    if (result._tag === "Success") {
      successHaptic();
      return;
    }
    setResponding(null);
    if (isAtomCommandInterrupted(result)) return;
    errorHaptic();
    setError(gt("Couldn't send your answer. Try again."));
  };
  return { responding, error, onRespond };
}
