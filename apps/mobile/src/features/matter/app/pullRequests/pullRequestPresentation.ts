import { useFocusEffect } from "@react-navigation/native";
import type { PullRequestChecksLine } from "@t3tools/client-runtime/matter/pull-request-conversation";
import type { PullRequestRowStatus } from "@t3tools/client-runtime/matter/pull-request-row";
import type { PullRequestCheck, PullRequestListEntry, PullRequestState } from "@t3tools/contracts";
import * as WebBrowser from "expo-web-browser";
import type { SFSymbol } from "expo-symbols";
import { msg, type useMessages } from "gt-react-native";
import { useCallback, useState } from "react";
import { AppState } from "react-native";

import { tryOpenWebLink } from "../../../../lib/openExternalUrl";
import type { MatterGlyphName } from "../ui/matterGlyphs";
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
  { readonly glyph: MatterGlyphName; readonly color: MatterColorName }
> = {
  open: { glyph: "pullRequests", color: "green" },
  draft: { glyph: "pullRequestDraft", color: "secondaryLabel" },
  merged: { glyph: "pullRequestMerged", color: "indigo" },
  closed: { glyph: "pullRequestClosed", color: "red" },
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
  draft: { symbol: "circle.dashed", color: "secondaryLabel" },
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

export const CHECKS_LINE_LOOK: Record<
  PullRequestChecksLine["kind"],
  { readonly symbol: SFSymbol; readonly color: MatterColorName; readonly ink: MatterColorName }
> = {
  failing: { ...CHECK_LOOK.failure, ink: "errorInk" },
  awaiting: { ...CHECK_LOOK["action-required"], ink: "needsInk" },
  running: { ...CHECK_LOOK.pending, ink: "secondaryLabel" },
  passing: { ...CHECK_LOOK.success, ink: "secondaryLabel" },
  passed: { ...CHECK_LOOK.success, ink: "secondaryLabel" },
};

/** The checks in one line, in the Mac's words. */
export function checksLineLabel(line: PullRequestChecksLine, m: Messages): string {
  if (line.kind === "passed") return m(msg({ context: "CI checks" })`All passed`);
  const { count, total } = line;
  return {
    failing: m(msg({ context: "CI checks" })`${{ count }} of ${{ total }} failing`),
    awaiting: m(msg({ context: "CI checks" })`${{ count }} of ${{ total }} awaiting action`),
    running: m(msg({ context: "CI checks" })`${{ count }} of ${{ total }} running`),
    passing: m(msg({ context: "CI checks" })`${{ count }} of ${{ total }} passing`),
  }[line.kind];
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
