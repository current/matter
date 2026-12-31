import type {
  ProviderApprovalDecision,
  ProviderApprovalOption,
  ProviderRequestKind,
} from "@t3tools/contracts/providerPolicy";
import { msg } from "gt-react-native";

import type { MessageResolver } from "../../../../../i18n/messages";

/** What an approval is for, by kind, in the Mac's words. */
export const APPROVAL_TITLES: Record<ProviderRequestKind, Parameters<MessageResolver>[0]> = {
  command: msg("Command approval"),
  "file-read": msg("File read approval"),
  "file-change": msg("File change approval"),
  "mcp-elicitation": msg("App access approval"),
  permission: msg("App permission approval"),
};

const DEFAULT_LABELS = {
  accept: msg({ context: "verb, response to an approval request" })`Approve`,
  acceptForSession: msg("Always allow this session"),
  decline: msg({ context: "verb, response to an approval request" })`Decline`,
  cancel: msg({ context: "verb, response to an approval request" })`Cancel`,
} as const;

/** The provider's own options, else the Mac's four. */
export function approvalOptions(
  options: ReadonlyArray<ProviderApprovalOption> | undefined,
  resolve: MessageResolver,
): ReadonlyArray<ProviderApprovalOption> {
  if (options && options.length > 0) return options;
  return (["accept", "acceptForSession", "decline", "cancel"] as const).map((decision) => ({
    decision,
    label: resolve(DEFAULT_LABELS[decision]),
  }));
}

export type ApprovalLayout =
  /** Decline then Approve, as on the Mac, with the rarer answers in a menu before them. */
  | {
      readonly kind: "pair";
      readonly deny: ProviderApprovalOption;
      readonly allow: ProviderApprovalOption;
      readonly more: ReadonlyArray<ProviderApprovalOption>;
    }
  /** A provider with answers of its own: stacked, the accepting ones first and refusals last. */
  | { readonly kind: "stack"; readonly options: ReadonlyArray<ProviderApprovalOption> };

export function isRefusalDecision(decision: ProviderApprovalDecision): boolean {
  return decision === "decline" || decision === "cancel";
}

export function approvalLayout(options: ReadonlyArray<ProviderApprovalOption>): ApprovalLayout {
  const refusals = options.filter((option) => isRefusalDecision(option.decision));
  const accepts = options.filter((option) => !isRefusalDecision(option.decision));
  const allow =
    accepts.find((option) => option.decision === "accept") ??
    (accepts.length === 1 ? accepts[0] : undefined);
  const deny =
    refusals.find((option) => option.decision === "decline") ??
    (refusals.length === 1 ? refusals[0] : undefined);
  if (allow !== undefined && deny !== undefined) {
    const more = options.filter((option) => option !== allow && option !== deny);
    return { kind: "pair", deny, allow, more };
  }
  return { kind: "stack", options: [...accepts, ...refusals] };
}

/** How a settled approval reads in the transcript. */
export type ApprovalOutcome = "allowed" | "denied" | "expired" | "cancelled" | "closed";

export function approvalOutcome(
  request: {
    readonly status: "pending" | "resolved" | "expired" | "cancelled";
    readonly decision?: ProviderApprovalDecision | undefined;
  } | null,
): ApprovalOutcome {
  if (request === null) return "closed";
  if (request.status === "expired" || request.status === "cancelled") return request.status;
  if (request.decision === undefined) return "closed";
  return isRefusalDecision(request.decision) ? "denied" : "allowed";
}

/** What followed a request nobody answered: nothing yet, more of its own turn, or a new message. */
export function afterUnanswered(
  items: ReadonlyArray<{
    readonly id: string;
    readonly type: string;
    readonly runId: string | null;
  }>,
  request: { readonly id: string; readonly runId: string | null },
): "last" | "wentOn" | "movedOn" {
  const at = items.findIndex((item) => item.id === request.id);
  if (at === -1) return "movedOn";
  const next = items
    .slice(at + 1)
    .find(
      (item) =>
        item.type === "user_message" ||
        (item.type === "assistant_message" && item.runId === request.runId),
    );
  if (next === undefined) return "last";
  return next.type === "user_message" ? "movedOn" : "wentOn";
}
