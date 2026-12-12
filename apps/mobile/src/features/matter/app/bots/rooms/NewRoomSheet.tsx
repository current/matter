import { usePreventRemove } from "@react-navigation/native";
import type { NativeStackHeaderItem } from "@react-navigation/native-stack";
import {
  MATTER_BOT_ROOM_DEFAULT_MAX_MESSAGES,
  MATTER_BOT_ROOM_DEFAULT_MAX_ROUNDS,
  type EnvironmentId,
  matterBotRoomDefault,
} from "@t3tools/contracts";
import { useGT } from "gt-react-native";
import { useLayoutEffect, useRef, useState } from "react";

import * as Dialog from "../../../../../components/ui/Dialog";
import { useStableCallback } from "../../../../../lib/useStableCallback";
import { matterBotRoomsActions } from "../../api/matterBotRooms";
import { useBotRequest } from "../useBotRequest";
import { useMatterBots, matterBotsActions } from "../../api/matterBots";
import {
  useMatterNavigation,
  useMatterRoute,
  type MatterRootParamList,
} from "../../navigation/matterRoutes";
import { MMenuRow } from "../../settings/kit/MSettingsRows";
import { errorHaptic, successHaptic } from "../../ui/haptics";
import { MEmptyState } from "../../ui/MEmptyState";
import { MSection } from "../../ui/MList";
import { MGroupedScreen } from "../../ui/MScreen";
import { useMatterTintFill } from "../../ui/tokens";
import { describeBotError } from "../botErrors";
import { RoomFields, roomDraftReady, type RoomDraft } from "./RoomFields";

/**
 * A new room, as Messages starts a group: who's in it first, then an optional name and the limits
 * that keep bots from talking forever. Create opens the room.
 */
export function NewRoomSheet() {
  const gt = useGT();
  const navigation = useMatterNavigation();
  const { params } = useMatterRoute<MatterRootParamList, "NewBotRoom">();
  const roster = useMatterBots();
  const enabledOn = (environmentId: EnvironmentId) =>
    roster.bots.filter((entry) => entry.environmentId === environmentId && entry.bot.enabled);
  // Only machines with two bots can hold a room.
  const machines = roster.machines.filter(
    (machine) => enabledOn(machine.environmentId).length >= 2,
  );
  const [picked, setPicked] = useState<EnvironmentId | null>(
    (params?.environmentId as EnvironmentId | undefined) ?? null,
  );
  const machine =
    machines.find((entry) => entry.environmentId === picked)?.environmentId ??
    machines[0]?.environmentId ??
    null;
  const host = useBotRequest(
    () => matterBotsActions.hostStatus(machine!),
    machine !== null,
    machine ?? "",
  );
  const bots = machine === null ? [] : enabledOn(machine).map((entry) => entry.bot);
  const [draft, setDraft] = useState<RoomDraft>({
    title: "",
    memberIds: [],
    maxMessages: MATTER_BOT_ROOM_DEFAULT_MAX_MESSAGES,
    maxRounds: MATTER_BOT_ROOM_DEFAULT_MAX_ROUNDS,
  });
  const [saving, setSaving] = useState(false);
  const saved = useRef(false);
  const canCreate = machine !== null && !saving && roomDraftReady(draft, false);
  const dirty = draft.memberIds.length > 0 || draft.title.trim().length > 0;

  const create = useStableCallback(() => {
    if (!canCreate || machine === null) return;
    setSaving(true);
    const title = draft.title.trim();
    matterBotRoomsActions
      .create(machine, {
        memberIds: [...draft.memberIds],
        ...(host.value?.roomRouting
          ? { defaultResponder: matterBotRoomDefault(draft.defaultResponder, draft.memberIds) }
          : {}),
        maxMessages: draft.maxMessages,
        maxRounds: draft.maxRounds,
        ...(title ? { title } : {}),
      })
      .then(
        (room) => {
          saved.current = true;
          successHaptic();
          navigation.goBack();
          navigation.navigate("BotRoom", { environmentId: machine, roomId: room.id });
        },
        (error: unknown) => {
          setSaving(false);
          errorHaptic();
          Dialog.alert(gt`Couldn’t Create the Room`, describeBotError(error, gt));
        },
      );
  });

  const tintFill = useMatterTintFill();
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Cancel and Create are native bar items
  useLayoutEffect(() => {
    navigation.setOptions({
      unstable_headerLeftItems: (): NativeStackHeaderItem[] => [
        { type: "button", label: gt`Cancel`, onPress: () => navigation.goBack() },
      ],
      unstable_headerRightItems: (): NativeStackHeaderItem[] => [
        {
          type: "button",
          label: gt({ context: "header button, create a new room" })`Create`,
          variant: canCreate ? "done" : "plain",
          tintColor: canCreate ? tintFill : undefined,
          disabled: !canCreate,
          onPress: () => create(),
        },
      ],
    });
  }, [navigation, gt, canCreate, create, tintFill]);

  usePreventRemove(dirty, ({ data }) => {
    if (saved.current) {
      navigation.dispatch(data.action);
      return;
    }
    if (saving) return;
    Dialog.confirm({
      title: gt`Discard This Room?`,
      message: gt`The members you picked will be lost.`,
      cancelText: gt`Keep Editing`,
      confirmText: gt({ context: "throw away an unsaved room" })`Discard`,
      destructive: true,
      onConfirm: () => navigation.dispatch(data.action),
    });
  });

  if (machine === null) {
    return (
      <MGroupedScreen>
        <MEmptyState
          symbol="person.3"
          title={gt`Not Enough Bots`}
          description={gt`A room needs two bots on the same machine. Add another bot first.`}
        />
      </MGroupedScreen>
    );
  }
  return (
    <MGroupedScreen keyboard>
      {machines.length > 1 ? (
        <MSection footer={gt`A room’s bots all live on one machine.`}>
          <MMenuRow
            title={gt`Machine`}
            choices={machines.map((entry) => ({ value: entry.environmentId, label: entry.label }))}
            selected={machine}
            disabled={saving}
            onSelect={(next) => {
              setPicked(next);
              setDraft((current) => ({ ...current, memberIds: [], defaultResponder: "everyone" }));
            }}
          />
        </MSection>
      ) : null}
      <RoomFields
        draft={draft}
        routing={host.value?.roomRouting === true}
        bots={bots}
        disabled={saving}
        onChange={(next) => setDraft((current) => ({ ...current, ...next }))}
      />
    </MGroupedScreen>
  );
}
