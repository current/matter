import type { OrchestrationV2ProviderFailure } from "@t3tools/contracts/orchestrationV2";
import { makeProviderFailure } from "@t3tools/provider-core/server/failure";

const MESSAGES: Readonly<Record<string, string>> = {
  claude_cloud_unreachable: "Can't reach Claude Cloud. Still trying.",
  claude_cloud_stop_pending:
    "Can't reach Claude Cloud to stop it. Matter stops it as soon as it answers.",
};

/** The cloud reader reports a lost connection as the CLI reports a request it is retrying. */
export const claudeCloudReachFailure = (error: string): OrchestrationV2ProviderFailure | null => {
  const message = Object.hasOwn(MESSAGES, error) ? MESSAGES[error] : undefined;
  return message === undefined
    ? null
    : makeProviderFailure({ message, code: error, class: "transport_error", retryable: true });
};
