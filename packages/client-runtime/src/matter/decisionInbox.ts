import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import {
  type MatterDecisionAction,
  MatterDecisionSnapshot,
} from "@t3tools/contracts/matterDecisions";
import * as Schema from "effect/Schema";

type Request = (
  path: string,
  init: {
    method?: "POST";
    body?: string;
    headers?: Record<string, string>;
    signal: AbortSignal;
    answerWithinMs: number;
  },
) => Promise<Response>;
interface Host {
  readonly environmentId: EnvironmentId;
  readonly snapshot: MatterDecisionSnapshot | null;
  readonly status: "connecting" | "ready" | "unavailable" | "outdated";
}
const base = "/api/mattr/decisions";
const decode = Schema.decodeUnknownSync(MatterDecisionSnapshot);

export function createDecisionInbox() {
  const hosts = new Map<
    EnvironmentId,
    { state: Host; refresh: () => void; stop: () => void; request: Request; signal: AbortSignal }
  >();
  const listeners = new Set<() => void>();
  let snapshot: readonly Host[] = [];
  function publish() {
    snapshot = [...hosts.values()].map((h) => h.state);
    for (const listener of listeners) listener();
  }
  function connect(environmentId: EnvironmentId, request: Request) {
    hosts.get(environmentId)?.stop();
    const controller = new AbortController();
    const { signal } = controller;
    let reading = false,
      dirty = false,
      connected = false;
    let retry: ReturnType<typeof setTimeout> | undefined;
    let stream: AbortController | undefined;
    const entry = {
      state: { environmentId, snapshot: null, status: "connecting" } as Host,
      signal,
      request,
      refresh,
      stop,
    };
    function update(status: Host["status"], next = entry.state.snapshot) {
      if (signal.aborted) return;
      entry.state = { environmentId, status, snapshot: next };
      publish();
    }
    async function refresh() {
      if (!connected || signal.aborted) return;
      if (reading) {
        dirty = true;
        return;
      }
      reading = true;
      try {
        do {
          dirty = false;
          const current = stream;
          const response = await request(base, { signal, answerWithinMs: 15000 });
          if (stream !== current) continue;
          if (!response.ok) throw new Error("snapshot");
          const result = decode(await response.json());
          if (
            connected &&
            current === stream &&
            !dirty &&
            result.revision >= (entry.state.snapshot?.revision ?? 0)
          )
            update("ready", result);
        } while (dirty && connected && !signal.aborted);
      } catch {
        if (!signal.aborted) {
          update("unavailable");
          stream?.abort();
        }
      } finally {
        reading = false;
      }
    }
    async function follow() {
      clearTimeout(retry);
      stream?.abort();
      const own = new AbortController();
      stream = own;
      connected = false;
      if (entry.state.status === "ready") update("connecting");
      try {
        const response = await request(base + "/events", {
          headers: { accept: "text/event-stream" },
          signal: own.signal,
          answerWithinMs: 15000,
        });
        if (own.signal.aborted) return;
        if (response.status === 404) {
          update("outdated");
          return;
        }
        if (!response.ok || !response.body) throw new Error("stream");
        connected = true;
        void refresh();
        const reader = response.body.getReader();
        const decoder = new TextDecoder();
        let buffer = "";
        while (!own.signal.aborted) {
          // oxlint-disable-next-line effecttsgo/global-timers -- fetch streams and their AbortControllers live outside the Effect runtime
          const watchdog = setTimeout(() => own.abort(), 60000);
          const { done, value } = await reader.read().finally(() => clearTimeout(watchdog));
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          const lines = buffer.split("\n");
          buffer = lines.pop() ?? "";
          if (lines.some((l) => l.startsWith("data:"))) void refresh();
        }
      } catch {
        // Connection status is published below unless a replacement stream already owns this host.
      }
      if (signal.aborted || stream !== own) return;
      connected = false;
      update("unavailable");
      // oxlint-disable-next-line effecttsgo/global-timers -- synchronous release cancels this reconnect alongside the fetch reader
      retry = setTimeout(() => void follow(), 5000);
    }
    function stop() {
      controller.abort();
      stream?.abort();
      clearTimeout(retry);
      if (hosts.get(environmentId) === entry) {
        hosts.delete(environmentId);
        publish();
      }
    }
    hosts.set(environmentId, entry);
    publish();
    void follow();
    return {
      stop,
      reconnect: () => {
        if (!signal.aborted) void follow();
      },
    };
  }
  async function act(environmentId: EnvironmentId, id: string, action: MatterDecisionAction) {
    const host = hosts.get(environmentId);
    if (host?.state.status !== "ready") return false;
    try {
      const response = await host.request(base + "/" + encodeURIComponent(id) + "/actions", {
        signal: host.signal,
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(action),
        answerWithinMs: 15000,
      });
      return response.ok;
    } finally {
      host.refresh();
    }
  }
  return {
    connect,
    act,
    getSnapshot: () => snapshot,
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}
