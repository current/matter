import type { PullRequestComment, PullRequestReviewThread } from "@t3tools/contracts/pullRequest";
import { describe, expect, it } from "vite-plus/test";

import {
  filterPullRequestConversation,
  pullRequestConversation,
} from "./pullRequestConversation.ts";

const comment = (
  id: string,
  minute: number,
  more: Partial<PullRequestComment> = {},
): PullRequestComment => ({
  id,
  kind: "issue-comment",
  author: { login: "ada-example", name: null, avatarUrl: null },
  body: id,
  createdAt: `2026-12-01T10:${String(minute).padStart(2, "0")}:00Z`,
  url: null,
  path: null,
  reviewState: null,
  ...more,
});
const bot = { login: "lint-bot", name: null, avatarUrl: null, isBot: true };
const thread = (
  id: string,
  isResolved: boolean,
  comments: readonly PullRequestComment[],
): PullRequestReviewThread => ({
  id,
  path: "src/a.ts",
  line: 3,
  side: "right",
  isResolved,
  isOutdated: false,
  comments,
});

describe("pullRequestConversation", () => {
  it("counts a thread's comments once, in time order, and drops empty review wrappers", () => {
    const line = comment("line", 5, { kind: "review-comment" });
    const items = pullRequestConversation({
      comments: [
        comment("late", 9),
        line,
        comment("wrapper", 5, { kind: "review", body: "", reviewState: "COMMENTED" }),
        comment("verdict", 1, { kind: "review", body: "", reviewState: "APPROVED" }),
      ],
      reviewThreads: [thread("thread", false, [comment("reply", 7), line])],
    });
    expect(items.map(({ id, replies }) => [id, replies.map((reply) => reply.id)])).toEqual([
      ["verdict", []],
      ["thread", ["reply"]],
      ["late", []],
    ]);
  });

  it("hides bots and resolved threads, but keeps a bot thread a person answered", () => {
    const items = pullRequestConversation({
      comments: [comment("bot", 1, { author: bot })],
      reviewThreads: [
        thread("answered", false, [comment("finding", 2, { author: bot }), comment("answer", 3)]),
        thread("resolved", true, [comment("old", 4)]),
      ],
    });
    const shown = filterPullRequestConversation(items, { bots: false, resolved: false }, undefined);
    expect(shown.map(({ id }) => id)).toEqual(["answered"]);
  });
});
