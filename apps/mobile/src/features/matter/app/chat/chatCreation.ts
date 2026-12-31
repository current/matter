import { useAtomValue } from "@effect/atom-react";
import { asideSessionIdOfThread } from "@t3tools/client-runtime/matter/aside";
import type { EnvironmentThreadStatus } from "@t3tools/client-runtime/state/threads";
import { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";

import { scopedThreadKey } from "../../../../lib/scopedEntities";
import {
  pendingThreadCreationOutcomesAtom,
  selectThreadCreationDetail,
  type PendingThreadCreation,
  type PendingThreadCreationOutcome,
} from "../../../../state/pending-thread-creation";
import { threadOutboxManager } from "../../../../state/thread-outbox";
import type { QueuedThreadMessage } from "../../../../state/thread-outbox-model";
import type { ChatParams } from "../navigation/matterRoutes";

export type FailedThreadCreation = Extract<
  PendingThreadCreationOutcome,
  { readonly kind: "failed" }
>;

export interface ChatCreationDetail {
  readonly pendingCreation: PendingThreadCreation | null;
  readonly failedCreation: FailedThreadCreation | null;
  readonly detailRef: ScopedThreadRef | null;
}

/**
 * Resolves whether a chat screen may subscribe to server thread detail yet. A newly queued thread
 * creation waits for delivery so readers never hit a premature 404, flash "deleted", or sleep in
 * retry backoff while the host creates the thread.
 */
export function resolveChatCreationDetail(input: {
  readonly thread: ScopedThreadRef | null;
  readonly queuedMessagesByThreadKey: Readonly<
    Record<string, ReadonlyArray<QueuedThreadMessage> | undefined>
  >;
  readonly outcomes: Readonly<Record<string, PendingThreadCreationOutcome | undefined>>;
}): ChatCreationDetail {
  const threadKey =
    input.thread === null
      ? null
      : scopedThreadKey(input.thread.environmentId, input.thread.threadId);
  const { pendingCreation, detailRef } = selectThreadCreationDetail({
    threadRef: input.thread,
    threadKey,
    queuedMessagesByThreadKey: input.queuedMessagesByThreadKey,
    outcomes: input.outcomes,
  });
  const failedCreation =
    pendingCreation?.outcome?.kind === "failed" ? pendingCreation.outcome : null;
  return { pendingCreation, failedCreation, detailRef };
}

/**
 * Hook form of `resolveChatCreationDetail` for every chat detail reader.
 */
export function useChatCreationDetail(thread: ScopedThreadRef | null): ChatCreationDetail {
  const queuedMessagesByThreadKey = useAtomValue(threadOutboxManager.queuedMessagesByThreadKeyAtom);
  const outcomes = useAtomValue(pendingThreadCreationOutcomesAtom);
  return resolveChatCreationDetail({ thread, queuedMessagesByThreadKey, outcomes });
}

/**
 * Opening readiness for `ChatTranscript`: a queued or failed creation is immediately drawable
 * without waiting on a server snapshot, and a failed creation never spins as loading.
 */
export function resolveChatTranscriptOpening(input: {
  readonly rowCount: number;
  readonly status: EnvironmentThreadStatus;
  readonly failedCreation: boolean;
}): { readonly loading: boolean; readonly drawable: boolean } {
  const loading =
    !input.failedCreation &&
    input.rowCount === 0 &&
    (input.status === "empty" || input.status === "synchronizing");
  const drawable = input.rowCount > 0 || input.failedCreation || input.status !== "empty";
  return { loading, drawable };
}

/**
 * Returns the thread store target to preload on chat open, or null for Aside sessions which load
 * over HTTP outside the thread store.
 */
export function chatPreloadTarget(chat: ChatParams): ScopedThreadRef | null {
  if (asideSessionIdOfThread(chat.threadId) !== null) return null;
  return {
    environmentId: EnvironmentId.make(chat.environmentId),
    threadId: ThreadId.make(chat.threadId),
  };
}
