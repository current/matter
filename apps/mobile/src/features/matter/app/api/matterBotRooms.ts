import { createdDiscussion } from "@t3tools/client-runtime/matter/room-discussions";
import { useIsFocused } from "@react-navigation/native";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { MatterMessageReaction } from "@t3tools/contracts/matterBotReactions";
import {
  MatterBotRoomAttachments,
  MatterBotRoomGoal,
  MatterBotRoomGoalRequest,
  MatterBotRoomMessage,
  MatterBotRoomReplyRequest,
  MatterBotRoom,
  type MatterBotDiscussionCreateRequest,
  type MatterBotRoomControlRequest,
  type MatterBotRoomCreateRequest,
  type MatterBotRoomDetail,
  type MatterBotRoomReceiptRequest,
  type MatterBotRoomUpdateRequest,
} from "@t3tools/contracts/matterBotRooms";
import type { MatterBotWithActivity } from "@t3tools/contracts/matterNativeBots";
import * as Schema from "effect/Schema";
import * as Effect from "effect/Effect";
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
const isMessage = Schema.is(MatterBotRoomMessage);
const isReactions = Schema.is(Schema.Array(MatterMessageReaction));
const isRoom = Schema.is(MatterBotRoom);
const isGoals = Schema.is(Schema.Array(MatterBotRoomGoal));
const isGoalRequest = Schema.is(MatterBotRoomGoalRequest);
const isReplyRevision = Schema.is(MatterBotRoomReplyRequest.fields.expectedRevision);

export interface RoomPost {
  readonly retryRevision?: string | undefined;
  readonly roomId: string;
  readonly text: string;
  readonly recipientIds: readonly string[];
  readonly heldIds: readonly string[];
  readonly nonce: string;
  readonly context: RoomDraftContext | undefined;
}

async function readRoomDetail(
  environmentId: EnvironmentId,
  id: string,
): Promise<MatterBotRoomDetail> {
  const detail = await matterBotsRequest<MatterBotRoomDetail>(environmentId, {
    method: "GET",
    path: roomPath(id),
  });
  if (
    detail.room.id !== id ||
    (detail.goals !== undefined && (!isGoals(detail.goals) || !isRoom(detail.room))) ||
    (detail.replyRevision !== undefined && !isReplyRevision(detail.replyRevision))
  )
    throw new TypeError("Invalid room detail");
  if (detail.reactions !== undefined && !isReactions(detail.reactions)) {
    const { reactions: _invalid, ...rest } = detail;
    return rest;
  }
  return detail;
}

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
    const detail = await readRoomDetail(environmentId, id);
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
    {
      roomId: id,
      text,
      recipientIds,
      heldIds,
      nonce: clientNonce,
      context,
      retryRevision,
    }: RoomPost,
    allowed: () => boolean,
  ) =>
    withRoomUploads(environmentId, context?.files ?? [], async (attachments) => {
      if (!allowed()) return null;
      const { message } = await matterBotsRequest<{ message: MatterBotRoomMessage }>(
        environmentId,
        {
          method: "POST",
          path: roomPath(id, context ? "/context" : "/messages"),
          body: {
            text,
            clientNonce,
            recipientIds,
            heldIds,
            ...(retryRevision ? { retryRevision } : {}),
            ...(context ? { attachments, replyTo: context.replyTo } : {}),
          },
        },
      );
      if (
        !isMessage(message) ||
        !message.id ||
        message.roomId !== id ||
        message.speaker !== "user" ||
        message.text !== text ||
        message.parentId !== (context?.replyTo ?? null) ||
        message.recipients.length !== recipientIds.length ||
        !recipientIds.every((recipient) => message.recipients.includes(recipient)) ||
        (message.attachments?.length ?? 0) !== attachments.length
      )
        throw new TypeError("Invalid room message");
      return message;
    }),
  runGoal: async (id: string, input: MatterBotRoomGoalRequest) => {
    if (!isGoalRequest(input)) throw new TypeError("Invalid room goal");
    const { environmentId, message } = await matterBotsRequest<{
      environmentId: EnvironmentId;
      message: MatterBotRoomMessage;
    }>(input.environmentId, {
      method: "POST",
      path: roomPath(id, "/goals"),
      body: input,
    });
    const recipients = [input.coordinatorId, ...input.contributorIds];
    if (
      environmentId !== input.environmentId ||
      !isMessage(message) ||
      !message.id.trim() ||
      message.roomId !== id ||
      message.speaker !== "user" ||
      message.parentId !== null ||
      message.attachments?.length ||
      message.text !== input.text ||
      message.goalCoordinatorId !== input.coordinatorId ||
      message.recipients.length !== recipients.length ||
      recipients.some((recipient, index) => recipient !== message.recipients[index])
    )
      throw new TypeError("Invalid room goal response");
    return message;
  },
  receipt: (id: string, input: MatterBotRoomReceiptRequest) =>
    matterBotsRequest<unknown>(input.environmentId, {
      method: "POST",
      path: roomPath(id, "/send-receipt"),
      body: input,
    }),
  retryTarget: async (environmentId: EnvironmentId, id: string) => {
    const [detail, { bots }] = await Promise.all([
      readRoomDetail(environmentId, id),
      matterBotsRequest<{ bots: readonly MatterBotWithActivity[] }>(environmentId, {
        method: "GET",
        path: "/api/mattr/native-bots",
      }),
    ]);
    return {
      detail,
      members: bots.filter(
        (bot) => bot.archivedAt === null && detail.room.memberIds.includes(bot.id),
      ),
    };
  },
  control: (environmentId: EnvironmentId, id: string, input: MatterBotRoomControlRequest) =>
    matterBotsRequest<{ room: MatterBotRoom }>(environmentId, {
      method: "POST",
      path: roomPath(id, "/controls"),
      body: input,
    }).then((reply) => (replaceRoom(environmentId, reply.room), reply.room)),
  replies: async (
    environmentId: EnvironmentId,
    id: string,
    action: MatterBotRoomReplyRequest["action"],
    expectedRevision: string | undefined,
  ) => {
    const guarded = expectedRevision !== undefined;
    const result = await matterBotsRequest<MachineRoom>(environmentId, {
      method: "POST",
      path: roomPath(id, guarded ? "/replies" : `/${action}`),
      ...(guarded
        ? { body: { environmentId, action, expectedRevision } satisfies MatterBotRoomReplyRequest }
        : {}),
    });
    if (
      (guarded && result.environmentId !== environmentId) ||
      !isRoom(result.room) ||
      result.room.id !== id
    )
      throw new TypeError("Invalid room reply response");
    return result.room;
  },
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
