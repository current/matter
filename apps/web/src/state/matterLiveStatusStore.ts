import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import {
  MATTER_LIVE_STATUS_EVENTS_PATH,
  MATTER_LIVE_STATUS_PATH,
  MatterLiveStatusEvent,
  MatterLiveStatusSnapshot,
  type MatterLiveStatusEntry,
} from "@t3tools/contracts/matterLiveStatus";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { useEffect, useSyncExternalStore } from "react";

import { matterApiFetch, type MatterApiConfig } from "../addons/matterApi";

const ANSWER_MS = 15_000;
const SILENCE_MS = 60_000;

const decodeSnapshot = Schema.decodeUnknownOption(MatterLiveStatusSnapshot);
const decodeEvent = Schema.decodeUnknownOption(Schema.fromJsonString(MatterLiveStatusEvent));

export type LiveStatusStreamTouch =
  | { readonly kind: "upsert"; readonly entry: MatterLiveStatusEntry }
  | { readonly kind: "clear" };

/**
 * Reconciles a delayed initial snapshot against SSE events already received on the same stream:
 * newer SSE upserts are preserved and SSE clears are never resurrected.
 */
export function reconcileLiveStatusSnapshot(
  snapshotEntries: ReadonlyArray<MatterLiveStatusEntry>,
  touchedDuringStream: ReadonlyMap<ThreadId, LiveStatusStreamTouch>,
): Map<ThreadId, MatterLiveStatusEntry> {
  const next = new Map<ThreadId, MatterLiveStatusEntry>();
  for (const entry of snapshotEntries) {
    next.set(entry.threadId, entry);
  }
  for (const [threadId, touch] of touchedDuringStream) {
    if (touch.kind === "clear") {
      next.delete(threadId);
      continue;
    }
    const existing = next.get(threadId);
    if (existing === undefined) {
      next.set(threadId, touch.entry);
      continue;
    }
    const snapshotTime = Date.parse(existing.updatedAt);
    const eventTime = Date.parse(touch.entry.updatedAt);
    if (
      !Number.isFinite(snapshotTime) ||
      !Number.isFinite(eventTime) ||
      eventTime >= snapshotTime
    ) {
      next.set(threadId, touch.entry);
    }
  }
  return next;
}

interface HostConnection {
  readonly environmentId: EnvironmentId;
  readonly config: MatterApiConfig;
  retainers: number;
  outdated: boolean;
  controller: AbortController | null;
  streamEpoch: number;
  snapshotPending: boolean;
  readonly streamTouchedThreads: Map<ThreadId, LiveStatusStreamTouch>;
}

const hosts = new Map<EnvironmentId, HostConnection>();
const entriesByHost = new Map<EnvironmentId, Map<ThreadId, MatterLiveStatusEntry>>();
const listeners = new Set<() => void>();
let snapshot: ReadonlyMap<string, MatterLiveStatusEntry> = new Map();

function publish() {
  const next = new Map<string, MatterLiveStatusEntry>();
  for (const [environmentId, hostEntries] of entriesByHost) {
    for (const [threadId, entry] of hostEntries) {
      next.set(scopedThreadKey({ environmentId, threadId }), entry);
    }
  }
  snapshot = next;
  for (const listener of listeners) listener();
}

function clearHostEntries(environmentId: EnvironmentId) {
  const existing = entriesByHost.get(environmentId);
  if (existing === undefined) return;
  entriesByHost.delete(environmentId);
  if (existing.size > 0) publish();
}

function applySnapshot(
  host: HostConnection,
  streamEpoch: number,
  nextEntries: ReadonlyArray<MatterLiveStatusEntry>,
) {
  if (host.streamEpoch !== streamEpoch) return;
  const reconciled = reconcileLiveStatusSnapshot(nextEntries, host.streamTouchedThreads);
  host.snapshotPending = false;
  host.streamTouchedThreads.clear();
  if (reconciled.size === 0) {
    entriesByHost.delete(host.environmentId);
  } else {
    entriesByHost.set(host.environmentId, reconciled);
  }
  publish();
}

function applyEvent(host: HostConnection, streamEpoch: number, event: MatterLiveStatusEvent) {
  if (host.streamEpoch !== streamEpoch) return;
  if (event.type === "clear") {
    if (host.snapshotPending) {
      host.streamTouchedThreads.set(event.threadId, { kind: "clear" });
    }
    const hostEntries = entriesByHost.get(host.environmentId);
    if (hostEntries?.delete(event.threadId)) {
      if (hostEntries.size === 0) entriesByHost.delete(host.environmentId);
      publish();
    }
    return;
  }
  if (host.snapshotPending) {
    host.streamTouchedThreads.set(event.entry.threadId, { kind: "upsert", entry: event.entry });
  }
  let hostEntries = entriesByHost.get(host.environmentId);
  if (hostEntries === undefined) {
    hostEntries = new Map();
    entriesByHost.set(host.environmentId, hostEntries);
  }
  hostEntries.set(event.entry.threadId, event.entry);
  publish();
}

async function readSnapshot(host: HostConnection, streamEpoch: number, signal: AbortSignal) {
  try {
    const response = await matterApiFetch(host.config, MATTER_LIVE_STATUS_PATH, {
      answerWithinMs: ANSWER_MS,
      signal,
    });
    if (response.status === 404) {
      void response.body?.cancel().catch(() => {});
      host.outdated = true;
      return;
    }
    if (!response.ok) return;
    const decoded = decodeSnapshot(await response.json().catch(() => null));
    if (signal.aborted || Option.isNone(decoded)) return;
    applySnapshot(host, streamEpoch, decoded.value.entries);
  } finally {
    if (host.streamEpoch === streamEpoch) {
      host.snapshotPending = false;
      host.streamTouchedThreads.clear();
    }
  }
}

async function followStream(host: HostConnection, signal: AbortSignal) {
  const response = await matterApiFetch(host.config, MATTER_LIVE_STATUS_EVENTS_PATH, {
    headers: { accept: "text/event-stream" },
    answerWithinMs: ANSWER_MS,
    signal,
  });
  if (response.status === 404) {
    void response.body?.cancel().catch(() => {});
    host.outdated = true;
    return;
  }
  if (!response.ok || !response.body) {
    void response.body?.cancel().catch(() => {});
    throw new Error(`live_status_events_${response.status}`);
  }
  const streamEpoch = ++host.streamEpoch;
  host.snapshotPending = true;
  host.streamTouchedThreads.clear();
  // Hydrate anything already narrated before the stream connected.
  void readSnapshot(host, streamEpoch, signal).catch(() => {});
  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
  let buffer = "";
  try {
    while (true) {
      const silent = setTimeout(() => void reader.cancel().catch(() => {}), SILENCE_MS);
      const { value, done } = await reader.read().finally(() => clearTimeout(silent));
      if (done) return;
      buffer += value;
      for (;;) {
        const boundary = buffer.indexOf("\n\n");
        if (boundary === -1) break;
        const block = buffer.slice(0, boundary);
        buffer = buffer.slice(boundary + 2);
        for (const line of block.split(/\r?\n/)) {
          if (!line.startsWith("data:")) continue;
          const decoded = decodeEvent(line.slice(5).trim());
          if (Option.isSome(decoded)) {
            applyEvent(host, streamEpoch, decoded.value);
          }
        }
      }
    }
  } finally {
    void reader.cancel().catch(() => {});
  }
}

async function waitWhileHidden(signal: AbortSignal): Promise<void> {
  if (typeof document === "undefined" || document.visibilityState !== "hidden") return;
  await new Promise<void>((resolve) => {
    const finish = () => {
      document.removeEventListener("visibilitychange", onVisibility);
      signal.removeEventListener("abort", finish);
      resolve();
    };
    const onVisibility = () => {
      if (document.visibilityState !== "hidden") finish();
    };
    document.addEventListener("visibilitychange", onVisibility);
    signal.addEventListener("abort", finish, { once: true });
  });
}

async function syncHost(host: HostConnection, signal: AbortSignal) {
  let failures = 0;
  while (!signal.aborted && !host.outdated) {
    await waitWhileHidden(signal);
    if (signal.aborted || host.outdated) return;
    // Abort the SSE stream while the window is hidden so unattended hosts disconnect cleanly.
    const visibleController = new AbortController();
    const onAbort = () => visibleController.abort();
    const onVisibility = () => {
      if (typeof document !== "undefined" && document.visibilityState === "hidden") {
        visibleController.abort();
      }
    };
    signal.addEventListener("abort", onAbort, { once: true });
    if (typeof document !== "undefined") {
      document.addEventListener("visibilitychange", onVisibility);
    }
    try {
      await followStream(host, visibleController.signal);
      failures = 0;
    } catch {
      if (
        !signal.aborted &&
        (typeof document === "undefined" || document.visibilityState !== "hidden")
      ) {
        failures += 1;
      }
    } finally {
      signal.removeEventListener("abort", onAbort);
      if (typeof document !== "undefined") {
        document.removeEventListener("visibilitychange", onVisibility);
      }
    }
    if (signal.aborted || host.outdated) return;
    if (typeof document !== "undefined" && document.visibilityState === "hidden") continue;
    await new Promise((resolve) => setTimeout(resolve, Math.min(30_000, 1_000 * 2 ** failures)));
  }
}

/** Holds an environment's live-status SSE stream open while active threads want Tier 2 narration. */
export function retainMatterLiveStatus(environmentId: EnvironmentId, config: MatterApiConfig) {
  let host = hosts.get(environmentId);
  if (host && host.config !== config) {
    host.controller?.abort();
    hosts.delete(environmentId);
    clearHostEntries(environmentId);
    host = undefined;
  }
  if (!host) {
    host = {
      environmentId,
      config,
      retainers: 0,
      outdated: false,
      controller: null,
      streamEpoch: 0,
      snapshotPending: false,
      streamTouchedThreads: new Map(),
    };
    hosts.set(environmentId, host);
  }
  const held = host;
  held.retainers += 1;
  if (held.retainers === 1 && !held.outdated) {
    held.controller = new AbortController();
    void syncHost(held, held.controller.signal);
  }
  return () => {
    held.retainers = Math.max(0, held.retainers - 1);
    if (held.retainers > 0) return;
    held.controller?.abort();
    held.controller = null;
    if (hosts.get(environmentId) === held) {
      hosts.delete(environmentId);
      clearHostEntries(environmentId);
    }
  };
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function getMatterLiveStatusSnapshot(): ReadonlyMap<string, MatterLiveStatusEntry> {
  return snapshot;
}

export function getMatterLiveStatusPendingTouchCount(environmentId: EnvironmentId): number {
  return hosts.get(environmentId)?.streamTouchedThreads.size ?? 0;
}

export function useMatterLiveStatusSnapshot(): ReadonlyMap<string, MatterLiveStatusEntry> {
  return useSyncExternalStore(subscribe, () => snapshot);
}

/**
 * Retains the host's live-status stream only while `enabled` is true and `ref` is active,
 * returning the current narrated entry for that thread (or null).
 */
export function useMatterLiveStatusEntry(
  ref: ScopedThreadRef | null,
  enabled: boolean,
  config: MatterApiConfig | null,
): MatterLiveStatusEntry | null {
  const environmentId = enabled && ref !== null ? ref.environmentId : null;
  const activeConfig = environmentId !== null ? config : null;

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- subscribes to external SSE store while an active thread requests Tier 2 status.
  useEffect(() => {
    if (environmentId === null || activeConfig === null) return;
    return retainMatterLiveStatus(environmentId, activeConfig);
  }, [environmentId, activeConfig]);

  const key = ref !== null && enabled ? scopedThreadKey(ref) : null;
  return useSyncExternalStore(subscribe, () => (key === null ? null : (snapshot.get(key) ?? null)));
}
