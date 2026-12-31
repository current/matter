/* oxlint-disable shadcn/no-unknown-classes -- mbr-to comes from the room transcript in matter/bots.css. */
import { roomDisplayTitle } from "@t3tools/client-runtime/matter/room-discussions";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import {
  MATTER_ROOM_GOAL_MAX_LENGTH,
  type MatterBotRoomDetail,
  type MatterBotRoomGoal,
  type MatterBotRoomGoalRequest,
  type MatterBotRoomMessage,
} from "@t3tools/contracts/matterBotRooms";
import type { MatterBotWithActivity } from "@t3tools/contracts/matterNativeBots";
import * as Schema from "effect/Schema";
import { useGT } from "gt-react";
import { useRef, useState } from "react";

import { MatterApiError, type MatterApiConfig } from "../../../addons/matterApi";
import { useStableCallback } from "../../../hooks/useStableCallback";
import { randomUUID } from "../../../lib/utils";
import { Button } from "../../ui/button";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../../ui/dialog";
import { Label } from "../../ui/label";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../../ui/select";
import { Textarea } from "../../ui/textarea";
import { toastManager } from "../../ui/toast";
import { RoomMemberChoices } from "./MatterBotRoomSettings";
import { matterBotRoomsApi, roomSessionCurrent } from "./matterBotRoomsApi";
import { canRunRoomGoal, roomSends } from "./matterBotRoomView";
import { matterBotsApi } from "./matterBotsApi";

export function RoomGoalStatus({
  coordinator,
  goal,
}: {
  coordinator: string;
  goal: MatterBotRoomGoal | undefined;
}) {
  const gt = useGT();
  const stage =
    goal?.state === "gathering"
      ? gt`Gathering replies · ${{ answered: goal.answeredCount }} of ${{ total: goal.contributorIds.length }}`
      : goal?.state === "coordinating"
        ? gt`Preparing final answer`
        : goal?.state === "answered"
          ? gt`Answer posted`
          : goal?.state === "incomplete"
            ? gt`No final answer`
            : goal?.state === "stopped"
              ? gt`Stopped`
              : null;
  return (
    <span className="mbr-to wrap-anywhere text-end">
      {gt`Goal · ${{ coordinator }} (coordinator)`}
      {stage ? ` · ${stage}` : null}
    </span>
  );
}

const isApiError = Schema.is(MatterApiError);

export function MatterRoomGoal({
  config,
  environmentId,
  sessionId,
  sendKey,
  detail,
  members,
  current,
  ready,
  pending,
  busy,
  onClose,
  onRefresh,
  onSent,
}: {
  config: MatterApiConfig;
  environmentId: EnvironmentId;
  sessionId: string;
  sendKey: string;
  detail: MatterBotRoomDetail;
  members: readonly MatterBotWithActivity[];
  current: boolean;
  ready: boolean;
  pending: MatterBotRoomGoalRequest | undefined;
  busy: boolean;
  onClose: () => void;
  onRefresh: () => void;
  onSent: (message: MatterBotRoomMessage) => void;
}) {
  const gt = useGT();
  const { room, replyRevision } = detail;
  const panel = useRef<HTMLDivElement>(null);
  const [text, setText] = useState(pending?.text ?? "");
  const [coordinatorId, setCoordinatorId] = useState(pending?.coordinatorId ?? "");
  const [contributorIds, setContributorIds] = useState<readonly string[]>(
    pending?.contributorIds ?? [],
  );
  const [revision, setRevision] = useState(pending?.expectedRevision ?? replyRevision);
  const [error, setError] = useState("");
  const [checked, setChecked] = useState(false);
  // The regular send lock also blocks Stop. A goal may already be running while its POST is in flight.
  const lock = `goal:${sendKey}`;
  const coordinator = members.find((bot) => bot.id === coordinatorId);
  const choices = members.filter((bot) => bot.id !== coordinatorId);
  const limit = room.maxRounds >= 2 ? room.maxMessages - 1 : 0;
  const changed =
    revision !== replyRevision ||
    (!!coordinatorId && !coordinator) ||
    contributorIds.some((id) => !choices.some((bot) => bot.id === id));
  const valid =
    ready &&
    !changed &&
    !!text.trim() &&
    !!coordinator &&
    contributorIds.length <= limit &&
    text.trim().length <= MATTER_ROOM_GOAL_MAX_LENGTH;
  const latest = useStableCallback(() => ({ config, current, ready, detail, members }));
  const here = () => {
    const view = latest();
    return (
      panel.current?.isConnected &&
      view.current &&
      view.config === config &&
      view.detail.room.id === room.id &&
      roomSessionCurrent(environmentId, sessionId, config)
    );
  };

  const review = () => {
    if (!here() || !ready) return;
    setRevision(replyRevision);
    if (!coordinator) setCoordinatorId("");
    setContributorIds(contributorIds.filter((id) => choices.some((bot) => bot.id === id)));
    setError("");
  };

  const check = async (request: MatterBotRoomGoalRequest) => {
    const messageId = await matterBotRoomsApi.receipt(config, room.id, {
      environmentId,
      clientNonce: request.clientNonce,
    });
    if (!here()) return;
    if (!messageId) {
      setChecked(true);
      return;
    }
    roomSends.setGoal(sendKey, undefined);
    onRefresh();
    onClose();
    toastManager.add({ type: "info", title: gt`Delivery confirmed` });
  };

  const submit = async (request: MatterBotRoomGoalRequest) => {
    const [fresh, bots] = await Promise.all([
      matterBotRoomsApi.detail(config, room.id, room.lastSeq),
      matterBotsApi.list(config, AbortSignal.timeout(15_000)),
    ]);
    if (!here()) return;
    const view = latest();
    if (
      !view.ready ||
      roomSends.has(sendKey) ||
      !canRunRoomGoal(request, view.detail, view.members) ||
      !canRunRoomGoal(request, fresh, bots) ||
      [request.coordinatorId, ...request.contributorIds].some((id) => {
        const shown = members.find((bot) => bot.id === id);
        const freshBot = bots.find((bot) => bot.id === id);
        return shown?.handle !== freshBot?.handle || shown?.name !== freshBot?.name;
      })
    ) {
      if (!pending) setRevision(undefined);
      onRefresh();
      return;
    }
    const message = await matterBotRoomsApi
      .goal(config, room.id, request)
      .catch((cause: unknown) => {
        if (
          !pending &&
          isApiError(cause) &&
          cause.status >= 400 &&
          cause.status < 500 &&
          cause.status !== 408
        ) {
          if (here()) {
            if (cause.status === 409) setRevision(undefined);
            else setError(gt`Could not post the goal. Check the discussion and try again.`);
            onRefresh();
          }
        } else {
          roomSends.setGoal(sendKey, request);
          if (here()) setChecked(false);
        }
        return null;
      });
    if (!message) return;
    if (!here()) {
      roomSends.setGoal(sendKey, request);
      return;
    }
    roomSends.setGoal(sendKey, undefined);
    onSent(message);
    onClose();
  };

  const act = async (action: "check" | "post") => {
    if (!here() || roomSends.has(lock) || roomSends.goal(sendKey) !== pending) return;
    if (action === "post" && (!valid || !revision || (pending && !checked))) return;
    if (action === "check" && !pending) return;
    roomSends.set(lock, true);
    setError("");
    const operation =
      action === "check" && pending
        ? check(pending)
        : submit(
            pending ?? {
              environmentId,
              expectedRevision: revision!,
              clientNonce: randomUUID(),
              text: text.trim(),
              coordinatorId,
              contributorIds,
            },
          );
    await operation.catch(() => {
      if (here())
        setError(
          pending
            ? gt`Could not check delivery. Try again.`
            : gt`Could not check the discussion. Try again.`,
        );
    });
    roomSends.set(lock, false);
  };

  const items = members.map((bot) => ({ value: bot.id, label: `${bot.name} @${bot.handle}` }));
  const count = contributorIds.length + 1;
  const summary = !coordinator
    ? gt`Choose who will post the final answer.`
    : count === 1
      ? limit === 0 && choices.length > 0
        ? gt`${{ name: coordinator.name }} will give the only reply. To add contributors, allow at least 2 rounds per send in Room settings.`
        : choices.length === 0 && room.memberIds.length > 1
          ? gt`${{ name: coordinator.name }} will give the only reply. The other members are paused, held or retired.`
          : gt`${{ name: coordinator.name }} will give the only reply.`
      : gt`Up to ${{ count }} replies. Each contributor replies once, then ${{ name: coordinator.name }} posts the final answer.`;
  const status = pending
    ? !checked
      ? gt`Check whether the goal was posted before trying again.`
      : valid
        ? gt`No receipt yet. Retrying keeps the same goal and members.`
        : gt`No receipt yet. The discussion changed or is busy.`
    : !ready
      ? gt`Wait for the discussion to be available and idle.`
      : changed
        ? gt`The discussion changed. Review who will reply.`
        : contributorIds.length > limit
          ? gt`Remove contributors to fit this room’s reply limits.`
          : summary;
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogPopup className="max-w-md" data-matter-room-goal="">
        <DialogHeader>
          <DialogTitle>{pending ? gt`Check goal` : gt`Run a goal`}</DialogTitle>
          <DialogDescription>
            {gt`Everyone in ${{ title: roomDisplayTitle(room) }} can read the goal and replies. @mentions won’t add bots.`}
          </DialogDescription>
        </DialogHeader>
        <DialogPanel>
          <div ref={panel} data-mns-form="" className="flex flex-col gap-3">
            <div className="grid gap-1.5" data-mns-form-stacked="">
              <Label htmlFor="matter-goal-text">{gt`Goal`}</Label>
              <Textarea
                id="matter-goal-text"
                value={text}
                readOnly={busy || !!pending}
                autoFocus={!pending}
                rows={3}
                maxLength={MATTER_ROOM_GOAL_MAX_LENGTH}
                onChange={(event) => setText(event.currentTarget.value)}
              />
            </div>
            <div className="grid gap-1.5">
              <Label htmlFor="matter-goal-coordinator">{gt`Coordinator`}</Label>
              <Select<string>
                items={items}
                value={coordinator?.id ?? null}
                disabled={busy || !!pending}
                onValueChange={(id) => {
                  if (!id) return;
                  setCoordinatorId(id);
                  setContributorIds(contributorIds.filter((item) => item !== id));
                }}
              >
                <SelectTrigger size="sm" id="matter-goal-coordinator">
                  <SelectValue placeholder={gt`Choose a bot`} />
                </SelectTrigger>
                <SelectPopup alignItemWithTrigger={false}>
                  {items.map((item) => (
                    <SelectItem key={item.value} value={item.value}>
                      {item.label}
                    </SelectItem>
                  ))}
                </SelectPopup>
              </Select>
            </div>
            {coordinator && choices.length > 0 && (limit > 0 || contributorIds.length > 0) && (
              <div className="grid gap-1.5" data-mns-form-stacked="">
                <Label>{gt`Contributors (optional)`}</Label>
                <RoomMemberChoices
                  label={gt`Contributors`}
                  bots={choices}
                  value={contributorIds}
                  onChange={setContributorIds}
                  full={contributorIds.length >= limit}
                  locked={busy || !!pending}
                />
              </div>
            )}
          </div>
          <div className="mt-3 grid gap-1 text-sm wrap-anywhere">
            <p role="status" className="text-muted-foreground">
              {status}
            </p>
            {error && (
              <p role="alert" className="text-destructive">
                {error}
              </p>
            )}
            {!pending && contributorIds.length > 0 && (
              <p className="text-xs text-muted-foreground">
                {gt`A missing reply, a new post from you or a change to members or rules cancels the handoff.`}
              </p>
            )}
          </div>
        </DialogPanel>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            {pending ? gt`Check later` : busy ? gt`Close` : gt`Cancel`}
          </Button>
          {pending && checked && (
            <Button
              variant="outline"
              disabled={busy || !current}
              onClick={() => {
                if (!here() || roomSends.has(lock)) return;
                roomSends.setGoal(sendKey, undefined);
                onClose();
              }}
            >{gt`Discard retry`}</Button>
          )}
          {pending && (!checked || !valid) ? (
            <Button
              disabled={busy || !current}
              onClick={() => void act("check")}
            >{gt`Check delivery`}</Button>
          ) : !pending && changed ? (
            <Button disabled={busy || !ready} onClick={review}>{gt`Review changes`}</Button>
          ) : (
            <Button disabled={!valid || busy} onClick={() => void act("post")}>
              {busy
                ? gt`Posting…`
                : pending
                  ? gt`Retry goal`
                  : room.state === "stopped"
                    ? gt`Restart and run goal`
                    : gt`Run goal`}
            </Button>
          )}
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}
