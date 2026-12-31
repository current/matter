import { AuthOrchestrationOperateScope, AuthOrchestrationReadScope } from "@t3tools/contracts/auth";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { MatterMessageReaction } from "@t3tools/contracts/matterBotReactions";
import {
  MatterBotRoomGoal,
  MatterBotRoomMessage,
  type MatterBotRoomGoalRequest,
  type MatterBotDiscussionCreateRequest,
  type MatterBotRoom,
  type MatterBotRoomReplyRequest,
  type MatterBotRoomReceiptRequest,
  type MatterBotRoomControlRequest,
  type MatterBotRoomCreateRequest,
  type MatterBotRoomDetail,
  type MatterBotRoomUpdateRequest,
} from "@t3tools/contracts/matterBotRooms";
import * as Schema from "effect/Schema";
import { useEffect, useEffectEvent, useState, useSyncExternalStore } from "react";

import {
  matterApiConfigFor,
  matterApiRequest,
  type MatterApiConfig,
} from "../../../addons/matterApi";
import { appAtomRegistry } from "../../../rpc/atomRegistry";
import { readEnvironment } from "../../../state/environments";
import {
  environmentSession,
  readPreparedConnection,
  sessionHasScope,
} from "../../../state/session";
import { environmentShell } from "../../../state/shell";
import type { RoomSubmission } from "./matterBotRoomView";

const BASE = "/api/mattr/native-bot-rooms";
const path = (id: string, suffix = "") => `${BASE}/${encodeURIComponent(id)}${suffix}`;

export function roomSessionCurrent(
  environmentId: EnvironmentId,
  sessionId: string,
  config: MatterApiConfig,
) {
  const session = appAtomRegistry.get(environmentSession.sessionStateAtom(environmentId));
  const prepared = readPreparedConnection(environmentId);
  const connection = readEnvironment(environmentId)?.connection;
  return (
    session._tag === "Success" &&
    session.value.sessionId === sessionId &&
    sessionHasScope(session, AuthOrchestrationReadScope) &&
    sessionHasScope(session, AuthOrchestrationOperateScope) &&
    prepared?.environmentId === environmentId &&
    matterApiConfigFor(prepared) === config &&
    connection?.phase === "connected" &&
    !connection.awaitingApproval &&
    appAtomRegistry.get(environmentShell.statusAtom(environmentId)) === "live"
  );
}

const isMessage = Schema.is(MatterBotRoomMessage);
const isReactions = Schema.is(Schema.Array(MatterMessageReaction));
const isGoals = Schema.is(Schema.Array(MatterBotRoomGoal));

export const matterBotRoomsApi = {
  list: (config: MatterApiConfig) =>
    matterApiRequest<{ rooms: MatterBotRoom[] }>(config, BASE).then((r) => r.rooms),
  archived: (config: MatterApiConfig) =>
    matterApiRequest<{ rooms: MatterBotRoom[] }>(config, `${BASE}?archived=1`).then((r) => r.rooms),
  detail: async (config: MatterApiConfig, id: string, after = 0) => {
    const detail = await matterApiRequest<MatterBotRoomDetail>(
      config,
      path(id, after > 0 ? `?after=${after}` : ""),
      { signal: AbortSignal.timeout(30_000) },
    );
    if (
      detail.room.id !== id ||
      (detail.reactions !== undefined && !isReactions(detail.reactions)) ||
      (detail.goals !== undefined && !isGoals(detail.goals)) ||
      (detail.replyRevision !== undefined && !/^[0-9a-f]{64}$/.test(detail.replyRevision))
    )
      throw new Error("Invalid room detail");
    return detail;
  },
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
  send: async (config: MatterApiConfig, id: string, input: RoomSubmission) => {
    const { message } = await matterApiRequest<{ message: unknown }>(
      config,
      path(id, input.attachments ? "/context" : "/messages"),
      { method: "POST", body: input, signal: AbortSignal.timeout(30_000) },
    );
    if (
      !isMessage(message) ||
      !message.id ||
      message.roomId !== id ||
      message.speaker !== "user" ||
      message.text !== input.text ||
      message.parentId !== (input.replyTo ?? null) ||
      message.recipients.length !== input.recipientIds.length ||
      !input.recipientIds.every((recipient) => message.recipients.includes(recipient)) ||
      (message.attachments?.length ?? 0) !== (input.attachments?.length ?? 0)
    )
      throw new Error("Invalid room send acknowledgement");
    return message;
  },
  goal: async (config: MatterApiConfig, id: string, input: MatterBotRoomGoalRequest) => {
    const { environmentId, message } = await matterApiRequest<{
      environmentId: EnvironmentId;
      message: unknown;
    }>(config, path(id, "/goals"), {
      method: "POST",
      body: input,
      signal: AbortSignal.timeout(30_000),
    });
    const recipients = [input.coordinatorId, ...input.contributorIds];
    if (
      environmentId !== input.environmentId ||
      !isMessage(message) ||
      !message.id.trim() ||
      message.roomId !== id ||
      message.speaker !== "user" ||
      message.text !== input.text ||
      message.parentId !== null ||
      message.attachments?.length ||
      message.goalCoordinatorId !== input.coordinatorId ||
      message.recipients.length !== recipients.length ||
      !recipients.every((recipient, index) => message.recipients[index] === recipient)
    )
      throw new Error("Invalid room goal acknowledgement");
    return message;
  },
  receipt: async (config: MatterApiConfig, id: string, input: MatterBotRoomReceiptRequest) => {
    const result = await matterApiRequest<{
      environmentId: EnvironmentId;
      roomId: string;
      messageId: string | null;
    }>(config, path(id, "/send-receipt"), {
      method: "POST",
      body: input,
      signal: AbortSignal.timeout(15_000),
    });
    if (
      !result ||
      result.environmentId !== input.environmentId ||
      result.roomId !== id ||
      (result.messageId !== null &&
        (typeof result.messageId !== "string" || !result.messageId.trim()))
    )
      throw new Error("Invalid room receipt");
    return result.messageId;
  },
  control: (config: MatterApiConfig, id: string, input: MatterBotRoomControlRequest) =>
    matterApiRequest<{ room: MatterBotRoom }>(config, path(id, "/controls"), {
      method: "POST",
      body: input,
    }).then((r) => r.room),
  replies: async (
    config: MatterApiConfig,
    id: string,
    environmentId: EnvironmentId,
    action: MatterBotRoomReplyRequest["action"],
    expectedRevision: string | undefined,
  ) => {
    const body =
      expectedRevision === undefined
        ? undefined
        : ({ environmentId, action, expectedRevision } satisfies MatterBotRoomReplyRequest);
    const result = await matterApiRequest<{ environmentId?: EnvironmentId; room: MatterBotRoom }>(
      config,
      path(id, body ? "/replies" : `/${action}`),
      { method: "POST", body, signal: AbortSignal.timeout(30_000) },
    );
    if (result.room.id !== id || (body && result.environmentId !== environmentId))
      throw new Error("Invalid room reply acknowledgement");
    return result.room;
  },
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
  source: MatterApiConfig | null = null,
) {
  const [state, setState] = useState<{
    key: string | null;
    data: A | null;
    error: unknown;
    source: MatterApiConfig | null;
    refresh: number | string;
  }>({
    source: null,
    refresh: 0,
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
      if (!visible()) return;
      const currentRequest = Symbol();
      request = currentRequest;
      read().then(
        (data) => {
          if (!live || currentRequest !== request) return;
          last = data;
          setState({ key, data, error: null, source, refresh });
          timer = setTimeout(tick, delay(data));
        },
        (error: unknown) => {
          if (!live || currentRequest !== request) return;
          setState((current) => ({
            key,
            data: current.key === key ? current.data : null,
            error,
            source: null,
            refresh,
          }));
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
  }, [key, refresh, source]);
  return {
    fresh:
      state.key === key &&
      state.source === source &&
      state.refresh === refresh &&
      state.error === null &&
      state.data !== null,
    data: state.key === key ? state.data : null,
    error: state.key === key ? state.error : null,
  };
}
