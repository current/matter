import {
  ASIDE_IDLE_POLL_MS,
  ASIDE_PUBLICATION_GRACE_MS,
  mergeAsideList,
  asideListPollDelay,
  asideLiveDetails,
  updateAsideList,
  asideTranscriptPollDelay,
  mergeAsideRows,
  withAsideImages,
  type AsideSendMode,
  type AsideTranscriptRow,
} from "@t3tools/client-runtime/matter/aside";
import type { EnvironmentId, MessageId } from "@t3tools/contracts/baseSchemas";
import type {
  AsideChild,
  AsidePendingQuestion,
  AsideSession,
  AsideTranscriptImage,
} from "@t3tools/contracts/matterAside";
import * as Atom from "effect/reactivity/Atom";
import { AppState } from "react-native";
import { useEffect, useEffectEvent, useRef, useSyncExternalStore } from "react";

import { appAtomRegistry } from "../../../../state/atom-registry";
import { isMatterBotsRequestError } from "../api/matterBots";
import type { ChatPendingMessage } from "../chat/chatTranscriptRows";
import {
  fetchAsideSessions,
  fetchAsideTranscript,
  postAsideAction,
  postAsideSend,
} from "./asideApi";

/**
 * Aside chats live on each machine's server, read over HTTP: the list of chats while a page shows
 * it, and each open chat's transcript by revision. Both poll on the shared cadence and only while
 * the app is in front.
 */

export interface AsideMachine {
  readonly environmentId: EnvironmentId;
  readonly label: string;
}

const appActive = () => AppState.currentState === "active";
const resumers = new Set<() => void>();
AppState.addEventListener("change", (state) => {
  if (state === "active") for (const resume of resumers) resume();
});

// ── The chat list ──────────────────────────────────────────────────────────────────────────

export interface AsideMachineSessions extends AsideMachine {
  /** Null until the first read answers. */
  readonly sessions: ReadonlyArray<AsideSession> | null;
  /** What the last read failed on (`asideErrorMessage` words it). */
  readonly error: unknown;
}

export interface AsideListState {
  readonly machines: ReadonlyArray<AsideMachineSessions>;
}

let list: AsideListState = { machines: [] };
const listListeners = new Set<() => void>();
let listRetains = 0;
let listTimer: ReturnType<typeof setTimeout> | null = null;
let listReading = false;

function setList(next: AsideListState) {
  list = next;
  for (const listener of listListeners) listener();
}

function setMachines(machines: ReadonlyArray<AsideMachine>) {
  setList({
    machines: machines.map(
      (machine) =>
        list.machines.find(
          (entry) => entry.environmentId === machine.environmentId && entry.label === machine.label,
        ) ?? { ...machine, sessions: null, error: null },
    ),
  });
  if (listRetains > 0) void readList();
}

async function readList() {
  if (listTimer !== null) clearTimeout(listTimer);
  listTimer = null;
  if (listRetains === 0 || listReading) return;
  if (appActive()) {
    listReading = true;
    const machines = list.machines;
    const reads = await Promise.all(
      machines.map((machine) =>
        fetchAsideSessions(machine.environmentId).then(
          (response) => ({ sessions: response.sessions, error: null }),
          (cause: unknown) => ({ sessions: null, error: cause }),
        ),
      ),
    );
    listReading = false;
    setList({
      machines: list.machines.map((machine) => {
        const index = machines.findIndex((entry) => entry.environmentId === machine.environmentId);
        const read = index < 0 ? undefined : reads[index];
        const before = machines[index];
        if (read === undefined || !before) return machine;
        const now = Date.now();
        // A failed read keeps the last list it had.
        return read.sessions === null
          ? { ...machine, error: read.error }
          : {
              ...machine,
              sessions: mergeAsideList(
                before.sessions,
                machine.sessions,
                read.sessions,
                (id) => (transcripts.get(keyOf(machine.environmentId, id))?.launchUntil ?? 0) > now,
              ),
              error: null,
            };
      }),
    });
  }
  if (listRetains === 0) return;
  const all = list.machines.flatMap((machine) => machine.sessions ?? []);
  listTimer = setTimeout(() => void readList(), asideListPollDelay(all));
}

const resumeList = () => void readList();

/** Reads the chat list while held, again on the shared cadence. Returns the release. */
export function retainAsideList(): () => void {
  listRetains += 1;
  if (listRetains === 1) {
    resumers.add(resumeList);
    void readList();
  }
  return () => {
    listRetains -= 1;
    if (listRetains > 0) return;
    resumers.delete(resumeList);
    if (listTimer !== null) clearTimeout(listTimer);
    listTimer = null;
  };
}

export const refreshAsideList = () => readList();

const subscribeList = (listener: () => void) => {
  listListeners.add(listener);
  return () => listListeners.delete(listener);
};

export function useAsideList(): AsideListState {
  return useSyncExternalStore(subscribeList, () => list);
}

/**
 * Keeps the machines with Aside on in the store. The shell mounts it once, so the destination,
 * the drawer and a chat all read one list.
 */
export function useLoadAsideMachines(machines: ReadonlyArray<AsideMachine>) {
  const key = machines.map((machine) => `${machine.environmentId}=${machine.label}`).join(",");
  const current = useEffectEvent(() => machines);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- hands the machines with Aside on to the HTTP store when that set changes
  useEffect(() => {
    setMachines(current().map(({ environmentId, label }) => ({ environmentId, label })));
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- the machines by value: their list is a new array every render
  }, [key]);
}

/** Holds the chat list while a page shows it. */
export function useRetainAsideList() {
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- polls each machine's Aside chats over HTTP while the page shows them
  useEffect(() => retainAsideList(), []);
}

function listedSession(environmentId: EnvironmentId, sessionId: string): AsideSession | null {
  const machine = list.machines.find((entry) => entry.environmentId === environmentId);
  return machine?.sessions?.find((session) => session.id === sessionId) ?? null;
}

function patchListedSession(environmentId: EnvironmentId, session: AsideSession, launched = false) {
  const machine = list.machines.find((item) => item.environmentId === environmentId);
  if (!machine) return;
  const sessions = updateAsideList(machine.sessions, session, launched);
  if (sessions === machine.sessions) return;
  setList({
    machines: list.machines.map((item) => (item === machine ? { ...item, sessions } : item)),
  });
}

// ── One chat's transcript ──────────────────────────────────────────────────────────────────

interface AsideEcho {
  readonly messageId: MessageId;
  readonly text: string;
  readonly createdAtMs: number;
  readonly queued: boolean;
  /** User messages the transcript already had when this was sent: none of them can be its copy. */
  readonly knownUserItemIds: ReadonlySet<string>;
}

export interface AsideTranscriptState {
  readonly session: AsideSession | null;
  readonly loaded: boolean;
  /** What the last read failed on (`asideErrorMessage` words it). */
  readonly error: unknown;
  readonly pendingQuestion: AsidePendingQuestion | null;
  readonly workStartedAt: string | null;
  readonly children: ReadonlyArray<AsideChild>;
  readonly images: ReadonlyArray<AsideTranscriptImage>;
  /** Messages sent from this device whose copy hasn't arrived yet. */
  readonly pending: ReadonlyArray<ChatPendingMessage>;
}

const EMPTY_TRANSCRIPT: AsideTranscriptState = {
  session: null,
  loaded: false,
  error: null,
  pendingQuestion: null,
  workStartedAt: null,
  children: [],
  images: [],
  pending: [],
};

interface TranscriptEntry {
  readonly environmentId: EnvironmentId;
  readonly sessionId: string;
  state: AsideTranscriptState;
  rev: number | null;
  /** The server's rows, before echoes take over their user rows. */
  rows: ReadonlyArray<AsideTranscriptRow> | null;
  echoes: ReadonlyArray<AsideEcho>;
  /** Server user items an echo settled into, keeping the echo's message id (its row's key). */
  aliases: ReadonlyMap<string, MessageId>;
  retains: number;
  connectingUntil: number;
  launchUntil: number;
  missingSince: number | null;
  boostUntil: number;
  timer: ReturnType<typeof setTimeout> | null;
  reading: boolean;
  /** A read asked for while one runs. */
  again: boolean;
  awaitingLaunch: boolean;
  readonly resume: () => void;
}

const transcripts = new Map<string, TranscriptEntry>();
const transcriptListeners = new Set<() => void>();
/** How long after a send the chat reads at the fast cadence, whatever its state. */
const SEND_BOOST_MS = 20_000;

const keyOf = (environmentId: EnvironmentId, sessionId: string) =>
  `${environmentId}\u0000${sessionId}`;

/** The rows the transcript draws, one atom per chat: the transcript reads it like a thread's. */
export const asideEntriesAtom = Atom.family((_key: string) =>
  Atom.make<ReadonlyArray<AsideTranscriptRow>>([]).pipe(Atom.keepAlive),
);
export const asideEntriesAtomFor = (environmentId: EnvironmentId, sessionId: string) =>
  asideEntriesAtom(keyOf(environmentId, sessionId));

function entryFor(environmentId: EnvironmentId, sessionId: string): TranscriptEntry {
  const key = keyOf(environmentId, sessionId);
  const known = transcripts.get(key);
  if (known) return known;
  const entry: TranscriptEntry = {
    environmentId,
    sessionId,
    state: { ...EMPTY_TRANSCRIPT, session: listedSession(environmentId, sessionId) },
    rev: null,
    rows: null,
    echoes: [],
    aliases: new Map(),
    retains: 0,
    connectingUntil: 0,
    launchUntil: 0,
    missingSince: null,
    boostUntil: 0,
    timer: null,
    reading: false,
    again: false,
    awaitingLaunch: false,
    resume: () => void readTranscript(entry),
  };
  transcripts.set(key, entry);
  return entry;
}

const normalize = (text: string) => text.trim().replaceAll(/\s+/g, " ");

// Each write_todos event contains the full plan so far. Keep the last snapshot per turn.
function visibleRows(rows: ReadonlyArray<AsideTranscriptRow>) {
  const latest = new Map<AsideTranscriptRow["item"]["runId"], AsideTranscriptRow>();
  for (const row of rows) {
    if (row.item.type === "todo_list") latest.set(row.item.runId, row);
  }
  return latest.size === 0
    ? rows
    : rows.filter((row) => row.item.type !== "todo_list" || latest.get(row.item.runId) === row);
}

/**
 * Settles each echo whose copy has arrived (a new user message with the same words), then the
 * rows with every settled copy carrying its echo's message id, so the row a send drew stays.
 */
function settle(entry: TranscriptEntry) {
  const rows = entry.rows ?? [];
  if (entry.echoes.length > 0) {
    const claimed = new Set(entry.aliases.keys());
    const aliases = new Map(entry.aliases);
    entry.echoes = entry.echoes.filter((echo) => {
      const text = normalize(echo.text);
      const match = rows.find(
        ({ item }) =>
          item.type === "user_message" &&
          !claimed.has(item.id) &&
          !echo.knownUserItemIds.has(item.id) &&
          normalize(item.text) === text,
      );
      if (match === undefined) return true;
      claimed.add(match.item.id);
      aliases.set(match.item.id, echo.messageId);
      return false;
    });
    entry.aliases = aliases;
  }
  const atom = asideEntriesAtom(keyOf(entry.environmentId, entry.sessionId));
  const previous = appAtomRegistry.get(atom);
  const next = visibleRows(rows).map((row, index) => {
    const { item } = row;
    const alias = entry.aliases.get(item.id);
    const shown =
      item.type === "user_message" && alias !== undefined && item.messageId !== alias
        ? { ...row, item: { ...item, messageId: alias } }
        : // Aside's text arrives with each read, never as a stream the thread store holds.
          item.type === "assistant_message" && item.streaming
          ? { ...row, item: { ...item, streaming: false } }
          : row;
    const before = previous[index];
    return before !== undefined &&
      before.item.id === shown.item.id &&
      (before === shown || (shown !== row && JSON.stringify(before) === JSON.stringify(shown)))
      ? before
      : shown;
  });
  const same =
    next.length === previous.length && next.every((row, index) => row === previous[index]);
  if (!same) appAtomRegistry.set(atom, next);
}

function setTranscript(entry: TranscriptEntry, patch: Partial<AsideTranscriptState>) {
  const working = (patch.session ?? entry.state.session)?.activity === "running";
  const pending = entry.echoes.map((echo): ChatPendingMessage => ({
    messageId: echo.messageId,
    text: echo.text,
    context: undefined,
    attachmentCount: 0,
    createdAtMs: echo.createdAtMs,
    acknowledged: true,
    queued: echo.queued && working,
  }));
  entry.state = { ...entry.state, ...patch, pending };
  for (const listener of transcriptListeners) listener();
}

async function readTranscript(entry: TranscriptEntry) {
  if (entry.timer !== null) clearTimeout(entry.timer);
  entry.timer = null;
  if (entry.retains === 0) return;
  if (entry.reading) {
    entry.again = true;
    return;
  }
  if (appActive()) {
    entry.reading = true;
    try {
      const response = await fetchAsideTranscript(entry.environmentId, entry.sessionId, entry.rev);
      const images = response.unchanged ? entry.state.images : (response.images ?? []);
      const children = response.unchanged ? entry.state.children : (response.children ?? []);
      entry.missingSince = null;
      entry.rev = response.rev;
      entry.rows = mergeAsideRows(entry.rows, {
        unchanged: response.unchanged,
        turnItems: withAsideImages(response.turnItems, images),
      });
      settle(entry);
      patchListedSession(entry.environmentId, response.session, entry.awaitingLaunch);
      entry.awaitingLaunch = false;
      setTranscript(entry, {
        session: response.session,
        loaded: true,
        error: null,
        ...asideLiveDetails(entry.state, response),
        children: sameChildren(entry.state.children, children) ? entry.state.children : children,
        images,
      });
    } catch (cause) {
      const absent = isMatterBotsRequestError(cause) && cause.status === 404;
      const now = Date.now();
      entry.missingSince = absent ? (entry.missingSince ?? now) : null;
      // On cold restore, the page may mount before its machine has a prepared connection.
      const connecting =
        !entry.state.loaded &&
        now < entry.connectingUntil &&
        cause instanceof Error &&
        cause.message === "not-connected";
      const publishing = absent && entry.awaitingLaunch && now < entry.launchUntil;
      if (!connecting && !publishing) {
        setTranscript(entry, { loaded: true, error: cause });
      }
    } finally {
      entry.reading = false;
    }
    if (entry.again) {
      entry.again = false;
      void readTranscript(entry);
      return;
    }
  }
  if (entry.retains === 0) return;
  if (entry.missingSince !== null && Date.now() - entry.missingSince >= ASIDE_PUBLICATION_GRACE_MS)
    return;
  const boosted = !entry.state.loaded || Date.now() < entry.boostUntil;
  entry.timer = setTimeout(
    () => void readTranscript(entry),
    asideTranscriptPollDelay(entry.state.session?.activity, boosted),
  );
}

function sameChildren(a: ReadonlyArray<AsideChild>, b: ReadonlyArray<AsideChild>): boolean {
  return a.length === b.length && JSON.stringify(a) === JSON.stringify(b);
}

/** Reads a chat's transcript while held. Returns the release. */
export function retainAsideTranscript(environmentId: EnvironmentId, sessionId: string): () => void {
  const entry = entryFor(environmentId, sessionId);
  entry.retains += 1;
  if (entry.retains === 1) {
    entry.connectingUntil = Date.now() + ASIDE_IDLE_POLL_MS;
    resumers.add(entry.resume);
    void readTranscript(entry);
  }
  return () => {
    entry.retains -= 1;
    if (entry.retains > 0) return;
    resumers.delete(entry.resume);
    if (entry.state.children.length > 0) for (const listener of transcriptListeners) listener();
    if (entry.timer !== null) clearTimeout(entry.timer);
    entry.timer = null;
  };
}

const subscribeTranscripts = (listener: () => void) => {
  transcriptListeners.add(listener);
  return () => transcriptListeners.delete(listener);
};

export function useAsideTranscript(
  environmentId: EnvironmentId,
  sessionId: string,
): AsideTranscriptState {
  return useSyncExternalStore(
    subscribeTranscripts,
    () => transcripts.get(keyOf(environmentId, sessionId))?.state ?? EMPTY_TRANSCRIPT,
  );
}

/** A chat's session as last read, from its transcript or the list. */
export function useAsideSession(
  environmentId: EnvironmentId,
  sessionId: string | null,
): AsideSession | null {
  const transcript = useSyncExternalStore(subscribeTranscripts, () =>
    sessionId === null
      ? null
      : (transcripts.get(keyOf(environmentId, sessionId))?.state.session ?? null),
  );
  const listed = useSyncExternalStore(subscribeList, () =>
    sessionId === null ? null : listedSession(environmentId, sessionId),
  );
  return transcript ?? listed;
}

/** Subagents each open chat reported, by chat and in the machines' order: the list nests them. */
export function useAsideReportedChildren(
  environmentIds: readonly EnvironmentId[],
): readonly ReadonlyMap<string, ReadonlyArray<AsideChild>>[] {
  const last = useRef<readonly ReadonlyMap<string, ReadonlyArray<AsideChild>>[]>([]);
  return useSyncExternalStore(subscribeTranscripts, () => {
    const next = environmentIds.map(reportedChildren);
    if (
      next.length !== last.current.length ||
      next.some((children, index) => children !== last.current[index])
    )
      last.current = next;
    return last.current;
  });
}

const reportedCache = new Map<EnvironmentId, ReadonlyMap<string, ReadonlyArray<AsideChild>>>();
function reportedChildren(environmentId: EnvironmentId) {
  const next = new Map<string, ReadonlyArray<AsideChild>>();
  for (const entry of transcripts.values()) {
    if (
      entry.retains > 0 &&
      entry.environmentId === environmentId &&
      entry.state.children.length > 0
    )
      next.set(entry.sessionId, entry.state.children);
  }
  const previous = reportedCache.get(environmentId);
  if (
    previous !== undefined &&
    previous.size === next.size &&
    [...next].every(([id, children]) => previous.get(id) === children)
  )
    return previous;
  reportedCache.set(environmentId, next);
  return next;
}

/** Reads the chat again now, and at the fast cadence for a while. */
export function pollAsideSoon(environmentId: EnvironmentId, sessionId: string) {
  const entry = entryFor(environmentId, sessionId);
  entry.boostUntil = Date.now() + SEND_BOOST_MS;
  void readTranscript(entry);
  if (listRetains > 0) void readList();
}

let echoCount = 0;
function echoFor(entry: TranscriptEntry, text: string, queued: boolean): AsideEcho {
  echoCount += 1;
  return {
    messageId: `aside-echo-${Date.now()}-${echoCount}` as MessageId,
    text,
    createdAtMs: Date.now(),
    queued,
    knownUserItemIds: new Set(
      (entry.rows ?? []).flatMap(({ item }) => (item.type === "user_message" ? [item.id] : [])),
    ),
  };
}

/** A launched chat opens on the prompt that started it, before its first read. */
export function noteAsideLaunch(
  environmentId: EnvironmentId,
  sessionId: string,
  prompt: string,
  session?: AsideSession,
) {
  if (session) patchListedSession(environmentId, session, true);
  const entry = entryFor(environmentId, sessionId);
  entry.awaitingLaunch = true;
  entry.launchUntil = Date.now() + ASIDE_PUBLICATION_GRACE_MS;
  entry.echoes = [...entry.echoes, echoFor(entry, prompt, false)];
  entry.boostUntil = Date.now() + SEND_BOOST_MS;
  setTranscript(entry, session ? { session } : {});
  void readList();
}

/**
 * Sends a message to a chat, drawn at once and kept until the chat's own copy arrives. Rejects
 * with the reason when the machine refuses it; the message is then taken back.
 */
export async function sendAsideMessage(
  environmentId: EnvironmentId,
  sessionId: string,
  prompt: string,
  mode: AsideSendMode,
): Promise<void> {
  const entry = entryFor(environmentId, sessionId);
  const echo = echoFor(entry, prompt, mode === "queue");
  entry.echoes = [...entry.echoes, echo];
  setTranscript(entry, {});
  try {
    await postAsideSend(environmentId, { sessionId, prompt, mode });
  } catch (cause) {
    entry.echoes = entry.echoes.filter((sent) => sent !== echo);
    setTranscript(entry, {});
    throw cause;
  }
  pollAsideSoon(environmentId, sessionId);
}

/**
 * Hands the question a chat waits on to Aside: the CLI can't answer it and a message doesn't (it
 * goes in as a steer), so the chat opens in Aside on its machine. One function, so a real answer
 * route can replace it.
 */
export const openAsideQuestion = (environmentId: EnvironmentId, sessionId: string): Promise<void> =>
  postAsideAction(environmentId, { sessionId, action: "open" }).then(() => undefined);

/** Drops an archived chat from the list at once; the next read agrees. */
export function forgetAsideSession(environmentId: EnvironmentId, sessionId: string) {
  const entry = transcripts.get(keyOf(environmentId, sessionId));
  if (entry) {
    entry.awaitingLaunch = false;
    entry.launchUntil = 0;
  }
  setList({
    machines: list.machines.map((machine) =>
      machine.environmentId !== environmentId || machine.sessions === null
        ? machine
        : { ...machine, sessions: machine.sessions.filter((session) => session.id !== sessionId) },
    ),
  });
}
