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
import * as Option from "effect/Option";
import { useGT } from "gt-react";
import { useEffect, useSyncExternalStore } from "react";

import {
  type MatterApiConfig,
  matterApiConfigFor,
  matterApiRequest,
  useMatterApiConfig,
} from "../../addons/matterApi";
import { preparedConnectionsAtom } from "../../state/session";
import { toastManager } from "../ui/toast";
import type { MatterOrchestrateControl } from "./MatterComposerModeControl.matter";

/**
 * Orchestrate mode per thread, read from the thread's own server (`/api/mattr/orchestrator`).
 * One module store so the composer, the Whisper Pill and the sidebar share each read.
 */
const threads = new Map<string, MatterOrchestratorThreadState>();
/** Each environment's Orchestrate threads with their ask counts, for the sidebar's rows. */
const summariesByEnvironment = new Map<
  EnvironmentId,
  ReadonlyMap<ThreadId, MatterOrchestratorRowSummary>
>();
let summariesVersion = 0;
const inFlight = new Map<string, Promise<void>>();
const listeners = new Set<() => void>();

const keyOf = (ref: ScopedThreadRef) => `${ref.environmentId}\u0000${ref.threadId}`;
const threadPath = (threadId: ThreadId) =>
  `/api/mattr/orchestrator/threads/${encodeURIComponent(threadId)}`;

function emit() {
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function emitSummaries() {
  summariesVersion += 1;
  emit();
}

/** Keeps the list in step with a thread read, so an open chat's ledger reaches its row at once. */
function setSummary(environmentId: EnvironmentId, state: MatterOrchestratorThreadState) {
  const known = summariesByEnvironment.get(environmentId) ?? new Map();
  const before = known.get(state.threadId);
  const counts = matterAskCounts(state.asks);
  const next = state.enabled ? { openAsks: counts.open, waitingOnUser: counts.decisions } : null;
  if (
    next === null
      ? before === undefined
      : before?.openAsks === next.openAsks && before.waitingOnUser === next.waitingOnUser
  ) {
    return;
  }
  const updated = new Map(known);
  if (next === null) updated.delete(state.threadId);
  else updated.set(state.threadId, next);
  summariesByEnvironment.set(environmentId, updated);
  summariesVersion += 1;
}

function store(ref: ScopedThreadRef, state: MatterOrchestratorThreadState) {
  threads.set(keyOf(ref), state);
  setSummary(ref.environmentId, state);
  emit();
}

/** One read per key at a time; a server without the routes simply has no orchestrator threads. */
function once(key: string, read: () => Promise<void>): Promise<void> {
  const running = inFlight.get(key);
  if (running !== undefined) return running;
  const next = read()
    .catch(() => undefined)
    .finally(() => inFlight.delete(key));
  inFlight.set(key, next);
  return next;
}

function loadThread(config: MatterApiConfig, ref: ScopedThreadRef) {
  return once(`thread:${keyOf(ref)}`, async () => {
    store(
      ref,
      await matterApiRequest<MatterOrchestratorThreadState>(config, threadPath(ref.threadId)),
    );
  });
}

function loadEnabled(config: MatterApiConfig, environmentId: EnvironmentId) {
  return once(`list:${environmentId}`, async () => {
    const response = await matterApiRequest<MatterOrchestratorThreadsResponse>(
      config,
      "/api/mattr/orchestrator/threads",
    );
    summariesByEnvironment.set(
      environmentId,
      new Map(
        matterOrchestratorSummaries(response).map(({ threadId, ...counts }) => [threadId, counts]),
      ),
    );
    emitSummaries();
  });
}

/** Turns Orchestrate on or off at once, then keeps what the server answers (or puts it back). */
async function setMatterOrchestratorEnabled(
  config: MatterApiConfig,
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
      await matterApiRequest<MatterOrchestratorThreadState>(config, threadPath(ref.threadId), {
        method: "POST",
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

const LIVE_POLL_MS = 4_000;
const LIST_POLL_MS = 60_000;

/**
 * The thread's Orchestrate state and ask ledger. It reads again whenever `refreshKey` changes
 * (pass the latest run and its status) and every few seconds while `live`, since the lead
 * updates its asks mid-turn.
 */
export function useMatterOrchestratorThread(
  ref: ScopedThreadRef | null,
  options: { readonly refreshKey?: string | null; readonly live?: boolean } = {},
): MatterOrchestratorThreadState | null {
  const config = useMatterApiConfig(ref?.environmentId ?? null);
  const environmentId = ref?.environmentId ?? null;
  const threadId = ref?.threadId ?? null;
  const live = options.live === true;
  const state = useSyncExternalStore(subscribe, () =>
    ref === null ? null : (threads.get(keyOf(ref)) ?? null),
  );
  const enabled = state?.enabled === true;
  // A new run (or a run's new status) reads the ledger again.
  const loadKey =
    environmentId === null || threadId === null ? null : `${threadId}:${options.refreshKey ?? ""}`;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- reads the ledger from the thread's server on each run change
  useEffect(() => {
    if (config === null || environmentId === null || threadId === null || loadKey === null) return;
    void loadThread(config, { environmentId, threadId });
  }, [config, environmentId, threadId, loadKey]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- polls the ask ledger while an Orchestrate turn is live and visible
  useEffect(() => {
    if (config === null || environmentId === null || threadId === null || !live || !enabled) return;
    const target = { environmentId, threadId };
    const poll = () => {
      if (typeof document !== "undefined" && document.visibilityState === "hidden") return;
      void loadThread(config, target);
    };
    const timer = setInterval(poll, LIVE_POLL_MS);
    const onVisibility = () => {
      if (document.visibilityState === "visible") void loadThread(config, target);
    };
    if (typeof document !== "undefined") {
      document.addEventListener("visibilitychange", onVisibility);
    }
    return () => {
      clearInterval(timer);
      if (typeof document !== "undefined") {
        document.removeEventListener("visibilitychange", onVisibility);
      }
    };
  }, [config, environmentId, threadId, live, enabled]);
  return state;
}

/**
 * Orchestrate for the composer, on a server thread or a draft (its thread id is the one the
 * server thread will take). `control` is undefined until the thread's server can be reached.
 */
export function useMatterOrchestrateControl(ref: ScopedThreadRef) {
  const gt = useGT();
  const config = useMatterApiConfig(ref.environmentId);
  const enabled = useMatterOrchestratorThread(ref)?.enabled === true;
  const save = async (next: boolean): Promise<boolean> => {
    if (config === null) return false;
    try {
      await setMatterOrchestratorEnabled(config, ref, next);
      return true;
    } catch {
      toastManager.add({
        type: "error",
        title: next ? gt`Couldn't turn on Orchestrate` : gt`Couldn't turn off Orchestrate`,
        description: gt`This machine's Matter may be too old for it, or offline.`,
      });
      return false;
    }
  };
  const control: MatterOrchestrateControl | undefined =
    config === null ? undefined : { enabled, onChange: (value) => void save(value) };
  return { enabled, control, save };
}

const listHolders = new Map<EnvironmentId, number>();
const listCleanups = new Map<EnvironmentId, () => void>();

/** One shared list read per environment while anything shows it, renewed each minute. */
function holdList(config: MatterApiConfig, environmentId: EnvironmentId): () => void {
  const held = listHolders.get(environmentId) ?? 0;
  listHolders.set(environmentId, held + 1);
  if (held === 0) {
    let lastLoadedAt = Date.now();
    const read = () => {
      lastLoadedAt = Date.now();
      void loadEnabled(config, environmentId);
    };
    read();
    const timer = setInterval(() => {
      if (typeof document !== "undefined" && document.visibilityState === "hidden") return;
      read();
    }, LIST_POLL_MS);
    const onVisibility = () => {
      if (document.visibilityState === "visible" && Date.now() - lastLoadedAt >= LIST_POLL_MS) {
        read();
      }
    };
    if (typeof document !== "undefined") {
      document.addEventListener("visibilitychange", onVisibility);
    }
    listCleanups.set(environmentId, () => {
      clearInterval(timer);
      if (typeof document !== "undefined") {
        document.removeEventListener("visibilitychange", onVisibility);
      }
    });
  }
  return () => {
    const left = (listHolders.get(environmentId) ?? 1) - 1;
    listHolders.set(environmentId, left);
    if (left > 0) return;
    listCleanups.get(environmentId)?.();
    listCleanups.delete(environmentId);
  };
}

let summariesSnapshot: {
  version: number;
  key: string;
  value: Map<string, MatterOrchestratorRowSummary>;
} | null = null;

/**
 * Orchestrate threads and their ask counts across the given environments, by scoped thread key,
 * for the sidebar model: a decision waiting on the user files its thread under Needs you.
 */
export function useMatterOrchestratorSummaries(
  environmentIds: ReadonlyArray<EnvironmentId>,
): ReadonlyMap<string, MatterOrchestratorRowSummary> {
  // Keyed by the ids' text, so a caller's new array of the same ids changes nothing.
  const idsKey = environmentIds.join("\n");
  const prepared = useAtomValue(preparedConnectionsAtom(idsKey));
  const ids = idsKey === "" ? [] : (idsKey.split("\n") as EnvironmentId[]);
  const targets = ids.flatMap((environmentId, index) => {
    const connection = Option.getOrNull(prepared[index] ?? Option.none());
    return connection === null ? [] : [{ environmentId, config: matterApiConfigFor(connection) }];
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- one shared list read per environment while the sidebar shows, renewed each minute for agents that turn it on
  useEffect(() => {
    const releases = targets.map(({ config, environmentId }) => holdList(config, environmentId));
    return () => {
      for (const release of releases) release();
    };
  }, [targets]);
  return useSyncExternalStore(subscribe, () => {
    if (summariesSnapshot?.version === summariesVersion && summariesSnapshot.key === idsKey) {
      return summariesSnapshot.value;
    }
    const value = new Map<string, MatterOrchestratorRowSummary>();
    for (const environmentId of ids) {
      for (const [threadId, summary] of summariesByEnvironment.get(environmentId) ?? []) {
        value.set(scopedThreadKey(scopeThreadRef(environmentId, threadId)), summary);
      }
    }
    summariesSnapshot = { version: summariesVersion, key: idsKey, value };
    return value;
  });
}
