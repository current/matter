import type {
  ClaudeCloudRemoteSession,
  ClaudeCloudSessionState,
  ThreadId,
} from "@t3tools/contracts";

import type { MatterThreadItem } from "./timelineFeed.ts";

/**
 * Claude Cloud runs a chat started (by its agent's `claude_cloud_launch` or the user), shown like
 * that chat's subagents: in its Whisper Pill and nested under it in the sidebar while they run or
 * wait on input. A run brought back into a local thread (teleported) is that thread's now.
 */

export type MatterCloudRunState = Extract<ClaudeCloudSessionState, "running" | "needs_input">;

export interface MatterCloudRun {
  readonly id: string;
  readonly title: string;
  readonly state: MatterCloudRunState;
  readonly sourceThreadId: ThreadId;
  readonly instanceId: string;
  /** What it waits on, while it needs input. */
  readonly needsAction: string | null;
  /** Who acts while it needs input: the launching chat's agent, or the user. */
  readonly waitsOn: MatterCloudRunWaiter | null;
  /** When its current run began: the last message Matter sent it, else its launch. */
  readonly startedAt: string;
  readonly updatedAt: string;
}

export type MatterCloudRunSession = Pick<
  ClaudeCloudRemoteSession,
  "id" | "title" | "state" | "instanceId" | "needsAction" | "createdAt" | "updatedAt"
> & {
  readonly tracked: Pick<
    NonNullable<ClaudeCloudRemoteSession["tracked"]>,
    "sourceThreadId" | "teleportedThreadId" | "lastMessageAt"
  > | null;
};

/** Who a waiting cloud run is waiting on. */
export type MatterCloudRunWaiter = "agent" | "user";

/** What a run's launching chat is doing, or null when it is gone, archived or hidden. */
export interface MatterCloudRunChat {
  /** The chat's own run is going (or queued). */
  readonly running: boolean;
  /** When the chat's latest run ended, if it has. */
  readonly lastRunEndedAt: string | null;
}

export type MatterCloudRunChatLookup = (threadId: ThreadId) => MatterCloudRunChat | null;

type AttributedSession = Pick<ClaudeCloudRemoteSession, "state" | "updatedAt"> & {
  readonly tracked: Pick<
    NonNullable<ClaudeCloudRemoteSession["tracked"]>,
    "sourceThreadId" | "teleportedThreadId"
  > | null;
};

/**
 * The chat that owns a cloud run, as a delegated subagent's parent does: the chat that launched
 * it while that chat is still listed. Null when the user owns it: they launched it themselves,
 * its chat is gone, archived or hidden, or it was brought back into a local thread.
 */
export function cloudRunOwnerChat(
  session: AttributedSession,
  chatFor: MatterCloudRunChatLookup,
): MatterCloudRunChat | null {
  const source = session.tracked?.sourceThreadId ?? null;
  if (source === null || session.tracked?.teleportedThreadId != null) return null;
  return chatFor(source);
}

/**
 * Who acts on a run waiting for input. The owning chat's agent, which Matter wakes with what the
 * run asks, while the chat's own run goes or hasn't started on it yet; once the chat's run has
 * ended after the run began waiting, the agent left it to the user, as a subagent's unanswered
 * approval falls to the user. The user too when no chat owns it. Null while the run doesn't wait.
 */
export function matterCloudRunWaitsOn(
  session: AttributedSession,
  chatFor: MatterCloudRunChatLookup,
): MatterCloudRunWaiter | null {
  if (session.state !== "needs_input") return null;
  const chat = cloudRunOwnerChat(session, chatFor);
  if (chat === null) return "user";
  if (chat.running) return "agent";
  const ended = chat.lastRunEndedAt === null ? Number.NaN : Date.parse(chat.lastRunEndedAt);
  return Number.isFinite(ended) && ended > Date.parse(session.updatedAt) ? "user" : "agent";
}

/** Whether a cloud session raises Needs you: it waits, and no chat's agent is on it. */
export function matterCloudRunNeedsUser(
  session: AttributedSession,
  chatFor: MatterCloudRunChatLookup,
): boolean {
  return matterCloudRunWaitsOn(session, chatFor) === "user";
}

const everyChatRunning: MatterCloudRunChatLookup = () => ({
  running: true,
  lastRunEndedAt: null,
});

function isMatterCloudRunState(
  state: ClaudeCloudSessionState | null | undefined,
): state is MatterCloudRunState {
  return state === "running" || state === "needs_input";
}

/** Every running or waiting cloud run that came from a chat, newest first. */
export function deriveMatterCloudRuns(
  sessions: ReadonlyArray<MatterCloudRunSession> | null,
  chatFor: MatterCloudRunChatLookup = everyChatRunning,
): ReadonlyArray<MatterCloudRun> {
  if (sessions === null) return [];
  const runs: MatterCloudRun[] = [];
  for (const session of sessions) {
    const source = session.tracked?.sourceThreadId ?? null;
    if (source === null || session.tracked?.teleportedThreadId != null) continue;
    if (!isMatterCloudRunState(session.state)) continue;
    runs.push({
      id: session.id,
      title: session.title,
      state: session.state,
      sourceThreadId: source,
      instanceId: session.instanceId,
      needsAction: session.needsAction,
      waitsOn: matterCloudRunWaitsOn(session, chatFor),
      startedAt: session.tracked?.lastMessageAt ?? session.createdAt,
      updatedAt: session.updatedAt,
    });
  }
  return runs.sort((left, right) => right.startedAt.localeCompare(left.startedAt));
}

const waitingFirst = (left: MatterCloudRun, right: MatterCloudRun) =>
  Number(right.waitsOn === "user") - Number(left.waitsOn === "user") ||
  Number(right.state === "needs_input") - Number(left.state === "needs_input");

/** The runs one chat started, the one waiting on the user first, then those waiting at all. */
export function matterCloudRunsForThread(
  runs: ReadonlyArray<MatterCloudRun>,
  threadId: ThreadId,
): ReadonlyArray<MatterCloudRun> {
  return runs.filter((run) => run.sourceThreadId === threadId).sort(waitingFirst);
}

/**
 * Runs grouped under the row each nests under. `rowKeyFor` maps a source thread id to that row's
 * key (the thread itself, or the listed thread it runs under), or null when it isn't listed.
 */
export function groupMatterCloudRuns(
  runs: ReadonlyArray<MatterCloudRun>,
  rowKeyFor: (sourceThreadId: ThreadId) => string | null,
): ReadonlyMap<string, ReadonlyArray<MatterCloudRun>> {
  const index = new Map<string, MatterCloudRun[]>();
  for (const run of runs) {
    const key = rowKeyFor(run.sourceThreadId);
    if (key === null) continue;
    const bucket = index.get(key) ?? [];
    bucket.push(run);
    index.set(key, bucket);
  }
  for (const bucket of index.values()) bucket.sort(waitingFirst);
  return index;
}

/**
 * Cloud runs as work below their source thread, for `workingDescendantSince`, so the chat stays
 * busy while its run works or waits on the chat's own agent, like a pending delegated child.
 * A run waiting on the user isn't the chat's work: it is what the chat needs you for.
 */
export function matterCloudRunWork(
  runs: ReadonlyArray<MatterCloudRun>,
  threadKeyFor: (sourceThreadId: ThreadId) => string,
): ReadonlyArray<{ readonly parentKey: string; readonly since: string }> {
  return runs
    .filter((run) => run.waitsOn !== "user")
    .map((run) => ({ parentKey: threadKeyFor(run.sourceThreadId), since: run.startedAt }));
}

/**
 * Whether watchers (the pill, the sidebars) keep reading remote state: only while a chat's cloud
 * run was last seen running or waiting. Otherwise one read on mount, and on the nudges below.
 */
export function shouldWatchMatterCloudRuns(
  sessions: ReadonlyArray<MatterCloudRunSession> | null,
): boolean {
  return deriveMatterCloudRuns(sessions).length > 0;
}

/**
 * A key that changes when a chat may have just launched a cloud run: its run starting or ending.
 * Watchers re-read once on each change instead of polling for new launches.
 */
export function matterCloudRunNudgeKey(
  latestRun: { readonly runId: string; readonly status: string } | null,
): string {
  return latestRun === null ? "" : `${latestRun.runId}:${latestRun.status}`;
}

/**
 * Marks the chats a cloud run waits on the user for as needing you, as a subagent's unanswered
 * approval does. `threadKeyFor` maps a source thread to the row key it shows under.
 */
export function withCloudRunsNeedingUser<T extends MatterThreadItem>(
  items: ReadonlyArray<T>,
  runs: ReadonlyArray<MatterCloudRun>,
  threadKeyFor: (sourceThreadId: ThreadId) => string,
): ReadonlyArray<T> {
  const waiting = new Set(
    runs.filter((run) => run.waitsOn === "user").map((run) => threadKeyFor(run.sourceThreadId)),
  );
  if (waiting.size === 0) return items;
  return items.map((item) =>
    !waiting.has(item.key) || item.attention === "needs"
      ? item
      : { ...item, attention: "needs" as const, needsKind: "input" as const },
  );
}
