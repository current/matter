import {
  EnvironmentId,
  ProjectId,
  RuntimeRequestId,
  ThreadId,
} from "@t3tools/contracts/baseSchemas";
import type { MatterDecision } from "@t3tools/contracts/matterDecisions";
import type { WorkflowRun } from "@t3tools/contracts/workflow";
import { describe, expect, it } from "vite-plus/test";

import { buildNeedsYou } from "./needsYou.ts";
import type { MatterThreadItem } from "./timelineFeed.ts";

const environmentId = EnvironmentId.make("studio");
const at = (hour: number) => `2026-03-10T${String(hour).padStart(2, "0")}:00:00.000Z`;

function chat(id: string, hour: number, overrides: Partial<MatterThreadItem> = {}) {
  return {
    key: `studio:${id}`,
    ref: { environmentId, threadId: ThreadId.make(id) },
    title: id,
    projectKey: null,
    projectName: null,
    attention: "needs",
    needsKind: "approval",
    failed: false,
    unread: false,
    pinned: false,
    settled: false,
    snoozed: false,
    activityAt: at(hour),
    runningSince: null,
    waitsOnBackground: false,
    providerName: null,
    driver: null,
    pullRequest: null,
    parentKey: null,
    createdAt: at(1),
    branch: null,
    worktreePath: null,
    ...overrides,
  } satisfies MatterThreadItem;
}

function decision(id: string, thread: string, overrides: Partial<MatterDecision> = {}) {
  return {
    id,
    revision: "1",
    source: { kind: "approval", requestId: RuntimeRequestId.make(id) },
    rootThreadId: ThreadId.make(thread),
    targetThreadId: ThreadId.make(thread),
    projectId: ProjectId.make("project"),
    sourceAnchor: "message",
    createdAt: at(9),
    updatedAt: at(9),
    headline: id,
    contextLine: "",
    sourceExcerpt: "",
    options: [],
    selectionMode: "single",
    freeformAllowed: false,
    urgency: "blocking",
    snoozedUntil: null,
    dismissed: false,
    pendingDispatch: null,
    failedDraft: null,
    allowedActions: ["open", "snooze"],
    ...overrides,
  } satisfies MatterDecision;
}

function run(runId: string, overrides: Partial<WorkflowRun> = {}): WorkflowRun {
  return {
    runId,
    workflow: "release",
    version: 1,
    title: runId,
    status: "paused",
    detail: null,
    result: null,
    pauses: 1,
    retired: false,
    resumesAt: null,
    parentRunId: null,
    parentStep: null,
    startedAt: at(1),
    updatedAt: at(7),
    endedAt: null,
    ...overrides,
  };
}

const feedOf = (input: Omit<Parameters<typeof buildNeedsYou>[0], "needsChildParents">) =>
  buildNeedsYou({ needsChildParents: new Set(), ...input });
const keys = (entries: ReadonlyArray<{ readonly key: string }>) => entries.map(({ key }) => key);

describe("buildNeedsYou", () => {
  it("merges every source newest first, with bots' chats left to their inbox items", () => {
    const feed = buildNeedsYou({
      chats: [
        chat("ask", 8),
        chat("bot", 11, { botId: "rex" }),
        chat("done", 12, { attention: "idle" }),
      ],
      needsChildParents: new Set(),
      bots: [
        { id: "studio/card:a", environmentId, createdAt: at(10), snoozedUntil: null },
        { id: "studio/card:b", environmentId, createdAt: at(11), snoozedUntil: at(20) },
        { id: "studio/signin:rex", environmentId, createdAt: "9999", snoozedUntil: null },
      ],
      workflows: [
        {
          environmentId,
          snapshot: {
            runs: [
              run("stuck"),
              run("retrying", { resumesAt: at(15) }),
              run("asks", { status: "waiting" }),
            ],
            questions: [{ runId: "asks", name: "ship", request: {}, askedAt: at(9), thread: null }],
          },
        },
      ],
    });
    expect(keys(feed.waiting)).toEqual([
      "studio/signin:rex",
      "studio/card:a",
      "studio/workflow:asks:ship",
      "studio:ask",
      "studio/workflow:stuck",
    ]);
    expect(keys(feed.later)).toEqual(["studio/card:b"]);
  });

  it("shows a chat's blocking decision in place of the chat, and counts nothing optional", () => {
    const feed = feedOf({
      chats: [chat("ask", 8), chat("plain", 7), chat("replied", 6)],
      decisions: [
        {
          environmentId,
          decisions: [
            decision("block", "ask"),
            decision("maybe", "plain", { urgency: "optional" }),
            decision("merged", "plain", { source: { kind: "merge_settle" } }),
            decision("sending", "replied", { pendingDispatch: { id: "p", sendAt: at(9) } }),
            decision("gone", "elsewhere"),
          ],
        },
      ],
    });
    expect(keys(feed.waiting)).toEqual(["studio/decision:block", "studio:plain"]);
    expect(keys(feed.optional)).toEqual(["studio/decision:maybe", "studio/decision:merged"]);
    expect(keys(feed.sending)).toEqual(["studio/decision:sending"]);
  });

  it("keeps a chat away while its only decision is snoozed, and back for a new one", () => {
    const snoozed = decision("later", "ask", { snoozedUntil: at(20) });
    const read = (decisions: MatterDecision[]) =>
      feedOf({ chats: [chat("ask", 8)], decisions: [{ environmentId, decisions }] });
    expect(keys(read([snoozed]).waiting)).toEqual([]);
    expect(keys(read([snoozed]).later)).toEqual(["studio/decision:later"]);
    expect(keys(read([snoozed, decision("new", "ask")]).waiting)).toEqual(["studio/decision:new"]);
  });

  it("leaves out everything on a machine out of reach, except a failure to read", () => {
    const feed = buildNeedsYou({
      chats: [
        chat("asks", 8),
        chat("failed", 7, { attention: "review", needsKind: null, failed: true, unread: true }),
      ],
      needsChildParents: new Set(),
      waitingBots: [{ key: "studio/bot:rex", environmentId }],
      decisions: [{ environmentId, decisions: [decision("d", "asks")] }],
      workflows: [
        { environmentId, snapshot: { runs: [run("r", { status: "paused" })], questions: [] } },
      ],
      away: new Set([environmentId]),
    });
    expect(feed.waiting.map((entry) => entry.key)).toEqual(["studio:failed"]);
  });
});
