import {
  roomRoot,
  roomPolicyScope,
  roomNeedsDiscussionArchive,
} from "@t3tools/client-runtime/matter/room-discussions";
import { usePreventRemove } from "@react-navigation/native";
import type { NativeStackHeaderItem } from "@react-navigation/native-stack";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { type MatterBotRoom, matterBotRoomDefault } from "@t3tools/contracts/matterBotRooms";
import { useGT } from "gt-react-native";
import { useLayoutEffect, useRef, useState } from "react";

import * as Dialog from "../../../../../components/ui/Dialog";
import { useStableCallback } from "../../../../../lib/useStableCallback";
import { matterBotRoomsActions } from "../../api/matterBotRooms";
import { isMatterBotsRequestError, useMatterBots } from "../../api/matterBots";
import {
  useMatterNavigation,
  useMatterRoute,
  type MatterRootParamList,
} from "../../navigation/matterRoutes";
import { confirmBarItems } from "../../ui/confirmBarItem";
import { errorHaptic, successHaptic } from "../../ui/haptics";
import { MButton } from "../../ui/MButton";
import { MEmptyState } from "../../ui/MEmptyState";
import { MSkeletonSection } from "../../ui/MSkeleton";
import { MRow, MSection } from "../../ui/MList";
import { MGroupedScreen } from "../../ui/MScreen";
import { useMatterTintFill } from "../../ui/tokens";
import { describeBotError } from "../botErrors";
import { useBotRequest } from "../useBotRequest";
import { RoomFields, roomDraftReady, type RoomDraft } from "./RoomFields";

/** Rename a room, change who's in it and its limits, or archive it. */
export function RoomSettingsSheet() {
  const gt = useGT();
  const { params } = useMatterRoute<MatterRootParamList, "BotRoomSettings">();
  const environmentId = params.environmentId as EnvironmentId;
  const room = useBotRequest(
    () => matterBotRoomsActions.detail(environmentId, params.roomId).then((detail) => detail.room),
    true,
    `${params.environmentId}:${params.roomId}`,
  );
  const navigation = useMatterNavigation();
  const waiting = room.value === null;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the native bar still needs a way out before the form can load
  useLayoutEffect(() => {
    if (!waiting) return;
    navigation.setOptions({
      unstable_headerLeftItems: (): NativeStackHeaderItem[] => [
        { type: "button", label: gt`Cancel`, onPress: () => navigation.goBack() },
      ],
      unstable_headerRightItems: () => [],
    });
  }, [navigation, gt, waiting]);
  if (room.value === null) {
    return (
      <MGroupedScreen>
        {room.error !== null ? (
          <MEmptyState
            symbol="exclamationmark.triangle"
            title={gt`Couldn’t Load the Room`}
            description={describeBotError(room.error, gt)}
          >
            <MButton title={gt`Try Again`} size="small" variant="tinted" onPress={room.reload} />
          </MEmptyState>
        ) : (
          <MSkeletonSection rows={4} face={{ size: 32, radius: 16 }} />
        )}
      </MGroupedScreen>
    );
  }
  return (
    <RoomSettingsForm
      key={room.value.controls?.revision}
      environmentId={environmentId}
      room={room.value}
      onReload={room.reload}
    />
  );
}

function RoomSettingsForm(props: {
  readonly environmentId: EnvironmentId;
  readonly room: MatterBotRoom;
  readonly onReload: () => void;
}) {
  const gt = useGT();
  const navigation = useMatterNavigation();
  const { environmentId, room } = props;
  const child = roomRoot(room) !== room.id;
  const roster = useMatterBots();
  // Members that were since paused stay listed, so they can be taken out.
  const bots = roster.bots
    .filter(
      (entry) =>
        entry.environmentId === environmentId &&
        (entry.bot.enabled || room.memberIds.includes(entry.bot.id)),
    )
    .map((entry) => entry.bot);
  const initial: RoomDraft = {
    title: room.title,
    defaultResponder: room.defaultResponder ?? "everyone",
    memberIds: room.memberIds,
    maxMessages: room.maxMessages,
    maxRounds: room.maxRounds,
  };
  const [draft, setDraft] = useState<RoomDraft>(initial);
  const [saving, setSaving] = useState(false);
  const [archiving, setArchiving] = useState(false);
  const done = useRef(false);
  const dirty =
    draft.title !== initial.title ||
    draft.defaultResponder !== initial.defaultResponder ||
    draft.maxMessages !== initial.maxMessages ||
    draft.maxRounds !== initial.maxRounds ||
    [...draft.memberIds].sort().join() !== [...initial.memberIds].sort().join();
  const canSave = dirty && !saving && roomDraftReady(draft, true);

  const save = useStableCallback(() => {
    if (!canSave) return;
    setSaving(true);
    matterBotRoomsActions
      .update(environmentId, room.id, {
        ...roomPolicyScope(room),
        title: draft.title.trim(),
        memberIds: [...draft.memberIds],
        ...(room.defaultResponder !== undefined
          ? {
              defaultResponder: matterBotRoomDefault(draft.defaultResponder, draft.memberIds),
              ...(room.controls ? { expectedRevision: room.controls.revision } : {}),
            }
          : {}),
        maxMessages: draft.maxMessages,
        maxRounds: draft.maxRounds,
      })
      .then(
        () => {
          done.current = true;
          successHaptic();
          navigation.goBack();
        },
        (error: unknown) => {
          setSaving(false);
          errorHaptic();
          if (isMatterBotsRequestError(error) && error.status === 409) {
            Dialog.confirm({
              title: gt`Couldn’t Save the Room`,
              message: gt`Room settings changed. Reload to discard your edits and see the latest settings.`,
              cancelText: gt`Keep Editing`,
              confirmText: gt`Reload`,
              destructive: true,
              onConfirm: props.onReload,
            });
            return;
          }
          Dialog.alert(gt`Couldn’t Save the Room`, describeBotError(error, gt));
        },
      );
  });

  const archive = () =>
    roomNeedsDiscussionArchive(room)
      ? Dialog.alert(gt`Archive Room`, gt`Archive the other discussions first.`)
      : Dialog.confirm({
          title: child ? gt`Archive This Discussion?` : gt`Archive This Room?`,
          message: gt`Its bots stop talking here. Their own chats keep everything they did.`,
          cancelText: gt`Cancel`,
          confirmText: child ? gt`Archive Discussion` : gt`Archive Room`,
          destructive: true,
          onConfirm: () => {
            setSaving(true);
            setArchiving(true);
            matterBotRoomsActions.archive(environmentId, room.id).then(
              () => {
                done.current = true;
                successHaptic();
                // Off the sheet and the room it belonged to.
                const state = navigation.getState();
                const below = state?.routes[state.index - 1];
                navigation.goBack();
                if (below?.name === "BotRoom") navigation.goBack();
              },
              (error: unknown) => {
                setSaving(false);
                setArchiving(false);
                errorHaptic();
                Dialog.alert(gt`Couldn’t Archive the Room`, describeBotError(error, gt));
              },
            );
          },
        });

  const tintFill = useMatterTintFill();
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Cancel and Save are native bar items
  useLayoutEffect(() => {
    navigation.setOptions({
      unstable_headerLeftItems: (): NativeStackHeaderItem[] => [
        { type: "button", label: gt`Cancel`, onPress: () => navigation.goBack() },
      ],
      unstable_headerRightItems: (): NativeStackHeaderItem[] => [
        ...confirmBarItems({
          title: gt`Save`,
          enabled: canSave,
          busy: saving && !archiving,
          fill: tintFill,
          onPress: () => save(),
        }),
      ],
    });
  }, [navigation, gt, canSave, saving, archiving, save, tintFill]);

  usePreventRemove(dirty, ({ data }) => {
    if (done.current) {
      navigation.dispatch(data.action);
      return;
    }
    if (saving) return;
    Dialog.confirm({
      title: gt`Discard Changes?`,
      message: gt`Your unsaved changes will be lost.`,
      cancelText: gt`Keep Editing`,
      confirmText: gt`Discard Changes`,
      destructive: true,
      onConfirm: () => navigation.dispatch(data.action),
    });
  });

  return (
    <MGroupedScreen keyboard>
      <RoomFields
        shared={room.discussion?.linked === true}
        discussion={child}
        draft={draft}
        routing={room.defaultResponder !== undefined}
        bots={bots}
        disabled={saving}
        onChange={(next) => setDraft((current) => ({ ...current, ...next }))}
      />
      <MSection>
        <MRow
          title={child ? gt`Archive Discussion` : gt`Archive Room`}
          destructive
          disabled={saving}
          onPress={archive}
          accessory="none"
        />
      </MSection>
    </MGroupedScreen>
  );
}
