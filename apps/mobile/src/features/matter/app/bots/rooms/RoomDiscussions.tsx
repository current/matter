import { openDiscussions, roomRoot } from "@t3tools/client-runtime/matter/room-discussions";
import { AuthOrchestrationOperateScope, AuthOrchestrationReadScope } from "@t3tools/contracts/auth";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type {
  MatterBotDiscussionCreateRequest,
  MatterBotRoom,
} from "@t3tools/contracts/matterBotRooms";
import { useGT } from "gt-react-native";
import { useLayoutEffect, useRef, useState } from "react";

import * as Dialog from "../../../../../components/ui/Dialog";
import { useStableCallback } from "../../../../../lib/useStableCallback";
import { appAtomRegistry } from "../../../../../state/atom-registry";
import { environmentSession, readEnvironmentScope } from "../../../../../state/session";
import { matterBotRoomsActions, newRoomNonce, usePolled } from "../../api/matterBotRooms";
import { isMatterBotsRequestError } from "../../api/matterBots";
import { MSkeletonSection } from "../../ui/MSkeleton";
import { MRow, MSection } from "../../ui/MList";
import { MatterColors } from "../../ui/tokens";
import { describeBotError } from "../botErrors";
import { useRoomTime } from "./RoomRow";
import { RoomSheet } from "./RoomSearch";

export function RoomDiscussions(props: {
  readonly environmentId: EnvironmentId;
  readonly sessionId: string;
  readonly room: MatterBotRoom;
  readonly writable: boolean;
  readonly visible: boolean;
  readonly onClose: (roomId?: string) => void;
  readonly onDismiss: () => void;
}) {
  const gt = useGT();
  const time = useRoomTime();
  const { environmentId, room, sessionId } = props;
  const rootId = roomRoot(room);
  const pending = useRef<MatterBotDiscussionCreateRequest | null>(null);
  const [draft, setDraft] = useState("");
  const [saving, setSaving] = useState(false);
  const mounted = useRef(false);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- ignore a late creation response after dismissal or a session change
  useLayoutEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const list = usePolled(
    props.visible ? JSON.stringify([environmentId, rootId, sessionId]) : null,
    () => matterBotRoomsActions.list(environmentId),
    () => 12000,
  );
  const rooms = openDiscussions(list.value ?? [], rootId);
  const source = rooms.find((row) => row.id === room.id);
  const permitted = useStableCallback(
    () =>
      mounted.current &&
      props.visible &&
      appAtomRegistry.get(environmentSession.sessionStateValueAtom(environmentId))?.sessionId ===
        sessionId &&
      readEnvironmentScope(environmentId, AuthOrchestrationReadScope),
  );
  const create = async (value: string) => {
    const title = value.trim();
    const expectedRevision = source?.controls?.revision;
    if (
      saving ||
      !props.writable ||
      !permitted() ||
      expectedRevision === undefined ||
      !readEnvironmentScope(environmentId, AuthOrchestrationOperateScope)
    )
      return;
    if (!title || title.length > 128) {
      Dialog.alert(gt`Discussion Name`, gt`Enter a name of up to 128 characters.`);
      return;
    }
    const request =
      pending.current?.title === title
        ? pending.current
        : { title, environmentId, clientNonce: newRoomNonce(), expectedRevision };
    pending.current = request;
    setSaving(true);
    setDraft(title);
    try {
      const created = await matterBotRoomsActions.createDiscussion(rootId, request);
      setSaving(false);
      if (!permitted()) return;
      if (!created) {
        list.reload();
        Dialog.alert(
          gt`Couldn’t Open Discussion`,
          gt`Could not verify the new discussion. Check the list before trying again.`,
        );
        return;
      }
      pending.current = null;
      setDraft("");
      props.onClose(created.id);
    } catch (error) {
      setSaving(false);
      if (!permitted()) return;
      const conflict = isMatterBotsRequestError(error) && error.status === 409;
      if (conflict) {
        pending.current = null;
        list.reload();
      }
      Dialog.alert(
        gt`Couldn’t Create Discussion`,
        conflict
          ? gt`The room changed. Check the discussions and members before trying again.`
          : describeBotError(error, gt),
      );
    }
  };
  return (
    <RoomSheet
      visible={props.visible}
      title={gt`Discussions`}
      onClose={() => props.onClose()}
      onDismiss={props.onDismiss}
    >
      {list.error || (list.value && !source) ? (
        <MSection footer={gt`Could not load discussions.`}>
          <MRow title={gt`Try Again`} action accessory="none" onPress={list.reload} />
        </MSection>
      ) : !source ? (
        <MSkeletonSection rows={4} face={null} />
      ) : (
        <>
          {props.writable && source.controls && (
            <MSection>
              <MRow
                title={gt`New Discussion`}
                action
                accessory={saving ? "spinner" : "none"}
                disabled={saving}
                onPress={() =>
                  Dialog.prompt({
                    title: gt`New Discussion`,
                    message: gt`Starts with an empty transcript. Members and rules stay the same. Bots use their existing chats.`,
                    initialValue: draft,
                    confirmText: gt`Create`,
                    onConfirm: (name) => void create(name),
                  })
                }
              />
            </MSection>
          )}
          <MSection header={source.discussion?.roomTitle} captionInk={MatterColors.secondaryInk}>
            {rooms.map((entry) => {
              const count = entry.read?.unreadCount ?? 0;
              return (
                <MRow
                  key={entry.id}
                  title={entry.id === rootId ? gt`Main` : entry.title}
                  subtitle={entry.lastMessagePreview?.replace(/\*\*|`/g, "") ?? null}
                  subtitleLines={1}
                  detailColor="secondaryInk"
                  value={count ? gt`${{ count }} new` : time(entry.lastMessageAt)}
                  accessory={
                    entry.id === room.id ? "check" : entry.inFlight > 0 ? "spinner" : "none"
                  }
                  disabled={saving}
                  onPress={() => {
                    if (permitted()) props.onClose(entry.id);
                  }}
                />
              );
            })}
          </MSection>
        </>
      )}
    </RoomSheet>
  );
}
