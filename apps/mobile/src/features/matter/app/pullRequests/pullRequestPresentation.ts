import { useFocusEffect } from "@react-navigation/native";
import type {
  PullRequestCheck,
  PullRequestChecksState,
  PullRequestListEntry,
  PullRequestListResult,
  PullRequestState,
} from "@t3tools/contracts";
import * as WebBrowser from "expo-web-browser";
import type { SFSymbol } from "expo-symbols";
import { msg, type useMessages } from "gt-react-native";
import { useCallback, useState } from "react";
import { AppState } from "react-native";

import { tryOpenWebLink } from "../../../../lib/openExternalUrl";
import { PullRequestGlyph } from "../../../pull-requests/pullRequestGlyphs";
import type { EnvironmentPullRequestListEntry } from "../../../pull-requests/pullRequestList";
import type { MatterColorName } from "../ui/tokens";

type Messages = ReturnType<typeof useMessages>;

export type PullRequestVisualState = PullRequestState | "draft";

export function pullRequestVisualState(
  pr: Pick<PullRequestListEntry, "state"> & { readonly isDraft?: boolean | undefined },
): PullRequestVisualState {
  return pr.state === "open" && pr.isDraft === true ? "draft" : pr.state;
}

const STATE_COPY = {
  open: msg("Open", { $context: "pull request state" }),
  draft: msg("Draft", { $context: "pull request state" }),
  merged: msg("Merged", { $context: "pull request state" }),
  closed: msg("Closed", { $context: "pull request state" }),
};

/**
 * SF Symbols only (the shared glyph table's closed and draft marks are custom assets). Closed
 * takes its own shape, not only red, so open and closed differ without colour.
 */
export const PULL_REQUEST_STATE_LOOK: Record<
  PullRequestVisualState,
  { readonly symbol: SFSymbol; readonly color: MatterColorName }
> = {
  open: { symbol: PullRequestGlyph.pullRequest, color: "green" },
  draft: { symbol: PullRequestGlyph.pullRequest, color: "secondaryLabel" },
  merged: { symbol: PullRequestGlyph.merged, color: "indigo" },
  closed: { symbol: "xmark.circle", color: "red" },
};

export function pullRequestStateLabel(state: PullRequestVisualState, m: Messages) {
  return m(STATE_COPY[state]);
}

export function checksStateLabel(state: PullRequestChecksState, m: Messages) {
  return {
    passing: m(msg("Checks passing")),
    failing: m(msg("Some checks weren’t successful")),
    pending: m(msg("Checks running")),
  }[state];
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

/**
 * The list's rollup in the detail's glyphs. Its "failing" also covers cancelled checks, so it
 * says what GitHub's rollup says ("Some checks weren't successful") as a warning, not a failure:
 * the detail's red X marks only checks that failed.
 */
export const CHECKS_LOOK: Record<
  PullRequestChecksState,
  { readonly symbol: SFSymbol; readonly color: MatterColorName }
> = {
  passing: CHECK_LOOK.success,
  failing: { symbol: "exclamationmark.circle.fill", color: "orange" },
  pending: CHECK_LOOK.pending,
};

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
    failed && m(msg("{count} failed", { count: failed, $context: "CI checks" })),
    action && m(msg("{count} need action", { count: action, $context: "CI checks" })),
    cancelled && m(msg("{count} cancelled", { count: cancelled, $context: "CI checks" })),
    running && m(msg("{count} running", { count: running, $context: "CI checks" })),
    passed && m(msg("{count} passed", { count: passed, $context: "CI checks" })),
    skipped && m(msg("{count} skipped", { count: skipped, $context: "CI checks" })),
  ]
    .filter((part): part is string => typeof part === "string")
    .join(", ");
}

export function worstCheckStatus(
  checks: readonly PullRequestCheck[],
): PullRequestCheck["status"] | null {
  return sortedChecks(checks)[0]?.status ?? null;
}

export type PullRequestListSectionId = "review" | "yours" | "open" | "merged" | "closed";

export interface PullRequestListSection {
  readonly id: PullRequestListSectionId;
  readonly entries: readonly EnvironmentPullRequestListEntry[];
}

/**
 * Open pull requests split by what they ask of the viewer (their review, then their own), then
 * merged and closed ones, each in the list's order.
 */
export function pullRequestListSections(
  entries: readonly EnvironmentPullRequestListEntry[],
  viewers: PullRequestListResult["viewers"],
): readonly PullRequestListSection[] {
  const buckets: Record<PullRequestListSectionId, EnvironmentPullRequestListEntry[]> = {
    review: [],
    yours: [],
    open: [],
    merged: [],
    closed: [],
  };
  for (const entry of entries) {
    if (entry.state !== "open") {
      buckets[entry.state].push(entry);
      continue;
    }
    const viewer = viewers[`${entry.environmentId} ${entry.host}`];
    if (entry.viewerReviewRequested) buckets.review.push(entry);
    else if (viewer && entry.author?.login.toLowerCase() === viewer.toLowerCase())
      buckets.yours.push(entry);
    else buckets.open.push(entry);
  }
  return (["review", "yours", "open", "merged", "closed"] as const)
    .map((id) => ({ id, entries: buckets[id] }))
    .filter((section) => section.entries.length > 0);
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
