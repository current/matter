import {
  ASIDE_PUBLICATION_GRACE_MS,
  mergeAsideList,
  asideListPollDelay,
  asideLiveDetails,
  updateAsideList,
  asideTranscriptPollDelay,
  withAsideImages,
} from "@t3tools/client-runtime/matter/aside";
import type {
  AsideChild,
  AsidePendingQuestion,
  AsideSession,
  AsideTranscriptImage,
} from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import { useSyncExternalStore } from "react";

import { fetchAsideSessions, fetchAsideTranscript } from "../../addons/asideApi";
import { MatterApiError, type MatterApiConfig } from "../../addons/matterApi";
import type { CloudEcho, CloudTranscriptRow } from "../cloud/claudeCloudTranscript.logic";
import { mergeAsideRows } from "./asideChat.logic";

/**
 * Aside's client state: the chat list and one transcript per open chat. Both poll only while
 * something holds them and the page is visible.
 */

const isMatterApiError = Schema.is(MatterApiError);

export function asideErrorText(cause: unknown): string {
  if (isMatterApiError(cause)) return cause.detail ?? cause.code;
  return cause instanceof Error ? cause.message : String(cause);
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
  const resume = () => {
    if (pageHidden()) {
      stopListTimer();
      for (const entry of transcripts.values()) clearTimer(entry);
      return;
    }
    if (listRefs > 0) void refreshAsideList();
    for (const entry of transcripts.values()) {
      if (entry.refs > 0) pollAsideTranscriptSoon(entry.sessionId);
    }
  };
  document.addEventListener("visibilitychange", resume);
  window.addEventListener("online", resume);
}

// ── Chat list ──────────────────────────────────────────────────────────────────────────────

export interface AsideSessionsState {
  /** Null until the first read. */
  readonly sessions: ReadonlyArray<AsideSession> | null;
  readonly error: string | null;
}

let list: AsideSessionsState = { sessions: null, error: null };
let listRefs = 0;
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
  listTimer = setTimeout(() => void refreshAsideList(), asideListPollDelay(list.sessions));
}

export async function refreshAsideList() {
  const config = listConfig;
  if (config === null) return;
  listController?.abort();
  const controller = new AbortController();
  listController = controller;
  stopListTimer();
  const before = list;
  try {
    const response = await fetchAsideSessions(config, { signal: controller.signal });
    if (controller.signal.aborted) return;
    const now = Date.now();
    list = {
      sessions: mergeAsideList(
        before.sessions,
        list.sessions,
        response.sessions,
        (id) => (transcripts.get(id)?.launchUntil ?? 0) > now,
      ),
      error: null,
    };
    emit();
  } catch (cause) {
    if (controller.signal.aborted) return;
    list = { ...list, error: asideErrorText(cause) };
    emit();
  }
  if (listController === controller) listController = null;
  scheduleList();
}

/** Keeps the chat list fresh while held; returns the release. */
export function retainAsideSessions(config: MatterApiConfig): () => void {
  ensureVisibilityListener();
  listRefs += 1;
  const changed = listConfig !== config;
  listConfig = config;
  if (changed || (listRefs === 1 && listController === null)) void refreshAsideList();
  else if (listTimer === null && listController === null) scheduleList();
  return () => {
    listRefs -= 1;
    if (listRefs > 0) return;
    stopListTimer();
    listController?.abort();
    listController = null;
  };
}

const getList = () => list;

export function useAsideSessionsState(): AsideSessionsState {
  return useSyncExternalStore(subscribe, getList, getList);
}

/** A chat the transcript just reported, so the sidebar follows the open view. */
function patchListedSession(session: AsideSession, launched = false) {
  const sessions = updateAsideList(list.sessions, session, launched);
  if (sessions === list.sessions) return;
  list = { ...list, sessions };
  emit();
}

/** Drops a chat from the list at once, as after archiving it. */
export function forgetAsideSession(sessionId: string): void {
  launchEchoes.delete(sessionId);
  entryFor(sessionId).launchUntil = 0;
  if (listRefs > 0) void refreshAsideList();
  if (list.sessions === null) return;
  list = { ...list, sessions: list.sessions.filter((session) => session.id !== sessionId) };
  emit();
}

// ── Transcripts ────────────────────────────────────────────────────────────────────────────

export interface AsideTranscriptState {
  readonly loaded: boolean;
  readonly missing: boolean;
  readonly session: AsideSession | null;
  readonly rev: number | null;
  readonly rows: ReadonlyArray<CloudTranscriptRow>;
  readonly pendingQuestion: AsidePendingQuestion | null;
  readonly workStartedAt: string | null;
  /** The chat's subagents, each its own Aside chat. */
  readonly children: ReadonlyArray<AsideChild>;
  /** Tool rows' screenshots; each row's first is also on the row as its viewed image. */
  readonly images: ReadonlyArray<AsideTranscriptImage>;
  readonly error: string | null;
}

const EMPTY_TRANSCRIPT: AsideTranscriptState = {
  loaded: false,
  missing: false,
  session: null,
  rev: null,
  rows: [],
  pendingQuestion: null,
  workStartedAt: null,
  children: [],
  images: [],
  error: null,
};

const BOOST_MS = 20_000;

interface TranscriptEntry {
  readonly sessionId: string;
  state: AsideTranscriptState;
  refs: number;
  config: MatterApiConfig | null;
  timer: ReturnType<typeof setTimeout> | null;
  controller: AbortController | null;
  launchUntil: number;
  missingSince: number | null;
  boostUntil: number;
}

const transcripts = new Map<string, TranscriptEntry>();

function entryFor(sessionId: string): TranscriptEntry {
  let entry = transcripts.get(sessionId);
  if (!entry) {
    entry = {
      sessionId,
      state: EMPTY_TRANSCRIPT,
      refs: 0,
      config: null,
      timer: null,
      controller: null,
      launchUntil: 0,
      missingSince: null,
      boostUntil: 0,
    };
    transcripts.set(sessionId, entry);
  }
  return entry;
}

function clearTimer(entry: TranscriptEntry) {
  if (entry.timer !== null) clearTimeout(entry.timer);
  entry.timer = null;
}

function scheduleTranscript(entry: TranscriptEntry) {
  clearTimer(entry);
  if (entry.refs === 0 || pageHidden() || entry.state.missing) return;
  const delay = asideTranscriptPollDelay(
    entry.state.session?.activity,
    Date.now() < entry.boostUntil,
  );
  entry.timer = setTimeout(() => void pollTranscript(entry), delay);
}

async function pollTranscript(entry: TranscriptEntry) {
  const config = entry.config;
  if (config === null || entry.controller !== null) return;
  clearTimer(entry);
  const controller = new AbortController();
  entry.controller = controller;
  try {
    const response = await fetchAsideTranscript(config, entry.sessionId, {
      sinceRev: entry.state.rev,
      signal: controller.signal,
    });
    if (controller.signal.aborted) return;
    entry.missingSince = null;
    const latest = entry.state;
    // An unchanged rev sends no children or images; the last read's stand.
    const images = response.unchanged ? latest.images : (response.images ?? []);
    const children = response.unchanged ? latest.children : (response.children ?? []);
    entry.state = {
      loaded: true,
      missing: false,
      session: response.session,
      rev: response.rev,
      rows: mergeAsideRows(latest.rev === null ? null : latest.rows, {
        unchanged: response.unchanged,
        turnItems: withAsideImages(response.turnItems, images),
      }),
      ...asideLiveDetails(latest, response),
      children: sameChildren(latest.children, children) ? latest.children : children,
      images,
      error: null,
    };
    if (entry.state.children !== latest.children) refreshReportedChildren();
    emit();
    patchListedSession(response.session, latest.rev === null && launchEchoes.has(entry.sessionId));
    if (response.turnItems.some((item) => item.type === "user_message"))
      launchEchoes.delete(entry.sessionId);
  } catch (cause) {
    if (controller.signal.aborted) return;
    const absent = isMatterApiError(cause) && cause.status === 404;
    const now = Date.now();
    entry.missingSince = absent ? (entry.missingSince ?? now) : null;
    const publishing = absent && entry.state.rev === null && now < entry.launchUntil;
    entry.state = {
      ...entry.state,
      loaded: true,
      missing:
        entry.missingSince !== null && now - entry.missingSince >= ASIDE_PUBLICATION_GRACE_MS,
      error: publishing ? null : asideErrorText(cause),
    };
    emit();
  } finally {
    if (entry.controller === controller) entry.controller = null;
  }
  scheduleTranscript(entry);
}

/** Follows one chat's transcript while held; returns the release. */
export function retainAsideTranscript(config: MatterApiConfig, sessionId: string): () => void {
  ensureVisibilityListener();
  const entry = entryFor(sessionId);
  entry.refs += 1;
  const changed = entry.config !== config;
  entry.config = config;
  if (changed || entry.timer === null) void pollTranscript(entry);
  return () => {
    entry.refs -= 1;
    if (entry.refs > 0) return;
    clearTimer(entry);
    entry.controller?.abort();
    entry.controller = null;
    // A closed chat's subagents go stale; the list's own word takes over.
    if (entry.state.children.length > 0) {
      refreshReportedChildren();
      emit();
    }
  };
}

/** Reads now and keeps reading fast for a while, as after a send, a stop or a launch. */
export function pollAsideTranscriptSoon(sessionId: string): void {
  const entry = entryFor(sessionId);
  entry.boostUntil = Date.now() + BOOST_MS;
  if (entry.refs === 0) return;
  entry.controller?.abort();
  entry.controller = null;
  void pollTranscript(entry);
}

/** The item as last read, for expanded rows: Aside items arrive whole, with their output. */
export function getAsideTranscriptItem(sessionId: string, itemId: string) {
  return transcripts.get(sessionId)?.state.rows.find((row) => row.item.id === itemId)?.item ?? null;
}

const sameChildren = (left: ReadonlyArray<AsideChild>, right: ReadonlyArray<AsideChild>) =>
  JSON.stringify(left) === JSON.stringify(right);

let reportedChildren: ReadonlyMap<string, ReadonlyArray<AsideChild>> = new Map();

function refreshReportedChildren() {
  const next = new Map<string, ReadonlyArray<AsideChild>>();
  for (const entry of transcripts.values()) {
    if (entry.refs > 0 && entry.state.children.length > 0)
      next.set(entry.sessionId, entry.state.children);
  }
  reportedChildren = next;
}

const getReportedChildren = () => reportedChildren;

/** Subagents the open chats' transcripts reported, by parent, for the sidebar to nest. */
export function useAsideReportedChildren(): ReadonlyMap<string, ReadonlyArray<AsideChild>> {
  return useSyncExternalStore(subscribe, getReportedChildren, getReportedChildren);
}

export function useAsideTranscript(sessionId: string): AsideTranscriptState {
  const get = () => transcripts.get(sessionId)?.state ?? EMPTY_TRANSCRIPT;
  return useSyncExternalStore(subscribe, get, get);
}

// ── Launches ───────────────────────────────────────────────────────────────────────────────

const launchEchoes = new Map<string, CloudEcho>();

/** The prompt a new chat started with, shown as its first message until the transcript has it. */
export function rememberAsideLaunchEcho(
  sessionId: string,
  echo: CloudEcho,
  session?: AsideSession,
): void {
  launchEchoes.set(sessionId, echo);
  const entry = entryFor(sessionId);
  entry.launchUntil = Date.now() + ASIDE_PUBLICATION_GRACE_MS;
  entry.boostUntil = Date.now() + BOOST_MS;
  if (session) patchListedSession(session, true);
  if (listRefs > 0) void refreshAsideList();
}

export function peekAsideLaunchEcho(sessionId: string): CloudEcho | null {
  return launchEchoes.get(sessionId) ?? null;
}
