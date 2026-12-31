import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { MatterBotRoomDetail, MatterBotRoomMessage } from "@t3tools/contracts/matterBotRooms";
import type { MatterBotWithActivity } from "@t3tools/contracts/matterNativeBots";
import * as Schema from "effect/Schema";
import { useGT } from "gt-react";
import { useEffect, useEffectEvent, useRef, useSyncExternalStore } from "react";

import { MatterApiError, type MatterApiConfig } from "../../../addons/matterApi";
import type { ComposerThreadDraftState } from "../../../composerDraftStore";
import { toastManager } from "../../ui/toast";
import { matterBotRoomsApi, roomSessionCurrent } from "./matterBotRoomsApi";
import {
  canRetryRoomSend,
  matchesRoomDraft,
  matterBotRoomDraftRef,
  roomSendAttempt,
  roomSends,
  type RoomSendAttempt,
} from "./matterBotRoomView";
import {
  isMatterBotConflict,
  isMatterBotRepliesWaiting,
  matterBotErrorMessage,
  matterBotsApi,
} from "./matterBotsApi";
import { clearSentRoomDraft, currentRoomDraft, uploadedRoomFiles } from "./matterRoomUploads";

const isMatterApiError = Schema.is(MatterApiError);

export function useRoomSendRecovery({
  config,
  environmentId,
  sessionId,
  detail,
  allBots,
  online,
  onStale,
  onSent,
}: {
  config: MatterApiConfig;
  environmentId: EnvironmentId;
  sessionId: string;
  detail: MatterBotRoomDetail;
  allBots: MatterBotWithActivity[];
  online: boolean;
  onStale: () => void;
  onSent: (message: MatterBotRoomMessage) => void;
}) {
  const gt = useGT();
  const { room } = detail;
  const key = JSON.stringify([environmentId, sessionId, room.id]);
  const ref = matterBotRoomDraftRef(environmentId, room.id);
  const sending = useSyncExternalStore(roomSends.subscribe, () => roomSends.has(key));
  const pending = useSyncExternalStore(roomSends.subscribe, roomSends.pending).filter(
    (item) => item.key === key,
  );
  const current = () => roomSessionCurrent(environmentId, sessionId, config);
  const notSentRef = useRef<ReturnType<typeof toastManager.add> | null>(null);

  const settle = (attempt: RoomSendAttempt, message?: MatterBotRoomMessage) => {
    const recovering = roomSends.pending().includes(attempt);
    clearSentRoomDraft(ref, attempt, recovering);
    if (notSentRef.current !== null) toastManager.close(notSentRef.current);
    notSentRef.current = null;
    if (recovering) {
      roomSends.forget(attempt);
      toastManager.add({ type: "success", title: gt`Message delivered` });
    }
    if (message) onSent(message);
    else onStale();
  };

  const submit = async (attempt: RoomSendAttempt, retryRevision?: string) => {
    const sent = await matterBotRoomsApi
      .send(
        config,
        room.id,
        retryRevision ? { ...attempt.request, retryRevision } : attempt.request,
      )
      .catch((error: unknown) => {
        const rejected =
          isMatterApiError(error) &&
          error.status >= 400 &&
          error.status < 500 &&
          error.status !== 408;
        if (!rejected || roomSends.pending().includes(attempt)) {
          if (!roomSends.pending().includes(attempt)) roomSends.remember(attempt);
          else if (current())
            toastManager.add({
              type: "error",
              title: gt`Could not confirm delivery`,
              description: matterBotErrorMessage(error),
            });
          if (isMatterBotConflict(error)) onStale();
          return null;
        }
        if (!current()) return null;
        const waiting = isMatterBotRepliesWaiting(error);
        const stale = waiting || isMatterBotConflict(error);
        if (stale) onStale();
        if (notSentRef.current !== null) toastManager.close(notSentRef.current);
        notSentRef.current = toastManager.add({
          type: "error",
          title: waiting
            ? gt`Not sent: replies are waiting`
            : stale
              ? gt`Not sent: this room's bots changed`
              : gt`Could not send the message`,
          description: waiting
            ? gt`The room paused with replies waiting. Your message replaces them: send it again, or Continue first.`
            : stale
              ? gt`Check who your message reaches now, then send it again.`
              : matterBotErrorMessage(error),
        });
        return null;
      });
    if (sent) {
      if (current()) settle(attempt, sent);
      else if (!roomSends.pending().includes(attempt)) roomSends.remember(attempt);
    }
  };

  const send = async (
    draft: ComposerThreadDraftState,
    recipients: readonly string[],
    heldIds: readonly string[],
  ) => {
    const files = [...draft.images, ...draft.files];
    const replyTo = draft.replyTo?.citation.messageId;
    const text = draft.prompt.trim();
    if (
      !current() ||
      detail.checksRecipients !== true ||
      !text ||
      !recipients.length ||
      roomSends.has(key) ||
      currentRoomDraft(ref) !== draft ||
      roomSends
        .pending()
        .some((item) => item.key === key && matchesRoomDraft(item, text, replyTo, files))
    )
      return;
    if (roomSends.full(key)) {
      toastManager.add({
        type: "error",
        title: gt`Check or dismiss unconfirmed messages before sending more.`,
      });
      return;
    }
    roomSends.set(key, true);
    const uploaded = files.length ? await uploadedRoomFiles(ref, files).catch(() => null) : [];
    if (!uploaded) {
      toastManager.add({
        type: "error",
        title: gt`Upload failed`,
        description: gt`Retry the upload or remove the attachment before sending.`,
      });
    } else if (current()) {
      // The upload queue stamps file IDs into a new draft object before the POST.
      const latest = currentRoomDraft(ref);
      const original =
        latest &&
        latest.prompt === draft.prompt &&
        latest.replyTo === draft.replyTo &&
        latest.images === draft.images &&
        latest.files.length === draft.files.length &&
        latest.files.every((file, i) => draft.files[i]?.id === file.id)
          ? latest
          : draft;
      await submit(
        roomSendAttempt(
          key,
          detail,
          allBots,
          {
            text,
            recipientIds: recipients,
            heldIds,
            ...(replyTo ? { replyTo } : {}),
            ...(replyTo || files.length ? { attachments: uploaded } : {}),
          },
          files,
          original,
        ),
      );
    }
    roomSends.set(key, false);
  };

  const recover = async (attempt: RoomSendAttempt, action: "check" | "retry" | "reconnect") => {
    if (
      attempt.key !== key ||
      roomSends.has(key) ||
      !current() ||
      !roomSends.pending().includes(attempt)
    )
      return;
    roomSends.set(key, true);
    const check = async () => {
      if (attempt.guarded && !detail.replyRevision) return;
      if (detail.replyRevision !== undefined) {
        const messageId = await matterBotRoomsApi
          .receipt(config, room.id, {
            environmentId,
            clientNonce: attempt.request.clientNonce,
          })
          .catch((error: unknown) => {
            // A transport failure still permits an explicit same-nonce retry after a fresh read.
            if (
              action === "retry" &&
              (error instanceof TypeError ||
                (error instanceof DOMException && error.name === "TimeoutError") ||
                (isMatterApiError(error) && error.status >= 500))
            )
              return null;
            throw error;
          });
        if (!current()) return;
        if (messageId) return settle(attempt);
        if (action === "check")
          toastManager.add({
            type: "info",
            title: gt`No receipt yet. You can retry the original message.`,
          });
      }
      if (action !== "retry") return;
      const [latest, bots] = await Promise.all([
        matterBotRoomsApi.detail(config, room.id, room.lastSeq),
        matterBotsApi.list(config, AbortSignal.timeout(15_000)),
      ]);
      if (!current()) return;
      if (!canRetryRoomSend(attempt, latest, bots)) {
        onStale();
        toastManager.add({
          type: "error",
          title: gt`The room changed. Review the message and recipients before sending again.`,
        });
        return;
      }
      await submit(attempt, latest.replyRevision);
    };
    await check().catch((error: unknown) => {
      if (isMatterBotConflict(error)) onStale();
      if (current() && action !== "reconnect")
        toastManager.add({
          type: "error",
          title: gt`Could not confirm delivery`,
          description: matterBotErrorMessage(error),
        });
    });
    roomSends.set(key, false);
  };

  const checkReceipts = useEffectEvent(async () => {
    if (detail.replyRevision === undefined) return;
    for (const item of pending) await recover(item, "reconnect");
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- reconcile once when this discussion reconnects, never on its polling interval
  useEffect(() => {
    if (online) void checkReceipts();
  }, [online]);

  return { key, sending, pending, send, recover, current };
}
