import type { CanvasChangedEvent, CanvasWork, EnvironmentId } from "@t3tools/contracts";
import { applyDesignLayerEdits } from "@t3tools/shared/matterDesign/designCanvasLayers";
import {
  createContext,
  createElement,
  useContext,
  useEffect,
  useSyncExternalStore,
  type ReactNode,
} from "react";

import { matterDesignApiFor, type MatterDesignRpcApi } from "./rpc/matterDesignRpcApi";

/**
 * One canvas data cache per environment (Synara's per-frame QueryClient): works, the library
 * summaries and the per-chat turn cards. One subscriber applies layer deltas, refetches a work
 * when it cannot, holds events while this client's own write is in flight, and never lets a work
 * go backwards.
 */
export interface CanvasCache {
  readonly environmentId: EnvironmentId | null;
  readonly api: MatterDesignRpcApi;
}

export interface CanvasQueryResult<A> {
  readonly data: A | undefined;
  readonly error: unknown;
  readonly isPending: boolean;
  readonly isError: boolean;
  readonly isFetching: boolean;
  readonly refetch: () => Promise<void>;
}

type Snapshot<A> = Omit<CanvasQueryResult<A>, "refetch">;
type Entry<A> = {
  snapshot: Snapshot<A>;
  fetch: ((api: MatterDesignRpcApi) => Promise<A>) | null;
  inflight: Promise<void> | null;
  /** Bound once per entry, so readers keep one identity across renders. */
  load: (() => Promise<void>) | null;
  /** Changed while nobody read it: the next reader refetches. */
  stale: boolean;
  /** Summaries refetch on change events; a catalog (fonts) does not. */
  live: boolean;
  readers: number;
  listeners: Set<() => void>;
};
type WorkSync = { writes: number; refetching: boolean; queue: CanvasChangedEvent[] };
type CacheState = {
  works: Map<string, Entry<CanvasWork>>;
  queries: Map<string, Entry<unknown>>;
  syncs: Map<string, WorkSync>;
  summaryTimer: ReturnType<typeof setTimeout> | null;
};

const EMPTY: Snapshot<never> = {
  data: undefined,
  error: null,
  isPending: true,
  isError: false,
  isFetching: false,
};
const states = new WeakMap<CanvasCache, CacheState>();
const caches = new Map<EnvironmentId, CanvasCache>();
const writeListeners = new Set<() => void>();
/** Events beyond this while busy are dropped in favour of one refetch. */
const MAX_QUEUED_EVENTS = 64;

export function createCanvasCache(
  api: MatterDesignRpcApi,
  environmentId: EnvironmentId | null = null,
): CanvasCache {
  return { environmentId, api };
}

/** The one cache of an environment; `api` is resolved lazily so tests can stand one in. */
export function canvasCacheFor(
  environmentId: EnvironmentId,
  api: () => MatterDesignRpcApi,
): CanvasCache {
  let cache = caches.get(environmentId);
  if (!cache) caches.set(environmentId, (cache = createCanvasCache(api(), environmentId)));
  return cache;
}

/** The environment's cache over its RPC-backed API. */
export const matterDesignCacheFor = (environmentId: EnvironmentId) =>
  canvasCacheFor(environmentId, () => matterDesignApiFor(environmentId));

function stateOf(cache: CanvasCache): CacheState {
  let state = states.get(cache);
  if (!state)
    states.set(
      cache,
      (state = { works: new Map(), queries: new Map(), syncs: new Map(), summaryTimer: null }),
    );
  return state;
}

function entryIn<A>(map: Map<string, Entry<A>>, key: string): Entry<A> {
  let entry = map.get(key);
  if (!entry)
    map.set(
      key,
      (entry = {
        snapshot: EMPTY,
        fetch: null,
        inflight: null,
        load: null,
        stale: false,
        live: true,
        readers: 0,
        listeners: new Set(),
      }),
    );
  return entry;
}

function publish<A>(entry: Entry<A>, patch: Partial<Snapshot<A>>) {
  entry.snapshot = { ...entry.snapshot, ...patch };
  for (const listener of entry.listeners) listener();
}

/** Plain-JSON structural sharing: unchanged branches keep the previous references. */
function keepUnchanged<T>(previous: unknown, next: T): T {
  if (Object.is(previous, next)) return next;
  if (typeof previous !== "object" || typeof next !== "object" || !previous || !next) return next;
  if (Array.isArray(previous) !== Array.isArray(next)) return next;
  if (Array.isArray(next)) {
    const before = previous as readonly unknown[];
    let same = before.length === next.length;
    const merged = next.map((item, index) => {
      const kept = keepUnchanged(before[index], item);
      if (kept !== before[index]) same = false;
      return kept;
    });
    return (same ? previous : merged) as T;
  }
  const before = previous as Record<string, unknown>;
  const after = next as Record<string, unknown>;
  const keys = Object.keys(after);
  let same = keys.length === Object.keys(before).length;
  const merged: Record<string, unknown> = {};
  for (const key of keys) {
    merged[key] = keepUnchanged(before[key], after[key]);
    if (merged[key] !== before[key]) same = false;
  }
  return (same ? previous : merged) as T;
}

const isOlder = (a: CanvasWork, b: CanvasWork) => Date.parse(a.updatedAt) < Date.parse(b.updatedAt);

/** An older copy (a refetch that raced a newer write) never replaces a newer one. */
function keepNewestWork(previous: CanvasWork | undefined, next: CanvasWork): CanvasWork {
  if (previous && isOlder(next, previous)) return previous;
  return keepUnchanged(previous, next);
}

function setWorkData(cache: CanvasCache, workId: string, work: CanvasWork) {
  const entry = entryIn(stateOf(cache).works, workId);
  const next = keepNewestWork(entry.snapshot.data, work);
  if (next === entry.snapshot.data && !entry.snapshot.isPending && !entry.snapshot.isError) return;
  publish(entry, { data: next, error: null, isPending: false, isError: false });
}

/** The cached work, as Synara's `client.getQueryData(canvasWorkQueryKey(id))`. */
export function getCanvasWork(cache: CanvasCache, workId: string): CanvasWork | undefined {
  return stateOf(cache).works.get(workId)?.snapshot.data;
}

/** Writes a saved work to the cache unless the cache already holds a newer one. */
export function storeCanvasWork(cache: CanvasCache, work: CanvasWork) {
  setWorkData(cache, work.id, work);
}

function runFetch<A>(entry: Entry<A>, fetch: () => Promise<A>, isWork: boolean) {
  if (entry.inflight) return entry.inflight;
  publish(entry, { isFetching: true });
  entry.stale = false;
  const run = fetch().then(
    (value) => {
      const next = isWork
        ? keepNewestWork(entry.snapshot.data as CanvasWork | undefined, value as CanvasWork)
        : keepUnchanged(entry.snapshot.data, value);
      publish(entry, {
        data: next as A,
        error: null,
        isPending: false,
        isError: false,
        isFetching: false,
      });
    },
    (error: unknown) => {
      publish(entry, {
        error,
        isPending: entry.snapshot.data === undefined,
        isError: true,
        isFetching: false,
      });
    },
  );
  entry.inflight = run.finally(() => {
    entry.inflight = null;
  });
  return entry.inflight;
}

/** Refetches one work (Synara's `invalidateQueries` on its key). */
export function refetchCanvasWork(cache: CanvasCache, workId: string): Promise<void> {
  const entry = entryIn(stateOf(cache).works, workId);
  return runFetch(entry, () => cache.api.get({ workId }), true);
}

/** Refetches the summaries readers hold now (library lists, folders, turn cards); the rest go stale. */
export function invalidateCanvasSummaries(cache: CanvasCache): Promise<void> {
  const runs: Promise<void>[] = [];
  for (const entry of stateOf(cache).queries.values()) {
    if (!entry.live) continue;
    if (entry.readers > 0 && entry.fetch) {
      const fetch = entry.fetch;
      runs.push(runFetch(entry, () => fetch(cache.api), false));
    } else entry.stale = true;
  }
  return Promise.all(runs).then(() => undefined);
}

function scheduleSummaries(cache: CanvasCache, everything = false) {
  const state = stateOf(cache);
  if (everything) {
    for (const [workId, entry] of state.works)
      if (entry.readers > 0) void refetchCanvasWork(cache, workId);
      else entry.stale = true;
  }
  if (state.summaryTimer) return;
  state.summaryTimer = setTimeout(() => {
    state.summaryTimer = null;
    void invalidateCanvasSummaries(cache);
  }, 120);
}

function syncFor(cache: CanvasCache, workId: string): WorkSync {
  const syncs = stateOf(cache).syncs;
  let sync = syncs.get(workId);
  if (!sync) syncs.set(workId, (sync = { writes: 0, refetching: false, queue: [] }));
  return sync;
}

/** This client's writes to a work that have not settled yet (the header's saving state). */
export const canvasWritesInFlight = (cache: CanvasCache, workId: string) =>
  stateOf(cache).syncs.get(workId)?.writes ?? 0;

/** Calls `listener` whenever a write starts or settles; returns the unsubscribe. */
export function subscribeCanvasWrites(listener: () => void) {
  writeListeners.add(listener);
  return () => {
    writeListeners.delete(listener);
  };
}
const writesChanged = () => {
  for (const listener of writeListeners) listener();
};

/**
 * The cached work with `event`'s delta applied, or null when the cache does not hold exactly
 * the state before it (then the caller refetches). Unchanged parts keep their identity.
 */
export function applyCanvasFrameDelta(
  work: CanvasWork,
  event: CanvasChangedEvent,
): CanvasWork | null {
  const { delta, pageId, frameId, revision, updatedAt, previousUpdatedAt } = event;
  if (!delta || !pageId || !frameId || !revision || !updatedAt) return null;
  if (previousUpdatedAt !== work.updatedAt) return null;
  const page = work.pages.find((item) => item.id === pageId);
  const frame = page?.frames.find((item) => item.id === frameId);
  if (!page || !frame || frame.revision !== revision - 1) return null;
  let layers;
  try {
    layers = applyDesignLayerEdits(frame.layers, delta.operations);
  } catch {
    return null;
  }
  const { style: _style, ...rest } = frame;
  const next = {
    ...rest,
    ...(delta.style ? { style: delta.style } : {}),
    revision,
    layers,
    lastLayerEdit: delta.lastLayerEdit,
  };
  return {
    ...work,
    updatedAt,
    pages: work.pages.map((item) =>
      item === page
        ? {
            ...page,
            frames: page.frames.map((candidate) => (candidate === frame ? next : candidate)),
          }
        : item,
    ),
  };
}

function refetchWork(cache: CanvasCache, workId: string, sync: WorkSync) {
  sync.refetching = true;
  void refetchCanvasWork(cache, workId).finally(() => {
    sync.refetching = false;
    drain(cache, workId, sync);
  });
}

/** Applies one work event to the cache; false when only a refetch can catch up. */
function applyWorkEvent(cache: CanvasCache, event: CanvasChangedEvent): boolean {
  const entry = stateOf(cache).works.get(event.workId!);
  const cached = entry?.snapshot.data;
  // Nothing loaded: whoever mounts it next fetches the current work anyway.
  if (!entry || !cached) return true;
  if (event.updatedAt && Date.parse(event.updatedAt) <= Date.parse(cached.updatedAt)) return true;
  const next = applyCanvasFrameDelta(cached, event);
  if (!next) return false;
  publish(entry, { data: next });
  return true;
}

function drain(cache: CanvasCache, workId: string, sync: WorkSync) {
  if (sync.writes > 0 || sync.refetching) return;
  const queued = sync.queue.splice(0);
  // One refetch covers every event after the first that could not be applied.
  if (queued.some((event) => !applyWorkEvent(cache, event))) refetchWork(cache, workId, sync);
}

/** Handles a `changed` event from the environment's canvas subscription. */
export function handleCanvasChanged(cache: CanvasCache, event: CanvasChangedEvent) {
  if (event.scope === "library") return scheduleSummaries(cache);
  if (event.scope !== "work" || !event.workId) {
    // No scope: anything may have changed (reconnect, dropped events, folder archive).
    return scheduleSummaries(cache, true);
  }
  scheduleSummaries(cache);
  const sync = syncFor(cache, event.workId);
  if (sync.writes > 0 || sync.refetching) {
    // This client's own write (or a refetch) settles first; the queue replays after it.
    if (sync.queue.length >= MAX_QUEUED_EVENTS) sync.queue.splice(1);
    sync.queue.push(event);
    return;
  }
  if (!applyWorkEvent(cache, event)) refetchWork(cache, event.workId, sync);
}

/**
 * Runs one of this client's writes to a work and stores the saved work it returns. Events for
 * that work wait until it settles, so the echo of this write is recognised as already applied.
 */
export async function runCanvasWrite<A>(
  cache: CanvasCache,
  workId: string,
  task: () => Promise<A>,
  savedWork: (result: A) => CanvasWork = (result) => result as CanvasWork,
): Promise<A> {
  const sync = syncFor(cache, workId);
  sync.writes++;
  writesChanged();
  try {
    const result = await task();
    storeCanvasWork(cache, savedWork(result));
    return result;
  } finally {
    sync.writes--;
    writesChanged();
    drain(cache, workId, sync);
  }
}

const CanvasCacheContext = createContext<CanvasCache | null>(null);

export function CanvasCacheProvider({
  cache,
  children,
}: {
  cache: CanvasCache;
  children: ReactNode;
}) {
  return createElement(CanvasCacheContext.Provider, { value: cache }, children);
}

/** The mounted surface's cache (Synara's `useQueryClient()`). */
export function useCanvasCache(): CanvasCache {
  const cache = useContext(CanvasCacheContext);
  if (!cache) throw new Error("useCanvasCache needs a MatterDesignScope.");
  return cache;
}

/** Like `useCanvasCache`, for surfaces that render outside a scope too (a chat card). */
export function useOptionalCanvasCache(): CanvasCache | null {
  return useContext(CanvasCacheContext);
}

/** Counts a reader and loads the entry on its first read; returns the release. */
function retainEntry<A>(entry: Entry<A>): () => void {
  entry.readers++;
  const fresh = entry.snapshot.data !== undefined && !entry.snapshot.isPending && !entry.stale;
  if (!fresh && !entry.inflight) void entry.load?.();
  return () => {
    entry.readers--;
  };
}

const NO_LOAD = () => Promise.resolve();

function useEntry<A>(entry: Entry<A> | null, enabled: boolean): CanvasQueryResult<A> {
  const subscribe = (listener: () => void) => {
    if (!entry) return () => {};
    entry.listeners.add(listener);
    return () => {
      entry.listeners.delete(listener);
    };
  };
  const snapshot = useSyncExternalStore(
    subscribe,
    () => (entry ? entry.snapshot : EMPTY),
    () => (entry ? entry.snapshot : EMPTY),
  ) as Snapshot<A>;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- counts readers of a shared cache entry and loads it on first read, outside React state.
  useEffect(() => {
    if (!entry || !enabled) return;
    return retainEntry(entry);
  }, [entry, enabled]);
  return {
    ...snapshot,
    isPending: enabled ? snapshot.isPending : snapshot.data === undefined,
    refetch: entry?.load ?? NO_LOAD,
  };
}

function workEntry(cache: CanvasCache, workId: string): Entry<CanvasWork> {
  const entry = entryIn(stateOf(cache).works, workId);
  entry.load ??= () => refetchCanvasWork(cache, workId);
  return entry;
}

/** One work from the cache, fetched on first read (Synara's `useQuery(canvasWorkQueryOptions)`). */
export function useCanvasWork(
  workId: string | null | undefined,
  options: { readonly enabled?: boolean } = {},
): CanvasQueryResult<CanvasWork> {
  const cache = useCanvasCache();
  const enabled = (options.enabled ?? true) && !!workId;
  const entry = workId ? workEntry(cache, workId) : null;
  return useEntry(entry, enabled);
}

function configureQuery<A>(
  cache: CanvasCache,
  key: string,
  fetch: (api: MatterDesignRpcApi) => Promise<A>,
  live: boolean,
): Entry<A> {
  const entry = entryIn(stateOf(cache).queries, key) as Entry<A>;
  entry.fetch = fetch;
  entry.live = live;
  // Reads the entry's latest `fetch`, so a new closure each render never refetches by itself.
  entry.load ??= () => runFetch(entry, () => entry.fetch!(cache.api), false);
  return entry;
}

/**
 * Any other canvas read under a string key: the library list, folders, a chat's turn cards, the
 * font catalog. `live` (default) reads refetch on change events; `live: false` never does.
 */
export function useCanvasQuery<A>(
  queryKey: string | readonly unknown[],
  fetch: (api: MatterDesignRpcApi) => Promise<A>,
  options: { readonly enabled?: boolean; readonly live?: boolean } = {},
): CanvasQueryResult<A> {
  const cache = useCanvasCache();
  const enabled = options.enabled ?? true;
  const key = typeof queryKey === "string" ? queryKey : JSON.stringify(queryKey);
  return useEntry(configureQuery(cache, key, fetch, options.live ?? true), enabled);
}

/** Refetches one keyed read now (after a write the caller knows changed it). */
export function refetchCanvasQuery(
  cache: CanvasCache,
  queryKey: string | readonly unknown[],
): Promise<void> {
  const key = typeof queryKey === "string" ? queryKey : JSON.stringify(queryKey);
  const entry = stateOf(cache).queries.get(key);
  if (!entry?.fetch) return Promise.resolve();
  const fetch = entry.fetch;
  return runFetch(entry, () => fetch(cache.api), false);
}
