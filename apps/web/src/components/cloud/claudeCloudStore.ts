import type {
  ClaudeCloudAccountProblemNote,
  ClaudeCloudRemoteSession,
} from "@t3tools/contracts/matterClaudeCloud";
import { useSyncExternalStore } from "react";

import { fetchClaudeCloudRemoteSessions } from "../../addons/claudeCloudApi";
import type { MatterApiConfig } from "../../addons/matterApi";
import { matterErrorText } from "../../addons/matterErrorText";
import { isCloudSessionActive } from "./claudeCloudTranscript.logic";

/**
 * The Claude Cloud sessions that have no thread yet. Read only while something holds the list and
 * the page is visible; a session with a thread is followed by the server, as any thread is.
 */

export function cloudErrorText(cause: unknown): string {
  return matterErrorText(cause);
}

const listeners = new Set<() => void>();
const emit = () => {
  for (const listener of listeners) listener();
};
function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

const pageHidden = () => typeof document !== "undefined" && document.visibilityState === "hidden";

let visibilityListening = false;
function ensureVisibilityListener() {
  if (visibilityListening || typeof document === "undefined") return;
  visibilityListening = true;
  document.addEventListener("visibilitychange", () => {
    if (pageHidden()) {
      stopListTimer();
      return;
    }
    if (listRefs > 0) void loadList();
  });
}

export interface ClaudeCloudSessionsState {
  /** Null until the first read. */
  readonly sessions: ReadonlyArray<ClaudeCloudRemoteSession> | null;
  readonly problems: ReadonlyArray<ClaudeCloudAccountProblemNote>;
  readonly error: string | null;
}

const LIST_ACTIVE_POLL_MS = 15_000;
const LIST_IDLE_POLL_MS = 60_000;
// The sidebar keeps the list held all day; on its own it reads at a glance's pace.
const LIST_BACKGROUND_ACTIVE_POLL_MS = 60_000;
const LIST_BACKGROUND_IDLE_POLL_MS = 5 * 60_000;

let list: ClaudeCloudSessionsState = { sessions: null, problems: [], error: null };
let listRefs = 0;
/** Of `listRefs`, holders that only show the list in passing (the sidebar), not a page about it. */
let backgroundListRefs = 0;
let listConfig: MatterApiConfig | null = null;
let listTimer: ReturnType<typeof setTimeout> | null = null;
let listController: AbortController | null = null;

function stopListTimer() {
  if (listTimer !== null) clearTimeout(listTimer);
  listTimer = null;
}

function scheduleList() {
  stopListTimer();
  if (pageHidden() || listRefs === 0) return;
  const active = list.sessions?.some((session) => isCloudSessionActive(session.state));
  const delay =
    backgroundListRefs === listRefs
      ? active
        ? LIST_BACKGROUND_ACTIVE_POLL_MS
        : LIST_BACKGROUND_IDLE_POLL_MS
      : active
        ? LIST_ACTIVE_POLL_MS
        : LIST_IDLE_POLL_MS;
  listTimer = setTimeout(() => void loadList(), delay);
}

function releaseList() {
  if (listRefs > 0) {
    scheduleList();
    return;
  }
  stopListTimer();
  listController?.abort();
  listController = null;
}

async function loadList() {
  const config = listConfig;
  if (config === null) return;
  listController?.abort();
  const controller = new AbortController();
  listController = controller;
  stopListTimer();
  try {
    const response = await fetchClaudeCloudRemoteSessions(config, { signal: controller.signal });
    if (controller.signal.aborted) return;
    list = { sessions: response.sessions, problems: response.problems, error: null };
    emit();
  } catch (cause) {
    if (controller.signal.aborted) return;
    list = { ...list, error: cloudErrorText(cause) };
    emit();
  }
  if (listController === controller) listController = null;
  scheduleList();
}

/** Keeps the session list fresh while held; returns the release. */
export function retainClaudeCloudSessions(
  config: MatterApiConfig,
  options?: { readonly background?: boolean },
): () => void {
  ensureVisibilityListener();
  const background = options?.background === true;
  listRefs += 1;
  if (background) backgroundListRefs += 1;
  const changed = listConfig !== config;
  listConfig = config;
  if (changed || (list.sessions === null && listController === null)) void loadList();
  else if (listTimer === null && listController === null) scheduleList();
  // A page or palette opening on top of the sidebar's slow cadence reads at its own pace.
  if (!background && listTimer !== null) scheduleList();
  return () => {
    listRefs -= 1;
    if (background) backgroundListRefs -= 1;
    releaseList();
  };
}

export function refreshClaudeCloudSessions(): void {
  if (listRefs > 0) void loadList();
}

const getList = () => list;

export function useClaudeCloudSessionsState(): ClaudeCloudSessionsState {
  return useSyncExternalStore(subscribe, getList, getList);
}

/** Tests only: forgets every session. */
export function resetClaudeCloudStoreForTests(): void {
  stopListTimer();
  listController?.abort();
  listController = null;
  list = { sessions: null, problems: [], error: null };
  listRefs = 0;
  backgroundListRefs = 0;
  listConfig = null;
  emit();
}
