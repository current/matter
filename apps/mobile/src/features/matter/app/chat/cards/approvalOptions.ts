import type {
  ProviderApprovalDecision,
  ProviderApprovalOption,
  ProviderRequestKind,
} from "@t3tools/contracts";
import { msg } from "gt-react-native";

/** What an approval asks, by kind, as a question the buttons answer. */
export const APPROVAL_TITLES: Record<ProviderRequestKind, string> = {
  command: msg("Run this command?"),
  "file-read": msg("Read this file?"),
  "file-change": msg("Make these changes?"),
  "mcp-elicitation": msg("Share this information?"),
  permission: msg("Allow this?"),
};

const DEFAULT_LABELS: Partial<Record<ProviderApprovalDecision, string>> = {
  accept: msg("Allow", { $context: "verb, approves an agent's request once" }),
  acceptForSession: msg("Allow for This Chat", {
    $context: "approves the request for the session",
  }),
  decline: msg("Deny", { $context: "verb, rejects an agent's request" }),
};

/** The provider's own options, else Allow, Allow for This Chat and Deny. */
export function approvalOptions(
  options: ReadonlyArray<ProviderApprovalOption> | undefined,
  resolve: (message: string) => string,
): ReadonlyArray<ProviderApprovalOption> {
  if (options && options.length > 0) return options;
  return (["accept", "acceptForSession", "decline"] as const).map((decision) => ({
    decision,
    label: resolve(DEFAULT_LABELS[decision]!),
  }));
}

export type ApprovalLayout =
  /** Deny and Allow side by side, as an alert with two actions lays them out. */
  | {
      readonly kind: "pair";
      readonly deny: ProviderApprovalOption;
      readonly allow: ProviderApprovalOption;
    }
  /** Three or more, stacked and numbered, the accepting ones first and the refusals last. */
  | { readonly kind: "stack"; readonly options: ReadonlyArray<ProviderApprovalOption> };

const isRefusal = (decision: ProviderApprovalDecision) =>
  decision === "decline" || decision === "cancel";

export function approvalLayout(options: ReadonlyArray<ProviderApprovalOption>): ApprovalLayout {
  const refusals = options.filter((option) => isRefusal(option.decision));
  const accepts = options.filter((option) => !isRefusal(option.decision));
  if (options.length === 2 && refusals.length === 1 && accepts.length === 1) {
    return { kind: "pair", deny: refusals[0]!, allow: accepts[0]! };
  }
  return { kind: "stack", options: [...accepts, ...refusals] };
}

export function isRefusalDecision(decision: ProviderApprovalDecision): boolean {
  return isRefusal(decision);
}

/** How a settled approval reads in the transcript. */
export type ApprovalOutcome = "allowed" | "denied" | "expired" | "closed";

export function approvalOutcome(
  request: {
    readonly status: "pending" | "resolved" | "expired" | "cancelled";
    readonly decision?: ProviderApprovalDecision | undefined;
  } | null,
): ApprovalOutcome {
  if (request === null) return "closed";
  if (request.status === "expired") return "expired";
  if (request.status === "cancelled") return "closed";
  if (request.decision === undefined) return "closed";
  return isRefusal(request.decision) ? "denied" : "allowed";
}
