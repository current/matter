import type { PreparedConnection } from "@t3tools/client-runtime/connection";
import { executeMatterEnvironmentRequest } from "@t3tools/client-runtime/matter-voice-http";
import {
  isPhoneCallBehind,
  MATTER_PHONE_ADDON_ID,
  type AddonListResponse,
  type EnvironmentId,
  type PhoneCall,
  type PhoneCallEvent,
  type PhoneSettingsResponse,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import { FetchHttpClient } from "effect/http";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { AtomRegistry } from "effect/reactivity";
import { fetch as expoFetch } from "expo/fetch";
import { File, Paths } from "expo-file-system";
import { useEffect, useEffectEvent, useSyncExternalStore } from "react";
import { AppState } from "react-native";

import { connectionAtomRuntime } from "../../../../connection/runtime";
import { appAtomRegistry } from "../../../../state/atom-registry";
import { environmentSession } from "../../../../state/session";
import {
  applyCallAction,
  callKey,
  createSseReader,
  isCallOnLine,
  type CallAction,
  type MachineCall,
} from "../phone/phoneCalls";
import { isFixtureCall, watchPhoneCallFixture } from "../phone/phoneCallFixture";
import { matterBotsRequest } from "./matterBots";
import { useMachinesJson } from "./matterHttp";

/**
 * Phone calls an agent places from a machine (the Phone Calls add-on): the machine's calls and
 * its live event stream, the same routes the Mac reads (`/api/mattr/phone/*`), and the controls
 * for a call on the line.
 */

const BASE = "/api/mattr/phone";
const CONNECT_TIMEOUT_MS = 15_000;
/** The server's wait for a call's SID (60 s) and for the provider's answer (10 s), with room. */
const HANGUP_TIMEOUT_MS = 75_000;
/** How soon a machine is read again after its stream drops while a call is on the line. */
const LIVE_RETRY_MS = 2_000;

class MatterPhoneUnreachable extends Schema.TaggedError<MatterPhoneUnreachable>()(
  "MatterPhoneUnreachable",
  { message: Schema.String },
) {}

function preparedFor(environmentId: EnvironmentId): PreparedConnection {
  const prepared = Option.getOrNull(
    appAtomRegistry.get(environmentSession.preparedConnectionValueAtom(environmentId)),
  );
  if (prepared === null) throw new MatterPhoneUnreachable({ message: "not-connected" });
  return prepared;
}

/**
 * A GET whose body the caller reads itself (the event stream, a recording), through the shared
 * authorized request path. `signal` ends the body as well as the request.
 */
async function open(
  environmentId: EnvironmentId,
  path: string,
  accept: string,
  signal: AbortSignal,
): Promise<Response> {
  const prepared = preparedFor(environmentId);
  const response = await Effect.runPromise(
    AtomRegistry.getResult(appAtomRegistry, connectionAtomRuntime).pipe(
      Effect.flatMap((context) =>
        executeMatterEnvironmentRequest<Response, MatterPhoneUnreachable>({
          prepared,
          method: "GET",
          path,
          timeoutMs: CONNECT_TIMEOUT_MS,
          isUnauthorizedResponse: (reply) => reply.status === 401,
          send: ({ url, headers }) =>
            Effect.tryPromise({
              try: () =>
                expoFetch(url, {
                  method: "GET",
                  redirect: "error",
                  ...(prepared.httpAuthorization === null
                    ? { credentials: "include" as const }
                    : {}),
                  headers: {
                    ...(headers.authorization ? { authorization: headers.authorization } : {}),
                    ...(headers.dpop ? { dpop: headers.dpop } : {}),
                    accept,
                  },
                  signal,
                }) as unknown as Promise<Response>,
              catch: (cause) => new MatterPhoneUnreachable({ message: String(cause) }),
            }),
        }).pipe(
          Effect.provideService(FetchHttpClient.Fetch, (url, options) =>
            expoFetch(url, { ...options, redirect: "error" }),
          ),
          Effect.provide(context),
        ),
      ),
    ),
    { signal },
  );
  if (!response.ok) throw new MatterPhoneUnreachable({ message: `${path} (${response.status})` });
  return response;
}

interface PhoneState {
  readonly calls: ReadonlyMap<string, MachineCall>;
  /** Machines with Phone Calls on. */
  readonly machines: ReadonlyArray<EnvironmentId>;
  /** Machines that have said which add-ons they have on: only these can have Phone Calls off. */
  readonly answered: ReadonlySet<string>;
  /** The add-ons are still being asked for. */
  readonly asking: boolean;
  /** Those that have answered with their calls at least once. */
  readonly loaded: ReadonlySet<string>;
  /** Those whose last ask for their calls failed; the store keeps asking. */
  readonly unreachable: ReadonlySet<string>;
}

let state: PhoneState = {
  calls: new Map(),
  machines: [],
  answered: new Set(),
  asking: true,
  loaded: new Set(),
  unreachable: new Set(),
};
const listeners = new Set<() => void>();
function setState(next: PhoneState) {
  state = next;
  for (const listener of listeners) listener();
}
function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function upsert(environmentId: EnvironmentId, call: PhoneCall) {
  const calls = new Map(state.calls);
  calls.set(callKey(environmentId, call.id), { environmentId, call });
  setState({ ...state, calls });
}

/** `call` unless the store already shows something newer of it (`isPhoneCallBehind`). */
function newest(environmentId: EnvironmentId, call: PhoneCall): MachineCall {
  const shown = state.calls.get(callKey(environmentId, call.id));
  return shown && isPhoneCallBehind(call, shown.call) ? shown : { environmentId, call };
}

/** An update from the stream or an action's reply; one older than what is shown is dropped. */
function upsertNewer(environmentId: EnvironmentId, call: PhoneCall) {
  if (newest(environmentId, call).call === call) upsert(environmentId, call);
}

/** A machine's whole list, as it answered; calls the development fixture holds stay. */
function replaceMachine(environmentId: EnvironmentId, list: ReadonlyArray<PhoneCall>) {
  const calls = new Map(
    [...state.calls].filter(
      ([, entry]) => entry.environmentId !== environmentId || isFixtureCall(entry.call.id),
    ),
  );
  for (const call of list) calls.set(callKey(environmentId, call.id), newest(environmentId, call));
  const unreachable = new Set(state.unreachable);
  unreachable.delete(environmentId);
  setState({ ...state, calls, loaded: new Set([...state.loaded, environmentId]), unreachable });
}

const hasLiveCall = (environmentId: EnvironmentId) =>
  [...state.calls.values()].some(
    (entry) => entry.environmentId === environmentId && isCallOnLine(entry.call),
  );

const sleep = (ms: number, signal: AbortSignal) =>
  new Promise<void>((resolve) => {
    const timer = setTimeout(done, ms);
    function done() {
      clearTimeout(timer);
      signal.removeEventListener("abort", done);
      resolve();
    }
    signal.addEventListener("abort", done, { once: true });
  });

// The stream carries a ping every 20 s: this long with nothing at all and it is dead.
const SILENCE_MS = 60_000;

/** Reads the machine's event stream until it ends, goes silent, or `signal` aborts. */
async function readEvents(environmentId: EnvironmentId, response: Response, signal: AbortSignal) {
  const reader = response.body?.getReader();
  if (!reader) return;
  const cancel = () => void reader.cancel().catch(() => {});
  signal.addEventListener("abort", cancel, { once: true });
  const decoder = new TextDecoder();
  const push = createSseReader((data) => {
    const event = JSON.parse(data) as PhoneCallEvent;
    if (event.type === "call") upsertNewer(environmentId, event.call);
  });
  try {
    for (;;) {
      // A dead connection held open would end live updates for good: closed, it is opened again.
      const silent = setTimeout(cancel, SILENCE_MS);
      const { done, value } = await reader.read().finally(() => clearTimeout(silent));
      if (done) return;
      push(decoder.decode(value, { stream: true }));
    }
  } finally {
    signal.removeEventListener("abort", cancel);
  }
}

/** The machine's whole list, as it answers now. */
async function readCalls(environmentId: EnvironmentId, signal: AbortSignal) {
  const { calls } = await matterBotsRequest<{ calls: ReadonlyArray<PhoneCall> }>(environmentId, {
    method: "GET",
    path: `${BASE}/calls`,
  });
  if (!signal.aborted) replaceMachine(environmentId, calls);
}

/**
 * Keeps one machine's calls current: its event stream, then its list (the stream has no replay,
 * so the other order loses a change made between them); again whenever the stream drops. A
 * stream that can't open doesn't take the calls with it: the list is read on its own each time,
 * and the machine counts as unreachable only while the list can't be read either.
 */
async function watchMachine(environmentId: EnvironmentId, signal: AbortSignal) {
  let failures = 0;
  while (!signal.aborted) {
    let events: Response | null = null;
    try {
      events = await open(environmentId, `${BASE}/events`, "text/event-stream", signal);
      await readCalls(environmentId, signal);
      if (signal.aborted) return;
      failures = 0;
      await readEvents(environmentId, events, signal);
    } catch {
      failures += 1;
    } finally {
      // A stream the list's failure left unread is closed, not left open on the machine.
      if (events?.body && !events.body.locked) void events.body.cancel().catch(() => {});
    }
    if (signal.aborted) return;
    const listed = await readCalls(environmentId, signal).then(
      () => true,
      () => false,
    );
    if (signal.aborted) return;
    if (!listed && !state.unreachable.has(environmentId))
      setState({ ...state, unreachable: new Set([...state.unreachable, environmentId]) });
    await sleep(
      hasLiveCall(environmentId) ? LIVE_RETRY_MS : Math.min(30_000, 1_000 * 2 ** failures),
      signal,
    );
  }
}

const callPath = (id: string, action: string) =>
  `${BASE}/calls/${encodeURIComponent(id)}/${action}`;

async function act(environmentId: EnvironmentId, id: string, action: CallAction) {
  if (isFixtureCall(id)) {
    const entry = state.calls.get(callKey(environmentId, id));
    if (entry) upsert(environmentId, applyCallAction(entry.call, action, new Date().toISOString()));
    return;
  }
  const { call } = await matterBotsRequest<{ call: PhoneCall }>(environmentId, {
    method: "POST",
    path: callPath(id, action.type),
    body: action.type === "instruct" ? { text: action.text } : {},
    // A Hang Up before the provider has returned the call waits for it (up to a minute), then
    // for the provider's answer: its refusal has to reach the user, not a timeout.
    ...(action.type === "hangup" ? { timeoutMs: HANGUP_TIMEOUT_MS } : {}),
  });
  // The event stream may already have shown something newer than this reply.
  upsertNewer(environmentId, call);
}

export const matterPhoneActions = {
  hangUp: (environmentId: EnvironmentId, id: string) => act(environmentId, id, { type: "hangup" }),
  takeOver: (environmentId: EnvironmentId, id: string) =>
    act(environmentId, id, { type: "takeover" }),
  /** The number Take Over rings (the machine's verified number), so the user knows which phone to answer; null when none is verified. */
  takeOverNumber: async (environmentId: EnvironmentId, id: string): Promise<string | null> => {
    if (isFixtureCall(id))
      return state.calls.get(callKey(environmentId, id))?.call.callerId ?? null;
    const { settings } = await matterBotsRequest<PhoneSettingsResponse>(environmentId, {
      method: "GET",
      path: `${BASE}/settings`,
    });
    return settings.takeoverNumber || settings.callerIds[0]?.number || null;
  },
  instruct: (environmentId: EnvironmentId, id: string, text: string) =>
    act(environmentId, id, { type: "instruct", text }),
  /**
   * The call's recording as a local file the audio player can open. The route needs the same
   * authorization as every Matter request, so the player can't read it by URL.
   */
  recording: async (environmentId: EnvironmentId, id: string, signal: AbortSignal) => {
    const file = new File(Paths.cache, `matter-call-${id.replace(/[^\w-]/g, "")}.wav`);
    if (file.exists && file.size > 0) return file.uri;
    const response = await open(environmentId, callPath(id, "recording"), "audio/*", signal);
    const bytes = new Uint8Array(await response.arrayBuffer());
    file.create({ overwrite: true });
    await file.write(bytes);
    return file.uri;
  },
};

/**
 * Connected machines' answer to `/api/mattr/addons`: which have the Phone Calls add-on on, which
 * have answered at all, and whether the question is still out.
 */
export function useMatterPhoneMachines(reloadKey = 0) {
  const { loading, machines } = useMachinesJson<AddonListResponse>("/api/mattr/addons", reloadKey);
  return {
    loading,
    answered: machines.map((machine) => machine.environmentId),
    on: machines
      .filter((machine) =>
        machine.value.addons.some(
          (addon) => addon.manifest.id === MATTER_PHONE_ADDON_ID && addon.state.enabled,
        ),
      )
      .map((machine) => machine.environmentId),
  };
}

/**
 * Keeps the calls store on the machines that place calls, while the app is in front. The shell
 * mounts it once, so every chat's call row, the live-call pill and a bot's Calls read one store.
 */
export function useLoadMatterPhone(addons: ReturnType<typeof useMatterPhoneMachines>) {
  const key = addons.on.join(",");
  const current = useEffectEvent(() => addons.on);
  const answeredKey = addons.answered.join(",");
  const asking = addons.loading;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the calls store is outside React; a bot's Calls reads from it whether a machine has answered
  useEffect(() => {
    setState({ ...state, answered: new Set(answeredKey.split(",").filter(Boolean)), asking });
  }, [answeredKey, asking]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- holds each machine's call event stream open while the app is in front
  useEffect(() => {
    const ids = current();
    const known = new Set<string>(ids);
    setState({
      ...state,
      machines: ids,
      calls: new Map([...state.calls].filter(([, entry]) => known.has(entry.environmentId))),
      loaded: new Set([...state.loaded].filter((id) => known.has(id))),
    });
    if (ids.length === 0) return;
    let controller: AbortController | null = null;
    const start = () => {
      if (controller !== null) return;
      const next = new AbortController();
      controller = next;
      for (const id of ids) void watchMachine(id, next.signal);
      watchPhoneCallFixture(next.signal, {
        upsert: (call) => upsert(ids[0]!, call),
        remove: (id) => {
          const calls = new Map(state.calls);
          if (calls.delete(callKey(ids[0]!, id))) setState({ ...state, calls });
        },
      });
    };
    const stop = () => {
      controller?.abort();
      controller = null;
    };
    if (AppState.currentState !== "background") start();
    const appState = AppState.addEventListener("change", (next) => {
      if (next === "background") stop();
      else if (next === "active") start();
    });
    return () => {
      appState.remove();
      stop();
    };
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- the machines by value: their list is a new array every render
  }, [key]);
}

export function useMatterPhone(): PhoneState {
  return useSyncExternalStore(subscribe, () => state);
}

/** One call by its machine and id; null once the machine no longer lists it. */
export function useMachineCall(environmentId: string, callId: string): MachineCall | null {
  return useMatterPhone().calls.get(callKey(environmentId, callId)) ?? null;
}
