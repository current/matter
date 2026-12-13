/* oxlint-disable shadcn/no-unknown-classes -- the `mbr-*` and `mk-*` classes come from the fork stylesheets matter/bots.css and matter/kit.css, which load outside Tailwind. */
import {
  roomMachineLabels,
  roomRoot,
  roomPolicyScope,
} from "@t3tools/client-runtime/matter/room-discussions";
import {
  AuthOrchestrationOperateScope,
  type EnvironmentId,
  MATTER_BOT_ROOM_DEFAULT_MAX_MESSAGES,
  MATTER_BOT_ROOM_DEFAULT_MAX_ROUNDS,
  MATTER_BOT_ROOM_MAX_MEMBERS,
  MATTER_BOT_ROOM_MIN_MEMBERS,
  matterBotRoomDefault,
  type MatterBotRoom,
  type MatterBotWithActivity,
} from "@t3tools/contracts";
import { useNavigate } from "@tanstack/react-router";
import { T, useGT } from "gt-react";
import { useState, useSyncExternalStore } from "react";

import { useMatterApiConfig, type MatterApiConfig } from "../../../addons/matterApi";
import { useEnvironments, usePrimaryEnvironmentId } from "../../../state/environments";
import { useEnvironmentsWithScope, readEnvironmentScope } from "../../../state/session";
import { useMatterBotHostIds } from "./matterBotHosts";
import {
  AlertDialog,
  AlertDialogClose,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogPopup,
  AlertDialogTitle,
} from "../../ui/alert-dialog";
import { Button } from "../../ui/button";
import { Checkbox } from "../../ui/checkbox";
import {
  Dialog,
  DialogClose,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../../ui/dialog";
import { Input } from "../../ui/input";
import { Label } from "../../ui/label";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../../ui/select";
import { toastManager } from "../../ui/toast";
import { MatterBotAvatar } from "./MatterBotAvatar";
import { bumpMatterBotRooms, matterBotRoomsApi } from "./matterBotRoomsApi";
import {
  isMatterBotConflict,
  matterBotErrorMessage,
  matterBotsApi,
  useMatterBotsQuery,
} from "./matterBotsApi";

let open: EnvironmentId | null = null;
const listeners = new Set<() => void>();
function setNewRoomOpen(next: EnvironmentId | null) {
  open = next;
  for (const listener of listeners) listener();
}
/** Opens the New room sheet from anywhere (palette, Crew). */
export function openMatterNewRoom(host: EnvironmentId) {
  setNewRoomOpen(host);
}
function useNewRoomOpen() {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => open,
    () => null,
  );
}

/** Mounted once in the chat layout beside the New bot sheet. */
export function MatterNewRoomHost() {
  const initialHost = useNewRoomOpen();
  return (
    <Dialog
      open={initialHost !== null}
      onOpenChange={(next) => {
        if (!next) setNewRoomOpen(null);
      }}
    >
      <DialogPopup className="max-w-md" data-matter-new-room="">
        {initialHost ? (
          <NewRoomForm
            key={initialHost}
            initialHost={initialHost}
            onDone={() => setNewRoomOpen(null)}
          />
        ) : null}
      </DialogPopup>
    </Dialog>
  );
}

function NewRoomForm({ initialHost, onDone }: { initialHost: EnvironmentId; onDone: () => void }) {
  const gt = useGT();
  const navigate = useNavigate();
  const [environmentId, setEnvironmentId] = useState(initialHost);
  const { environments } = useEnvironments();
  const primaryId = usePrimaryEnvironmentId();
  const ids = useMatterBotHostIds();
  const writable = useEnvironmentsWithScope(
    ids.map((id) => ({ environmentId: id })),
    AuthOrchestrationOperateScope,
  );
  const hosts = environments.filter((host) => writable.has(host.environmentId));
  const labels = roomMachineLabels(hosts, { id: primaryId, label: gt`Local` });
  const host = hosts.find((item) => item.environmentId === environmentId);
  const prepared = useMatterApiConfig(environmentId);
  const config = host ? prepared : null;
  const bots = useMatterBotsQuery(config ? `new-room:${environmentId}` : null, (signal) =>
    matterBotsApi.list(config!, signal),
  );
  const [title, setTitle] = useState("");
  const [members, setMembers] = useState<string[]>([]);
  const routing = useMatterBotsQuery(config ? `room-features:${environmentId}` : null, (signal) =>
    matterBotsApi.hostStatus(config!, signal),
  );
  const [responder, setResponder] = useState("everyone");
  const [limits, setLimits] = useState({
    maxMessages: MATTER_BOT_ROOM_DEFAULT_MAX_MESSAGES,
    maxRounds: MATTER_BOT_ROOM_DEFAULT_MAX_ROUNDS,
  });
  const [saving, setSaving] = useState(false);
  const available =
    config && !bots.loading && !bots.error ? (bots.data ?? []).filter((bot) => bot.enabled) : [];
  const canRoute = config && !routing.loading && !routing.error && routing.data?.roomRouting;
  const canSave =
    !saving &&
    config !== null &&
    members.every((id) => available.some((bot) => bot.id === id)) &&
    (responder === "everyone" || canRoute === true) &&
    members.length >= MATTER_BOT_ROOM_MIN_MEMBERS &&
    members.length <= MATTER_BOT_ROOM_MAX_MEMBERS;
  const save = async () => {
    if (!canSave || !config || !readEnvironmentScope(environmentId, AuthOrchestrationOperateScope))
      return;
    setSaving(true);
    try {
      const room = await matterBotRoomsApi.create(config, {
        memberIds: members,
        ...(title.trim() ? { title: title.trim() } : {}),
        ...(canRoute ? { defaultResponder: matterBotRoomDefault(responder, members) } : {}),
        ...limits,
      });
      bumpMatterBotRooms();
      onDone();
      void navigate({
        to: "/bots/matter/rooms/$roomId",
        params: { roomId: room.id },
        search: { environmentId },
      });
    } catch (error) {
      toastManager.add({
        type: "error",
        title: gt`Could not create the room`,
        description: matterBotErrorMessage(error),
      });
      setSaving(false);
    }
  };
  return (
    <form
      className="flex min-h-0 flex-col"
      onSubmit={(event) => {
        event.preventDefault();
        void save();
      }}
    >
      <DialogHeader>
        <DialogTitle>
          <T>New room</T>
        </DialogTitle>
        <DialogDescription>
          <T>A group chat with two to six bots. They hear each other and hand work over.</T>
        </DialogDescription>
      </DialogHeader>
      <DialogPanel>
        <div data-mns-form="" className="flex flex-col gap-3">
          {hosts.length > 1 || !host || environmentId !== primaryId ? (
            <div className="grid gap-1.5">
              <Label>
                <T>Runs on</T>
              </Label>
              <Select
                value={host?.environmentId ?? null}
                disabled={saving || !hosts.length}
                onValueChange={(id) => {
                  if (!id || id === environmentId) return;
                  setEnvironmentId(id);
                  setMembers([]);
                  setResponder("everyone");
                }}
              >
                <SelectTrigger size="sm" aria-label={gt`Runs on`}>
                  <SelectValue>
                    {(host && labels.get(host.environmentId)) ?? gt`Disconnected`}
                  </SelectValue>
                </SelectTrigger>
                <SelectPopup alignItemWithTrigger={false}>
                  {hosts.map((item) => (
                    <SelectItem key={item.environmentId} value={item.environmentId}>
                      {labels.get(item.environmentId)}
                    </SelectItem>
                  ))}
                </SelectPopup>
              </Select>
            </div>
          ) : null}
          {!config || (bots.error && !bots.loading) ? (
            <p role="status" className="text-sm text-muted-foreground">
              {config ? matterBotErrorMessage(bots.error) : gt`This computer is unavailable.`}
            </p>
          ) : (
            <MemberPicker
              bots={available}
              loading={bots.loading}
              value={members}
              onChange={setMembers}
            />
          )}
          <div className="grid gap-1.5">
            <Label htmlFor="matter-room-title">
              <T>Name</T>
            </Label>
            <Input
              id="matter-room-title"
              value={title}
              maxLength={128}
              placeholder={
                members.length
                  ? available
                      .filter((b) => members.includes(b.id))
                      .map((b) => b.name)
                      .join(", ")
                  : gt`Launch crew`
              }
              onChange={(event) => setTitle(event.target.value)}
            />
          </div>
          {canRoute ? (
            <ResponderPicker
              value={responder}
              members={members}
              bots={available}
              onChange={setResponder}
            />
          ) : null}
          <LimitFields value={limits} onChange={setLimits} />
        </div>
      </DialogPanel>
      <DialogFooter>
        <DialogClose data-mns-cancel="" render={<Button type="button" variant="outline" />}>
          <T>Cancel</T>
        </DialogClose>
        <Button type="submit" disabled={!canSave}>
          {saving ? gt`Creating…` : gt`Create room`}
        </Button>
      </DialogFooter>
    </form>
  );
}

function MemberPicker({
  bots,
  loading,
  value,
  onChange,
  note,
}: {
  bots: readonly MatterBotWithActivity[];
  loading: boolean;
  value: readonly string[];
  onChange: (next: string[]) => void;
  /** A line under the list, such as why a member is no longer in it. */
  note?: string | undefined;
}) {
  const gt = useGT();
  const full = value.length >= MATTER_BOT_ROOM_MAX_MEMBERS;
  return (
    <div className="grid gap-1.5" data-mns-form-stacked="">
      <Label>
        <T>Members</T>
        <span className="ms-auto font-normal text-muted-foreground text-xs tabular-nums">
          {gt`${{ count: value.length }} of 2–6`}
        </span>
      </Label>
      {bots.length === 0 ? (
        <p className="text-muted-foreground text-sm">
          {loading ? gt`Loading bots…` : gt`Create at least two bots first.`}
        </p>
      ) : (
        <RoomMemberChoices
          label={gt`Members`}
          bots={bots}
          value={value}
          onChange={onChange}
          full={full}
        />
      )}
      {note ? (
        <p className="text-muted-foreground text-xs" data-matter-room-members-note="">
          {note}
        </p>
      ) : null}
    </div>
  );
}

export function RoomMemberChoices({
  bots,
  value,
  onChange,
  label,
  full,
  locked = false,
}: {
  bots: readonly MatterBotWithActivity[];
  value: readonly string[];
  onChange: (next: string[]) => void;
  label: string;
  full: boolean;
  locked?: boolean;
}) {
  const gt = useGT();
  return (
    <ul className="mbr-pick" aria-label={label}>
      {bots.map((bot) => {
        const checked = value.includes(bot.id);
        const disabled = locked || (!checked && full);
        return (
          <li key={bot.id}>
            <label className="mk-row" data-disabled={disabled || undefined}>
              <Checkbox
                checked={checked}
                disabled={disabled}
                onCheckedChange={(next) =>
                  onChange(next ? [...value, bot.id] : value.filter((id) => id !== bot.id))
                }
              />
              <MatterBotAvatar avatar={bot.avatar} identity={bot.id} size={18} still />
              <span className="truncate">{bot.name}</span>
              <span className="truncate text-muted-foreground">{`@${bot.handle}`}</span>
              {!bot.enabled ? (
                <span className="shrink-0 text-muted-foreground text-xs">{gt`Paused`}</span>
              ) : null}
            </label>
          </li>
        );
      })}
    </ul>
  );
}

function ResponderPicker({
  value,
  members,
  bots,
  onChange,
}: {
  value: string;
  members: readonly string[];
  bots: readonly MatterBotWithActivity[];
  onChange: (value: string) => void;
}) {
  const gt = useGT();
  const selected = matterBotRoomDefault(value, members);
  const items = [
    { value: "everyone", label: gt`Everyone` },
    { value: "mentions", label: gt`Mentions only` },
    ...bots
      .filter((b) => members.includes(b.id))
      .map((b) => ({
        value: b.id,
        label: b.enabled ? "@" + b.handle : `@${b.handle} · ${gt`Paused`}`,
      })),
  ];
  return (
    <div className="grid gap-1.5">
      <Label htmlFor="matter-room-responder">
        <T>Who replies by default</T>
      </Label>
      <Select<string>
        items={items}
        value={selected}
        onValueChange={(next) => {
          if (next) onChange(next);
        }}
      >
        <SelectTrigger id="matter-room-responder" size="sm">
          <SelectValue />
        </SelectTrigger>
        <SelectPopup alignItemWithTrigger={false}>
          {items.map((item) => (
            <SelectItem value={item.value} key={item.value}>
              {item.label}
            </SelectItem>
          ))}
        </SelectPopup>
      </Select>
      <p className="text-muted-foreground text-xs">
        {gt`Use @handle to ask one bot or @all to ask all active bots. All members can read the conversation.`}
      </p>
    </div>
  );
}

function LimitFields({
  value,
  onChange,
}: {
  value: { maxMessages: number; maxRounds: number };
  onChange: (next: { maxMessages: number; maxRounds: number }) => void;
}) {
  const gt = useGT();
  const number = (raw: string, min: number, max: number, fallback: number) => {
    const parsed = Number.parseInt(raw, 10);
    return Number.isFinite(parsed) ? Math.min(max, Math.max(min, parsed)) : fallback;
  };
  return (
    <>
      <div className="grid gap-1.5">
        <Label htmlFor="matter-room-messages">
          <T>Replies per send</T>
        </Label>
        <Input
          id="matter-room-messages"
          type="number"
          min={1}
          max={50}
          className="w-20"
          aria-description={gt`How many bot messages one message of yours can lead to before the room pauses.`}
          value={value.maxMessages}
          onChange={(event) =>
            onChange({
              ...value,
              maxMessages: number(event.target.value, 1, 50, value.maxMessages),
            })
          }
        />
      </div>
      <div className="grid gap-1.5">
        <Label htmlFor="matter-room-rounds">
          <T>Rounds per send</T>
        </Label>
        <Input
          id="matter-room-rounds"
          type="number"
          min={1}
          max={10}
          className="w-20"
          aria-description={gt`How many times bots may hand a conversation on before the room pauses.`}
          value={value.maxRounds}
          onChange={(event) =>
            onChange({ ...value, maxRounds: number(event.target.value, 1, 10, value.maxRounds) })
          }
        />
      </div>
    </>
  );
}

/** Rename, members and limits of an open room. */
export function MatterBotRoomSettingsDialog({
  config,
  room,
  bots,
  onClose,
  onRefresh,
}: {
  config: MatterApiConfig;
  room: MatterBotRoom;
  bots: readonly MatterBotWithActivity[];
  onClose: () => void;
  onRefresh: () => void;
}) {
  const gt = useGT();
  const [title, setTitle] = useState(room.title);
  const [responder, setResponder] = useState(room.defaultResponder ?? "everyone");
  const [revision, setRevision] = useState(room.controls?.revision);
  const changed = revision !== room.controls?.revision;
  const [confirmReload, setConfirmReload] = useState(false);
  // A retired bot has no row to untick and the server refuses it, so it leaves on save.
  const choices = bots.filter((b) => !b.archivedAt && (b.enabled || room.memberIds.includes(b.id)));
  const [members, setMembers] = useState<string[]>(
    room.memberIds.filter((id) => choices.some((b) => b.id === id)),
  );
  const retired = room.memberIds.some((id) => !choices.some((b) => b.id === id));
  const [limits, setLimits] = useState({
    maxMessages: room.maxMessages,
    maxRounds: room.maxRounds,
  });
  const [saving, setSaving] = useState(false);
  const reload = () => {
    setTitle(room.title);
    setResponder(room.defaultResponder ?? "everyone");
    setMembers(room.memberIds.filter((id) => choices.some((b) => b.id === id)));
    setLimits({ maxMessages: room.maxMessages, maxRounds: room.maxRounds });
    setRevision(room.controls?.revision);
  };
  const canSave =
    !changed &&
    !saving &&
    title.trim() !== "" &&
    members.length >= MATTER_BOT_ROOM_MIN_MEMBERS &&
    members.length <= MATTER_BOT_ROOM_MAX_MEMBERS;
  const save = async () => {
    if (!canSave) return;
    setSaving(true);
    try {
      await matterBotRoomsApi.update(config, room.id, {
        ...roomPolicyScope(room),
        title: title.trim(),
        memberIds: members,
        ...(room.defaultResponder !== undefined
          ? {
              defaultResponder: matterBotRoomDefault(responder, members),
              ...(revision !== undefined ? { expectedRevision: revision } : {}),
            }
          : {}),
        ...limits,
      });
      onRefresh();
      onClose();
    } catch (error) {
      if (isMatterBotConflict(error)) onRefresh();
      toastManager.add({
        type: "error",
        title: gt`Could not save the room`,
        description: matterBotErrorMessage(error),
      });
      setSaving(false);
    }
  };
  return (
    <Dialog open onOpenChange={(next) => (next ? null : onClose())}>
      <DialogPopup className="max-w-md" data-matter-room-settings="">
        <form
          className="flex min-h-0 flex-col"
          onSubmit={(event) => {
            event.preventDefault();
            void save();
          }}
        >
          <DialogHeader>
            <DialogTitle>
              <T>Room settings</T>
            </DialogTitle>
          </DialogHeader>
          <DialogPanel>
            <div data-mns-form="" className="flex flex-col gap-3">
              <div className="grid gap-1.5">
                <Label htmlFor="matter-room-rename">
                  {roomRoot(room) === room.id ? gt`Name` : gt`Discussion name`}
                </Label>
                <Input
                  id="matter-room-rename"
                  value={title}
                  maxLength={128}
                  onChange={(event) => setTitle(event.target.value)}
                />
              </div>
              {room.discussion?.linked && (
                <p data-mns-form-block="" className="px-3 py-2 text-sm text-muted-foreground">
                  <T>
                    Members, holds, responders and limits apply to all discussions. Members can read
                    their full history.
                  </T>
                </p>
              )}
              <MemberPicker
                bots={choices}
                loading={false}
                value={members}
                onChange={setMembers}
                note={retired ? gt`Retired bots leave this room when you save.` : undefined}
              />
              {room.defaultResponder !== undefined ? (
                <ResponderPicker
                  value={responder}
                  members={members}
                  bots={choices}
                  onChange={setResponder}
                />
              ) : null}
              <LimitFields value={limits} onChange={setLimits} />
            </div>
          </DialogPanel>
          {changed ? (
            <div className="flex items-center gap-3 px-5 pb-3">
              <p
                role="status"
                className="flex-1 text-sm text-muted-foreground"
              >{gt`Room settings changed. Reload to discard your edits and see the latest settings.`}</p>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setConfirmReload(true)}
                disabled={saving}
              >{gt`Reload`}</Button>
            </div>
          ) : null}
          <DialogFooter>
            <DialogClose data-mns-cancel="" render={<Button type="button" variant="outline" />}>
              <T>Cancel</T>
            </DialogClose>
            <Button type="submit" disabled={!canSave}>
              {saving ? gt`Saving…` : gt`Save`}
            </Button>
          </DialogFooter>
        </form>
        <AlertDialog open={changed && confirmReload} onOpenChange={setConfirmReload}>
          <AlertDialogPopup className="max-w-md">
            <AlertDialogHeader>
              <AlertDialogTitle>{gt`Discard your unsaved changes?`}</AlertDialogTitle>
              <AlertDialogDescription>{gt`Room settings changed. Reload to discard your edits and see the latest settings.`}</AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogClose render={<Button type="button" variant="outline" />}>
                <T>Keep editing</T>
              </AlertDialogClose>
              <Button
                type="button"
                variant="destructive"
                onClick={() => {
                  setConfirmReload(false);
                  reload();
                }}
              >{gt`Discard changes`}</Button>
            </AlertDialogFooter>
          </AlertDialogPopup>
        </AlertDialog>
      </DialogPopup>
    </Dialog>
  );
}
