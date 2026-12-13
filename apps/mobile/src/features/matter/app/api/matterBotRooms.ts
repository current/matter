import { createdDiscussion } from "@t3tools/client-runtime/matter/room-discussions";
import { useIsFocused } from "@react-navigation/native";
import { MatterBotRoomAttachments } from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import * as Effect from "effect/Effect";
import type {
  EnvironmentId,
  MatterBotDiscussionCreateRequest,
  MatterBotRoom,
  MatterBotRoomControlRequest,
  MatterBotRoomCreateRequest,
  MatterBotRoomDetail,
  MatterBotRoomMessage,
  MatterBotRoomUpdateRequest,
} from "@t3tools/contracts";
import { useEffect, useEffectEvent, useState, useSyncExternalStore } from "react";
import { AppState } from "react-native";

import {
  prepareTurnAttachments,
  releasePendingAttachmentUploads,
  uploadComposerAttachment,
} from "../../../../lib/attachmentUpload";
import type { DraftComposerAttachment } from "../../../../lib/composerImages";
import { uuidv4 } from "../../../../lib/uuid";
import { matterBotsRequest } from "./matterBots";

const BASE = "/api/mattr/native-bot-rooms";
const roomPath = (id: string, suffix = "") => `${BASE}/${encodeURIComponent(id)}${suffix}`;

/** A room and the machine whose bots are in it. */
export interface MachineRoom {
  readonly environmentId: EnvironmentId;
  readonly room: MatterBotRoom;
}

interface RoomsState {
  readonly rooms: ReadonlyArray<MachineRoom>;
  /** Archived rooms, newest first, which a room's Restore brings back. */
  readonly archived: ReadonlyArray<MachineRoom>;
  /** Every machine asked has answered once. */
  readonly loaded: boolean;
}

let state: RoomsState = { rooms: [], archived: [], loaded: false };
let machines: ReadonlyArray<EnvironmentId> = [];
let rosterRevision = 0;
const listeners = new Set<() => void>();
function setState(next: RoomsState) {
  // A list read that started before this change must not undo a local archive, reply or read marker.
  rosterRevision++;
  state = next;
  for (const listener of listeners) listener();
}

/** Reads every bot-hosting machine's rooms again; a machine that fails keeps its last list. */
async function refresh(): Promise<void> {
  const revision = ++rosterRevision;
  const asked = machines;
  const read = (path: string) =>
    Promise.allSettled(
      asked.map((environmentId) =>
        matterBotsRequest<{ rooms: ReadonlyArray<MatterBotRoom> }>(environmentId, {
          method: "GET",
          path,
        }),
      ),
    );
  const [open, archived] = await Promise.all([read(BASE), read(`${BASE}?archived=1`)]);
  if (revision !== rosterRevision) return;
  const merge = (
    results: typeof open,
    last: ReadonlyArray<MachineRoom>,
    keep: (room: MatterBotRoom) => boolean,
  ) =>
    asked.flatMap((environmentId, index) => {
      const result = results[index]!;
      if (result.status === "rejected")
        return last.filter((entry) => entry.environmentId === environmentId);
      return result.value.rooms.filter(keep).map((room) => ({ environmentId, room }));
    });
  setState({
    loaded: true,
    rooms: merge(open, state.rooms, (room) => room.archivedAt === null),
    // A machine that predates the archived list answers with its open rooms, which are dropped.
    archived: merge(archived, state.archived, (room) => room.archivedAt !== null).sort(
      (left, right) => (right.room.archivedAt ?? "").localeCompare(left.room.archivedAt ?? ""),
    ),
  });
}

function replaceRoom(environmentId: EnvironmentId, room: MatterBotRoom) {
  const others = state.rooms.filter(
    (entry) => !(entry.environmentId === environmentId && entry.room.id === room.id),
  );
  setState({
    ...state,
    rooms: room.archivedAt === null ? [...others, { environmentId, room }] : others,
  });
}

export interface RoomDraftContext {
  readonly replyTo?: string;
  readonly files: readonly DraftComposerAttachment[];
}
const isRoomAttachments = Schema.is(MatterBotRoomAttachments);

class RoomUploadError extends Schema.TaggedError<
  RoomUploadError,
  { readonly brand: unique symbol }
>()("RoomUploadError", {}) {}

export const isRoomUploadError = Schema.is(RoomUploadError);

async function withRoomUploads<A>(
  environmentId: EnvironmentId,
  files: readonly DraftComposerAttachment[],
  send: (uploads: MatterBotRoomAttachments) => Promise<A>,
) {
  if (!files.length) return send([]);
  const pending: string[] = [];
  try {
    const prepared = await Effect.runPromise(
      prepareTurnAttachments({
        environmentId,
        attachments: files,
        supportsImageUploads: true,
        uploadAttachment: (attachment) =>
          uploadComposerAttachment(environmentId, attachment).pipe(
            Effect.tap((id) =>
              Effect.sync(() => {
                pending.push(id);
              }),
            ),
          ),
      }),
    ).catch(() => null);
    if (prepared?.status !== "ready" || !isRoomAttachments(prepared.attachments))
      throw new RoomUploadError();
    return await send(prepared.attachments);
  } finally {
    // The room now owns a copy. A retry uses the draft's local bytes and the same nonce.
    if (pending.length)
      void releasePendingAttachmentUploads(environmentId, pending).catch(() => undefined);
  }
}

export const matterBotRoomsActions = {
  refresh,
  list: (environmentId: EnvironmentId) =>
    matterBotsRequest<{ rooms: readonly MatterBotRoom[] }>(environmentId, {
      method: "GET",
      path: BASE,
    }).then((result) => result.rooms),
  markRead: async (environmentId: EnvironmentId, id: string, throughSeq: number) => {
    const { room } = await matterBotsRequest<{ room: MatterBotRoom }>(environmentId, {
      method: "POST",
      path: roomPath(id, "/read"),
      body: { throughSeq },
    });
    const current = state.rooms.find(
      (entry) => entry.environmentId === environmentId && entry.room.id === id,
    )?.room;
    if (
      current &&
      room.read &&
      current.lastSeq === room.lastSeq &&
      (current.read?.throughSeq ?? 0) < room.read.throughSeq
    )
      replaceRoom(environmentId, { ...current, read: room.read });
  },
  /** The room and its log; the list's row follows what the room page reads. */
  detail: async (environmentId: EnvironmentId, id: string) => {
    const detail = await matterBotsRequest<MatterBotRoomDetail>(environmentId, {
      method: "GET",
      path: roomPath(id),
    });
    const known = state.rooms.find(
      (entry) => entry.environmentId === environmentId && entry.room.id === id,
    );
    if (known && JSON.stringify(known.room) !== JSON.stringify(detail.room)) {
      replaceRoom(environmentId, detail.room);
    }
    return detail;
  },
  createDiscussion: async (rootId: string, input: MatterBotDiscussionCreateRequest) => {
    const result = await matterBotsRequest<MachineRoom>(input.environmentId, {
      method: "POST",
      path: roomPath(rootId, "/discussions"),
      body: input,
    });
    const room = createdDiscussion(input.environmentId, rootId, result);
    if (room && machines.includes(input.environmentId)) {
      replaceRoom(input.environmentId, room);
      void refresh();
    }
    return room;
  },
  create: async (environmentId: EnvironmentId, input: MatterBotRoomCreateRequest) => {
    const { room } = await matterBotsRequest<{ room: MatterBotRoom }>(environmentId, {
      method: "POST",
      path: BASE,
      body: input,
    });
    replaceRoom(environmentId, room);
    return room;
  },
  update: async (environmentId: EnvironmentId, id: string, patch: MatterBotRoomUpdateRequest) => {
    const { room } = await matterBotsRequest<{ room: MatterBotRoom }>(environmentId, {
      method: "PATCH",
      path: roomPath(id),
      body: patch,
    });
    replaceRoom(environmentId, room);
    return room;
  },
  /** Forced: every caller has asked first, and the server refuses a room with replies owed. */
  archive: async (environmentId: EnvironmentId, id: string) => {
    await matterBotsRequest<{ ok: true }>(environmentId, {
      method: "DELETE",
      path: roomPath(id, "?force=1"),
    });
    setState({
      ...state,
      rooms: state.rooms.filter(
        (entry) => !(entry.environmentId === environmentId && entry.room.id === id),
      ),
    });
    // The archived list gains the room, with the date the machine gave it.
    void refresh();
  },
  restore: async (environmentId: EnvironmentId, id: string) => {
    const { room } = await matterBotsRequest<{ room: MatterBotRoom }>(environmentId, {
      method: "POST",
      path: roomPath(id, "/restore"),
    });
    setState({
      ...state,
      archived: state.archived.filter(
        (entry) => !(entry.environmentId === environmentId && entry.room.id === id),
      ),
    });
    replaceRoom(environmentId, room);
    return room;
  },
  /**
   * `clientNonce` makes a resend of the same message safe; keep it until the send succeeds.
   * `recipientIds` is who the composer showed and `heldIds` the waiting replies it said the send
   * replaces; the machine refuses (409) a send that differs in either.
   */
  send: (
    environmentId: EnvironmentId,
    id: string,
    text: string,
    recipientIds: ReadonlyArray<string>,
    heldIds: ReadonlyArray<string>,
    clientNonce: string,
    context?: RoomDraftContext,
  ) =>
    withRoomUploads(environmentId, context?.files ?? [], (attachments) =>
      matterBotsRequest<{ message: MatterBotRoomMessage }>(environmentId, {
        method: "POST",
        path: roomPath(id, context ? "/context" : "/messages"),
        body: {
          text,
          clientNonce,
          recipientIds,
          heldIds,
          ...(context ? { attachments, replyTo: context.replyTo } : {}),
        },
      }).then((reply) => reply.message),
    ),
  control: (environmentId: EnvironmentId, id: string, input: MatterBotRoomControlRequest) =>
    matterBotsRequest<{ room: MatterBotRoom }>(environmentId, {
      method: "POST",
      path: roomPath(id, "/controls"),
      body: input,
    }).then((reply) => (replaceRoom(environmentId, reply.room), reply.room)),
  continue: (environmentId: EnvironmentId, id: string) =>
    matterBotsRequest<{ room: MatterBotRoom }>(environmentId, {
      method: "POST",
      path: roomPath(id, "/continue"),
    }).then((reply) => (replaceRoom(environmentId, reply.room), reply.room)),
  stop: (environmentId: EnvironmentId, id: string) =>
    matterBotsRequest<{ room: MatterBotRoom }>(environmentId, {
      method: "POST",
      path: roomPath(id, "/stop"),
    }).then((reply) => (replaceRoom(environmentId, reply.room), reply.room)),
};

export const newRoomNonce = uuidv4;

/** The roster owns the machine list. Its archive sheet shares that list while it has focus. */
export function useMatterBotRooms(environmentIds?: ReadonlyArray<EnvironmentId>): RoomsState {
  const focused = useIsFocused();
  const key = environmentIds?.join(",");
  const current = useEffectEvent(() => environmentIds);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- reads each bot-hosting machine's rooms over HTTP when that set changes
  useEffect(() => {
    const hosts = current();
    if (!hosts) return;
    machines = [...hosts];
    setState({
      loaded: machines.length === 0 ? false : state.loaded,
      rooms: state.rooms.filter((entry) => machines.includes(entry.environmentId)),
      archived: state.archived.filter((entry) => machines.includes(entry.environmentId)),
    });
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- the machines by value: their list is a new array every render
  }, [key]);
  usePolled(focused && key !== "" ? (key ?? "archived") : null, refresh, () => 15_000);
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => state,
  );
}

/**
 * Reads `load` again and again while the app is in front: after each answer, `intervalMs(value)`
 * later. A failed read keeps the last value and waits twice as long. `reload` reads at once.
 */
export function usePolled<A>(
  key: string | null,
  load: () => Promise<A>,
  intervalMs: (value: A | null) => number,
) {
  const [result, setResult] = useState<{
    readonly key: string | null;
    readonly value: A | null;
    readonly error: unknown;
  }>({ key: null, value: null, error: null });
  const [generation, setGeneration] = useState(0);
  const read = useEffectEvent(load);
  const delay = useEffectEvent(intervalMs);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- polls the room's machine while it is open, since rooms have no event stream
  useEffect(() => {
    if (key === null) return;
    let live = true;
    let request: symbol;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let last: A | null = null;
    const tick = () => {
      if (AppState.currentState !== "active") return;
      const currentRequest = Symbol();
      request = currentRequest;
      read().then(
        (value) => {
          if (!live || currentRequest !== request) return;
          last = value;
          setResult({ key, value, error: null });
          timer = setTimeout(tick, delay(value));
        },
        (error: unknown) => {
          if (!live || currentRequest !== request) return;
          setResult((current) => ({
            key,
            value: current.key === key ? current.value : null,
            error,
          }));
          timer = setTimeout(tick, delay(last) * 2);
        },
      );
    };
    tick();
    const wake = AppState.addEventListener("change", (next) => {
      if (next !== "active") return;
      clearTimeout(timer);
      tick();
    });
    return () => {
      live = false;
      clearTimeout(timer);
      wake.remove();
    };
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- a new generation is a reload
  }, [key, generation]);
  const current = result.key === key ? result : { value: null, error: null };
  return {
    value: current.value,
    error: current.error,
    reload: () => setGeneration((value) => value + 1),
  };
}
