import {
  pullRequestConversationThreads,
  type PullRequestActivity,
  type PullRequestCheck,
  type PullRequestComment,
  type PullRequestConversationThread,
} from "@t3tools/contracts/pullRequest";
import type { SourceControlProviderKind } from "@t3tools/contracts/sourceControl";

import { matchesPullRequestCommentFilter } from "../pullRequestActivityFilter.ts";

/** A comment, or a review thread's first comment with its replies, as the web Summary lists them. */
export interface PullRequestConversationItem {
  readonly id: string;
  readonly comment: PullRequestComment;
  readonly thread: PullRequestConversationThread | null;
  readonly replies: readonly PullRequestComment[];
  /** Replies the host has that this read left out. */
  readonly moreReplies: number;
}

/** The body without a bot's HTML-comment bookkeeping, or null when nothing is left to read. */
export function pullRequestVisibleBody(body: string): string | null {
  return body.replace(/<!--[\s\S]*?-->/gu, "").trim().length === 0
    ? null
    : body.replace(/^\s*\n/u, "").trimEnd();
}

/** Every conversation, oldest first. Hosts may list a thread's comments flat as well; those count once. */
export function pullRequestConversation(
  activity: Pick<PullRequestActivity, "comments" | "reviewThreads" | "overviewThreads">,
): readonly PullRequestConversationItem[] {
  const byId = new Map(activity.comments.map((comment) => [comment.id, comment]));
  const inThreads = new Set<string>();
  const items: PullRequestConversationItem[] = [];
  for (const thread of pullRequestConversationThreads(activity)) {
    const [comment, ...replies] = thread.comments
      .map(
        (entry): PullRequestComment =>
          byId.get(entry.id) ?? {
            ...entry,
            kind: "review-comment",
            path: thread.path,
            reviewState: null,
          },
      )
      .sort((left, right) => Date.parse(left.createdAt) - Date.parse(right.createdAt));
    if (comment === undefined) continue;
    for (const entry of thread.comments) inThreads.add(entry.id);
    items.push({
      id: thread.id,
      comment,
      thread,
      replies,
      moreReplies: Math.max(0, (thread.commentCount ?? 0) - thread.comments.length),
    });
  }
  for (const comment of activity.comments) {
    if (inThreads.has(comment.id)) continue;
    // A plain "commented" review only wraps its line comments, which are threads of their own.
    if (
      pullRequestVisibleBody(comment.body) === null &&
      !/^(approved|changes[_-]requested|dismissed)$/iu.test(comment.reviewState ?? "")
    )
      continue;
    items.push({ id: comment.id, comment, thread: null, replies: [], moreReplies: 0 });
  }
  return items.sort(
    (left, right) => Date.parse(left.comment.createdAt) - Date.parse(right.comment.createdAt),
  );
}

/** Any comment that passes keeps its whole conversation, so a person's reply to a bot stays. */
export function filterPullRequestConversation(
  items: readonly PullRequestConversationItem[],
  filter: { readonly bots: boolean; readonly resolved: boolean },
  provider: SourceControlProviderKind | undefined,
): readonly PullRequestConversationItem[] {
  return items.filter(
    (item) =>
      (filter.resolved || item.thread?.isResolved !== true) &&
      [item.comment, ...item.replies].some((comment) =>
        matchesPullRequestCommentFilter(comment, filter, provider),
      ),
  );
}

export type PullRequestChecksLine =
  | { readonly kind: "passed" }
  | {
      readonly kind: "running" | "awaiting" | "failing" | "passing";
      readonly count: number;
      readonly total: number;
    };

/** What the web's checks line leads with; a failure outranks what still runs on a phone's one line. */
export function pullRequestChecksLine(
  checks: readonly PullRequestCheck[],
): PullRequestChecksLine | null {
  const total = checks.length;
  if (total === 0) return null;
  const count = (...statuses: readonly PullRequestCheck["status"][]) =>
    checks.filter((check) => statuses.includes(check.status)).length;
  const failing = count("failure", "cancelled");
  if (failing > 0) return { kind: "failing", count: failing, total };
  const awaiting = count("action-required");
  if (awaiting > 0) return { kind: "awaiting", count: awaiting, total };
  const running = count("pending");
  if (running > 0) return { kind: "running", count: running, total };
  const passed = count("success");
  return passed === total ? { kind: "passed" } : { kind: "passing", count: passed, total };
}
