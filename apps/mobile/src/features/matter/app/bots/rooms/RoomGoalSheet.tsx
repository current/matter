import { roomDisplayTitle } from "@t3tools/client-runtime/matter/room-discussions";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import {
  MATTER_ROOM_GOAL_MAX_LENGTH,
  type MatterBotRoomDetail,
  type MatterBotRoomGoalRequest,
  type MatterBotRoomMessage,
} from "@t3tools/contracts/matterBotRooms";
import type { MatterBotWithActivity } from "@t3tools/contracts/matterNativeBots";
import { useGT } from "gt-react-native";
import { useLayoutEffect, useRef, useState } from "react";
import { StyleSheet, TextInput } from "react-native";

import * as Dialog from "../../../../../components/ui/Dialog";
import { useAppActive } from "../../../../../lib/appState";
import { useStableCallback } from "../../../../../lib/useStableCallback";
import { matterBotRoomsActions, newRoomNonce } from "../../api/matterBotRooms";
import { isMatterBotsRequestError, matterBotsActions } from "../../api/matterBots";
import { MMenuRow } from "../../settings/kit/MSettingsRows";
import { errorHaptic, successHaptic } from "../../ui/haptics";
import { MRow, MSection } from "../../ui/MList";
import { MatterColors, useMatterTint } from "../../ui/tokens";
import { MemberRow } from "./RoomFields";
import { RoomSheet } from "./RoomSearch";
import {
  canRunRoomGoal,
  roomGoalAvailable,
  roomGoalMembers,
  roomReceiptDecision,
  roomRosterKey,
} from "./roomSubmission";

type GoalAction = "run" | "check" | "retry";

export interface PendingRoomGoal {
  readonly roomId: string;
  readonly origin: string;
  readonly roster: string;
  readonly handle: string;
  readonly names: string;
  readonly input: MatterBotRoomGoalRequest;
}

function goalSummary({ handle, names, input }: PendingRoomGoal, gt: ReturnType<typeof useGT>) {
  return names
    ? gt`Each contributor (${{ names }}) replies once, then @${{ handle }} posts the final answer here. At most ${{ count: input.contributorIds.length + 1 }} replies.`
    : gt`Only @${{ handle }} will answer here. At most one reply.`;
}

export function RoomGoalSheet(props: {
  readonly visible: boolean;
  readonly environmentId: EnvironmentId;
  readonly origin: string;
  readonly detail: MatterBotRoomDetail;
  readonly members: readonly MatterBotWithActivity[];
  readonly pending: PendingRoomGoal | undefined;
  readonly onPending: (attempt: PendingRoomGoal | null) => void;
  readonly ready: boolean;
  readonly allowed: (ids: readonly string[]) => boolean;
  readonly onPosted: (message?: MatterBotRoomMessage) => void;
  readonly onReload: () => void;
  readonly onClose: () => void;
  readonly onDismiss: () => void;
}) {
  const gt = useGT();
  const tint = useMatterTint();
  const { detail, members, environmentId, origin } = props;
  const { room, replyRevision } = detail;
  const [draft, setDraft] = useState("");
  const [coordinator, setCoordinator] = useState<string>();
  const [contributors, setContributors] = useState<readonly string[]>([]);
  const [initialRevision] = useState(replyRevision);
  const [action, setAction] = useState<GoalAction | null>(null);
  const busy = action !== null;
  const pending = action === "run" ? undefined : props.pending;
  const ready = useAppActive() && props.visible && props.ready;
  const locked = useRef<symbol | null>(null);
  const reviewing = useRef(false);
  if (!ready && busy) setAction(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- invalidate native confirmations and HTTP responses on loss of session or focus
  useLayoutEffect(() => {
    if (!ready) return;
    return () => {
      reviewing.current = false;
      locked.current = null;
    };
  }, [ready]);

  const text = draft.trim();
  const eligible = roomGoalMembers(detail, members);
  const selected = eligible.find((bot) => bot.id === coordinator);
  const others = eligible.filter((bot) => bot.id !== coordinator);
  const missing = contributors.some((id) => !others.some((bot) => bot.id === id));
  const limit = room.maxRounds >= 2 ? room.maxMessages - 1 : 0;
  const roster = roomRosterKey(detail, members);
  const available = ready && roomGoalAvailable(detail);
  const tooLong = text.length > MATTER_ROOM_GOAL_MAX_LENGTH;
  const canReview =
    available && !!text && !tooLong && !!selected && !missing && contributors.length <= limit;
  const current = useStableCallback((ids: readonly string[] = []) => ready && props.allowed(ids));
  const valid = useStableCallback((attempt: PendingRoomGoal) => {
    const { input } = attempt;
    return (
      attempt.roomId === room.id &&
      attempt.origin === origin &&
      input.environmentId === environmentId &&
      attempt.roster === roster &&
      canRunRoomGoal(input, detail, members) &&
      current([input.coordinatorId, ...input.contributorIds])
    );
  });
  const changed = () => {
    props.onReload();
    void matterBotsActions.refresh();
    Dialog.alert(
      gt`Room Changed`,
      gt`Review the latest members and limits before running this goal.`,
    );
  };
  const posted = (message?: MatterBotRoomMessage) => {
    props.onPending(null);
    props.onPosted(message);
    props.onClose();
    successHaptic();
  };
  const perform = useStableCallback(async (attempt: PendingRoomGoal, mode: GoalAction) => {
    if (
      locked.current ||
      !current() ||
      (mode === "run" ? !!props.pending : props.pending !== attempt)
    )
      return;
    const { input } = attempt;
    if (
      mode === "run" &&
      (input.text !== text ||
        input.coordinatorId !== coordinator ||
        input.contributorIds !== contributors)
    ) {
      changed();
      return;
    }
    const request = Symbol();
    locked.current = request;
    const live = () => locked.current === request && current();
    setAction(mode);
    let posting = false;
    const operation = async () => {
      if (mode !== "run") {
        const receipt = await matterBotRoomsActions.receipt(room.id, {
          environmentId,
          clientNonce: input.clientNonce,
        });
        if (!live()) return;
        const decision = roomReceiptDecision(environmentId, room.id, receipt, mode);
        if (decision === "confirmed") {
          posted();
          return;
        }
        if (decision !== "retry") {
          Dialog.alert(
            gt`Delivery Unconfirmed`,
            decision === "invalid"
              ? gt`Couldn’t verify this receipt. Check the connection and try again.`
              : gt`No receipt yet. Check again or retry the original goal.`,
          );
          return;
        }
      }
      if (!valid(attempt)) {
        changed();
        return;
      }
      const fresh = await matterBotRoomsActions.retryTarget(environmentId, room.id);
      if (!live()) return;
      if (
        !valid(attempt) ||
        !canRunRoomGoal(input, fresh.detail, fresh.members) ||
        roomRosterKey(fresh.detail, fresh.members) !== attempt.roster
      ) {
        changed();
        return;
      }
      // Park before POST so a disconnect or a late response cannot turn a retry into a new goal.
      if (mode === "run") props.onPending(attempt);
      posting = true;
      const message = await matterBotRoomsActions.runGoal(room.id, input);
      if (live()) posted(message);
    };
    return operation()
      .catch((error: unknown) => {
        if (!live()) return;
        errorHaptic();
        if (
          mode === "run" &&
          posting &&
          isMatterBotsRequestError(error) &&
          error.status >= 400 &&
          error.status < 500 &&
          error.status !== 408
        ) {
          props.onPending(null);
          if (error.status === 409) changed();
          else
            Dialog.alert(
              gt`Couldn’t Run Goal`,
              gt`Check this discussion and your access before trying again.`,
            );
        } else if (!posting) {
          Dialog.alert(
            mode === "run" ? gt`Couldn’t Check This Discussion` : gt`Couldn’t Verify Delivery`,
            gt`Check the connection and try again.`,
          );
        } else {
          props.onReload();
        }
      })
      .finally(() => {
        if (live()) setAction(null);
        if (locked.current === request) locked.current = null;
      });
  });
  const review = () => {
    if (
      reviewing.current ||
      locked.current ||
      !canReview ||
      !selected ||
      !replyRevision ||
      !current()
    )
      return;
    reviewing.current = true;
    const names = others
      .filter((bot) => contributors.includes(bot.id))
      .map((bot) => `@${bot.handle}`)
      .join(", ");
    const handle = selected.handle;
    const attempt: PendingRoomGoal = {
      handle,
      names,
      roomId: room.id,
      origin,
      roster,
      input: {
        text,
        environmentId,
        expectedRevision: replyRevision,
        clientNonce: newRoomNonce(),
        coordinatorId: selected.id,
        contributorIds: contributors,
      },
    };
    Dialog.confirm({
      title: gt`Run Goal in ${{ title: roomDisplayTitle(room) }}?`,
      message: goalSummary(attempt, gt),
      cancelText: gt`Keep Editing`,
      confirmText: gt`Run Goal`,
      onCancel: () => {
        reviewing.current = false;
      },
      onConfirm: () => {
        if (!reviewing.current) return;
        reviewing.current = false;
        void perform(attempt, "run");
      },
    });
  };

  const close = () => {
    if (locked.current) return;
    if (pending || !text) props.onClose();
    else
      Dialog.confirm({
        title: gt`Discard Goal?`,
        cancelText: gt`Keep Editing`,
        confirmText: gt`Discard`,
        destructive: true,
        onConfirm: props.onClose,
      });
  };
  return (
    <RoomSheet
      form
      visible={props.visible}
      title={pending ? gt`Goal Delivery` : gt`Run a Goal`}
      onClose={close}
      onDismiss={props.onDismiss}
    >
      {pending ? (
        <>
          <MSection
            header={gt`Delivery Unconfirmed`}
            captionInk={MatterColors.secondaryInk}
            footer={gt`Check whether the goal was posted before trying again. A retry uses the original goal and members.`}
          >
            <MRow
              title={pending.input.text}
              subtitle={goalSummary(pending, gt)}
              detailColor="secondaryInk"
            />
            <MRow
              action
              title={gt`Check Delivery`}
              disabled={busy || !ready}
              accessory={action === "check" ? "spinner" : "none"}
              onPress={() => void perform(pending, "check")}
            />
            <MRow
              action
              title={gt`Retry Original`}
              accessory={action === "retry" ? "spinner" : "none"}
              disabled={
                busy ||
                !ready ||
                pending.roster !== roster ||
                !canRunRoomGoal(pending.input, detail, members)
              }
              onPress={() => void perform(pending, "retry")}
            />
          </MSection>
          <MSection>
            <MRow
              destructive
              title={gt`Dismiss`}
              accessory="none"
              disabled={busy || !ready}
              onPress={() =>
                Dialog.confirm({
                  title: gt`Dismiss Unconfirmed Goal?`,
                  message: gt`This won’t stop the goal if it was posted. You’ll lose the option to check delivery.`,
                  confirmText: gt`Dismiss`,
                  destructive: true,
                  onConfirm: () => {
                    if (!current() || locked.current) return;
                    props.onPending(null);
                    props.onClose();
                  },
                })
              }
            />
          </MSection>
        </>
      ) : (
        <>
          <MSection
            header={roomDisplayTitle(room)}
            captionInk={MatterColors.secondaryInk}
            footer={
              tooLong
                ? gt`Use up to ${{ limit: MATTER_ROOM_GOAL_MAX_LENGTH }} characters.`
                : gt`All members can read this goal. @mentions in the goal or replies won’t add responders.`
            }
          >
            <TextInput
              multiline
              accessibilityLabel={gt`Goal`}
              placeholder={gt`Goal`}
              placeholderTextColor={MatterColors.placeholder}
              selectionColor={tint}
              value={draft}
              onChangeText={setDraft}
              editable={!busy}
              style={styles.input}
            />
          </MSection>
          <MSection
            footer={
              limit
                ? gt`The coordinator waits for every reply. A missed reply, a new human message or a change to room rules or members stops the handoff.`
                : gt`This room’s limits allow only the coordinator to answer.`
            }
            captionInk={MatterColors.secondaryInk}
          >
            <MMenuRow
              key={roster}
              title={gt`Coordinator`}
              placeholder={gt`Choose`}
              selected={selected?.id}
              disabled={busy || !eligible.length}
              choices={eligible.map((bot) => ({
                value: bot.id,
                label: `@${bot.handle}`,
                description: bot.name,
              }))}
              onSelect={(id) => {
                setCoordinator(id);
                setContributors((ids) => ids.filter((value) => value !== id));
              }}
            />
          </MSection>
          {(selected && limit > 0 && others.length > 0) || contributors.length > 0 ? (
            <MSection header={gt`Contributors (Optional)`} captionInk={MatterColors.secondaryInk}>
              {others.map((bot) => {
                const checked = contributors.includes(bot.id);
                return (
                  <MemberRow
                    key={bot.id}
                    bot={bot}
                    checked={checked}
                    disabled={busy || (!checked && contributors.length >= limit)}
                    onToggle={() =>
                      setContributors((ids) => {
                        if (ids.includes(bot.id)) return ids.filter((id) => id !== bot.id);
                        return ids.length < limit ? [...ids, bot.id] : ids;
                      })
                    }
                  />
                );
              })}
              {missing ? (
                <MRow
                  action
                  title={gt`Remove Unavailable Contributors`}
                  disabled={busy}
                  accessory="none"
                  onPress={() =>
                    setContributors(
                      contributors.filter((id) => others.some((bot) => bot.id === id)),
                    )
                  }
                />
              ) : null}
            </MSection>
          ) : null}
          <MSection
            captionInk={MatterColors.secondaryInk}
            footer={
              !available
                ? gt`This discussion must be connected and idle before you can run a goal.`
                : initialRevision !== replyRevision
                  ? gt`This discussion changed. Review your choices again.`
                  : undefined
            }
          >
            <MRow
              action
              title={gt`Review Goal…`}
              disabled={busy || !canReview}
              accessory={busy ? "spinner" : "none"}
              onPress={review}
            />
          </MSection>
        </>
      )}
    </RoomSheet>
  );
}

const styles = StyleSheet.create({
  input: {
    minHeight: 102,
    maxHeight: 200,
    paddingHorizontal: 16,
    paddingVertical: 12,
    color: MatterColors.label,
    fontSize: 17,
    letterSpacing: -0.43,
  },
});
