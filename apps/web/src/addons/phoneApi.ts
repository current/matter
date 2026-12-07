import {
  isPhoneCallBehind,
  isPhoneCallLive,
  type PhoneCall,
  type PhoneCallEvent,
  type PhoneFunnelStatus,
  type PhoneSettingsPatch,
  type PhoneSettingsResponse,
} from "@t3tools/contracts";
import { useEffect, useSyncExternalStore } from "react";

import { matterApiRequest, matterFetchCredentials, type MatterApiConfig } from "./matterApi";

/** Client for `/api/mattr/phone/*` and a live store of calls, fed by the server's event stream. */

const BASE = "/api/mattr/phone";

/** Still on the line: live with the assistant, or with the user after Take over. */
export const isPhoneCallOnLine = (call: PhoneCall) =>
  isPhoneCallLive(call) || (call.status === "taken-over" && call.endedAt === null);

export const getPhoneSettings = (config: MatterApiConfig, signal?: AbortSignal) =>
  matterApiRequest<PhoneSettingsResponse>(config, `${BASE}/settings`, signal ? { signal } : {});

export const updatePhoneSettings = (config: MatterApiConfig, patch: PhoneSettingsPatch) =>
  matterApiRequest<PhoneSettingsResponse>(config, `${BASE}/settings`, {
    method: "PUT",
    body: patch,
  });

export const setPhoneFunnel = (config: MatterApiConfig, on: boolean) =>
  matterApiRequest<{ readonly funnel: PhoneFunnelStatus }>(config, `${BASE}/funnel`, {
    method: "POST",
    body: { on },
  }).then((response) => response.funnel);

export const startCallerIdVerification = (config: MatterApiConfig, number: string) =>
  matterApiRequest<{ readonly verificationId: string; readonly code: string | null }>(
    config,
    `${BASE}/verify/start`,
    { method: "POST", body: { number } },
  );

export const confirmCallerIdVerification = (
  config: MatterApiConfig,
  input: { readonly number: string; readonly verificationId: string; readonly code: string },
) =>
  matterApiRequest<PhoneSettingsResponse>(config, `${BASE}/verify/confirm`, {
    method: "POST",
    body: input,
  });

const callAction = (config: MatterApiConfig, id: string, action: string, body?: unknown) =>
  matterApiRequest<{ readonly call: PhoneCall }>(
    config,
    `${BASE}/calls/${encodeURIComponent(id)}/${action}`,
    { method: "POST", body: body ?? {} },
  ).then(({ call }) => {
    // The event stream may already have shown something newer than this reply.
    upsertNewer(call);
    return call;
  });

/** One call as the machine that placed it has it; null when that machine doesn't list it. */
export const fetchPhoneCall = (config: MatterApiConfig, id: string, signal: AbortSignal) =>
  matterApiRequest<{ call: PhoneCall }>(config, `${BASE}/calls/${encodeURIComponent(id)}`, {
    signal,
  }).then(
    ({ call }) => call,
    () => null,
  );

export const hangUpPhoneCall = (config: MatterApiConfig, id: string) =>
  callAction(config, id, "hangup");
export const takeOverPhoneCall = (config: MatterApiConfig, id: string) =>
  callAction(config, id, "takeover");
export const instructPhoneCall = (config: MatterApiConfig, id: string, text: string) =>
  callAction(config, id, "instruct", { text });

const phoneRecordingUrl = (config: MatterApiConfig, id: string) =>
  `${config.baseUrl}${BASE}/calls/${encodeURIComponent(id)}/recording`;

/** The recording as an object URL; the route needs the same auth as every Matter API call. */
export async function fetchPhoneRecording(config: MatterApiConfig, id: string) {
  const response = await fetch(phoneRecordingUrl(config, id), {
    headers: config.headers,
    credentials: matterFetchCredentials(config.headers),
  });
  if (!response.ok) throw new Error(`recording_${response.status}`);
  return URL.createObjectURL(await response.blob());
}

let calls: ReadonlyMap<string, PhoneCall> = new Map();
/** "ready" while the event stream is current; "error" while the server can't be reached. */
let callsLoad: "loading" | "ready" | "error" = "loading";
const listeners = new Set<() => void>();
const notify = () => {
  for (const listener of listeners) listener();
};

/** `call` unless the store already shows something newer of it (`isPhoneCallBehind`). */
const newest = (call: PhoneCall) => {
  const shown = calls.get(call.id);
  return shown && isPhoneCallBehind(call, shown) ? shown : call;
};

/** An update from the stream or an action's reply; one older than what is shown is dropped. */
function upsertNewer(call: PhoneCall) {
  if (newest(call) !== call) return;
  const next = new Map(calls);
  next.set(call.id, call);
  calls = next;
  notify();
}

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};
const snapshot = () => calls;

export function usePhoneCalls(): ReadonlyMap<string, PhoneCall> {
  return useSyncExternalStore(subscribe, snapshot, snapshot);
}

const loadSnapshot = () => callsLoad;

/** "loading" until the server's call list first arrives. */
export function usePhoneCallsLoad(): "loading" | "ready" | "error" {
  return useSyncExternalStore(subscribe, loadSnapshot, loadSnapshot);
}

/** A status-bar request to open a call's row; kept until the row mounts after navigating. */
let pendingOpen: string | null = null;
const openListeners = new Set<(id: string) => void>();

export function requestOpenPhoneCall(id: string) {
  pendingOpen = id;
  for (const listener of openListeners) listener(id);
}

export function onPhoneCallOpenRequest(id: string, open: () => void) {
  const handle = (target: string) => {
    if (target !== id) return;
    pendingOpen = null;
    open();
  };
  if (pendingOpen !== null) handle(pendingOpen);
  openListeners.add(handle);
  return () => {
    openListeners.delete(handle);
  };
}

/**
 * The event stream opens before the list is read: it has no replay, so a call that ended between
 * the two would otherwise look live until the next refresh. (A server that opens the stream with
 * what changed recently covers the same gap.) Each update is kept only if it is newer.
 */
async function readEvents(config: MatterApiConfig, signal: AbortSignal) {
  const response = await fetch(`${config.baseUrl}${BASE}/events`, {
    headers: { ...config.headers, accept: "text/event-stream" },
    credentials: matterFetchCredentials(config.headers),
    signal,
  });
  if (!response.ok || !response.body) throw new Error(`events_${response.status}`);
  const { calls: initial } = await matterApiRequest<{ readonly calls: ReadonlyArray<PhoneCall> }>(
    config,
    `${BASE}/calls`,
    { signal },
  ).catch((error: unknown) => {
    void response.body?.cancel().catch(() => {});
    throw error;
  });
  calls = new Map(initial.map((call) => [call.id, newest(call)]));
  callsLoad = "ready";
  notify();
  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
  let buffer = "";
  while (true) {
    const { value, done } = await reader.read();
    if (done) return;
    buffer += value;
    let boundary = buffer.indexOf("\n\n");
    while (boundary !== -1) {
      const data = buffer
        .slice(0, boundary)
        .split("\n")
        .filter((line) => line.startsWith("data: "))
        .map((line) => line.slice(6))
        .join("\n");
      buffer = buffer.slice(boundary + 2);
      boundary = buffer.indexOf("\n\n");
      if (data) upsertNewer((JSON.parse(data) as PhoneCallEvent).call);
    }
  }
}

let retainers = 0;
let controller: AbortController | null = null;

/** Keeps calls live while a view needs them; mounted only while the add-on is on. */
export function usePhoneCallSync(config: MatterApiConfig | null, enabled: boolean) {
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- holds the server's call event stream open while a view needs live calls
  useEffect(() => {
    if (config === null || !enabled) return;
    retainers += 1;
    if (retainers === 1) {
      const current = new AbortController();
      controller = current;
      void (async () => {
        let failures = 0;
        while (!current.signal.aborted) {
          try {
            await readEvents(config, current.signal);
            failures = 0;
          } catch {
            // Retried below, like a stream that ended.
          }
          if (current.signal.aborted) return;
          // However the stream ended, calls read "Reconnecting…" until a new one opens.
          if (callsLoad !== "error") {
            callsLoad = "error";
            notify();
          }
          failures += 1;
          await new Promise((resolve) =>
            setTimeout(resolve, Math.min(30_000, 1_000 * 2 ** failures)),
          );
        }
      })();
    }
    return () => {
      retainers = Math.max(0, retainers - 1);
      if (retainers === 0) {
        controller?.abort();
        controller = null;
      }
    };
  }, [config, enabled]);
}
