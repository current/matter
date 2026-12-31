import { useAtomValue } from "@effect/atom-react";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import type { ProviderApprovalDecision } from "@t3tools/contracts/providerPolicy";
import * as Atom from "effect/reactivity/Atom";

import { appAtomRegistry } from "../../../../../state/atom-registry";

type Answer = ProviderApprovalDecision | "answered";

type Response = { readonly answer: Answer; readonly pending: boolean };

// The list can recycle a card between a tap, the command acknowledgment and the host's
// projection update. All three states belong to the request, including while away from chat.
const answeredRequestsAtom = Atom.make<Readonly<Record<string, Response>>>({}).pipe(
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
    [requestKey(thread, requestId)]: { answer, pending: false },
  });
}

export function sendRequestAnswer<R extends { readonly _tag: string } | undefined>(
  thread: ScopedThreadRef,
  requestId: string,
  answer: Answer,
  send: () => Promise<R>,
): Promise<R> | null {
  const key = requestKey(thread, requestId);
  const current = appAtomRegistry.get(answeredRequestsAtom);
  if (current[key]) return null;
  const response = { answer, pending: true };
  appAtomRegistry.set(answeredRequestsAtom, { ...current, [key]: response });

  async function submit() {
    try {
      const result = await send();
      if (result?._tag === "Success") markRequestAnswered(thread, requestId, answer);
      return result;
    } finally {
      const latest = appAtomRegistry.get(answeredRequestsAtom);
      if (latest[key] === response) {
        const next = { ...latest };
        delete next[key];
        appAtomRegistry.set(answeredRequestsAtom, next);
      }
    }
  }
  return submit();
}

export function useRequestResponse(
  thread: ScopedThreadRef | null,
  requestId: string | null,
): Response | null {
  return useAtomValue(answeredRequestsAtom, (answers) =>
    thread === null || requestId === null ? null : (answers[requestKey(thread, requestId)] ?? null),
  );
}

export function useRequestAnswer(
  thread: ScopedThreadRef | null,
  requestId: string | null,
): Answer | null {
  const response = useRequestResponse(thread, requestId);
  return response && !response.pending ? response.answer : null;
}
