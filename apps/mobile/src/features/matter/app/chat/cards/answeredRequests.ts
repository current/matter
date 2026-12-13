import { useAtomValue } from "@effect/atom-react";
import type { ProviderApprovalDecision, ScopedThreadRef } from "@t3tools/contracts";
import { Atom } from "effect/reactivity";

import { appAtomRegistry } from "../../../../../state/atom-registry";

type Answer = ProviderApprovalDecision | "answered";

/**
 * Requests this device has answered, by machine, chat and request, kept until the app quits. A card's own state
 * would be lost when the list recycles its row before the server drops the request, and the
 * buttons would come back for a second send.
 */
const answeredRequestsAtom = Atom.make<Readonly<Record<string, Answer>>>({}).pipe(
  Atom.keepAlive,
  Atom.withLabel("matter:chat-answered-requests"),
);

const requestKey = (thread: ScopedThreadRef, requestId: string) =>
  JSON.stringify([thread.environmentId, thread.threadId, requestId]);

export function markRequestAnswered(
  thread: ScopedThreadRef,
  requestId: string,
  answer: Answer,
): void {
  const current = appAtomRegistry.get(answeredRequestsAtom);
  appAtomRegistry.set(answeredRequestsAtom, {
    ...current,
    [requestKey(thread, requestId)]: answer,
  });
}

export function useRequestAnswer(
  thread: ScopedThreadRef | null,
  requestId: string | null,
): Answer | null {
  return useAtomValue(answeredRequestsAtom, (answers) =>
    thread === null || requestId === null ? null : (answers[requestKey(thread, requestId)] ?? null),
  );
}
