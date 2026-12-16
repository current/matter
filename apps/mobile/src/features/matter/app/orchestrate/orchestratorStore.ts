import { useAtomValue } from "@effect/atom-react";
import { scopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import {
  matterAskCounts,
  matterOrchestratorSummaries,
} from "@t3tools/client-runtime/matter/orchestrator-asks";
import type { MatterOrchestratorRowSummary } from "@t3tools/client-runtime/matter/timeline-feed";
import type {
  EnvironmentId,
  MatterOrchestratorThreadState,
  MatterOrchestratorThreadsResponse,
  ScopedThreadRef,
  ThreadId,
} from "@t3tools/contracts";
import { Atom } from "effect/reactivity";
import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { AppState } from "react-native";

import { appAtomRegistry } from "../../../../state/atom-registry";
import { steadyNavigationThreadShellsAtom } from "../../../../state/threads";
import { matterBotsRequest } from "../api/matterBots";
import { useMachinesJson } from "../api/matterHttp";

/**
 * Orchestrate mode per thread, read from the thread's own machine (`/api/mattr/orchestrator`), as
 * the Mac's composer reads it. One module store, so the composer, the asks lane and the lists
 * share each read.
 */
const BASE = "/api/mattr/orchestrator/threads";
const LIVE_POLL_MS = 4_000;
const LIST_POLL_MS = 60_000;

const threadPath = (threadId: ThreadId) => `${BASE}/${encodeURIComponent(threadId)}`;
const keyOf = (ref: ScopedThreadRef) =>
  scopedThreadKey(scopeThreadRef(ref.environmentId, ref.threadId));

const EMPTY: ReadonlyMap<string, MatterOrchestratorRowSummary> = new Map();

/** Orchestrate threads and their ask counts, by scoped thread key, for every chat list. */
export const matterOrchestratorSummariesAtom = Atom.make(EMPTY).pipe(
  Atom.keepAlive,
  Atom.withLabel("matter:orchestrator-summaries"),
);

const threads = new Map<string, MatterOrchestratorThreadState>();
const inFlight = new Map<string, { readonly reason: string; readonly read: Promise<void> }>();
const listeners = new Set<() => void>();
/** Each machine's last list answer; a thread read or a toggle corrects its own entry. */
let byMachine = new Map<EnvironmentId, ReadonlyMap<ThreadId, MatterOrchestratorRowSummary>>();

function emit() {
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function publishSummaries() {
  const next = new Map<string, MatterOrchestratorRowSummary>();
  for (const [environmentId, summaries] of byMachine) {
    for (const [threadId, summary] of summaries) {
      next.set(scopedThreadKey(scopeThreadRef(environmentId, threadId)), summary);
    }
  }
  const current = appAtomRegistry.get(matterOrchestratorSummariesAtom);
  const same =
    current.size === next.size &&
    [...next].every(([key, summary]) => {
      const before = current.get(key);
      return (
        before?.openAsks === summary.openAsks && before.waitingOnUser === summary.waitingOnUser
      );
    });
  if (!same) appAtomRegistry.set(matterOrchestratorSummariesAtom, next);
}

function setSummary(environmentId: EnvironmentId, state: MatterOrchestratorThreadState) {
  const updated = new Map(byMachine.get(environmentId) ?? []);
  if (state.enabled) {
    const counts = matterAskCounts(state.asks);
    updated.set(state.threadId, { openAsks: counts.open, waitingOnUser: counts.decisions });
  } else {
    updated.delete(state.threadId);
  }
  byMachine = new Map(byMachine).set(environmentId, updated);
  publishSummaries();
}

function store(ref: ScopedThreadRef, state: MatterOrchestratorThreadState) {
  threads.set(keyOf(ref), state);
  setSummary(ref.environmentId, state);
  emit();
}

/**
 * One read per thread at a time; a read asked for a newer reason runs after the one in flight.
 * A machine without the routes simply has no Orchestrate threads.
 */
function loadThread(ref: ScopedThreadRef, reason = ""): Promise<void> {
  const key = keyOf(ref);
  const running = inFlight.get(key);
  if (running !== undefined) {
    return running.reason === reason
      ? running.read
      : running.read.then(() => loadThread(ref, reason));
  }
  const read = matterBotsRequest<MatterOrchestratorThreadState>(ref.environmentId, {
    method: "GET",
    path: threadPath(ref.threadId),
  })
    .then((state) => store(ref, state))
    .catch(() => undefined)
    .finally(() => inFlight.delete(key));
  inFlight.set(key, { reason, read });
  return read;
}

/**
 * Turns Orchestrate on or off at once, then keeps what the machine answers, or puts it back and
 * rejects.
 */
export async function setMatterOrchestratorEnabled(
  ref: ScopedThreadRef,
  enabled: boolean,
): Promise<void> {
  const before = threads.get(keyOf(ref));
  store(ref, {
    threadId: ref.threadId,
    enabled,
    since: before?.since ?? null,
    asks: before?.asks ?? [],
  });
  try {
    store(
      ref,
      await matterBotsRequest<MatterOrchestratorThreadState>(ref.environmentId, {
        method: "POST",
        path: threadPath(ref.threadId),
        body: { enabled },
      }),
    );
  } catch (error) {
    if (before === undefined) {
      threads.delete(keyOf(ref));
      setSummary(ref.environmentId, {
        threadId: ref.threadId,
        enabled: !enabled,
        since: null,
        asks: [],
      });
      emit();
    } else store(ref, before);
    throw error;
  }
}

/**
 * The thread's Orchestrate state and ask ledger. It reads again whenever `refreshKey` changes
 * (pass the latest run and its status) and every few seconds while `live`, since the lead updates
 * its asks mid-turn.
 */
export function useMatterOrchestratorThread(
  ref: ScopedThreadRef | null,
  options: { readonly refreshKey?: string | null; readonly live?: boolean } = {},
): MatterOrchestratorThreadState | null {
  const environmentId = ref?.environmentId ?? null;
  const threadId = ref?.threadId ?? null;
  const live = options.live === true;
  const refreshKey = options.refreshKey ?? "";
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- reads the ledger from the thread's machine, again on each run change and while a turn runs
  useEffect(() => {
    if (environmentId === null || threadId === null) return;
    const target = { environmentId, threadId };
    void loadThread(target, refreshKey);
    if (!live) return;
    const timer = setInterval(() => void loadThread(target, refreshKey), LIVE_POLL_MS);
    return () => clearInterval(timer);
  }, [environmentId, threadId, live, refreshKey]);
  return useSyncExternalStore(subscribe, () =>
    ref === null ? null : (threads.get(keyOf(ref)) ?? null),
  );
}

/**
 * Changes whenever a known Orchestrate thread starts or ends a run, so the list is read again as
 * its lead files a decision, not only on the minute.
 */
const orchestratorRunsKeyAtom = Atom.make((get) => {
  const summaries = get(matterOrchestratorSummariesAtom);
  if (summaries.size === 0) return "";
  return get(steadyNavigationThreadShellsAtom)
    .flatMap((thread) => {
      const key = scopedThreadKey(scopeThreadRef(thread.environmentId, thread.id));
      if (!summaries.has(key)) return [];
      return [`${key}:${thread.latestRun?.runId ?? ""}:${thread.latestRun?.status ?? ""}`];
    })
    .join("\n");
});

/**
 * Keeps every connected machine's Orchestrate list read, each minute while the app is in front
 * and whenever one of its threads' runs changes. Mounted once by the shell.
 */
export function useLoadMatterOrchestrator() {
  const [tick, setTick] = useState(0);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- renews the machines' Orchestrate lists each minute while the app is in front
  useEffect(() => {
    const timer = setInterval(() => {
      if (AppState.currentState === "active") setTick((value) => value + 1);
    }, LIST_POLL_MS);
    const appState = AppState.addEventListener("change", (next) => {
      if (next === "active") setTick((value) => value + 1);
    });
    return () => {
      clearInterval(timer);
      appState.remove();
    };
  }, []);
  const runsKey = useAtomValue(orchestratorRunsKeyAtom);
  const reloadKey = useMemo(() => hashKey(`${tick}\n${runsKey}`), [tick, runsKey]);
  const { loading, machines } = useMachinesJson<MatterOrchestratorThreadsResponse>(BASE, reloadKey);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- publishes the machines' answers to the atom every chat list reads
  useEffect(() => {
    if (loading) return;
    byMachine = new Map(
      machines.map((machine) => [
        machine.environmentId,
        new Map(
          matterOrchestratorSummaries(machine.value).map(({ threadId, ...counts }) => [
            threadId,
            counts,
          ]),
        ),
      ]),
    );
    publishSummaries();
  }, [loading, machines]);
}

function hashKey(text: string): number {
  let hash = 0;
  for (let index = 0; index < text.length; index += 1) {
    hash = (Math.imul(hash, 31) + text.charCodeAt(index)) | 0;
  }
  return hash;
}
