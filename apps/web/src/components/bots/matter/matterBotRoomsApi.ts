import type {
  MatterBotRoom,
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
  detail: (config: MatterApiConfig, id: string, after = 0) =>
    matterApiRequest<MatterBotRoomDetail>(config, path(id, after > 0 ? `?after=${after}` : "")),
  create: (config: MatterApiConfig, input: MatterBotRoomCreateRequest) =>
    matterApiRequest<{ room: MatterBotRoom }>(config, BASE, { method: "POST", body: input }).then(
      (r) => r.room,
    ),
  update: (config: MatterApiConfig, id: string, patch: MatterBotRoomUpdateRequest) =>
    matterApiRequest<{ room: MatterBotRoom }>(config, path(id), {
      method: "PATCH",
      body: patch,
    }).then((r) => r.room),
  archive: (config: MatterApiConfig, id: string) =>
    matterApiRequest<{ ok: true }>(config, path(id), { method: "DELETE" }),
  send: (config: MatterApiConfig, id: string, text: string, clientNonce = randomUUID()) =>
    matterApiRequest<{ message: MatterBotRoomMessage }>(config, path(id, "/messages"), {
      method: "POST",
      body: { text, clientNonce },
    }).then((r) => r.message),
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
  refresh = 0,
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
    let timer: ReturnType<typeof setTimeout> | undefined;
    let last: A | null = null;
    const tick = () => {
      if (!visible()) {
        timer = setTimeout(tick, 1000);
        return;
      }
      read().then(
        (data) => {
          if (!live) return;
          last = data;
          setState({ key, data, error: null });
          timer = setTimeout(tick, delay(data));
        },
        (error: unknown) => {
          if (!live) return;
          setState((current) => ({ ...current, key, error }));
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
