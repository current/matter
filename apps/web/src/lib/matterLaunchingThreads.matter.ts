import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import { threadKey } from "@t3tools/client-runtime/state/entities";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { asLaunchingThread } from "@t3tools/client-runtime/state/thread-inbox";
import { pendingThreadCreationShell } from "@t3tools/client-runtime/state/thread-outbox";
import type { EnvironmentId, ProjectId } from "@t3tools/contracts/baseSchemas";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import type { ModelSelection } from "@t3tools/contracts/modelSelection";
import type { ProviderInteractionMode, RuntimeMode } from "@t3tools/contracts/providerPolicy";
import type * as Atom from "effect/reactivity/Atom";
import type * as AtomRegistry from "effect/reactivity/AtomRegistry";
import { useSyncExternalStore } from "react";

import type { ChatMessage } from "../types";

export interface MatterLaunchingThread {
  readonly ref: ScopedThreadRef;
  readonly key: string;
  readonly draftId: string;
  readonly projectId: ProjectId;
  readonly title: string;
  readonly createdAt: string;
  readonly modelSelection: ModelSelection;
  readonly runtimeMode: RuntimeMode;
  readonly interactionMode: ProviderInteractionMode;
  readonly workspaceMode: "local" | "worktree";
  readonly branch: string | null;
  readonly worktreePath: string | null;
  readonly message: ChatMessage;
}

interface StoredLaunchingThread extends MatterLaunchingThread {
  readonly finalized: boolean;
}

const EMPTY_LAUNCHING_THREADS: ReadonlyArray<MatterLaunchingThread> = Object.freeze([]);

let entries = new Map<string, StoredLaunchingThread>();
let snapshot: ReadonlyArray<MatterLaunchingThread> = EMPTY_LAUNCHING_THREADS;
let isShellPresent: ((ref: ScopedThreadRef) => boolean) | null = null;
const listeners = new Set<() => void>();

function publish() {
  snapshot = entries.size === 0 ? EMPTY_LAUNCHING_THREADS : Array.from(entries.values());
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function sanitizeMessage(message: ChatMessage): ChatMessage {
  if (!message.attachments?.length) return message;
  // Detached blob previews are revoked when leaving the draft route before the server shell lands.
  const attachments = message.attachments.map((attachment) =>
    attachment.type === "image" &&
    "previewUrl" in attachment &&
    attachment.previewUrl?.startsWith("blob:")
      ? { ...attachment, previewUrl: undefined }
      : attachment,
  );
  return { ...message, attachments };
}

export function beginMatterLaunchingThread(
  input: Omit<MatterLaunchingThread, "key">,
): MatterLaunchingThread {
  const key = scopedThreadKey(input.ref);
  const entry: StoredLaunchingThread = {
    ...input,
    key,
    message: sanitizeMessage(input.message),
    finalized: false,
  };
  entries = new Map(entries);
  entries.set(key, entry);
  publish();
  return entry;
}

/**
 * Keeps a finalized launch entry only until the server's shell stream delivers its row,
 * avoiding a brief disappearance between `launchThread` resolving and the 50ms shell batch.
 */
export function markMatterLaunchingThreadFinalized(ref: ScopedThreadRef): void {
  const key = scopedThreadKey(ref);
  const existing = entries.get(key);
  if (existing === undefined) return;
  if (isShellPresent?.(ref) === true) {
    entries = new Map(entries);
    entries.delete(key);
    publish();
    return;
  }
  if (existing.finalized) return;
  entries = new Map(entries);
  entries.set(key, { ...existing, finalized: true });
  publish();
}

export function clearMatterLaunchingThread(ref: ScopedThreadRef): void {
  const key = scopedThreadKey(ref);
  if (!entries.has(key)) return;
  entries = new Map(entries);
  entries.delete(key);
  publish();
}

export function clearMatterLaunchingThreadByDraftId(draftId: string): void {
  let changed = false;
  for (const entry of entries.values()) {
    if (entry.draftId === draftId) {
      if (!changed) entries = new Map(entries);
      entries.delete(entry.key);
      changed = true;
    }
  }
  if (changed) publish();
}

export function clearMatterLaunchingThreadsForEnvironment(environmentId: EnvironmentId): void {
  let changed = false;
  for (const entry of entries.values()) {
    if (entry.ref.environmentId === environmentId) {
      if (!changed) entries = new Map(entries);
      entries.delete(entry.key);
      changed = true;
    }
  }
  if (changed) publish();
}

export function readMatterLaunchingThreads(): ReadonlyArray<MatterLaunchingThread> {
  return snapshot;
}

export function useMatterLaunchingThreads(): ReadonlyArray<MatterLaunchingThread> {
  return useSyncExternalStore(subscribe, readMatterLaunchingThreads, readMatterLaunchingThreads);
}

export function useMatterLaunchingThread(
  ref: ScopedThreadRef | null,
): MatterLaunchingThread | null {
  const key = ref === null ? null : scopedThreadKey(ref);
  return useSyncExternalStore(
    subscribe,
    () => (key === null ? null : (entries.get(key) ?? null)),
    () => (key === null ? null : (entries.get(key) ?? null)),
  );
}

export function resetMatterLaunchingThreadsForTests(): void {
  if (entries.size === 0) return;
  entries = new Map();
  publish();
}

/** Synthesizes the preparing shell a launching draft appears as until the server reports its own. */
export function matterLaunchingThreadShell(launch: MatterLaunchingThread): EnvironmentThreadShell {
  return asLaunchingThread(
    pendingThreadCreationShell(
      {
        environmentId: launch.ref.environmentId,
        threadId: launch.ref.threadId,
        createdAt: launch.createdAt,
        modelSelection: launch.modelSelection,
        runtimeMode: launch.runtimeMode,
        interactionMode: launch.interactionMode,
        creationSource: "web",
        creation: {
          projectId: launch.projectId,
          branch: launch.branch,
          workspaceMode: launch.workspaceMode,
          worktreePath: launch.worktreePath,
        },
      },
      launch.title,
    ),
  );
}

/**
 * Merges locally launching drafts into the server thread shells without duplicating arrived rows.
 * Arrived shells still lacking a run read as preparing until the server commits their first run.
 */
export function mergeMatterLaunchingThreads(
  threads: ReadonlyArray<EnvironmentThreadShell>,
  launchingThreads: ReadonlyArray<MatterLaunchingThread>,
  hiddenThreadKeys: ReadonlySet<string>,
): {
  readonly threads: ReadonlyArray<EnvironmentThreadShell>;
  readonly syntheticKeys: ReadonlySet<string>;
} {
  if (launchingThreads.length === 0) {
    return { threads, syntheticKeys: EMPTY_SYNTHETIC_KEYS };
  }
  const launchByKey = new Map<string, MatterLaunchingThread>();
  for (const launch of launchingThreads) {
    if (hiddenThreadKeys.has(threadKey(launch.ref))) continue;
    launchByKey.set(launch.key, launch);
  }
  if (launchByKey.size === 0) {
    return { threads, syntheticKeys: EMPTY_SYNTHETIC_KEYS };
  }
  let replacedAny = false;
  const merged = threads.map((thread) => {
    const key = scopedThreadKey({ environmentId: thread.environmentId, threadId: thread.id });
    if (!launchByKey.delete(key)) return thread;
    const next = asLaunchingThread(thread);
    if (next !== thread) replacedAny = true;
    return next;
  });
  if (launchByKey.size === 0) {
    return { threads: replacedAny ? merged : threads, syntheticKeys: EMPTY_SYNTHETIC_KEYS };
  }
  const syntheticKeys = new Set<string>();
  for (const launch of launchByKey.values()) {
    merged.push(matterLaunchingThreadShell(launch));
    syntheticKeys.add(launch.key);
  }
  return { threads: merged, syntheticKeys };
}

const EMPTY_SYNTHETIC_KEYS: ReadonlySet<string> = new Set();

/** Drops finalized launch entries as soon as their server thread shell lands in the shell store. */
export function subscribeMatterLaunchingThreadsReconciliation(input: {
  readonly registry: AtomRegistry.AtomRegistry;
  readonly threadRefsAtom: Atom.Atom<ReadonlyArray<ScopedThreadRef>>;
  readonly threadShellAtom: (ref: ScopedThreadRef) => Atom.Atom<EnvironmentThreadShell | null>;
}): () => void {
  const previousCheck = isShellPresent;
  const checkPresent = (ref: ScopedThreadRef) =>
    input.registry.get(input.threadShellAtom(ref)) !== null;
  isShellPresent = checkPresent;
  const pruneArrived = (refs: ReadonlyArray<ScopedThreadRef>) => {
    if (entries.size === 0) return;
    const arrived = new Set(refs.map(scopedThreadKey));
    let changed = false;
    for (const entry of entries.values()) {
      if (entry.finalized && arrived.has(entry.key)) {
        if (!changed) entries = new Map(entries);
        entries.delete(entry.key);
        changed = true;
      }
    }
    if (changed) publish();
  };
  const unsubscribeRefs = input.registry.subscribe(input.threadRefsAtom, pruneArrived, {
    immediate: true,
  });
  return () => {
    unsubscribeRefs();
    if (isShellPresent === checkPresent) isShellPresent = previousCheck;
  };
}
