/* oxlint-disable shadcn/no-unknown-classes -- Discussion rows use the same Matter kit primitives as Chats. */
import {
  createdDiscussion,
  openDiscussions,
  roomDisplayTitle,
  roomRoot,
} from "@t3tools/client-runtime/matter/room-discussions";
import { AuthOrchestrationOperateScope } from "@t3tools/contracts/auth";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type {
  MatterBotRoom,
  MatterBotDiscussionCreateRequest,
} from "@t3tools/contracts/matterBotRooms";
import { useNavigate } from "@tanstack/react-router";
import { T, useGT } from "gt-react";
import { CheckIcon, ChevronDownIcon, PlusIcon } from "lucide-react";
import { useRef, useState } from "react";

import type { MatterApiConfig } from "../../../addons/matterApi";
import { randomUUID } from "../../../lib/utils";
import { readEnvironmentScope, readPreparedConnection } from "../../../state/session";
import { Button } from "../../ui/button";
import { Input } from "../../ui/input";
import { Popover, PopoverTrigger, PopoverPopup, PopoverTitle } from "../../ui/popover";
import { SharedTooltipTrigger } from "../../ui/shared-tooltip";
import { Spinner } from "../../ui/spinner";
import {
  bumpMatterBotRooms,
  matterBotRoomsApi,
  usePolled,
  useMatterBotRoomsRevision,
} from "./matterBotRoomsApi";
import { isMatterBotConflict, matterBotErrorMessage } from "./matterBotsApi";

export function MatterBotDiscussions({
  room,
  environmentId,
  config,
  writable,
}: {
  room: MatterBotRoom;
  environmentId: EnvironmentId;
  config: MatterApiConfig;
  writable: boolean;
}) {
  const gt = useGT();
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [failure, setFailure] = useState("");
  const [saving, setSaving] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const pending = useRef<MatterBotDiscussionCreateRequest | null>(null);
  const panel = useRef<HTMLDivElement>(null);
  const revision = useMatterBotRoomsRevision();
  const rootId = roomRoot(room);
  const title = roomDisplayTitle(room);
  const rooms = usePolled(
    open ? JSON.stringify([environmentId, rootId, attempt]) : null,
    () => matterBotRoomsApi.list(config),
    () => 12000,
    revision,
  );
  const all = openDiscussions(rooms.data ?? [], rootId);
  const current = all.find((entry) => entry.id === room.id);
  const label = (entry: MatterBotRoom) => (entry.id === rootId ? gt`Main` : entry.title);
  const filtered = all.filter((entry) =>
    label(entry).toLocaleLowerCase().includes(search.trim().toLocaleLowerCase()),
  );
  const select = (id: string) => {
    setOpen(false);
    if (id !== room.id)
      void navigate({
        to: "/bots/matter/rooms/$roomId",
        params: { roomId: id },
        search: { environmentId },
      });
  };
  const create = async () => {
    const expectedRevision = current?.controls?.revision;
    const name = draft?.trim();
    if (
      !writable ||
      !name ||
      saving ||
      expectedRevision === undefined ||
      !readEnvironmentScope(environmentId, AuthOrchestrationOperateScope) ||
      readPreparedConnection(environmentId)?.environmentId !== environmentId
    )
      return;
    const input =
      pending.current?.title === name
        ? pending.current
        : { environmentId, expectedRevision, title: name, clientNonce: randomUUID() };
    pending.current = input;
    setSaving(true);
    setFailure("");
    const origin = panel.current;
    try {
      const response = await matterBotRoomsApi.createDiscussion(config, rootId, input);
      setSaving(false);
      bumpMatterBotRooms();
      if (!origin || !origin.isConnected || origin !== panel.current) return;
      const created = createdDiscussion(environmentId, rootId, response);
      if (!created || readPreparedConnection(environmentId)?.environmentId !== environmentId) {
        setFailure(gt`Could not verify the new discussion. Check the list before trying again.`);
        return;
      }
      pending.current = null;
      setDraft(null);
      select(created.id);
    } catch (error) {
      setSaving(false);
      if (isMatterBotConflict(error)) {
        pending.current = null;
        bumpMatterBotRooms();
        setDraft(null);
        setFailure(gt`The room changed. Check the discussions and members before trying again.`);
      } else setFailure(matterBotErrorMessage(error));
    }
  };
  const menuLabel = gt`Discussions in ${{ title: room.discussion?.roomTitle ?? room.title }}`;
  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (next) {
          setSearch("");
          setFailure("");
          setDraft(null);
          setAttempt((value) => value + 1);
        }
      }}
    >
      <PopoverTrigger
        render={
          <Button
            className="min-w-0 shrink"
            size="compact"
            variant="ghost"
            aria-label={menuLabel}
            title={title}
          />
        }
      >
        {room.id !== rootId && room.discussion ? (
          <span className="grid min-w-0 grid-cols-[minmax(0,max-content)_auto_minmax(0,max-content)] items-center gap-1">
            <span className="truncate">{room.discussion.roomTitle}</span>
            <span aria-hidden>·</span>
            <span className="truncate">{room.title}</span>
          </span>
        ) : (
          <span className="truncate">{title}</span>
        )}
        <ChevronDownIcon />
      </PopoverTrigger>
      <PopoverPopup align="start" width="md" padding="compact" touchBackdrop>
        {open && (
          <div className="flex min-w-0 flex-col gap-2" ref={panel}>
            {draft === null ? (
              <>
                <div className="flex items-center justify-between gap-2">
                  <PopoverTitle>
                    <T>Discussions</T>
                  </PopoverTitle>
                  {writable && (
                    <Button
                      size="xs"
                      variant="ghost"
                      disabled={saving || !current?.controls || !!rooms.error}
                      onClick={() => {
                        setDraft("");
                        setFailure("");
                      }}
                    >
                      <PlusIcon />
                      <T>New discussion</T>
                    </Button>
                  )}
                </div>
                {(all.length > 6 || search.length > 0) && (
                  <Input
                    size="sm"
                    type="search"
                    value={search}
                    aria-label={gt`Find a discussion`}
                    placeholder={gt`Find a discussion`}
                    onChange={(event) => setSearch(event.target.value)}
                  />
                )}
                {rooms.error || (rooms.data && !current) ? (
                  <div className="flex items-center justify-between text-sm">
                    <T>Could not load discussions.</T>
                    <Button
                      size="xs"
                      variant="outline"
                      onClick={() => setAttempt((value) => value + 1)}
                    >
                      <T>Retry</T>
                    </Button>
                  </div>
                ) : !rooms.data ? (
                  <Spinner />
                ) : (
                  <div className="-mx-1 max-h-[min(50vh,23rem)] overflow-y-auto">
                    {filtered.map((entry) => {
                      const count = entry.read?.unreadCount ?? 0;
                      const selected = entry.id === room.id;
                      return (
                        <SharedTooltipTrigger
                          key={entry.id}
                          label={label(entry)}
                          render={
                            <button
                              type="button"
                              className="mk-row min-h-8 w-full"
                              aria-current={selected ? "page" : undefined}
                              onClick={() => select(entry.id)}
                            />
                          }
                        >
                          <span className="mk-menu-text">{label(entry)}</span>
                          {count > 0 ? (
                            <span className="mk-menu-hint">{gt`${{ count }} new`}</span>
                          ) : entry.inFlight > 0 ? (
                            <Spinner />
                          ) : null}
                          {selected && <CheckIcon />}
                        </SharedTooltipTrigger>
                      );
                    })}
                    {filtered.length === 0 && (
                      <p className="px-2 text-muted-foreground text-sm">
                        <T>No matching discussions.</T>
                      </p>
                    )}
                  </div>
                )}
              </>
            ) : (
              <form
                className="flex flex-col gap-3"
                onSubmit={(event) => {
                  event.preventDefault();
                  void create();
                }}
              >
                <PopoverTitle>
                  <T>New discussion</T>
                </PopoverTitle>
                <Input
                  size="sm"
                  autoFocus
                  aria-label={gt`Discussion name`}
                  placeholder={gt`Discussion name`}
                  value={draft}
                  maxLength={128}
                  disabled={saving}
                  onChange={(event) => setDraft(event.target.value)}
                />
                <p className="text-muted-foreground text-sm">
                  <T>
                    Starts with an empty transcript. Members and rules stay the same. Each bot keeps
                    its project, accounts and computer.
                  </T>
                </p>
                <div className="flex justify-end gap-2">
                  <Button
                    size="sm"
                    type="button"
                    variant="ghost"
                    disabled={saving}
                    onClick={() => {
                      setDraft(null);
                      setFailure("");
                    }}
                  >
                    <T>Cancel</T>
                  </Button>
                  <Button
                    size="sm"
                    type="submit"
                    disabled={
                      !draft.trim() || saving || !writable || !current?.controls || !!rooms.error
                    }
                  >
                    {saving && <Spinner />}
                    <T>Create</T>
                  </Button>
                </div>
              </form>
            )}
            {failure && (
              <p role="alert" className="text-sm text-destructive">
                {failure}
              </p>
            )}
          </div>
        )}
      </PopoverPopup>
    </Popover>
  );
}
