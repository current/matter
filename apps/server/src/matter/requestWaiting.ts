import * as DateTime from "effect/DateTime";

import {
  isListedThreadLineage,
  type OrchestrationV2ThreadShell,
  type RuntimeRequestId,
  type ThreadId,
} from "@t3tools/contracts";

// The one rule for what a chat waits on the user for. A bot's Talk refuses spoken words by it
// before a send (MatterBotService), again as the send commits (EventSink), and a linked
// environment answers by it for a task delegated there (t3_thread_read's `requestWaiting`).

/** A request that waits on the user, and the chat that asks. */
export interface WaitingRequest {
  readonly kind: "approval" | "question";
  readonly requestId: RuntimeRequestId;
  readonly threadId: ThreadId;
}

type Shell = Pick<
  OrchestrationV2ThreadShell,
  | "id"
  | "lineage"
  | "pendingRuntimeRequest"
  | "activityRunStatus"
  | "activityRunStartedAt"
  | "status"
>;

/** The run a thread works in right now; older shells omit the field, so its status stands in. */
const runIsLive = (thread: Pick<Shell, "activityRunStatus" | "status">) =>
  thread.activityRunStatus !== undefined
    ? thread.activityRunStatus !== null
    : ["preparing", "starting", "running", "waiting"].includes(thread.status);

/**
 * Whether the run a thread works in now raised its request. One raised before that run's work
 * began was left by an ended run. A run that continues another's work counts from that one's
 * start, so a request left just before it still counts: the doubt goes to refusing.
 */
const askedByLiveRun = (thread: Shell, request: NonNullable<Shell["pendingRuntimeRequest"]>) =>
  runIsLive(thread) &&
  !(
    thread.activityRunStartedAt != null &&
    DateTime.toEpochMillis(request.createdAt) < DateTime.toEpochMillis(thread.activityRunStartedAt)
  );

/**
 * `rootThreadId` and the chats shown inside it at any depth: subagents, side chats and workflow
 * steps. A fork is the user's own chat, so it and what it owns stay out.
 */
export function ownedThreadIds(
  rootThreadId: ThreadId,
  family: ReadonlyArray<Pick<Shell, "id" | "lineage">>,
): ReadonlySet<ThreadId> {
  const owned = new Set<ThreadId>([rootThreadId]);
  // Parents come before their children in no particular order, so sweep until nothing is added.
  for (let grew = true; grew;) {
    grew = false;
    for (const thread of family) {
      const parent = thread.lineage.parentThreadId;
      if (
        owned.has(thread.id) ||
        parent === null ||
        !owned.has(parent) ||
        isListedThreadLineage(thread.lineage)
      )
        continue;
      owned.add(thread.id);
      grew = true;
    }
  }
  return owned;
}

/**
 * What `rootThreadId` waits on the user for, an approval before a question. The root's request
 * always counts (its card stays in the chat); an owned chat's only while the run that raised it
 * still goes, as one left by an ended run is shown nowhere. `rootIsTask` holds the root to the
 * owned chats' rule.
 */
export function requestWaitingIn(
  rootThreadId: ThreadId,
  family: ReadonlyArray<Shell>,
  options: { readonly rootIsTask?: boolean } = {},
): WaitingRequest | null {
  const owned = ownedThreadIds(rootThreadId, family);
  let waiting: WaitingRequest | null = null;
  for (const thread of family) {
    const request = thread.pendingRuntimeRequest;
    if (request === null || request.kind === "auth_refresh" || !owned.has(thread.id)) continue;
    if (
      (thread.id !== rootThreadId || options.rootIsTask === true) &&
      !askedByLiveRun(thread, request)
    )
      continue;
    const found = { requestId: request.id, threadId: thread.id };
    if (request.kind !== "user_input") return { kind: "approval", ...found };
    waiting ??= { kind: "question", ...found };
  }
  return waiting;
}
