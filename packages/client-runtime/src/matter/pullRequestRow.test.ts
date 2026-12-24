import { describe, expect, it } from "vite-plus/test";

import {
  groupPullRequestRows,
  pullRequestRepositoryNames,
  pullRequestRowStatus,
} from "./pullRequestRow.ts";

type Row = Parameters<typeof pullRequestRowStatus>[0];
const row = (overrides: Partial<Row>): Row => ({
  state: "open",
  isDraft: false,
  mergeability: "mergeable",
  viewerReviewRequested: false,
  ...overrides,
});

describe("pullRequestRowStatus", () => {
  it.each([
    [{ state: "merged", checksState: "failing" }, null],
    [{}, null],
    [{ checksState: "failing", mergeability: "conflicting" }, "checks-failing"],
    [{ isDraft: true, mergeability: "conflicting" }, "conflicts"],
    [{ isDraft: true, reviewDecision: "changes-requested" }, "changes-requested"],
    [{ isDraft: true, viewerReviewRequested: true }, "draft"],
    [{ viewerReviewRequested: true, checksState: "pending" }, "your-review"],
    [{ reviewDecision: "review-required", checksState: "pending" }, "checks-running"],
    [{ reviewDecision: "review-required", checksState: "passing" }, "review-required"],
    [{ reviewDecision: "approved", checksState: "passing" }, "ready-to-merge"],
    [{ reviewDecision: "approved" }, "approved"],
    [{ checksState: "passing" }, "checks-passing"],
  ] as const)("%o says %s", (overrides, status) => {
    expect(pullRequestRowStatus(row(overrides))).toBe(status);
  });
});

describe("groupPullRequestRows", () => {
  it("puts your own first, even when they also ask for your review", () => {
    const entry = (name: string, login: string, asksYou: boolean, viewer?: string) => ({
      name,
      author: { login, name: null, avatarUrl: null },
      viewerReviewRequested: asksYou,
      viewer,
    });
    const groups = groupPullRequestRows(
      [
        entry("other", "sam", false),
        entry("review", "sam", true),
        entry("mine", "Robin", true),
        entry("mine on another account", "robin-work", false, "robin-work"),
      ],
      () => "robin",
    );
    expect(groups.map(({ id, entries }) => [id, entries.map(({ name }) => name)])).toEqual([
      ["authored", ["mine", "mine on another account"]],
      ["review-requested", ["review"]],
      ["others", ["other"]],
    ]);
  });
});

describe("pullRequestRepositoryNames", () => {
  it("names the owner only where two repositories share a name", () => {
    const names = pullRequestRepositoryNames([
      "example/aurora",
      "group/team/notes",
      "example/site",
      "sam/Site",
    ]);
    expect([...names.values()]).toEqual(["aurora", "notes", "example/site", "sam/Site"]);
  });
});
