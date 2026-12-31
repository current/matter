import { useAtomValue } from "@effect/atom-react";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { useEffect, useSyncExternalStore } from "react";

import { scopedThreadKey } from "../../../../lib/scopedEntities";
import { environmentThreadDetails } from "../../../../state/threads";
import { latestReplyFrom, type LatestReply } from "./chatPreview";

/** Enough for every chat a session opens; the oldest reply goes first past it. */
const KEPT = 200;

let replies: ReadonlyMap<string, LatestReply> = new Map();
const listeners = new Set<() => void>();

export function recordLatestReply(key: string, reply: LatestReply) {
  const before = replies.get(key);
  if (before?.runId === reply.runId && before.text === reply.text) return;
  const next = new Map(replies);
  next.delete(key);
  next.set(key, reply);
  if (next.size > KEPT) next.delete(next.keys().next().value!);
  replies = next;
  for (const listener of listeners) listener();
}

export function subscribeLatestReplies(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** The latest reply of each chat this session has shown, by thread key. */
export function currentLatestReplies(): ReadonlyMap<string, LatestReply> {
  return replies;
}

export function useLatestReplies(): ReadonlyMap<string, LatestReply> {
  return useSyncExternalStore(subscribeLatestReplies, currentLatestReplies);
}

/**
 * Notes the open chat's latest reply for its sidebar row. The chat on screen already holds its
 * turn items, so this reads them without loading anything; mount it only for that chat, and only
 * while no run streams into it.
 */
export function LatestReplyCapture(props: { readonly threadRef: ScopedThreadRef }) {
  const rows = useAtomValue(environmentThreadDetails.visibleTurnItemsAtom(props.threadRef));
  const reply = latestReplyFrom(rows);
  const key = scopedThreadKey(props.threadRef.environmentId, props.threadRef.threadId);
  const runId = reply?.runId ?? null;
  const text = reply?.text ?? null;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- writes the session's reply store, which outlives this view
  useEffect(() => {
    if (runId !== null && text !== null) recordLatestReply(key, { runId, text });
  }, [key, runId, text]);
  return null;
}
