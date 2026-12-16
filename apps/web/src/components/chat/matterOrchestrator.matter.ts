import type {
  EnvironmentId,
  MatterOrchestratorThreadState,
  MatterOrchestratorThreadsResponse,
  ScopedThreadRef,
  ThreadId,
} from "@t3tools/contracts";
import { useGT } from "gt-react";
import { useEffect, useSyncExternalStore } from "react";

import { type MatterApiConfig, matterApiRequest, useMatterApiConfig } from "../../addons/matterApi";
import { toastManager } from "../ui/toast";
import type { MatterOrchestrateControl } from "./MatterComposerModeControl.matter";

/**
 * Orchestrate mode per thread, read from the thread's own server (`/api/mattr/orchestrator`).
 * One module store so the composer, the Whisper Pill and the sidebar share each read.
 */
const threads = new Map<string, MatterOrchestratorThreadState>();
const enabledByEnvironment = new Map<EnvironmentId, ReadonlySet<ThreadId>>();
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

function setEnabledId(environmentId: EnvironmentId, threadId: ThreadId, enabled: boolean) {
  const known = enabledByEnvironment.get(environmentId) ?? new Set<ThreadId>();
  if (known.has(threadId) === enabled) return;
  const next = new Set(known);
  if (enabled) next.add(threadId);
  else next.delete(threadId);
  enabledByEnvironment.set(environmentId, next);
}

function store(ref: ScopedThreadRef, state: MatterOrchestratorThreadState) {
  threads.set(keyOf(ref), state);
  setEnabledId(ref.environmentId, ref.threadId, state.enabled);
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
    const { threadIds } = await matterApiRequest<MatterOrchestratorThreadsResponse>(
      config,
      "/api/mattr/orchestrator/threads",
    );
    enabledByEnvironment.set(environmentId, new Set(threadIds));
    emit();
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
      setEnabledId(ref.environmentId, ref.threadId, !enabled);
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
  // A new run (or a run's new status) reads the ledger again.
  const loadKey =
    environmentId === null || threadId === null ? null : `${threadId}:${options.refreshKey ?? ""}`;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- reads the ledger from the thread's server, again on each run change and while a turn runs
  useEffect(() => {
    if (config === null || environmentId === null || threadId === null || loadKey === null) return;
    const target = { environmentId, threadId };
    void loadThread(config, target);
    if (!live) return;
    const timer = setInterval(() => void loadThread(config, target), LIVE_POLL_MS);
    return () => clearInterval(timer);
  }, [config, environmentId, threadId, live, loadKey]);
  return useSyncExternalStore(subscribe, () =>
    ref === null ? null : (threads.get(keyOf(ref)) ?? null),
  );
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
const listTimers = new Map<EnvironmentId, ReturnType<typeof setInterval>>();

/** Which threads of an environment run in Orchestrate, for the sidebar's rows. */
export function useMatterOrchestratorThreadIds(
  environmentId: EnvironmentId,
): ReadonlySet<ThreadId> {
  const config = useMatterApiConfig(environmentId);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- one shared read per environment while any row shows, renewed each minute for agents that turn it on
  useEffect(() => {
    if (config === null) return;
    const held = listHolders.get(environmentId) ?? 0;
    listHolders.set(environmentId, held + 1);
    if (held === 0) {
      void loadEnabled(config, environmentId);
      listTimers.set(
        environmentId,
        setInterval(() => void loadEnabled(config, environmentId), LIST_POLL_MS),
      );
    }
    return () => {
      const left = (listHolders.get(environmentId) ?? 1) - 1;
      listHolders.set(environmentId, left);
      if (left > 0) return;
      clearInterval(listTimers.get(environmentId));
      listTimers.delete(environmentId);
    };
  }, [config, environmentId]);
  return useSyncExternalStore(subscribe, () => enabledByEnvironment.get(environmentId) ?? EMPTY);
}

const EMPTY: ReadonlySet<ThreadId> = new Set();
