import type {
  EnvironmentId,
  MatterBotDiscussionCreateRequest,
  MatterBotRoom,
  MatterBotRoomContextRequest,
  MatterBotRoomControlRequest,
  MatterBotRoomCreateRequest,
  MatterBotRoomDetail,
  MatterBotRoomMessage,
  MatterBotRoomUpdateRequest,
} from "@t3tools/contracts";
import { useEffect, useEffectEvent, useState, useSyncExternalStore } from "react";

import { matterApiRequest, type MatterApiConfig } from "../../../addons/matterApi";
import { randomUUID } from "../../../lib/utils";

const BASE = "/api/mattr/native-bot-rooms";
const path = (id: string, suffix = "") => `${BASE}/${encodeURIComponent(id)}${suffix}`;

export const matterBotRoomsApi = {
  list: (config: MatterApiConfig) =>
    matterApiRequest<{ rooms: MatterBotRoom[] }>(config, BASE).then((r) => r.rooms),
  archived: (config: MatterApiConfig) =>
    matterApiRequest<{ rooms: MatterBotRoom[] }>(config, `${BASE}?archived=1`).then((r) => r.rooms),
  detail: (config: MatterApiConfig, id: string, after = 0) =>
    matterApiRequest<MatterBotRoomDetail>(config, path(id, after > 0 ? `?after=${after}` : "")),
  markRead: (config: MatterApiConfig, id: string, throughSeq: number) =>
    matterApiRequest<{ room: MatterBotRoom }>(config, path(id, "/read"), {
      method: "POST",
      body: { throughSeq },
    }),
  createDiscussion: (
    config: MatterApiConfig,
    rootId: string,
    input: MatterBotDiscussionCreateRequest,
  ) =>
    matterApiRequest<{ environmentId: EnvironmentId; room: MatterBotRoom }>(
      config,
      path(rootId, "/discussions"),
      {
        method: "POST",
        body: input,
      },
    ),
  create: (config: MatterApiConfig, input: MatterBotRoomCreateRequest) =>
    matterApiRequest<{ room: MatterBotRoom }>(config, BASE, { method: "POST", body: input }).then(
      (r) => r.room,
    ),
  update: (config: MatterApiConfig, id: string, patch: MatterBotRoomUpdateRequest) =>
    matterApiRequest<{ room: MatterBotRoom }>(config, path(id), {
      method: "PATCH",
      body: patch,
    }).then((r) => r.room),
  /** Without `force` the server refuses (409) a room that still has replies owed. */
  archive: (config: MatterApiConfig, id: string, force = false) =>
    matterApiRequest<{ ok: true }>(config, path(id, force ? "?force=1" : ""), {
      method: "DELETE",
    }),
  restore: (config: MatterApiConfig, id: string) =>
    matterApiRequest<{ room: MatterBotRoom }>(config, path(id, "/restore"), {
      method: "POST",
    }).then((r) => r.room),
  /**
   * `recipientIds` is who the composer showed and `heldIds` the waiting replies it said the send
   * replaces; the server refuses (409) a send that differs in either.
   */
  send: (
    config: MatterApiConfig,
    id: string,
    text: string,
    recipientIds: readonly string[],
    heldIds: readonly string[],
    clientNonce = randomUUID(),
    context?: Pick<MatterBotRoomContextRequest, "replyTo" | "attachments">,
  ) =>
    matterApiRequest<{ message: MatterBotRoomMessage }>(
      config,
      path(id, context ? "/context" : "/messages"),
      {
        method: "POST",
        body: { text, clientNonce, recipientIds, heldIds, ...context },
      },
    ).then((r) => r.message),
  control: (config: MatterApiConfig, id: string, input: MatterBotRoomControlRequest) =>
    matterApiRequest<{ room: MatterBotRoom }>(config, path(id, "/controls"), {
      method: "POST",
      body: input,
    }).then((r) => r.room),
  continue: (config: MatterApiConfig, id: string) =>
    matterApiRequest<{ room: MatterBotRoom }>(config, path(id, "/continue"), {
      method: "POST",
    }).then((r) => r.room),
  stop: (config: MatterApiConfig, id: string) =>
    matterApiRequest<{ room: MatterBotRoom }>(config, path(id, "/stop"), { method: "POST" }).then(
      (r) => r.room,
    ),
};

/** Bumped after every room write, so the Crew list and open rooms refetch at once. */
let revision = 0;
const listeners = new Set<() => void>();
export function bumpMatterBotRooms() {
  revision += 1;
  for (const listener of listeners) listener();
}
export function useMatterBotRoomsRevision(): number {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => revision,
    () => revision,
  );
}

const visible = () => typeof document === "undefined" || document.visibilityState === "visible";

/**
 * Polls while the window is visible: `fast` while bots are answering, otherwise slowly. Each
 * result replaces the last; a failed read keeps the last value.
 */
export function usePolled<A>(
  key: string | null,
  load: () => Promise<A>,
  intervalMs: (value: A | null) => number,
  /** A change reads again at once, keeping the last value meanwhile. */
  refresh: number | string = 0,
) {
  const [state, setState] = useState<{ key: string | null; data: A | null; error: unknown }>({
    key: null,
    data: null,
    error: null,
  });
  const read = useEffectEvent(load);
  const delay = useEffectEvent(intervalMs);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- polls the bots' host while the room is open, since rooms have no event stream
  useEffect(() => {
    if (key === null) return;
    let live = true;
    let request: symbol;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let last: A | null = null;
    const tick = () => {
      if (!visible()) {
        timer = setTimeout(tick, 1000);
        return;
      }
      const currentRequest = Symbol();
      request = currentRequest;
      read().then(
        (data) => {
          if (!live || currentRequest !== request) return;
          last = data;
          setState({ key, data, error: null });
          timer = setTimeout(tick, delay(data));
        },
        (error: unknown) => {
          if (!live || currentRequest !== request) return;
          setState((current) => ({ key, data: current.key === key ? current.data : null, error }));
          timer = setTimeout(tick, delay(last) * 2);
        },
      );
    };
    tick();
    const wake = () => {
      if (!visible()) return;
      clearTimeout(timer);
      tick();
    };
    document.addEventListener("visibilitychange", wake);
    return () => {
      live = false;
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", wake);
    };
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- refresh only restarts the poll
  }, [key, refresh]);
  return {
    data: state.key === key ? state.data : null,
    error: state.key === key ? state.error : null,
  };
}
