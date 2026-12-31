import { useAtomValue } from "@effect/atom-react";
import {
  parseScopedThreadKey,
  scopedThreadKey,
  scopeThreadRef,
} from "@t3tools/client-runtime/environment";
import {
  matterAskCounts,
  matterOrchestratorSummaries,
} from "@t3tools/client-runtime/matter/orchestrator-asks";
import type { MatterOrchestratorRowSummary } from "@t3tools/client-runtime/matter/timeline-feed";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import type {
  MatterOrchestratorThreadState,
  MatterOrchestratorThreadsResponse,
} from "@t3tools/contracts/matterOrchestrator";
import * as Atom from "effect/reactivity/Atom";
import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { AppState } from "react-native";

import { appAtomRegistry } from "../../../../state/atom-registry";
import { steadyNavigationThreadShellsAtom } from "../../../../state/threads";
import { useWorkspaceEnvironments } from "../../../../state/workspace";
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

/** Whether any chat on the machine orchestrates now. */
export function useMachineOrchestrates(environmentId: EnvironmentId | null): boolean {
  const summaries = useAtomValue(matterOrchestratorSummariesAtom);
  if (environmentId === null) return false;
  for (const key of summaries.keys()) {
    if (parseScopedThreadKey(key)?.environmentId === environmentId) return true;
  }
  return false;
}

interface Ledger {
  readonly ref: ScopedThreadRef;
  state: MatterOrchestratorThreadState | null;
  updatedAt: number;
  readers: number;
  eviction: ReturnType<typeof setTimeout> | null;
  loading: { reason: string; read: Promise<void> } | null;
  writing: Promise<void> | null;
}
const threads = new Map<string, Ledger>();
const appliedLists = new WeakSet<MatterOrchestratorThreadsResponse>();

function ledgerFor(ref: ScopedThreadRef): Ledger {
  const key = keyOf(ref);
  const current = threads.get(key);
  if (current) return current;
  const ledger: Ledger = {
    ref,
    state: null,
    updatedAt: 0,
    readers: 0,
    eviction: null,
    loading: null,
    writing: null,
  };
  threads.set(key, ledger);
  return ledger;
}

function current(ledger: Ledger) {
  return threads.get(keyOf(ledger.ref)) === ledger;
}

function release(ledger: Ledger) {
  if (ledger.readers || ledger.writing || !current(ledger)) return;
  if (ledger.eviction) clearTimeout(ledger.eviction);
  ledger.eviction = setTimeout(() => {
    if (current(ledger)) threads.delete(keyOf(ledger.ref));
  }, 30_000);
}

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

function store(ledger: Ledger, state: MatterOrchestratorThreadState) {
  ledger.state = state;
  ledger.updatedAt = performance.now();
  setSummary(ledger.ref.environmentId, state);
  emit();
}

async function loadThread(ledger: Ledger, reason: string): Promise<void> {
  if (!current(ledger) || ledger.writing) return;
  const running = ledger.loading;
  if (running) {
    await running.read;
    if (running.reason !== reason && ledger.readers) return loadThread(ledger, reason);
    return;
  }
  const { ref } = ledger;
  const read = matterBotsRequest<MatterOrchestratorThreadState>(ref.environmentId, {
    method: "GET",
    path: threadPath(ref.threadId),
  })
    .then((state) => {
      if (current(ledger) && ledger.loading?.read === read) store(ledger, state);
    })
    .catch(() => undefined)
    .finally(() => {
      if (ledger.loading?.read === read) ledger.loading = null;
    });
  ledger.loading = { reason, read };
  return read;
}

export async function setMatterOrchestratorEnabled(
  ref: ScopedThreadRef,
  enabled: boolean,
): Promise<void> {
  const ledger = ledgerFor(ref);
  while (ledger.writing) await ledger.writing.catch(() => undefined);
  if (ledger.eviction) clearTimeout(ledger.eviction);
  if (!current(ledger)) throw new Error("Machine removed");
  ledger.loading = null;
  const before = ledger.state;
  const summary = byMachine.get(ref.environmentId)?.get(ref.threadId);
  const write = matterBotsRequest<MatterOrchestratorThreadState>(ref.environmentId, {
    method: "POST",
    allowed: () => current(ledger),
    path: threadPath(ref.threadId),
    body: { enabled },
  }).then((state) => {
    if (!current(ledger)) throw new Error("Machine removed");
    store(ledger, state);
  });
  ledger.writing = write;
  store(ledger, {
    threadId: ref.threadId,
    enabled,
    since: before?.since ?? null,
    asks: before?.asks ?? [],
  });
  try {
    await write;
  } catch (error) {
    if (current(ledger)) {
      ledger.state = before;
      ledger.updatedAt = performance.now();
      const updated = new Map(byMachine.get(ref.environmentId));
      if (summary) updated.set(ref.threadId, summary);
      else updated.delete(ref.threadId);
      byMachine.set(ref.environmentId, updated);
      publishSummaries();
      emit();
    }
    throw error;
  } finally {
    ledger.writing = null;
    release(ledger);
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
    const ledger = ledgerFor({ environmentId, threadId });
    ledger.readers += 1;
    if (ledger.eviction) clearTimeout(ledger.eviction);
    void loadThread(ledger, refreshKey);
    const timer = live
      ? setInterval(() => void loadThread(ledger, refreshKey), LIVE_POLL_MS)
      : null;
    return () => {
      if (timer) clearInterval(timer);
      ledger.readers -= 1;
      release(ledger);
    };
  }, [environmentId, threadId, live, refreshKey]);
  return useSyncExternalStore(subscribe, () =>
    ref === null ? null : (threads.get(keyOf(ref))?.state ?? null),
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
  const environments = useWorkspaceEnvironments();
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- invalidate removed hosts even when the readable set stays the same
  useEffect(() => {
    const saved = new Set(environments.map((environment) => environment.environmentId));
    let removed = false;
    for (const [key, ledger] of threads) {
      if (saved.has(ledger.ref.environmentId)) continue;
      if (ledger.eviction) clearTimeout(ledger.eviction);
      threads.delete(key);
      removed = true;
    }
    if (removed) emit();
    for (const id of byMachine.keys()) {
      if (!saved.has(id)) {
        byMachine.delete(id);
        removed = true;
      }
    }
    if (removed) publishSummaries();
  }, [environments]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- publishes the machines' answers to the atom every chat list reads
  useEffect(() => {
    if (loading) return;
    for (const machine of machines) {
      // Reusing another machine's cached list must not replay it over a newer toggle.
      if (appliedLists.has(machine.value)) continue;
      appliedLists.add(machine.value);
      const summaries = new Map(
        matterOrchestratorSummaries(machine.value).map(({ threadId, ...counts }) => [
          threadId,
          counts,
        ]),
      );
      for (const ledger of threads.values()) {
        if (
          ledger.ref.environmentId !== machine.environmentId ||
          (!ledger.writing && ledger.updatedAt < machine.startedAt)
        )
          continue;
        const { threadId } = ledger.ref;
        const newer = byMachine.get(machine.environmentId)?.get(threadId);
        if (newer) summaries.set(threadId, newer);
        else summaries.delete(threadId);
      }
      byMachine.set(machine.environmentId, summaries);
    }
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
