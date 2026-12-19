import { computeGroupSlots } from "@t3tools/client-runtime/matter/bot-avatar";
/* oxlint-disable shadcn/no-unknown-classes -- the `mbr-*` and `mk-*` classes come from the fork stylesheets matter/bots.css and matter/kit.css, which load outside Tailwind. */
import {
  roomNeedsDiscussionArchive,
  roomPolicyScope,
  roomRoot,
  roomDisplayTitle,
} from "@t3tools/client-runtime/matter/room-discussions";
import { RegistryContext, useAtomValue } from "@effect/atom-react";
import { botDayHost, currentBotDayHost, type BotDayHost } from "./useBotDayHosts";
import {
  ReactionChips,
  ReactionPicker,
  ReactionPopup,
  useMessageReactions,
  type MessageReactions,
} from "./MatterMessageReactions";
import { MatterBotDiscussions } from "./MatterBotDiscussions";
import {
  AuthOrchestrationOperateScope,
  AuthOrchestrationReadScope,
  canRetryRoomDelivery,
  matterBotRoomMentions,
  matterBotRoomRecipients,
  MATTER_ROOM_FILE_LIMIT,
  MessageId,
  type EnvironmentId,
  type MatterBot,
  type MatterBotRoom,
  type MatterBotRoomControlRequest,
  type MatterBotRoomDelivery,
  type MatterBotRoomDetail,
  type MatterBotRoomMessage,
  type MatterBotWithActivity,
} from "@t3tools/contracts";
import { hasRoomTranscript, matterRoomTranscript } from "@t3tools/shared/matterRoomTranscript";
import { Link, useNavigate } from "@tanstack/react-router";
import * as Option from "effect/Option";
import { T, useGT, plural, part as gtPart } from "gt-react";
import {
  ArchiveIcon,
  CircleHelpIcon,
  ArrowUpIcon,
  AtSignIcon,
  EllipsisIcon,
  MonitorIcon,
  PaperclipIcon,
  PauseIcon,
  PinIcon,
  PlayIcon,
  ReplyIcon,
  SquareIcon,
  UsersIcon,
  XIcon,
} from "lucide-react";
import {
  Fragment,
  useContext,
  useEffect,
  useEffectEvent,
  useId,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type KeyboardEvent,
  type ReactNode,
  type RefObject,
} from "react";

import { matterApiConfigFor, type MatterApiConfig } from "../../../addons/matterApi";
import {
  readComposerDraftPrompt,
  useComposerDraftStore,
  useComposerThreadDraft,
} from "../../../composerDraftStore";
import { composerRequiresModifier } from "../../../composer-logic";
import { useStableCallback } from "../../../hooks/useStableCallback";
import { useEnvironmentSettings } from "../../../hooks/useSettings";
import {
  attachPresenceMotion,
  endWithoutAnimation,
  useMatterPresence,
} from "../../../lib/matterPresence";
import { observeResize } from "../../../lib/observeResize";
import { isMacPlatform } from "../../../lib/utils";
import { observeVisibleAnimation } from "../../../lib/visibleAnimation";
import { registerCommands } from "../../../shortcuts/dispatcher";
import { TextFieldSpeechControls } from "../../../speech/useTextFieldSpeech";
import ChatMarkdown from "../../ChatMarkdown";
import { MatterInsetPage } from "../../MatterInsetPage";
import { MatterLiveText } from "../../matter/MatterLiveText";
import { downloadBlob } from "../../matterDesign/lib/downloadBlob";
import { MatterContentUnavailableGlyph } from "../../matter/nativeMac/MatterContentUnavailableGlyph";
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
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from "../../ui/empty";
import { Menu, MenuItem, MenuPopup, MenuSeparator, MenuTrigger } from "../../ui/menu";
import { SharedTooltipTrigger } from "../../ui/shared-tooltip";
import { Spinner } from "../../ui/spinner";
import { toastManager } from "../../ui/toast";
import { WorkspaceBreadcrumbText } from "../../WorkspaceBreadcrumb";
import {
  useQuietThreadProjection,
  useQuietThreadShell,
  useThreadError,
  useThreadStatus,
} from "../../../state/entities";
import { useEnvironment } from "../../../state/environments";
import {
  readEnvironmentScope,
  readPreparedConnection,
  useEnvironmentScope,
  useEnvironmentSessionId,
  usePreparedConnection,
} from "../../../state/session";
import { useEnvironmentShellStatus } from "../../../state/shell";
import { buildThreadRouteParams } from "../../../threadRoutes";
import { ComposerBannerStack, type ComposerBannerStackItem } from "../../chat/ComposerBannerStack";
import {
  buildUserMessageReplyRecord,
  extractReplyExcerpt,
  requestMatterMessageReveal,
} from "../../chat/matterMessageReply.matter";
import {
  createPageScrollController,
  getTimelinePageScrollKey,
} from "../../chat/pageScrollController";
import { ScrollToEndButton } from "../../chat/TimelineOverlays";
import { Popover, PopoverPopup, PopoverTitle, PopoverTrigger } from "../../ui/popover";
import { MatterBotAvatar } from "./MatterBotAvatar";
import { MatterBotRoomPins, MatterBotRoomSearch, scrollToRoomPost } from "./MatterBotRoomSearch";
import { useBotPins } from "./useBotPins";
import { MatterBotRoomFiles } from "./MatterBotRoomFiles";
import { addRoomFiles, currentRoomDraft } from "./matterRoomUploads";
import { useRoomDictation } from "./useRoomDictation";
import { useRoomSendRecovery } from "./useRoomSendRecovery";
import { MatterRoomGoal, RoomGoalStatus } from "./MatterRoomGoal";
import { MatterBotRoomSettingsDialog } from "./MatterBotRoomSettings";
import {
  bumpMatterBotRooms,
  matterBotRoomsApi,
  roomSessionCurrent,
  useMatterBotRoomsRevision,
  usePolled,
} from "./matterBotRoomsApi";
import {
  completeRoomMention,
  matterBotRoomDraftRef,
  roomAudienceNames,
  roomDeliveryChat,
  roomDeliveryDecision,
  roomDeliveryThread,
  roomMentionDismissalAfter,
  roomMentionQuery,
  roomMessageAudience,
  roomGoalReady,
  roomPostPins,
  roomReplySource,
  roomRoster,
  roomSends,
  roomStopShortcut,
  matchesRoomDraft,
  type RoomAvailability,
  type RoomMentionDismissal,
} from "./matterBotRoomView";
import { isMatterBotConflict, matterBotErrorMessage, matterBotsApi } from "./matterBotsApi";

type Bot = MatterBotWithActivity;
/** Pages the transcript from the composer with Page Up and Page Down, as chat does. */
type RoomPager = ReturnType<typeof createPageScrollController>;
type RoomFind = {
  open: () => void;
  close: () => void;
  reveal: (id: string, byKeyboard: boolean) => HTMLElement | undefined;
};

/** Stacked faces of a room's members, first member on top. */
function MatterBotRoomFaces({
  bots,
  size,
  still = false,
}: {
  bots: readonly Pick<Bot, "id" | "avatar">[];
  size: number;
  still?: boolean;
}) {
  return (
    <span style={{ display: "inline-block", position: "relative", width: size, height: size }}>
      {computeGroupSlots(bots.length, size).map(({ x, y, size: side }, index) => {
        const bot = bots[index];
        return bot ? (
          <span key={bot.id} style={{ position: "absolute", left: x, top: y }}>
            <MatterBotAvatar
              avatar={bot.avatar}
              identity={bot.id}
              size={side}
              still={still}
              isEmphasized={index === 0 && !still && bots.length > 1}
            />
          </span>
        ) : null;
      })}
    </span>
  );
}

type DecisionListener = (id: string, present: boolean) => void;

function bindPillTrackWidth(track: HTMLSpanElement | null) {
  const content = track?.firstElementChild;
  if (!track || !content) return;
  let raf: number | null = null;
  let measured = false;
  const stop = observeResize(content, (entries) => {
    const entry = entries.at(-1);
    const width = entry?.borderBoxSize[0]?.inlineSize ?? entry?.contentRect.width ?? 0;
    if (!(width > 0)) return;
    track.style.width = `${Math.ceil(width)}px`;
    if (!measured) {
      measured = true;
      raf = requestAnimationFrame(() => {
        raf = null;
        track.dataset.animated = "";
      });
    }
  });
  return () => {
    stop();
    if (raf !== null) cancelAnimationFrame(raf);
  };
}

function useRoomState(room: MatterBotRoom | undefined, needsYou: boolean) {
  const gt = useGT();
  if (!room) return null;
  if (room.archivedAt) return { label: gt`Archived`, tone: undefined, live: false };
  if (room.state === "stopped") return { label: gt`Stopped`, tone: "danger", live: false };
  if (needsYou) return { label: gt`Needs you`, tone: "warning", live: false };
  // A cap can hold some replies while another bot is still answering: that room is working.
  if (room.inFlight > 0) return { label: gt`Working`, tone: "success", live: true };
  if (room.state === "paused") return { label: gt`Paused`, tone: "warning", live: false };
  return { label: gt`Idle`, tone: undefined, live: false };
}

export function MatterBotRoomPage(props: { roomId: string; environmentId: EnvironmentId }) {
  const sessionId = useEnvironmentSessionId(props.environmentId);
  return <RoomPage key={sessionId} {...props} sessionId={sessionId} />;
}

function RoomPage({
  sessionId,
  roomId,
  environmentId,
}: {
  roomId: string;
  environmentId: EnvironmentId;
  sessionId: string | null;
}) {
  const gt = useGT();
  const navigate = useNavigate();
  const prepared = Option.getOrNull(usePreparedConnection(environmentId));
  const config = prepared ? matterApiConfigFor(prepared) : null;
  const canOperate = useEnvironmentScope(environmentId, AuthOrchestrationOperateScope);
  const [confirm, setConfirm] = useState<{
    input: MatterBotRoomControlRequest;
    name: string;
  } | null>(null);
  const [changing, setChanging] = useState(false);
  const [optimistic, setOptimistic] = useState<MatterBotRoomMessage[]>([]);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [goalOpen, setGoalOpen] = useState(false);
  const sendKey = JSON.stringify([environmentId, sessionId, roomId]);
  const pendingGoal = useSyncExternalStore(roomSends.subscribe, () => roomSends.goal(sendKey));
  const sending = useSyncExternalStore(roomSends.subscribe, () => roomSends.has(sendKey));
  const goalBusy = useSyncExternalStore(roomSends.subscribe, () =>
    roomSends.has(`goal:${sendKey}`),
  );
  const [confirmExport, setConfirmExport] = useState(false);
  const [confirmArchive, setConfirmArchive] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const canRead = useEnvironmentScope(environmentId, AuthOrchestrationReadScope);
  const connection = useEnvironment(environmentId)?.connection;
  const connected = connection?.phase === "connected" && !connection.awaitingApproval;
  const live = useEnvironmentShellStatus(environmentId) === "live";
  const source =
    connected &&
    live &&
    canRead &&
    canOperate &&
    prepared?.environmentId === environmentId &&
    prepared.httpBaseUrl.trim()
      ? config
      : null;
  // A room write anywhere (Restore in the Archived rooms sheet, say) reads this room again.
  const revision = useMatterBotRoomsRevision();
  const registry = useContext(RegistryContext);
  const reactionHost = useAtomValue(botDayHost(environmentId));
  const [saved, setSaved] = useState<{
    host: BotDayHost;
    roomId: string;
    reactions: NonNullable<MatterBotRoomDetail["reactions"]>;
  } | null>(null);
  const room = usePolled(
    config ? JSON.stringify([environmentId, roomId]) : null,
    async () => {
      const host =
        reactionHost &&
        currentBotDayHost(registry, reactionHost) &&
        matterApiConfigFor(reactionHost.prepared) === config
          ? reactionHost
          : null;
      const detail = await matterBotRoomsApi.detail(config!, roomId);
      return {
        detail,
        saved,
        host: host && currentBotDayHost(registry, host) ? host : null,
      };
    },
    (data) => (data && data.detail.room.inFlight > 0 ? 1500 : 6000),
    refresh + revision,
    source,
  );
  const detail = room.data?.detail ?? null;
  // A poll started before a successful write may still deliver newer messages, but older counts.
  const counts =
    saved && saved.host === reactionHost && saved.roomId === roomId && room.data?.saved !== saved
      ? saved.reactions
      : detail?.reactions;
  const reactions = useMessageReactions(
    reactionHost,
    { roomId },
    room.data?.host === reactionHost && detail?.reactions !== undefined ? counts : undefined,
    room.fresh && detail?.room.archivedAt === null,
    (id) =>
      detail?.messages.some((message) => message.id === id && message.roomId === roomId) === true,
    (rows) => {
      if (reactionHost) setSaved({ host: reactionHost, roomId, reactions: rows });
    },
  );
  const bots = usePolled(
    config ? environmentId : null,
    () => matterBotsApi.list(config!),
    () => (detail && detail.room.inFlight > 0 ? 3000 : 15000),
    refresh,
    source,
  );
  const { pins, setPinned } = useBotPins();
  const postPins = roomPostPins(environmentId, roomId, pins);
  const [pinsOpen, setPinsOpen] = useState(false);
  const messages = [
    ...(detail?.messages ?? []),
    ...optimistic.filter((o) => !detail?.messages.some((m) => m.id === o.id)),
  ];
  const current =
    canRead && !!sessionId && connected && live && room.error === null && bots.error === null;
  const memberIds = detail?.room.memberIds ?? [];
  // A retired bot leaves the bot list; the transcript still names it, so read those when one shows up.
  const gone =
    bots.data !== null &&
    [...memberIds, ...(detail?.messages ?? []).flatMap((m) => [m.speaker, ...m.recipients])].some(
      (id) => id !== "user" && !bots.data!.some((bot) => bot.id === id),
    );
  const retiredBots = usePolled(
    config && gone ? environmentId : null,
    () => matterBotsApi.retired(config!),
    () => 60_000,
    refresh,
  );
  const members = memberIds.flatMap((id) => {
    const bot = bots.data?.find((b) => b.id === id);
    return bot ? [bot] : [];
  });
  // The members the server routes to: a paused or retired bot is skipped, so the composer skips it too.
  const controls = detail?.room.controls;
  const onHold = members.filter((bot) => controls?.heldBotIds.includes(bot.id));
  const active = members.filter((bot) => bot.enabled && !bot.archivedAt && !onHold.includes(bot));
  const paused = members.filter((bot) => !bot.enabled && !bot.archivedAt && !onHold.includes(bot));
  // A retired bot leaves the bot list, so it is a member with no bot to show.
  const retired = bots.data ? memberIds.length - active.length - paused.length - onHold.length : 0;
  const archived = Boolean(detail?.room.archivedAt);
  // Replies an archive would drop: bots answering now, and bots a cap holds until Continue.
  const answering = uniqueBots(
    (detail?.deliveries ?? []).filter((d) => d.state === "pending" || d.state === "dispatched"),
  );
  const heldDeliveries = (detail?.deliveries ?? []).filter((d) => d.state === "held");
  const held = uniqueBots(heldDeliveries);
  const pagerRef = useRef<RoomPager | null>(null);
  const working = answering.length > 0 || (detail?.room.inFlight ?? 0) > 0;
  const owed = working || held.length > 0 || (detail?.room.held ?? 0) > 0;
  // The live request check belongs to the delivery row. Reuse it for the header and composer.
  const [decisions, setDecisions] = useState<ReadonlySet<string>>(() => new Set());
  const onDecision = useStableCallback((id: string, present: boolean) => {
    setDecisions((previous) => {
      if (previous.has(id) === present) return previous;
      const next = new Set(previous);
      if (present) next.add(id);
      else next.delete(id);
      return next;
    });
  });
  const needsYou =
    current && !!detail?.deliveries.some((d) => d.state === "dispatched" && decisions.has(d.id));
  const state = useRoomState(detail?.room, needsYou);
  const reload = () => {
    bumpMatterBotRooms();
    setRefresh((value) => value + 1);
  };
  const control = async (input: MatterBotRoomControlRequest) => {
    if (!config || !canOperate || archived || changing || !controls) return;
    setChanging(true);
    await matterBotRoomsApi.control(config, roomId, input).catch((error: unknown) => {
      toastManager.add({
        type: "error",
        title:
          input.action === "retry"
            ? gt`Could not retry this reply`
            : gt`Could not change this member`,
        description: isMatterBotConflict(error)
          ? gt`Check the latest room and bot activity before trying again.`
          : matterBotErrorMessage(error),
      });
    });
    setChanging(false);
    reload();
  };
  const editable = controls !== undefined && canOperate && !archived;
  const composerInput = useRef<HTMLTextAreaElement>(null);
  const findRoom = useRef<RoomFind>(null);
  const searchInput = useRef<HTMLInputElement>(null);
  const reply = (message: MatterBotRoomMessage) => {
    const draftRef = matterBotRoomDraftRef(environmentId, roomId);
    const record = buildUserMessageReplyRecord({
      threadRef: draftRef,
      messageId: MessageId.make(message.id),
      itemId: undefined,
      rawText: message.text,
    });
    if (!record) return;
    findRoom.current?.close();
    const store = useComposerDraftStore.getState();
    store.setReplyTo(draftRef, {
      ...record,
      role: message.speaker === "user" ? "user" : "assistant",
    });
    const draft = readComposerDraftPrompt(draftRef) ?? "";
    const to = active.find((bot) => bot.id === message.speaker);
    if (to && !draft.trim()) store.setPrompt(draftRef, `@${to.handle} `);
    requestAnimationFrame(() => {
      const field = composerInput.current;
      if (!field) return;
      field.focus();
      field.setSelectionRange(field.value.length, field.value.length);
    });
  };
  const child = !!detail && roomRoot(detail.room) !== roomId;
  const title = detail ? roomDisplayTitle(detail.room) : gt`Room`;
  const restore = async () => {
    if (!config || !canOperate) return false;
    try {
      await matterBotRoomsApi.restore(config, roomId);
      reload();
      return true;
    } catch (error) {
      toastManager.add({
        type: "error",
        title: child ? gt`Could not restore the discussion` : gt`Could not restore the room`,
        description:
          child && isMatterBotConflict(error)
            ? gt`Restore the room before its discussions.`
            : matterBotErrorMessage(error),
      });
      return false;
    }
  };
  /** Unforced, the server refuses a room with replies owed, even ones this window hasn't read yet. */
  const archive = async (force = false) => {
    if (!config || !canOperate) return;
    try {
      if (detail && roomNeedsDiscussionArchive(detail.room)) {
        toastManager.add({ type: "info", title: gt`Archive the other discussions first.` });
        return;
      }
      await matterBotRoomsApi.archive(config, roomId, force);
      bumpMatterBotRooms();
      if (child && detail)
        void navigate({
          to: "/bots/matter/rooms/$roomId",
          params: { roomId: roomRoot(detail.room) },
          search: { environmentId },
        });
      else void navigate({ to: "/" });
      const id = toastManager.add({
        type: "success",
        title: gt`Archived ${{ title }}`,
        description: gt`Restore it from the archive in Crew.`,
        actionProps: {
          children: gt`Undo`,
          // Undo restores in place: the user may be somewhere else by now.
          onClick: () => {
            toastManager.close(id);
            void restore();
          },
        },
      });
    } catch (error) {
      if (!force && isMatterBotConflict(error)) {
        reload();
        setConfirmArchive(true);
        return;
      }
      toastManager.add({
        type: "error",
        title: child ? gt`Could not archive the discussion` : gt`Could not archive the room`,
        description: matterBotErrorMessage(error),
      });
    }
  };
  const breadcrumb = (
    <div className="flex min-w-0 items-center gap-2" data-matter-bot-room-header="">
      {members.length ? (
        <span className="shrink-0 max-sm:hidden">
          <MatterBotRoomFaces bots={members} size={20} still />
        </span>
      ) : null}
      {detail?.room.discussion && !archived && config && sessionId && canRead ? (
        <MatterBotDiscussions
          key={sessionId}
          room={detail.room}
          environmentId={environmentId}
          config={config}
          writable={canOperate && current}
        />
      ) : (
        <WorkspaceBreadcrumbText className="font-medium">{title}</WorkspaceBreadcrumbText>
      )}
      {detail ? (
        <>
          {bots.data ? (
            // The open popover adds focus guards beside its trigger; the span keeps them out of the header's gaps.
            <span className="flex shrink-0">
              <RoomMembers
                linked={detail.room.discussion?.linked === true}
                environmentId={environmentId}
                roster={roomRoster<MatterBot>(
                  memberIds,
                  bots.data,
                  retiredBots.data ?? [],
                  controls?.heldBotIds,
                )}
                changing={changing}
                onChange={
                  editable
                    ? (bot, held) => {
                        if (held)
                          void control({
                            action: "resume",
                            ...roomPolicyScope(detail.room),
                            botId: bot.id,
                            revision: controls.revision,
                          });
                        else
                          setConfirm({
                            name: bot.name,
                            input: {
                              action: "hold",
                              ...roomPolicyScope(detail.room),
                              botId: bot.id,
                              revision: controls.revision,
                            },
                          });
                      }
                    : undefined
                }
              />
            </span>
          ) : null}
          {/* At phone width the title and Members take the header; every state the pill names is
              also said at the composer (waiting, paused, stopped, archived). */}
          {state ? (
            <span
              className="mk-pill mbr-state-pill shrink-0 max-sm:hidden!"
              data-dot=""
              data-tone={state.tone}
              data-live={state.live || undefined}
            >
              <span className="mbr-state-pill-track" ref={bindPillTrackWidth}>
                <MatterLiveText
                  className="mbr-state-pill-text"
                  text={state.label}
                  live={state.live}
                />
              </span>
            </span>
          ) : null}
        </>
      ) : null}
    </div>
  );
  const canExport =
    current &&
    !!config &&
    !!bots.data &&
    !!detail &&
    detail.messages.length === messages.length &&
    hasRoomTranscript(roomId, detail);
  const exportRoom = () => {
    setConfirmExport(false);
    if (
      !canExport ||
      !detail ||
      readPreparedConnection(environmentId)?.environmentId !== environmentId ||
      !readEnvironmentScope(environmentId, AuthOrchestrationReadScope)
    )
      return;
    const author = (speaker: string) => {
      if (speaker === "user") return gt`You`;
      const bot =
        bots.data?.find((entry) => entry.id === speaker) ??
        retiredBots.data?.find((entry) => entry.id === speaker);
      return bot ? `${bot.name} @${bot.handle}` : gt`Former member`;
    };
    try {
      const file = matterRoomTranscript(
        roomId,
        { ...detail, room: { ...detail.room, title } },
        author,
        gt`Attachments`,
      );
      if (file) {
        downloadBlob(new Blob([file.markdown], { type: "text/markdown;charset=utf-8" }), file.name);
        return;
      }
    } catch {
      // A blocked download and an invalid snapshot both leave the room unchanged.
    }
    toastManager.add({ type: "error", title: gt`Could not export conversation` });
  };
  const goalCurrent =
    current &&
    !!source &&
    !archived &&
    room.fresh &&
    bots.fresh &&
    detail?.room.id === roomId &&
    !!detail.replyRevision &&
    detail.goals !== undefined;
  const goalReady =
    goalCurrent &&
    !changing &&
    !sending &&
    active.length > 0 &&
    messages.length === detail.messages.length &&
    roomGoalReady(detail);
  const posted = (message: MatterBotRoomMessage) => {
    findRoom.current?.close();
    setOptimistic((list) => [...list, message]);
    reload();
  };
  const roomOptions = (
    <Menu>
      <MenuTrigger render={<Button size="icon-xs" variant="ghost" aria-label={gt`Room options`} />}>
        <EllipsisIcon />
      </MenuTrigger>
      <MenuPopup align="end" finalFocus={() => searchInput.current ?? true}>
        <MenuItem onClick={() => findRoom.current?.open()}>{gt`Search room`}</MenuItem>
        <MenuItem disabled={!canExport} onClick={() => setConfirmExport(true)}>
          {gt`Export conversation…`}
        </MenuItem>
        {canOperate && !archived ? (
          <>
            {goalCurrent && !goalBusy && (pendingGoal || goalReady) ? (
              <MenuItem
                onClick={() => {
                  if (config && sessionId && roomSessionCurrent(environmentId, sessionId, config))
                    setGoalOpen(true);
                }}
              >
                {pendingGoal ? gt`Check goal…` : gt`Run a goal…`}
              </MenuItem>
            ) : null}
            <MenuItem onClick={() => setSettingsOpen(true)}>{gt`Room settings…`}</MenuItem>
            <MenuSeparator />
            <MenuItem
              variant="destructive"
              onClick={() => (owed ? setConfirmArchive(true) : void archive())}
            >
              {child ? gt`Archive discussion` : owed ? gt`Archive room…` : gt`Archive room`}
            </MenuItem>
          </>
        ) : null}
      </MenuPopup>
    </Menu>
  );
  const roomActions = !detail ? null : archived || !canOperate ? (
    roomOptions
  ) : (
    <div className="flex items-center gap-1.5">
      <Popover>
        <PopoverTrigger
          openOnHover
          render={<Button size="xs" variant="ghost-muted" data-matter-room-budget="" />}
        >
          <span className="max-sm:sr-only">
            <T>Bot turns used</T>
          </span>
          <span className="text-foreground tabular-nums">{`${detail.room.used}/${detail.room.maxMessages}`}</span>
        </PopoverTrigger>
        <PopoverPopup side="bottom" align="end" className="max-w-76">
          <div className="grid gap-2">
            <PopoverTitle>
              <T>Bot turn limits</T>
            </PopoverTitle>
            <p>
              {gt`Each bot asked to answer uses a turn, even before it replies. Your next message or Continue starts the count again.`}
            </p>
            <p className="text-muted-foreground">
              {gt`When a bot is asked to answer past Replies per send (${{ replies: detail.room.maxMessages }}) or Rounds per send (${{ rounds: detail.room.maxRounds }}), its reply waits and the room pauses.`}
            </p>
            <Button
              size="xs"
              variant="outline"
              className="justify-self-start"
              onClick={() => setSettingsOpen(true)}
            >
              <T>Change limits…</T>
            </Button>
          </div>
        </PopoverPopup>
      </Popover>
      {roomOptions}
    </div>
  );

  const actions =
    detail && (postPins.ids.size > 0 || pinsOpen) ? (
      <div className="flex items-center gap-1.5">
        <MatterBotRoomPins
          open={pinsOpen}
          searchInput={searchInput}
          onOpenChange={setPinsOpen}
          pins={postPins}
          messages={messages}
          bots={[...(bots.data ?? []), ...(retiredBots.data ?? [])]}
          onReveal={(id, keyboard) => findRoom.current?.reveal(id, keyboard)}
          onUnpin={(id) => setPinned(postPins.key(id), false)}
        />
        {roomActions}
      </div>
    ) : (
      roomActions
    );

  return (
    <MatterInsetPage label={title} breadcrumb={breadcrumb} actions={actions}>
      {!config || !environmentId ? (
        <RoomMessage title={gt`Connecting…`} />
      ) : room.error && !detail ? (
        <RoomMessage
          warning
          title={gt`This room isn't available`}
          description={matterBotErrorMessage(room.error)}
        />
      ) : !detail ? (
        <div className="grid flex-1 place-items-center" role="status" aria-label={gt`Loading`}>
          <Spinner />
        </div>
      ) : (
        <>
          <ReactionPopup reactions={reactions} />
          <RoomTranscript
            reactions={reactions}
            onDecision={onDecision}
            findRoom={findRoom}
            searchInput={searchInput}
            environmentId={environmentId}
            config={config}
            detail={detail}
            current={current}
            onReply={detail.acceptsContext && canOperate && !archived ? reply : undefined}
            onRetry={
              editable && !changing
                ? (delivery, name) =>
                    setConfirm({
                      name,
                      input: {
                        action: "retry",
                        botId: delivery.botId,
                        deliveryId: delivery.id,
                        revision: controls.revision,
                        confirm: true,
                      },
                    })
                : undefined
            }
            messages={messages}
            pinnedIds={postPins.ids}
            pinsOpen={pinsOpen}
            onPin={(id, pinned) => setPinned(postPins.key(id), pinned)}
            sent={optimistic.at(-1)?.id ?? null}
            members={members}
            allBots={bots.data ?? []}
            retired={retiredBots.data ?? []}
            pagerRef={pagerRef}
          />
          {!canOperate || !canRead || !sessionId ? (
            <div className="mbr-composer-wrap">
              <div className="mbr-archived" role="status">
                <p>
                  <T>Read only</T>
                </p>
              </div>
            </div>
          ) : archived ? (
            <div className="mbr-composer-wrap">
              <div className="mbr-archived" role="status" data-matter-room-archived="">
                <ArchiveIcon aria-hidden />
                <p>
                  {child
                    ? gt`This discussion is archived. Restore it to send messages.`
                    : gt`This room is archived. Restore it to send messages.`}
                </p>
                <Button size="xs" onClick={() => void restore()}>
                  {child ? gt`Restore discussion` : gt`Restore room`}
                </Button>
              </div>
            </div>
          ) : (
            <RoomComposer
              config={config}
              environmentId={environmentId}
              sessionId={sessionId}
              detail={detail}
              input={composerInput}
              held={held}
              heldIds={heldDeliveries.map((d) => d.id)}
              answering={answering}
              needsYou={needsYou}
              pagerRef={pagerRef}
              online={connected && live}
              ready={current && bots.data !== null}
              onStale={reload}
              allBots={bots.data ?? []}
              members={active}
              onHold={onHold}
              paused={paused}
              retired={retired}
              onOpenSettings={() => setSettingsOpen(true)}
              onSent={posted}
            />
          )}
          <AlertDialog
            open={confirm !== null && editable}
            onOpenChange={(open) => {
              if (!open) setConfirm(null);
            }}
          >
            <AlertDialogPopup className="max-w-md">
              <AlertDialogHeader>
                <AlertDialogTitle>
                  {confirm?.input.action === "retry"
                    ? gt`Retry ${{ name: confirm.name }}’s reply?`
                    : confirm?.input.applyToRoom
                      ? gt`Hold ${{ name: confirm.name }} in all discussions?`
                      : gt`Hold ${{ name: confirm?.name ?? "" }} here?`}
                </AlertDialogTitle>
                <AlertDialogDescription>
                  {confirm?.input.action === "retry"
                    ? gt`Only this bot gets the message again. It may repeat earlier actions. If the room reaches its limit, the retry waits for Continue.`
                    : confirm?.input.applyToRoom
                      ? gt`This bot stops working in all discussions in this room and loses its waiting replies. Resume allows new messages only.`
                      : gt`This bot stops working here and loses its waiting replies. After you resume, it answers new messages only. Other chats stay active.`}
                </AlertDialogDescription>
              </AlertDialogHeader>
              <AlertDialogFooter>
                <AlertDialogClose render={<Button variant="outline" />}>
                  <T>Cancel</T>
                </AlertDialogClose>
                <Button
                  onClick={() => {
                    if (confirm) void control(confirm.input);
                    setConfirm(null);
                  }}
                >
                  {confirm?.input.action === "retry"
                    ? gt`Retry reply`
                    : confirm?.input.applyToRoom
                      ? gt`Hold in room`
                      : gt`Hold here`}
                </Button>
              </AlertDialogFooter>
            </AlertDialogPopup>
          </AlertDialog>
          <AlertDialog open={confirmExport} onOpenChange={setConfirmExport}>
            <AlertDialogPopup className="max-w-md">
              <AlertDialogHeader>
                <AlertDialogTitle>{gt`Export conversation?`}</AlertDialogTitle>
                <AlertDialogDescription>
                  {canExport
                    ? gt`Download this room’s saved messages as Markdown. Attachments are listed by name only.`
                    : gt`Wait for the full conversation to load before exporting.`}
                </AlertDialogDescription>
              </AlertDialogHeader>
              <AlertDialogFooter>
                <AlertDialogClose render={<Button variant="outline" />}>
                  <T>Cancel</T>
                </AlertDialogClose>
                <Button disabled={!canExport} onClick={exportRoom}>{gt`Download Markdown`}</Button>
              </AlertDialogFooter>
            </AlertDialogPopup>
          </AlertDialog>
          <AlertDialog
            open={confirmArchive && canOperate && !archived}
            onOpenChange={setConfirmArchive}
          >
            <AlertDialogPopup className="max-w-md" data-matter-room-archive-confirm="">
              <AlertDialogHeader>
                <AlertDialogTitle>
                  {child
                    ? gt`Archive this discussion?`
                    : working
                      ? gt`Archive this room while bots are working?`
                      : gt`Archive this room with replies waiting?`}
                </AlertDialogTitle>
                <AlertDialogDescription>
                  {[
                    answering.length > 0
                      ? gt`Replies are still on the way from ${{ names: namesOf(answering, bots.data ?? []) }}.`
                      : null,
                    held.length > 0
                      ? gt`Replies from ${{ names: namesOf(held, bots.data ?? []) }} are waiting for Continue.`
                      : null,
                    answering.length + held.length === 0 ? gt`Replies are still owed here.` : null,
                    working
                      ? gt`Archiving stops that work and drops those replies.`
                      : gt`Archiving drops those replies.`,
                    gt`The transcript stays. You can restore it from the archive in Crew.`,
                  ]
                    .filter((line) => line !== null)
                    .join(" ")}
                </AlertDialogDescription>
              </AlertDialogHeader>
              <AlertDialogFooter>
                <AlertDialogClose render={<Button variant="outline" />}>
                  <T>Keep room</T>
                </AlertDialogClose>
                <Button
                  variant="destructive"
                  onClick={() => {
                    setConfirmArchive(false);
                    void archive(true);
                  }}
                >
                  {working
                    ? gt`Stop and archive`
                    : child
                      ? gt`Archive discussion`
                      : gt`Archive room`}
                </Button>
              </AlertDialogFooter>
            </AlertDialogPopup>
          </AlertDialog>
          {goalOpen && canRead && canOperate && sessionId && !archived ? (
            <MatterRoomGoal
              config={config}
              environmentId={environmentId}
              sessionId={sessionId}
              sendKey={sendKey}
              detail={detail}
              members={active}
              current={goalCurrent}
              ready={goalReady}
              pending={pendingGoal}
              busy={goalBusy}
              onClose={() => setGoalOpen(false)}
              onRefresh={reload}
              onSent={posted}
            />
          ) : null}
          {settingsOpen && canOperate && !archived && bots.data ? (
            <MatterBotRoomSettingsDialog
              config={config}
              room={detail.room}
              bots={bots.data}
              onClose={() => setSettingsOpen(false)}
              onRefresh={reload}
            />
          ) : null}
        </>
      )}
    </MatterInsetPage>
  );
}

const AVAILABILITY_TONE: Record<RoomAvailability, string | undefined> = {
  active: "success",
  held: "warning",
  paused: "warning",
  retired: undefined,
};

/** Who is in the room and whether a message reaches them, behind one button at every width. */
function RoomMembers({
  linked,
  environmentId,
  roster,
  changing,
  onChange,
}: {
  environmentId: EnvironmentId;
  linked: boolean;
  roster: ReturnType<typeof roomRoster<MatterBot>>;
  changing: boolean;
  onChange: ((bot: MatterBot, held: boolean) => void) | undefined;
}) {
  const gt = useGT();
  const [open, setOpen] = useState(false);
  const words: Record<RoomAvailability, string> = {
    active: gt`Active`,
    held: gt`On hold`,
    paused: gt`Paused`,
    retired: gt`Retired`,
  };
  const count = roster.length;
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        openOnHover
        render={
          <Button
            size="xs"
            variant="ghost-muted"
            className="shrink-0"
            aria-label={gt`${{ count }} members`}
            data-matter-room-members=""
          />
        }
      >
        <UsersIcon />
        <span>
          <span className="text-foreground tabular-nums">{count}</span>
          <span className="max-lg:hidden">
            {" "}
            <T>members</T>
          </span>
        </span>
      </PopoverTrigger>
      <PopoverPopup side="bottom" align="start" width="md">
        <PopoverTitle>
          <T>Members</T>
        </PopoverTitle>
        <ul className="mbr-roster" data-matter-room-roster="">
          {roster.map(({ id, bot, availability }) => (
            <li key={id}>
              <span className="mbr-roster-face">
                {bot ? (
                  <MatterBotAvatar avatar={bot.avatar} identity={bot.id} size={24} still />
                ) : null}
              </span>
              <span className="mbr-roster-who">
                <span className="mbr-roster-name">{bot?.name ?? gt`Former member`}</span>
                {bot ? <span className="mbr-roster-handle">{`@${bot.handle}`}</span> : null}
              </span>
              <span className="mk-pill" data-dot="" data-tone={AVAILABILITY_TONE[availability]}>
                {words[availability]}
              </span>
              {bot?.grants.browser && availability !== "retired" && availability !== "paused" ? (
                <Button
                  size="icon-xs"
                  variant="ghost-muted"
                  aria-label={gt`Open ${{ name: bot.name }}’s computer`}
                  title={gt`Open ${{ name: bot.name }}’s computer`}
                  render={
                    <Link
                      to="/bots/matter/$botId"
                      params={{ botId: bot.id }}
                      search={{ environmentId, tab: "computer" }}
                    />
                  }
                >
                  <MonitorIcon />
                </Button>
              ) : null}
              {onChange && bot && (availability === "active" || availability === "held") ? (
                <Button
                  size="xs"
                  variant="ghost"
                  disabled={changing}
                  aria-label={
                    linked
                      ? availability === "held"
                        ? gt`Resume ${{ name: bot.name }} in room`
                        : gt`Hold ${{ name: bot.name }} in room`
                      : availability === "held"
                        ? gt`Resume ${{ name: bot.name }} here`
                        : gt`Hold ${{ name: bot.name }} here`
                  }
                  onClick={() => {
                    if (availability !== "held") setOpen(false);
                    onChange(bot, availability === "held");
                  }}
                >
                  {availability === "held" ? gt`Resume` : gt`Hold`}
                </Button>
              ) : null}
            </li>
          ))}
        </ul>
        {linked && (
          <p className="mbr-roster-note">
            <T>Hold and Resume apply to all discussions in this room.</T>
          </p>
        )}
        {roster.some(
          (member) => member.availability === "retired" || member.availability === "paused",
        ) ? (
          <p className="mbr-roster-note">
            <T>Paused and retired bots don't get messages.</T>
          </p>
        ) : null}
      </PopoverPopup>
    </Popover>
  );
}

const time = new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" });

function RoomTranscript({
  reactions,
  onDecision,
  findRoom,
  searchInput,
  environmentId,
  config,
  detail,
  current,
  onReply,
  onRetry,
  messages,
  pinnedIds,
  pinsOpen,
  onPin,
  sent,
  members,
  allBots,
  retired,
  pagerRef,
}: {
  environmentId: EnvironmentId;
  config: MatterApiConfig;
  reactions: MessageReactions | null;
  onDecision: DecisionListener;
  findRoom: RefObject<RoomFind | null>;
  searchInput: RefObject<HTMLInputElement | null>;
  detail: MatterBotRoomDetail;
  current: boolean;
  onReply: ((message: MatterBotRoomMessage) => void) | undefined;
  onRetry: ((delivery: MatterBotRoomDelivery, name: string) => void) | undefined;
  messages: readonly MatterBotRoomMessage[];
  pinnedIds: ReadonlySet<string>;
  pinsOpen: boolean;
  onPin: (id: string, pinned: boolean) => void;
  /** The last message sent from this window, or null before the first. */
  sent: string | null;
  members: Bot[];
  allBots: Bot[];
  /** Retired bots, for the names of past speakers and recipients. */
  retired: readonly MatterBot[];
  pagerRef: { current: RoomPager | null };
}) {
  const gt = useGT();
  const scroller = useRef<HTMLDivElement>(null);
  const stick = useRef(true);
  /** A quote or pin jump flashes the source once. */
  const [flash, setFlash] = useState<string | null>(null);
  /** How many messages there were when the reader left the end; null while they are at it. */
  const [leftAt, setLeftAt] = useState<number | null>(null);
  const [search, setSearch] = useState<{ top: number; count: number } | null>(null);
  const previousFocus = useRef<HTMLElement | null>(null);
  const openSearch = () => {
    if (search) {
      searchInput.current?.focus();
      searchInput.current?.select();
      return;
    }
    const el = scroller.current;
    if (!el) return;
    stick.current = false;
    previousFocus.current =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setSearch({ top: el.scrollTop, count: messages.length });
  };
  const openFromShortcut = useEffectEvent(openSearch);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the inset room owns chat's Find key while its surface is focused
  useEffect(
    () =>
      registerCommands(
        {
          "chat.find": (event) => {
            const page = scroller.current?.closest("[data-matter-inset-page]");
            if (!page?.contains(document.activeElement) && document.activeElement !== document.body)
              return false;
            event.preventDefault();
            event.stopPropagation();
            openFromShortcut();
          },
        },
        { capture: true },
      ),
    [],
  );
  const closeSearch = () => {
    const el = scroller.current;
    if (!search || !el) return;
    el.scrollTop = search.top;
    stick.current =
      leftAt === null &&
      (search.count === messages.length || el.scrollHeight - el.clientHeight - search.top < 48);
    if (!stick.current && leftAt === null) setLeftAt(search.count);
    setSearch(null);
    const previous = previousFocus.current;
    previousFocus.current = null;
    if (el.parentElement?.contains(document.activeElement)) {
      const target =
        previous?.isConnected && previous !== document.body
          ? previous
          : el.closest<HTMLElement>("[data-app-modal]");
      target?.focus({ preventScroll: true });
    }
  };
  const [firstUnread] = useState(detail.room.read?.firstUnreadSeq);
  const acknowledged = useRef(0);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Only acknowledge replies at the visible end of the active window.
  useEffect(() => {
    const { id, read, lastSeq } = detail.room;
    if (
      search ||
      pinsOpen ||
      !read?.unreadCount ||
      leftAt !== null ||
      detail.messages.at(-1)?.seq !== lastSeq
    )
      return;
    const acknowledge = () => {
      const el = scroller.current;
      if (
        !el ||
        !stick.current ||
        acknowledged.current >= lastSeq ||
        !document.hasFocus() ||
        document.visibilityState !== "visible" ||
        !el.clientHeight ||
        el.scrollHeight - el.scrollTop - el.clientHeight >= 48
      )
        return;
      acknowledged.current = lastSeq;
      void matterBotRoomsApi.markRead(config, id, lastSeq).then(
        () => bumpMatterBotRooms(),
        () => {
          if (acknowledged.current === lastSeq) acknowledged.current = 0;
        },
      );
    };
    acknowledge();
    window.addEventListener("focus", acknowledge);
    document.addEventListener("visibilitychange", acknowledge);
    return () => {
      window.removeEventListener("focus", acknowledge);
      document.removeEventListener("visibilitychange", acknowledge);
    };
  }, [config, detail, leftAt, search, pinsOpen]);
  const answering =
    detail.room.archivedAt || detail.room.state === "stopped"
      ? []
      : detail.deliveries.filter((d) => d.state === "pending" || d.state === "dispatched");
  const goals = new Map(detail.goals?.map((goal) => [goal.messageId, goal]));
  const unanswered = detail.deliveries.filter(
    (d) => d.state === "interrupted" || d.state === "failed",
  );
  const botFor = (id: string) => allBots.find((b) => b.id === id);
  const formerFor = (id: string) => retired.find((b) => b.id === id);
  const nameOf = (id: string) => (botFor(id) ?? formerFor(id))?.name;
  /** Who a past message went to, from the ids saved with it. */
  const audience = (ids: readonly string[]) => {
    const { names, former } = roomAudienceNames(ids, nameOf);
    if (former === 1) names.push(gt`a former member`);
    else if (former > 1) names.push(gt`${{ count: former }} former members`);
    return names.join(", ");
  };
  const reveal = useStableCallback((id: string, byKeyboard: boolean) => {
    const log = scroller.current;
    const target = log?.ownerDocument.getElementById(`mbr-${id}`);
    if (!log || !target || !log.contains(target)) return;
    const still = pinsOpen || window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    // Focus goes with the jump, so Tab and a screen reader continue from the source.
    target.focus({ preventScroll: true });
    scrollToRoomPost(log, target, still ? "instant" : "smooth");
    // A keyboard jump wears the focus ring for as long as it stays; only a pointer jump flashes.
    if (!byKeyboard) setFlash(id);
    return target;
  });
  useImperativeHandle(findRoom, () => ({ open: openSearch, close: closeSearch, reveal }));
  const quoteFor = (parent: MatterBotRoomMessage | null | undefined) => {
    if (!parent) return null;
    const author =
      parent.speaker === "user" ? gt`You` : (nameOf(parent.speaker) ?? gt`Former member`);
    const excerpt = extractReplyExcerpt(parent.text);
    return (
      <button
        type="button"
        className="mbr-quote"
        data-matter-reply-header=""
        onClick={(event) => reveal(parent.id, event.detail === 0)}
        aria-label={gt`Go to the message this answers, from ${{ author }}: ${{ excerpt }}`}
      >
        <ReplyIcon aria-hidden data-matter-reply-header-icon="" />
        <span data-matter-reply-header-author="">{author}</span>
        <span aria-hidden data-matter-reply-header-sep="">
          ·
        </span>
        <span data-matter-reply-header-excerpt="">{excerpt}</span>
      </button>
    );
  };
  const last = messages.at(-1)?.id ?? "";
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- keeps the newest message in view while the reader is at the bottom
  useLayoutEffect(() => {
    const el = scroller.current;
    if (el && stick.current) el.scrollTop = el.scrollHeight;
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- a new message or typing row is what grows the log
  }, [last, answering.length]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a message sent from this window comes into view wherever the reader was, as in a chat; one sent from another window waits behind Scroll to end
  useLayoutEffect(() => {
    const el = scroller.current;
    if (!el || sent === null) return;
    stick.current = true;
    el.scrollTop = el.scrollHeight;
  }, [sent]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Position a long unread section at its first reply before the reader reaches the end.
  useLayoutEffect(() => {
    if (firstUnread == null) return;
    const el = scroller.current;
    const marker = el?.querySelector("[data-matter-unread]");
    if (!el || !marker || marker.getBoundingClientRect().top >= el.getBoundingClientRect().top)
      return;
    stick.current = false;
    el.scrollTop += marker.getBoundingClientRect().top - el.getBoundingClientRect().top - 12;
  }, [firstUnread]);
  const measured = useRef({ log: 0, viewport: 0 });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a resize observer: a narrower window or a taller composer moves the end of the log, and a reader who was there stays there
  useEffect(() => {
    const el = scroller.current;
    if (!el) return;
    return observeResize(el.firstElementChild ? [el, el.firstElementChild] : el, () => {
      if (logResized(measured, el) && stick.current) el.scrollTop = el.scrollHeight;
    });
  }, []);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- hands the composer chat's Page Up/Down pager for this log
  useEffect(() => {
    const controller = createPageScrollController({
      getContainer: () => scroller.current,
      getScrollPaddingBottomPx: () => 0,
    });
    pagerRef.current = controller;
    return () => {
      controller.dispose();
      if (pagerRef.current === controller) pagerRef.current = null;
    };
  }, [pagerRef]);
  const scrollToEnd = () => {
    const el = scroller.current;
    if (!el) return;
    // A pointer never focuses the button; from the keyboard, focus goes on to the newest message
    // instead of being lost when the button leaves.
    if (document.activeElement?.matches("[data-scroll-to-end]")) {
      document.getElementById(`mbr-${last}`)?.focus({ preventScroll: true });
    }
    stick.current = true;
    const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    el.scrollTo({ top: el.scrollHeight, behavior: still ? "instant" : "smooth" });
  };
  const arrived = leftAt === null ? 0 : messages.length - leftAt;
  return (
    <div
      className="mbr-transcript"
      data-away={leftAt === null || search ? undefined : ""}
      onKeyDown={(event) => {
        if (
          search &&
          event.key === "Escape" &&
          !event.defaultPrevented &&
          !event.nativeEvent.isComposing &&
          event.currentTarget.contains(event.target as Node)
        ) {
          event.preventDefault();
          event.stopPropagation();
          closeSearch();
        }
      }}
    >
      {search ? (
        <MatterBotRoomSearch
          input={searchInput}
          scroller={scroller}
          messages={messages}
          bots={[...allBots, ...retired]}
          partial={detail.messages.length < detail.room.lastSeq}
          onClose={closeSearch}
        />
      ) : null}
      <div
        ref={scroller}
        className="mbr-scroll"
        onScroll={(event) => {
          if (search) return;
          const el = event.currentTarget;
          // A reflow can scroll the log by itself; that is not the reader leaving the end.
          if (logResized(measured, el) && stick.current) {
            el.scrollTop = el.scrollHeight;
            setLeftAt(null);
            return;
          }
          const atEnd = el.scrollHeight - el.scrollTop - el.clientHeight < 48;
          stick.current = atEnd;
          setLeftAt((was) => (atEnd ? null : (was ?? messages.length)));
        }}
      >
        <ol
          className="mbr-log"
          aria-label={gt`Room transcript`}
          aria-live="polite"
          data-empty={messages.length === 0 || undefined}
          onAnimationEnd={(event) => {
            if (event.animationName.startsWith("mbr-flash")) setFlash(null);
          }}
        >
          {messages.length === 0 ? (
            <li className="mbr-empty">
              {members.length ? <MatterBotRoomFaces bots={members} size={44} /> : null}
              <p className="mbr-empty-title">{detail.room.title}</p>
              <p className="mbr-empty-text">
                {detail.room.defaultResponder && detail.room.defaultResponder !== "everyone"
                  ? gt`Use @handle to ask one bot or @all to ask all active bots. All members can read the conversation.`
                  : gt`All active bots get a message without an @mention. Use @handle to ask one bot; bots hand work to each other the same way.`}
              </p>
            </li>
          ) : null}
          {messages.map((message, index) => {
            const previous = messages[index - 1];
            const grouped =
              previous?.speaker === message.speaker &&
              Date.parse(message.createdAt) - Date.parse(previous.createdAt) < 5 * 60_000;
            // A missed answer sits under the message it was owed to, on its recipient line's inset.
            const missed = unanswered
              .filter((d) => d.messageId === message.id)
              .map((delivery) => {
                const bot = botFor(delivery.botId);
                return bot ? (
                  <span key={delivery.id} className="mbr-to" data-missed="">
                    {delivery.state === "interrupted"
                      ? gt`${{ name: bot.name }}’s reply was interrupted.`
                      : gt`${{ name: bot.name }} didn't answer.`}{" "}
                    <MissedTurnLink
                      environmentId={environmentId}
                      room={detail.room}
                      bot={bot}
                      delivery={delivery}
                      current={current}
                    />
                    {onRetry && bot.enabled && canRetryRoomDelivery(detail.room, delivery) ? (
                      <Button
                        variant="ghost"
                        size="xs"
                        aria-label={gt`Retry ${{ name: bot.name }}’s reply`}
                        onClick={() => onRetry(delivery, bot.name)}
                      >
                        <T>Retry</T>
                      </Button>
                    ) : null}
                  </span>
                ) : null;
              });
            const quote = quoteFor(roomReplySource(messages, index));
            const pinned = pinnedIds.has(message.id);
            const pinLabel = pinned ? gt`Unpin message` : gt`Pin message on this device`;
            const controls =
              message.roomId === detail.room.id && detail.messages[index] === message
                ? reactions
                : null;
            const chips = controls?.byMessage.has(message.id) ? (
              <ReactionChips reactions={controls} messageId={message.id} />
            ) : null;
            const actions = (
              <div
                className={
                  message.speaker === "user"
                    ? "absolute end-full top-1 flex pe-1"
                    : "absolute end-0 top-0 flex"
                }
              >
                {controls?.toggle ? (
                  <span className="flex pointer-fine:opacity-0 group-hover/post:opacity-100 group-focus-within/post:opacity-100 has-aria-expanded:opacity-100">
                    <ReactionPicker reactions={controls} messageId={message.id} />
                  </span>
                ) : null}
                <span
                  className={
                    pinned
                      ? "flex"
                      : "flex pointer-fine:opacity-0 group-hover/post:opacity-100 group-focus-within/post:opacity-100"
                  }
                >
                  <SharedTooltipTrigger
                    label={pinLabel}
                    render={
                      <Button
                        size="icon-xs"
                        variant="ghost-muted"
                        aria-label={pinLabel}
                        onClick={() => onPin(message.id, !pinned)}
                      />
                    }
                  >
                    <PinIcon
                      className={pinned ? "fill-current text-(--mk-accent)" : undefined}
                      aria-hidden
                    />
                  </SharedTooltipTrigger>
                </span>
                {onReply ? (
                  <span className="flex pointer-fine:opacity-0 group-hover/post:opacity-100 group-focus-within/post:opacity-100">
                    <SharedTooltipTrigger
                      label={gt`Reply`}
                      render={
                        <Button
                          size="icon-xs"
                          variant="ghost-muted"
                          aria-label={gt`Reply`}
                          onClick={() => onReply(message)}
                        />
                      }
                    >
                      <ReplyIcon aria-hidden />
                    </SharedTooltipTrigger>
                  </span>
                ) : null}
              </div>
            );
            const goal = goals.get(message.id);
            const coordinatorId = message.goalCoordinatorId ?? goal?.coordinatorId;
            const sentTo =
              message.speaker === "user"
                ? roomMessageAudience(message.recipients, detail.room.memberIds)
                : null;
            return message.speaker === "user" ? (
              <li
                key={message.id}
                className="mbr-msg group/post"
                data-user=""
                data-grouped={grouped || undefined}
                id={`mbr-${message.id}`}
                tabIndex={-1}
                data-flash={flash === message.id || undefined}
              >
                <span className="sr-only">{gt`You`}</span>
                <div
                  className={
                    controls?.toggle
                      ? "mbr-bubble max-w-[min(80%,560px,calc(100%_-_5.75rem))]!"
                      : "mbr-bubble"
                  }
                >
                  {actions}
                  {quote}
                  <ChatMarkdown text={message.text} cwd={undefined} />
                  {message.attachments?.length ? (
                    <MatterBotRoomFiles environmentId={environmentId} files={message.attachments} />
                  ) : null}
                </div>
                {chips}
                {coordinatorId ? (
                  <RoomGoalStatus
                    coordinator={nameOf(coordinatorId) ?? gt`a former member`}
                    goal={goal}
                  />
                ) : sentTo ? (
                  <span className="mbr-to">{gt`to ${{ names: audience(sentTo) }}`}</span>
                ) : null}
                {missed}
              </li>
            ) : (
              <Fragment key={message.id}>
                {message.seq === firstUnread ? (
                  <li
                    className="flex items-center gap-2 text-muted-foreground text-xs font-medium"
                    data-matter-unread=""
                  >
                    <span className="h-px flex-1 bg-border" />
                    <T>New replies</T>
                    <span className="h-px flex-1 bg-border" />
                  </li>
                ) : null}
                <BotMessage
                  environmentId={environmentId}
                  message={message}
                  bot={botFor(message.speaker)}
                  former={formerFor(message.speaker)}
                  grouped={grouped && message.seq !== firstUnread}
                  flash={flash === message.id}
                  handedTo={message.recipients.length > 0 ? audience(message.recipients) : null}
                  quote={quote}
                  actions={actions}
                  chips={chips}
                  actionCount={1 + Number(!!onReply) + Number(!!controls?.toggle)}
                  missed={missed}
                />
              </Fragment>
            );
          })}
          {answering.map((delivery) => {
            const bot = members.find((member) => member.id === delivery.botId);
            return bot ? (
              <RoomDelivery
                onDecision={onDecision}
                key={delivery.id}
                environmentId={environmentId}
                bot={bot}
                delivery={delivery}
                room={detail.room}
                current={current}
                quote={
                  delivery.messageId === last
                    ? null
                    : quoteFor(messages.find((message) => message.id === delivery.messageId))
                }
              />
            ) : null;
          })}
        </ol>
      </div>
      {/* Chat's own button: a quote jump or reading back leaves newer replies below the fold. */}
      {leftAt === null || search ? null : (
        <ScrollToEndButton
          bottom={4}
          summary={
            arrived > 0
              ? gt`${plural(
                  { count: arrived },
                  {
                    one: gtPart`${{ count: arrived }} new message`,
                    other: gtPart`${{ count: arrived }} new messages`,
                  },
                )}`
              : null
          }
          onScrollToEnd={scrollToEnd}
        />
      )}
    </div>
  );
}

interface DeliveryProps {
  environmentId: EnvironmentId;
  room: MatterBotRoom;
  bot: Bot;
  delivery: MatterBotRoomDelivery;
  current: boolean;
}

function useRoomDeliveryChat({ environmentId, room, bot, delivery, current }: DeliveryProps) {
  const ref = roomDeliveryThread(environmentId, room, bot, delivery, current);
  const shell = useQuietThreadShell(ref);
  const main = useQuietThreadShell(
    ref && bot.mainThreadId && ref.threadId !== bot.mainThreadId
      ? { environmentId, threadId: bot.mainThreadId }
      : null,
  );
  return ref
    ? roomDeliveryChat(
        ref,
        room.id,
        bot.id,
        shell,
        ref.threadId === bot.mainThreadId ? shell : main,
        bot.projectId,
      )
    : null;
}

function MissedTurnLink(props: DeliveryProps) {
  const gt = useGT();
  const chat = useRoomDeliveryChat(props);
  if (!chat) return null;
  return (
    <Link
      to="/$environmentId/$threadId"
      params={buildThreadRouteParams(chat.ref)}
      onClick={() =>
        requestMatterMessageReveal({
          ...chat.ref,
          messageId: MessageId.make(`matter-room:${props.delivery.id}`),
        })
      }
    >
      {gt`View ${{ name: props.bot.name }}'s turn`}
    </Link>
  );
}

function RoomDelivery(props: DeliveryProps & { quote: ReactNode; onDecision: DecisionListener }) {
  const gt = useGT();
  const { bot, delivery, quote, onDecision } = props;
  const decisionRef = useStableCallback((node: HTMLSpanElement | null) =>
    onDecision(delivery.id, node !== null),
  );
  const target = useRoomDeliveryChat(props);
  const chat = target?.source;
  const pending = chat?.pendingRuntimeRequest;
  // Only mount chat detail for a possible decision.
  const candidate =
    target &&
    chat &&
    pending &&
    pending.blocking !== false &&
    !pending.userOnly &&
    pending.kind !== "auth_refresh" &&
    pending.kind !== "dynamic_tool_call" &&
    (chat.activeRunId === delivery.runId ||
      (!chat.activeRunId && (chat.activityRunStatus ?? chat.status) === "waiting"))
      ? target.ref
      : null;
  const detail = useQuietThreadProjection(candidate);
  const status = useThreadStatus(candidate);
  const error = useThreadError(candidate);
  const decision =
    target && candidate && pending && status === "live" && !error && detail
      ? roomDeliveryDecision(target, delivery, pending, detail)
      : null;
  const typing = !!chat && !pending && chat.activeRunId === delivery.runId;
  const hasDecision = !!(decision && candidate);
  const waitingPresence = useMatterPresence(!hasDecision && !typing ? ["waiting"] : [], (k) => k);
  const typingPresence = useMatterPresence(!hasDecision && typing ? ["typing"] : [], (k) => k);
  if (hasDecision && waitingPresence.entries.some((entry) => entry.phase === "exit")) {
    waitingPresence.exited("waiting");
  }
  return (
    <li className="mbr-msg" data-typing={typing ? "" : undefined}>
      <span className="mbr-av">
        <MatterBotAvatar
          avatar={bot.avatar}
          identity={bot.id}
          activity={decision ? "needs-you" : typing ? "working" : "waiting"}
          size={26}
        />
      </span>
      <div className="mbr-body">
        <div className="mbr-meta flex-wrap">
          <span className="mbr-who wrap-anywhere" aria-hidden={typing}>
            {bot.name}
          </span>
          {decision && candidate ? (
            <span
              className="mbr-to flex flex-wrap items-center gap-2"
              data-missed=""
              ref={decisionRef}
              data-matter-room-needs-you=""
            >
              <span className="mk-pill" data-dot="" data-tone="warning">
                {decision === "approval" ? gt`Needs approval` : gt`Needs your input`}
              </span>
              <Link
                to="/$environmentId/$threadId"
                params={buildThreadRouteParams(candidate)}
                aria-description={gt`Needs you before it can answer.`}
                aria-label={
                  decision === "approval"
                    ? gt`Review approval for ${{ name: bot.name }}`
                    : gt`Answer ${{ name: bot.name }}’s question`
                }
              >
                {decision === "approval" ? gt`Review approval` : gt`Answer question`}
              </Link>
            </span>
          ) : (
            waitingPresence.entries.map(({ key, phase }) => (
              <span
                key={key}
                className="mbr-to mbr-waiting"
                data-presence={phase === "steady" ? undefined : phase}
                aria-hidden={phase === "exit" || undefined}
                ref={(el) => {
                  if (phase === "enter" || phase === "exit") {
                    endWithoutAnimation(
                      el,
                      phase === "enter" ? "mbr-waiting-in" : "mbr-waiting-out",
                      () =>
                        phase === "enter"
                          ? waitingPresence.entered(key)
                          : waitingPresence.exited(key),
                    );
                  }
                }}
                onAnimationEnd={(event) => {
                  if (event.target !== event.currentTarget) return;
                  if (phase === "enter" && event.animationName === "mbr-waiting-in")
                    waitingPresence.entered(key);
                  else if (phase === "exit" && event.animationName === "mbr-waiting-out")
                    waitingPresence.exited(key);
                }}
              >
                {gt({ context: "bot state" })`Waiting`}
              </span>
            ))
          )}
        </div>
        {quote}
        {!hasDecision && typing ? (
          <span className="sr-only">{gt`${{ name: bot.name }} is answering`}</span>
        ) : null}
        {typingPresence.entries.map(({ key, phase }) => (
          <span
            key={key}
            className="mbr-dots-row"
            data-presence={phase === "steady" ? undefined : phase}
            ref={(el) =>
              attachPresenceMotion(
                el,
                phase === "enter" ? "open" : phase === "exit" ? "close" : null,
                phase === "enter" ? "mbr-dots-open" : "mbr-dots-close",
                phase === "enter" || phase === "exit"
                  ? () =>
                      phase === "enter" ? typingPresence.entered(key) : typingPresence.exited(key)
                  : undefined,
              )
            }
            onAnimationEnd={(event) => {
              if (event.target !== event.currentTarget) return;
              if (phase === "enter" && event.animationName === "mbr-dots-open")
                typingPresence.entered(key);
              else if (phase === "exit" && event.animationName === "mbr-dots-close")
                typingPresence.exited(key);
            }}
          >
            <span className="mbr-dots" ref={observeVisibleAnimation} aria-hidden>
              <i />
              <i />
              <i />
            </span>
          </span>
        ))}
      </div>
    </li>
  );
}

function BotMessage({
  environmentId,
  message,
  bot,
  former,
  grouped,
  flash,
  handedTo,
  quote,
  actions,
  chips,
  actionCount,
  missed,
}: {
  environmentId: EnvironmentId;
  message: MatterBotRoomMessage;
  bot: Bot | undefined;
  /** The speaker when it was retired since: it keeps its face and name, with no chat to open. */
  former: MatterBot | undefined;
  grouped: boolean;
  flash: boolean;
  /** The members this message was handed to, by name. */
  handedTo: string | null;
  quote: ReactNode;
  actions: ReactNode;
  chips: ReactNode;
  actionCount: number;
  missed: ReactNode;
}) {
  const gt = useGT();
  const face = bot ?? former;
  const name = face?.name ?? gt`Former member`;
  return (
    <li
      className="mbr-msg group/post"
      data-grouped={grouped || undefined}
      id={`mbr-${message.id}`}
      tabIndex={-1}
      data-flash={flash || undefined}
    >
      <span className="mbr-av" aria-hidden>
        {face && !grouped ? (
          <MatterBotAvatar avatar={face.avatar} identity={face.id} size={26} still />
        ) : null}
      </span>
      <div
        className={
          actionCount === 3
            ? "mbr-body flex-initial! pe-22 sm:pe-20"
            : actionCount === 2
              ? "mbr-body flex-initial! pe-16 sm:pe-14"
              : "mbr-body flex-initial! pe-8"
        }
      >
        {actions}
        {grouped ? <span className="sr-only">{name}</span> : null}
        {grouped ? null : (
          <div className="mbr-meta">
            {bot ? (
              <Link
                className="mbr-who"
                to="/bots/matter/$botId"
                params={{ botId: bot.id }}
                search={{ environmentId }}
                title={gt`Open ${{ name: bot.name }}'s chat`}
              >
                {bot.name}
              </Link>
            ) : (
              <span className="mbr-who">{name}</span>
            )}
            {former && !bot ? <span className="mbr-tag">{gt`Retired`}</span> : null}
            <time dateTime={message.createdAt}>{time.format(Date.parse(message.createdAt))}</time>
          </div>
        )}
        {quote}
        <div className="mbr-text">
          <ChatMarkdown text={message.text} cwd={undefined} />
        </div>
        {message.attachments?.length ? (
          <MatterBotRoomFiles environmentId={environmentId} files={message.attachments} />
        ) : null}
        {chips}
        {handedTo ? <span className="mbr-to">{gt`handed to ${{ names: handedTo }}`}</span> : null}
        {missed}
      </div>
    </li>
  );
}

/** Whether the log's or its viewport's height changed since the last look, which it records. */
function logResized(measured: { current: { log: number; viewport: number } }, el: HTMLElement) {
  const was = measured.current;
  measured.current = { log: el.scrollHeight, viewport: el.clientHeight };
  return was.log !== el.scrollHeight || was.viewport !== el.clientHeight;
}

function uniqueBots(deliveries: readonly MatterBotRoomDelivery[]) {
  return [...new Set(deliveries.map((d) => d.botId))];
}

function namesOf(ids: readonly string[], bots: readonly Bot[]) {
  return ids
    .map((id) => bots.find((b) => b.id === id)?.name)
    .filter((name): name is string => name !== undefined)
    .join(", ");
}

function RoomComposer({
  sessionId,
  input,
  config,
  environmentId,
  detail,
  held,
  heldIds,
  answering,
  needsYou,
  pagerRef,
  allBots,
  members,
  onHold,
  paused: pausedBots,
  retired,
  ready,
  online,
  onStale,
  onOpenSettings,
  onSent,
}: {
  config: MatterApiConfig;
  sessionId: string;
  input: RefObject<HTMLTextAreaElement | null>;
  /** The host the room is on: its unsent message is kept per room and host. */
  environmentId: EnvironmentId;
  detail: MatterBotRoomDetail;
  held: readonly string[];
  /** The held deliveries behind `held`: a send while paused says it replaces these. */
  heldIds: readonly string[];
  answering: readonly string[];
  needsYou: boolean;
  pagerRef: { current: RoomPager | null };
  allBots: Bot[];
  /** The members a send can reach. */
  members: Bot[];
  /** Members the room skips: paused bots, and how many were retired. */
  paused: Bot[];
  onHold: Bot[];
  retired: number;
  online: boolean;
  ready: boolean;
  /** The server refused a send because the bots changed; read them again. */
  onStale: () => void;
  onOpenSettings: () => void;
  onSent: (message: MatterBotRoomMessage) => void;
}) {
  const gt = useGT();
  const listId = useId();
  const { room, messages, replyRevision } = detail;
  const messageLabel = room.discussion?.linked ? gt`Message the discussion` : gt`Message the room`;
  const checksRecipients = detail.checksRecipients === true;
  const acceptsContext = checksRecipients && detail.acceptsContext === true;
  const {
    key: sendKey,
    sending,
    pending,
    send: submit,
    recover,
    current,
  } = useRoomSendRecovery({
    config,
    environmentId,
    sessionId,
    detail,
    allBots,
    online,
    onStale,
    onSent,
  });
  // The unsent message lives in the chat composer's draft store, so leaving the room keeps it.
  const draftRef = matterBotRoomDraftRef(environmentId, room.id);
  const draft = useComposerThreadDraft(draftRef);
  const { prompt: text, images, files, replyTo } = draft;
  const attachments = [...images, ...files];
  const replyId = replyTo?.citation.messageId;
  const speaker = replyId && messages.find((message) => message.id === replyId)?.speaker;
  const author =
    speaker === "user"
      ? gt`You`
      : speaker
        ? (allBots.find((bot) => bot.id === speaker)?.name ?? gt`Former member`)
        : null;
  const withContext = Boolean(replyId || attachments.length);
  const canInclude = !withContext || acceptsContext;
  const [preparing, setPreparing] = useState(false);
  const picker = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);
  const setText = (next: string) => useComposerDraftStore.getState().setPrompt(draftRef, next);
  const [typed, setTyped] = useState<typeof draft | null>(null);
  const [choice, setChoice] = useState<{
    revision: string;
    draft: typeof draft;
    audience: string;
  } | null>(null);
  const [caret, setCaret] = useState(text.length);
  const [highlight, setHighlight] = useState(0);
  // Escape closes the suggestions until the text or caret first moves on. A draft that comes back
  // ending in a mention starts closed too: nothing was typed yet.
  const [dismissed, setDismissed] = useState<RoomMentionDismissal | null>({
    text,
    caret: text.length,
  });
  /** The text a send was held back for because it mentions no member; sending it again goes. */
  const [warnedFor, setWarnedFor] = useState<string | null>(null);
  const dictationDisabled = !ready || !checksRecipients || sending || preparing || choice !== null;
  const dictationControls = useRef<HTMLDivElement>(null);
  const dictation = useRoomDictation({
    controls: dictationControls,
    draftRef,
    input,
    sendKey,
    current,
    disabled: dictationDisabled,
    onInsert: (cursor) => {
      setTyped(null);
      setWarnedFor(null);
      setCaret(cursor);
      setDismissed(null);
      setHighlight(0);
    },
  });
  const { speech } = dictation;
  const showPill = speech.state.phase !== "idle";
  const attach = async (picked: File[]) => {
    if (
      !acceptsContext ||
      speech.blocksSubmission ||
      !ready ||
      !current() ||
      !picked.length ||
      roomSends.has(sendKey) ||
      preparing
    )
      return;
    setPreparing(true);
    const outcome = await addRoomFiles(draftRef, picked).catch(() => "invalid");
    setPreparing(false);
    if (outcome !== "added") {
      toastManager.add({
        type: "error",
        title: gt`Could not attach files`,
        description:
          outcome === "limit"
            ? gt`Attach up to ${{ count: MATTER_ROOM_FILE_LIMIT }} files per message.`
            : outcome === "oversize"
              ? gt`Files must be 50 MB or smaller.`
              : outcome === "images"
                ? gt`Use smaller images or send fewer at once.`
                : gt`Choose a supported file that isn’t empty.`,
      });
    }
    input.current?.focus();
  };
  const caretPlaced = useRef(false);
  const query = speech.freezesEditor ? undefined : roomMentionQuery(text, caret, dismissed);
  const skipped = onHold.length > 0 || pausedBots.length > 0 || retired > 0;
  const options =
    query === undefined
      ? []
      : [
          ...members.map((m) => ({ id: m.id, handle: m.handle, label: m.name, bot: m })),
          // "Everyone" is only true while every member can receive.
          {
            id: "all",
            handle: "all",
            label: skipped ? gt`All active bots` : gt`Everyone`,
            bot: null,
          },
        ].filter((o) => o.handle.startsWith(query) || o.label.toLowerCase().startsWith(query));
  const body = text.trim();
  const needsModifier = composerRequiresModifier(
    useEnvironmentSettings(environmentId, (settings) => settings.sendShortcut),
    text,
  );
  /** The keys that send, as chat's Send shortcut setting has them. */
  const sendWith = needsModifier
    ? `${isMacPlatform(navigator.platform) ? "⌘" : "Ctrl"} + Enter`
    : "Enter";
  const recipients = matterBotRoomRecipients(
    "user",
    body,
    [...members, ...onHold],
    room.controls?.heldBotIds,
    room.defaultResponder,
  );
  const { unknown } = matterBotRoomMentions(body, members);
  const pausedNames = pausedBots.map((bot) => bot.name).join(", ");
  /** No member can receive a send; false while the bots are still loading. */
  const needsMention =
    members.length > 0 &&
    recipients.length === 0 &&
    room.defaultResponder !== undefined &&
    room.defaultResponder !== "everyone";
  const unknownStop = unknown.length > 0 && /^(?:@\S+\s+\/?stop|\/?stop\s+@\S+)$/i.test(body);
  const nobody = unknownStop || (recipients.length === 0 && (skipped || needsMention));
  const audience =
    unknown.length || typed === draft
      ? JSON.stringify([body, recipients.toSorted(), heldIds.toSorted()])
      : "";
  const warned = unknown.length > 0 && warnedFor === audience && !nobody;
  const toAll = recipients.length >= members.length;
  // "Everyone" is only true while every member can receive; otherwise the names say who does.
  const toEveryone = toAll && !skipped;
  const toNames = namesOf(recipients, members);
  const skippedNote = [
    onHold.length > 0
      ? gt`On hold here: ${{ names: onHold.map((bot) => bot.name).join(", ") }}`
      : null,
    pausedBots.length > 0 ? gt`Paused: ${{ names: pausedNames }}` : null,
    retired > 0 ? gt`Retired: ${{ count: retired }}` : null,
  ]
    .filter((note) => note !== null)
    .join(" · ");
  const complete = (handle: string) => {
    const done = completeRoomMention(text, caret, handle);
    setText(done.text);
    setCaret(done.caret);
    requestAnimationFrame(() => {
      input.current?.setSelectionRange(done.caret, done.caret);
      input.current?.focus();
    });
  };
  const paused = room.state === "paused";
  const duplicate = pending.some((item) => matchesRoomDraft(item, text, replyId, attachments));
  const shortcut = roomStopShortcut(text, room, replyRevision, typed === draft, withContext);
  const enabled = ready && !sending && !preparing && !speech.blocksSubmission;
  const literal = enabled && checksRecipients && canInclude && body !== "" && !nobody && !duplicate;
  const canSend = literal || (enabled && shortcut);
  const choiceCurrent =
    choice?.draft === draft && choice.revision === replyRevision && choice.audience === audience;
  const act = async (action: "continue" | "stop", fromShortcut = false) => {
    if (!online || roomSends.has(sendKey) || !current()) return;
    roomSends.set(sendKey, true);
    const result = await matterBotRoomsApi
      .replies(config, room.id, environmentId, action, replyRevision)
      .catch((error: unknown) => {
        if (current())
          toastManager.add({
            type: "error",
            title: action === "stop" ? gt`Could not stop replies` : gt`Could not continue`,
            description: isMatterBotConflict(error)
              ? gt`Replies changed. Check the latest activity before trying again.`
              : matterBotErrorMessage(error),
          });
      });
    roomSends.set(sendKey, false);
    if (result && fromShortcut && current() && currentRoomDraft(draftRef) === draft) setText("");
    onStale();
  };
  const send = (asText = false) => {
    if (!canSend || !current() || roomSends.has(sendKey) || currentRoomDraft(draftRef) !== draft)
      return;
    if (shortcut && replyRevision && !asText) {
      setChoice({ revision: replyRevision, draft, audience });
      return;
    }
    if (!literal) return;
    if (unknown.length > 0 && !warned) {
      setWarnedFor(audience);
      return;
    }
    input.current?.focus();
    setWarnedFor(null);
    void submit(draft, recipients, paused ? heldIds : []);
  };
  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === "PageUp" || event.key === "PageDown") {
      // As in chat: a field with nothing left to scroll that way pages the transcript instead.
      const field = event.currentTarget;
      const key = getTimelinePageScrollKey({
        altKey: event.altKey,
        composerEmpty: field.value.length === 0,
        clientHeight: field.clientHeight,
        ctrlKey: event.ctrlKey,
        defaultPrevented: event.defaultPrevented,
        isComposing: event.nativeEvent.isComposing,
        key: event.key,
        keyCode: event.keyCode,
        metaKey: event.metaKey,
        scrollHeight: field.scrollHeight,
        scrollTop: field.scrollTop,
        shiftKey: event.shiftKey,
      });
      if (key !== "PageUp" && key !== "PageDown") return pagerRef.current?.releaseActiveKey();
      event.preventDefault();
      pagerRef.current?.handleKeyDown(key);
      return;
    }
    if (["Control", "Meta", "Alt", "Shift"].includes(event.key)) {
      pagerRef.current?.releaseActiveKey();
    }
    // A key that confirms an input method's word is not Enter or Tab for the room.
    if (event.nativeEvent.isComposing || event.keyCode === 229) return;
    if (speech.blocksSubmission) {
      if (event.key === "Enter") event.preventDefault();
      return;
    }
    // Shift or Alt with Enter is a new line, with the suggestions open too.
    const plainEnter = event.key === "Enter" && !event.shiftKey && !event.altKey;
    if (options.length > 0) {
      if (event.key === "ArrowDown" || event.key === "ArrowUp") {
        event.preventDefault();
        const step = event.key === "ArrowDown" ? 1 : -1;
        setHighlight((h) => (h + step + options.length) % options.length);
        return;
      }
      if (plainEnter || (event.key === "Tab" && !event.shiftKey)) {
        event.preventDefault();
        complete(options[Math.min(highlight, options.length - 1)]!.handle);
        return;
      }
      if (event.key === "Escape") {
        event.preventDefault();
        setDismissed({ text, caret });
        return;
      }
    }
    if (plainEnter) {
      // Chat's Send shortcut setting holds here too: where it asks for ⌘/Ctrl, a bare Enter is a new line.
      if (needsModifier && !event.metaKey && !event.ctrlKey) return;
      event.preventDefault();
      // A held key repeats: it must not confirm the mention warning its first press raised.
      if (!event.repeat) void send();
    }
  };
  const active = options.length > 0 ? Math.min(highlight, options.length - 1) : -1;
  // While a reply is drafted, the placeholder that warned about it is gone; the line that says
  // who gets the message says it instead, at every width.
  const replaces = paused && body !== "" && !nobody;
  const stopAll = (
    <Button
      size="xs"
      variant="ghost"
      type="button"
      disabled={!online || sending}
      onClick={() => void act("stop")}
      data-matter-room-stop=""
    >
      <SquareIcon />
      {/* A narrow notice keeps chat's square stop, so the room's state beside it stays whole. */}
      <span className="@max-[400px]:sr-only">
        {room.discussion?.linked ? gt`Stop here` : gt`Stop all`}
      </span>
    </Button>
  );
  const notices: ComposerBannerStackItem[] = [];
  if (!checksRecipients) {
    notices.push({
      id: "update",
      variant: "warning",
      icon: <MonitorIcon />,
      title: gt`Update Matter on this computer to send messages.`,
    });
  }
  for (const item of pending) {
    notices.push({
      id: item.request.clientNonce,
      variant: "warning",
      icon: <ArrowUpIcon />,
      title: gt`Delivery unconfirmed`,
      description: [
        item.request.text,
        ...(item.request.attachments ?? []).map((file) => file.name),
      ].join(" · "),
      actions: (
        <>
          {replyRevision ? (
            <Button
              type="button"
              size="xs"
              variant="ghost"
              disabled={!enabled}
              onClick={() => void recover(item, "check")}
            >{gt`Check`}</Button>
          ) : null}
          <Button
            type="button"
            size="xs"
            variant="ghost"
            disabled={
              !enabled ||
              !checksRecipients ||
              (item.guarded && !replyRevision) ||
              room.state === "stopped"
            }
            onClick={() => void recover(item, "retry")}
          >{gt`Retry original`}</Button>
        </>
      ),
      ...(!sending
        ? {
            dismissLabel: gt`Dismiss unconfirmed message`,
            onDismiss: () => {
              if (!roomSends.has(sendKey)) roomSends.forget(item);
            },
          }
        : {}),
    });
  }
  if (nobody && !unknownStop && !needsMention && onHold.length === 0) {
    notices.push({
      id: "nobody",
      variant: "warning",
      icon: <PauseIcon />,
      // The cause sits beside Send; this says how to get the room going again, in one line.
      title: pausedBots.length > 0 ? gt`Turn a bot back on` : gt`Add a bot to use this room`,
      description:
        pausedBots.length > 0
          ? gt`Set one to Active in its bot settings, or add another bot.`
          : gt`Its bots were retired.`,
      actions: (
        <Button size="xs" variant="ghost" onClick={onOpenSettings}>
          <T>Room settings…</T>
        </Button>
      ),
    });
  }
  if (warned) {
    notices.push({
      id: "mention",
      variant: "warning",
      icon: <AtSignIcon />,
      title: gt`${{ handles: unknown.map((h) => `@${h}`).join(", ") }} won't get this`,
      description: toEveryone
        ? gt`Press ${{ key: sendWith }} again to send it to everyone, or fix the handle.`
        : gt`Press ${{ key: sendWith }} again to send it to ${{ names: toNames }} only, or fix the handle.`,
      actions: (
        <Button
          size="xs"
          variant="ghost"
          type="button"
          disabled={!literal}
          onClick={() => send()}
          data-matter-room-confirm=""
        >
          {toEveryone ? gt`Send to everyone` : gt`Send to ${{ names: toNames }} only`}
        </Button>
      ),
    });
  }
  if (paused) {
    // A message cap leaves the count at its limit; below it, only the round cap holds replies.
    const byReplies = room.used >= room.maxMessages;
    notices.push({
      id: "room",
      variant: "warning",
      icon: <PauseIcon />,
      // One word, so it stays whole beside Continue and Stop all in a narrow window.
      title: gt`Paused`,
      description: [
        byReplies
          ? gt`Reached Replies per send (${{ max: room.maxMessages }}).`
          : gt`Reached Rounds per send (${{ max: room.maxRounds }}).`,
        held.length > 0 ? gt`Waiting: ${{ names: namesOf(held, allBots) }}.` : null,
        gt`Continue starts a new count.`,
      ]
        .filter((line) => line !== null)
        .join(" "),
      actions: (
        <>
          <Button
            size="xs"
            type="button"
            disabled={!online || sending}
            onClick={() => void act("continue")}
            data-matter-room-continue=""
          >
            <PlayIcon />
            <T>Continue</T>
          </Button>
          {stopAll}
        </>
      ),
    });
  } else if (room.state === "stopped") {
    // Said beside the field, where a draft hides the placeholder and the header has no pill.
    notices.push({
      id: "room",
      variant: "info",
      icon: <SquareIcon />,
      title: gt`Stopped`,
      description: room.discussion?.linked
        ? gt`Your next message starts this discussion again.`
        : gt`Your next message starts the room again.`,
    });
  } else if (answering.length > 0) {
    notices.push({
      id: "room",
      variant: "info",
      icon: needsYou ? <CircleHelpIcon /> : <Spinner className="size-3" />,
      title: (
        <MatterLiveText
          className="mbr-notice-live"
          data-needs={needsYou || undefined}
          text={
            needsYou
              ? gt`Needs your input`
              : gt`Waiting for ${{ names: namesOf(answering, allBots) }}`
          }
          live={!needsYou}
        />
      ),
      actions: stopAll,
    });
  }
  return (
    <div className="mbr-composer-wrap">
      <AlertDialog
        open={choice !== null}
        onOpenChange={(open) => {
          if (!open) setChoice(null);
        }}
      >
        <AlertDialogPopup className="max-w-md">
          <AlertDialogHeader>
            <AlertDialogTitle>{gt`Stop replies here?`}</AlertDialogTitle>
            <AlertDialogDescription>
              {!choiceCurrent
                ? gt`Replies changed. Check the latest activity before trying again.`
                : literal
                  ? gt`Stop the current replies in this discussion, or send “${{ text }}” as a message.`
                  : gt`This stops current replies in this discussion only.`}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogClose render={<Button variant="outline" />}>{gt`Cancel`}</AlertDialogClose>
            <Button
              type="button"
              variant="outline"
              disabled={!literal || !choiceCurrent}
              onClick={() => {
                setChoice(null);
                send(true);
              }}
            >
              {gt`Send as text`}
            </Button>
            <Button
              type="button"
              disabled={!enabled || !shortcut || !choiceCurrent}
              onClick={() => {
                setChoice(null);
                void act("stop", true);
              }}
            >
              {gt`Stop replies`}
            </Button>
          </AlertDialogFooter>
        </AlertDialogPopup>
      </AlertDialog>
      <form
        className="mbr-composer"
        data-matter-composer=""
        onDragOver={(event) => {
          if (!event.dataTransfer.types.includes("Files")) return;
          event.preventDefault();
          if (acceptsContext && enabled) {
            event.dataTransfer.dropEffect = "copy";
            setDragging(true);
          }
        }}
        onDragLeave={(event) => {
          if (
            !(event.relatedTarget instanceof Node) ||
            !event.currentTarget.contains(event.relatedTarget)
          )
            setDragging(false);
        }}
        onDrop={(event) => {
          if (!event.dataTransfer.types.includes("Files")) return;
          event.preventDefault();
          setDragging(false);
          void attach(Array.from(event.dataTransfer.files));
        }}
        onSubmit={(event) => {
          event.preventDefault();
          void send();
        }}
      >
        <ComposerBannerStack items={notices} />
        <div
          className="mbr-card"
          data-context={withContext || showPill || undefined}
          onBlurCapture={(event) => dictation.onBlur(event.relatedTarget)}
          data-dragging={dragging || undefined}
        >
          {withContext ? (
            <div className="flex w-full min-w-0 flex-col gap-1 border-b border-border/60 pb-1">
              {replyTo ? (
                <div className="flex min-w-0 items-center gap-2 text-xs text-muted-foreground">
                  <ReplyIcon className="size-3.5 shrink-0" aria-hidden />
                  <span className="min-w-0 flex-1 truncate">
                    {author && (
                      <>
                        <span className="font-medium text-foreground">{author}</span> ·{" "}
                      </>
                    )}
                    {extractReplyExcerpt(replyTo.citation.text)}
                  </span>
                  <Button
                    size="icon-xs"
                    variant="ghost"
                    type="button"
                    disabled={sending}
                    aria-label={gt`Cancel reply`}
                    onClick={() => {
                      useComposerDraftStore.getState().setReplyTo(draftRef, null);
                      input.current?.focus();
                    }}
                  >
                    <XIcon />
                  </Button>
                </div>
              ) : null}
              {attachments.length > 0 ? (
                <MatterBotRoomFiles
                  files={attachments}
                  environmentId={environmentId}
                  draftTarget={draftRef}
                  locked={sending}
                />
              ) : null}
              {!canInclude ? (
                <span
                  className="text-xs text-destructive"
                  role="alert"
                >{gt`Update this computer or remove the reply and attachments to send.`}</span>
              ) : null}
            </div>
          ) : null}
          {options.length > 0 ? (
            <ul id={listId} className="mbr-mentions mk-pop" role="listbox" aria-label={gt`Mention`}>
              {options.map((option, index) => (
                <li
                  key={option.id}
                  id={`${listId}-${option.id}`}
                  role="option"
                  aria-selected={index === active}
                  className="mk-row"
                  data-selected={index === active || undefined}
                  onMouseDown={(event) => {
                    event.preventDefault();
                    complete(option.handle);
                  }}
                >
                  {option.bot ? (
                    <MatterBotAvatar
                      avatar={option.bot.avatar}
                      identity={option.bot.id}
                      size={16}
                      still
                    />
                  ) : (
                    <MatterBotRoomFaces bots={members} size={14} still />
                  )}
                  <span>{option.label}</span>
                  <span className="text-muted-foreground">{`@${option.handle}`}</span>
                </li>
              ))}
            </ul>
          ) : null}
          <textarea
            ref={input}
            className="min-w-0"
            value={text}
            readOnly={speech.freezesEditor}
            rows={1}
            autoFocus
            aria-label={messageLabel}
            onPaste={(event) => {
              if (!event.clipboardData.files.length || !acceptsContext) return;
              event.preventDefault();
              void attach(Array.from(event.clipboardData.files));
            }}
            aria-describedby={`${listId}-to`}
            aria-autocomplete="list"
            aria-haspopup="listbox"
            aria-controls={active >= 0 ? listId : undefined}
            aria-activedescendant={active >= 0 ? `${listId}-${options[active]!.id}` : undefined}
            placeholder={
              nobody
                ? messageLabel
                : paused
                  ? gt`A new message replaces the waiting replies`
                  : skipped || (room.defaultResponder && room.defaultResponder !== "everyone")
                    ? messageLabel
                    : gt`Message everyone, or @mention a bot`
            }
            onCompositionStart={() => setTyped(null)}
            onChange={(event) => {
              const native = event.nativeEvent;
              setText(event.target.value);
              setTyped(
                (event.target.value === "stop" || event.target.value === "/stop") &&
                  native.isTrusted &&
                  native instanceof InputEvent &&
                  !native.isComposing &&
                  native.inputType === "insertText" &&
                  native.data?.length === 1
                  ? (currentRoomDraft(draftRef) ?? null)
                  : null,
              );
              setCaret(event.target.selectionStart);
              setDismissed(null);
              setHighlight(0);
            }}
            onSelect={(event) => {
              const { value, selectionStart } = event.currentTarget;
              setCaret(selectionStart);
              setDismissed((was) => roomMentionDismissalAfter(was, value, selectionStart));
            }}
            onFocus={(event) => {
              // The field opens focused with the caret at its start; a draft that came back
              // continues from its end.
              if (caretPlaced.current) return;
              caretPlaced.current = true;
              const end = event.currentTarget.value.length;
              event.currentTarget.setSelectionRange(end, end);
            }}
            // Suggestions belong to the field: they close when focus leaves it.
            onBlur={() => {
              setDismissed({ text, caret });
              pagerRef.current?.releaseActiveKey();
            }}
            onKeyDown={onKeyDown}
            onKeyUp={(event) => pagerRef.current?.handleKeyUp(event.key)}
          />
          {acceptsContext ? (
            <>
              <input
                hidden
                type="file"
                multiple
                ref={picker}
                onChange={(event) => {
                  const items = Array.from(event.currentTarget.files ?? []);
                  event.currentTarget.value = "";
                  void attach(items);
                }}
              />
              <Button
                type="button"
                variant="ghost"
                size="icon-xs"
                aria-label={gt`Attach files`}
                onClick={() => picker.current?.click()}
                disabled={!enabled || attachments.length >= MATTER_ROOM_FILE_LIMIT}
              >
                {preparing ? <Spinner /> : <PaperclipIcon />}
              </Button>
            </>
          ) : null}
          <span
            id={`${listId}-to`}
            className="mbr-recipients"
            data-warning={unknown.length > 0 || (nobody && !needsMention) || replaces || undefined}
            data-nobody={nobody || undefined}
            aria-live="polite"
            data-idle={(body === "" && !withContext && !nobody) || undefined}
          >
            {unknownStop
              ? gt`Check the bot’s handle before sending.`
              : needsMention
                ? gt`Mention a bot or type @all to send a message.`
                : nobody
                  ? onHold.length > 0
                    ? gt`No recipients. Resume a bot in Members or change the mention.`
                    : retired === 0
                      ? gt`No one to send to: every bot is paused`
                      : pausedBots.length === 0
                        ? gt`No one to send to: every bot was retired`
                        : gt`No one to send to: every bot is paused or retired`
                  : toEveryone
                    ? gt`To: everyone`
                    : toAll
                      ? `${gt`To: ${{ names: toNames }}`} · ${skippedNote}`
                      : gt`To: ${{ names: toNames }}`}
            {replaces ? ` · ${gt`replaces the waiting replies`}` : null}
          </span>
          {speech.available || showPill || speech.setup.open ? (
            <div
              ref={dictationControls}
              className={
                showPill
                  ? "order-last flex w-full min-w-0 flex-wrap items-center justify-end gap-1 pe-16"
                  : "flex self-center"
              }
            >
              <TextFieldSpeechControls speech={speech} disabled={dictationDisabled} />
            </div>
          ) : null}
          <button
            type="submit"
            className="mbr-send"
            disabled={!canSend}
            aria-label={shortcut ? gt`Choose how to stop` : gt`Send`}
            data-ready={canSend || undefined}
          >
            {sending ? <Spinner className="size-3.5" /> : <ArrowUpIcon />}
          </button>
        </div>
      </form>
    </div>
  );
}

function RoomMessage({
  title,
  description,
  warning = false,
}: {
  title: string;
  description?: string;
  warning?: boolean;
}) {
  return (
    <Empty className="flex-1" data-matter-content-unavailable={warning ? "warning" : ""}>
      <EmptyHeader>
        {warning ? <MatterContentUnavailableGlyph kind="warning" /> : null}
        <EmptyTitle>{title}</EmptyTitle>
        {description ? <EmptyDescription>{description}</EmptyDescription> : null}
      </EmptyHeader>
    </Empty>
  );
}
