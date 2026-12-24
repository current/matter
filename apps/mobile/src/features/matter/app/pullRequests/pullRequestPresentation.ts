import { useFocusEffect } from "@react-navigation/native";
import type { PullRequestRowStatus } from "@t3tools/client-runtime/matter/pull-request-row";
import type { PullRequestCheck, PullRequestListEntry, PullRequestState } from "@t3tools/contracts";
import * as WebBrowser from "expo-web-browser";
import type { SFSymbol } from "expo-symbols";
import { msg, type useMessages } from "gt-react-native";
import { useCallback, useState } from "react";
import { AppState } from "react-native";

import type { AppSymbolName } from "../../../../components/ui/AppSymbol";
import { tryOpenWebLink } from "../../../../lib/openExternalUrl";
import { PullRequestGlyph } from "../../../pull-requests/pullRequestGlyphs";
import type { MatterColorName } from "../ui/tokens";

type Messages = ReturnType<typeof useMessages>;

export type PullRequestVisualState = PullRequestState | "draft";

export function pullRequestVisualState(
  pr: Pick<PullRequestListEntry, "state"> & { readonly isDraft?: boolean | undefined },
): PullRequestVisualState {
  return pr.state === "open" && pr.isDraft === true ? "draft" : pr.state;
}

const STATE_COPY = {
  open: msg({ context: "pull request state" })`Open`,
  draft: msg({ context: "pull request state" })`Draft`,
  merged: msg({ context: "pull request state" })`Merged`,
  closed: msg({ context: "pull request state" })`Closed`,
};

export const PULL_REQUEST_STATE_LOOK: Record<
  PullRequestVisualState,
  { readonly symbol: AppSymbolName; readonly color: MatterColorName }
> = {
  open: { symbol: PullRequestGlyph.pullRequest, color: "green" },
  draft: { symbol: PullRequestGlyph.draft, color: "secondaryLabel" },
  merged: { symbol: PullRequestGlyph.merged, color: "indigo" },
  closed: { symbol: PullRequestGlyph.closed, color: "red" },
};

export function pullRequestStateLabel(state: PullRequestVisualState, m: Messages) {
  return m(STATE_COPY[state]);
}

export const CHECK_LOOK: Record<
  PullRequestCheck["status"],
  { readonly symbol: SFSymbol; readonly color: MatterColorName }
> = {
  success: { symbol: "checkmark.circle.fill", color: "green" },
  failure: { symbol: "xmark.circle.fill", color: "red" },
  cancelled: { symbol: "xmark.circle", color: "secondaryLabel" },
  "action-required": { symbol: "exclamationmark.circle.fill", color: "orange" },
  pending: { symbol: "clock.fill", color: "orange" },
  skipped: { symbol: "minus.circle", color: "secondaryLabel" },
  neutral: { symbol: "minus.circle", color: "secondaryLabel" },
};

export function checkStatusLabel(check: PullRequestCheck, m: Messages) {
  // GitHub's own workflow runs wait for a maintainer's approval; other checks only say "action".
  if (check.status === "action-required" && /\/actions\/runs\/\d+(?:\/|$)/u.test(check.url ?? ""))
    return m(msg("Awaiting approval"));
  return {
    success: m(msg({ context: "CI check status" })`Passed`),
    failure: m(msg({ context: "CI check status" })`Failed`),
    cancelled: m(msg({ context: "CI check status" })`Cancelled`),
    "action-required": m(msg("Awaiting action")),
    pending: m(msg({ context: "CI check status" })`Running`),
    skipped: m(msg({ context: "CI check status" })`Skipped`),
    neutral: m(msg({ context: "CI check status" })`Neutral`),
  }[check.status];
}

/** What a list row says an open pull request waits on, in the Mac's words and colours. */
export const ROW_STATUS_LOOK: Record<
  PullRequestRowStatus,
  { readonly symbol: SFSymbol; readonly color: MatterColorName }
> = {
  "checks-failing": CHECK_LOOK.failure,
  conflicts: { symbol: "exclamationmark.triangle.fill", color: "red" },
  "changes-requested": { symbol: "person.fill.xmark", color: "orange" },
  draft: { symbol: "pencil", color: "secondaryLabel" },
  "your-review": { symbol: "eye.fill", color: "orange" },
  "checks-running": CHECK_LOOK.pending,
  "review-required": { symbol: "person.badge.clock", color: "secondaryLabel" },
  "ready-to-merge": CHECK_LOOK.success,
  approved: { symbol: "person.fill.checkmark", color: "green" },
  "checks-passing": CHECK_LOOK.success,
};

export function rowStatusLabel(status: PullRequestRowStatus, baseBranch: string, m: Messages) {
  return {
    "checks-failing": m(msg("Checks failing")),
    conflicts: m(msg`Conflicts with ${{ branch: baseBranch }}`),
    "changes-requested": m(msg("Changes requested")),
    draft: m(STATE_COPY.draft),
    "your-review": m(msg("Your review")),
    "checks-running": m(msg("Checks running")),
    "review-required": m(msg("Review required")),
    "ready-to-merge": m(msg("Ready to merge")),
    approved: m(msg({ context: "review status badge" })`Approved`),
    "checks-passing": m(msg("Checks passing")),
  }[status];
}

const CHECK_ORDER: Record<PullRequestCheck["status"], number> = {
  failure: 0,
  "action-required": 1,
  cancelled: 2,
  pending: 3,
  success: 4,
  neutral: 5,
  skipped: 6,
};

/** Failures first, as the host's own checks page leads with what needs looking at. */
export function sortedChecks(checks: readonly PullRequestCheck[]) {
  return [...checks].sort(
    (left, right) =>
      CHECK_ORDER[left.status] - CHECK_ORDER[right.status] || left.name.localeCompare(right.name),
  );
}

/** "3 passed, 1 failed, 2 running": every status that has a check, worst first. */
export function checksSummary(checks: readonly PullRequestCheck[], m: Messages): string {
  const count = (status: PullRequestCheck["status"]) =>
    checks.filter((check) => check.status === status).length;
  const failed = count("failure");
  const action = count("action-required");
  const cancelled = count("cancelled");
  const running = count("pending");
  const passed = count("success");
  const skipped = count("skipped") + count("neutral");
  return [
    failed && m(msg({ context: "CI checks" })`${{ count: failed }} failed`),
    action && m(msg({ context: "CI checks" })`${{ count: action }} need action`),
    cancelled && m(msg({ context: "CI checks" })`${{ count: cancelled }} cancelled`),
    running && m(msg({ context: "CI checks" })`${{ count: running }} running`),
    passed && m(msg({ context: "CI checks" })`${{ count: passed }} passed`),
    skipped && m(msg({ context: "CI checks" })`${{ count: skipped }} skipped`),
  ]
    .filter((part): part is string => typeof part === "string")
    .join(", ");
}

export function worstCheckStatus(
  checks: readonly PullRequestCheck[],
): PullRequestCheck["status"] | null {
  return sortedChecks(checks)[0]?.status ?? null;
}

/** The in-app Safari view, falling back to the browser where it can't open. */
export function openInBrowser(url: string) {
  WebBrowser.openBrowserAsync(url).catch(() => void tryOpenWebLink(url, "pull-request"));
}

/** A clock for relative times, ticking each minute only while the screen is focused. */
export function useMinuteClock(): number {
  const [now, setNow] = useState(Date.now);
  useFocusEffect(
    useCallback(() => {
      const update = () => setNow(Date.now());
      update();
      const timer = setInterval(update, 60_000);
      const subscription = AppState.addEventListener("change", (state) => {
        if (state === "active") update();
      });
      return () => {
        clearInterval(timer);
        subscription.remove();
      };
    }, []),
  );
  return now;
}
