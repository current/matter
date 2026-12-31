import type { PullRequestListEntry } from "@t3tools/contracts/pullRequest";

export type PullRequestRowStatus =
  | "checks-failing"
  | "conflicts"
  | "changes-requested"
  | "draft"
  | "your-review"
  | "checks-running"
  | "review-required"
  | "ready-to-merge"
  | "approved"
  | "checks-passing";

/**
 * The one thing an open pull request waits on, first match wins; null when a list row has nothing
 * to say. The order is the web row's own (`pullRequestRowStatus` in upstream's `PullRequestRow`).
 */
export function pullRequestRowStatus(
  entry: Pick<
    PullRequestListEntry,
    | "state"
    | "isDraft"
    | "mergeability"
    | "checksState"
    | "reviewDecision"
    | "viewerReviewRequested"
  >,
): PullRequestRowStatus | null {
  if (entry.state !== "open") return null;
  if (entry.checksState === "failing") return "checks-failing";
  if (entry.mergeability === "conflicting") return "conflicts";
  if (entry.reviewDecision === "changes-requested") return "changes-requested";
  if (entry.isDraft) return "draft";
  if (entry.viewerReviewRequested) return "your-review";
  if (entry.checksState === "pending") return "checks-running";
  if (entry.reviewDecision === "review-required") return "review-required";
  if (entry.reviewDecision === "approved")
    return entry.checksState === undefined ? "approved" : "ready-to-merge";
  return entry.checksState === undefined ? null : "checks-passing";
}

export type PullRequestGroupId = "authored" | "review-requested" | "others";

/** The web list's groups, in its order: your own, the ones that ask for your review, the rest. */
export function groupPullRequestRows<
  Entry extends Pick<PullRequestListEntry, "author" | "viewer" | "viewerReviewRequested">,
>(
  entries: readonly Entry[],
  /** The host account a row was read as, for a server that doesn't name it on the row. */
  fallbackViewer: (entry: Entry) => string | null | undefined,
): readonly { readonly id: PullRequestGroupId; readonly entries: readonly Entry[] }[] {
  const groups: Record<PullRequestGroupId, Entry[]> = {
    authored: [],
    "review-requested": [],
    others: [],
  };
  for (const entry of entries) {
    const viewer = (entry.viewer ?? fallbackViewer(entry))?.toLowerCase();
    if (viewer && entry.author?.login.toLowerCase() === viewer) groups.authored.push(entry);
    else if (entry.viewerReviewRequested) groups["review-requested"].push(entry);
    else groups.others.push(entry);
  }
  return (["authored", "review-requested", "others"] as const)
    .map((id) => ({ id, entries: groups[id] }))
    .filter((group) => group.entries.length > 0);
}

/**
 * What a narrow list calls each repository: its own name, with the owner only where two listed
 * repositories share that name.
 */
export function pullRequestRepositoryNames(
  repositories: Iterable<string>,
): ReadonlyMap<string, string> {
  const ownName = (repository: string) => repository.slice(repository.lastIndexOf("/") + 1);
  const all = new Set(repositories);
  const taken = new Map<string, Set<string>>();
  for (const repository of all) {
    const name = ownName(repository).toLowerCase();
    taken.set(name, (taken.get(name) ?? new Set()).add(repository.toLowerCase()));
  }
  return new Map(
    [...all].map((repository) => {
      const name = ownName(repository);
      return [repository, taken.get(name.toLowerCase())!.size > 1 ? repository : name];
    }),
  );
}
