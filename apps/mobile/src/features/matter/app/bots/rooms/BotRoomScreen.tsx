import {
  BOT_AVATAR_GAP,
  BOT_AVATAR_SIZE,
  BOT_BUBBLE_INSET_X,
  BOT_BUBBLE_INSET_Y,
  BOT_GUTTER,
  NEUTRAL_SENT_BUBBLE,
} from "../../chat/bot/BotChatContext";
import {
  BOT_FACE_DROP,
  BotMessageFrame,
  type BotFrameLanding,
} from "../../chat/bot/BotMessageFrame";
import { chatScrollTuning, type ChatScrollState } from "@t3tools/client-runtime/matter/chat-scroll";
import { makeChatEndState } from "../../chat/ChatMotionHeight";
import { CHAT_SCROLL_VIEW, ChatScrollRefContext } from "../../chat/useChatScroll";
import { MeasuredRow, ScrollRowsContext, useChatScroll } from "../../chat/useChatScroll";
import { DockGround, JUMP_OVER_DOCK } from "../../chat/DockGround";
import { JumpToLatestButton } from "../../chat/JumpToLatestButton";
import { useAppActive } from "../../../../../lib/appState";
import {
  roomDisplayTitle,
  roomRoot,
  roomNeedsDiscussionArchive,
} from "@t3tools/client-runtime/matter/room-discussions";
import { deriveLiveActivityPhrase } from "@t3tools/client-runtime/matter/live-activity-summary";
import type { ThreadSyncError } from "@t3tools/client-runtime/state/threads";
import { stripReplyMarkdownToPlainText } from "@t3tools/client-runtime/matter/message-reply";
import { useAtomValue } from "@effect/atom-react";
import { useIsFocused } from "@react-navigation/native";
import type { NativeStackHeaderItem } from "@react-navigation/native-stack";
import { AuthOrchestrationOperateScope, AuthOrchestrationReadScope } from "@t3tools/contracts/auth";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import {
  canRetryRoomDelivery,
  type MatterBotRoomControlRequest,
  type MatterBotRoomDelivery,
  type MatterBotRoomDetail,
  type MatterBotRoomMessage,
} from "@t3tools/contracts/matterBotRooms";
import type { MatterBot, MatterBotWithActivity } from "@t3tools/contracts/matterNativeBots";
import { imageMimeType } from "@t3tools/shared/image";
import { hasRoomTranscript, matterRoomTranscript } from "@t3tools/shared/matterRoomTranscript";
import * as Atom from "effect/reactivity/Atom";
import * as Option from "effect/Option";
import { useGT, useMessages } from "gt-react-native";
import {
  Fragment,
  use,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ComponentRef,
  type ReactElement,
  type Ref,
} from "react";
import {
  AccessibilityInfo,
  ActivityIndicator,
  AppState,
  Share,
  Pressable,
  StyleSheet,
  useColorScheme,
  useWindowDimensions,
  View,
} from "react-native";
import {
  KeyboardChatScrollView,
  KeyboardStickyView,
  useKeyboardState,
  type KeyboardChatScrollViewRef,
} from "react-native-keyboard-controller";
import Animated, {
  useAnimatedRef,
  useAnimatedReaction,
  useReducedMotion,
  useSharedValue,
  runOnJS,
} from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { useBarInset } from "../../../../../components/ui/useBarInset";

import * as Dialog from "../../../../../components/ui/Dialog";
import {
  FilePreviewModal,
  type FilePreviewSource,
} from "../../../../../components/ui/FilePreviewModal";
import { resolveMarkdownLinkPresentation } from "../../../../../lib/markdownLinks";
import { tryOpenWebLink } from "../../../../../lib/openExternalUrl";
import { useDeadlinePassed } from "../../../../../lib/clock";
import { useStableCallback } from "../../../../../lib/useStableCallback";
import { SelectableMarkdownText } from "../../../../../native/SelectableMarkdownText";
import { appAtomRegistry } from "../../../../../state/atom-registry";
import { useProject, useQuietThreadShell } from "../../../../../state/entities";
import { environmentPresentations } from "../../../../../state/presentation";
import {
  environmentSession,
  readEnvironmentScope,
  useEnvironmentScope,
  useEnvironmentSessionId,
  usePreparedConnection,
} from "../../../../../state/session";
import { useEnvironmentShellReadiness } from "../../../../../state/shell";
import {
  environmentThreadDetails,
  startOpeningEnvironmentThread,
  unconfirmedEnvironmentAtom,
} from "../../../../../state/threads";
import { useQuietThreadStructure } from "../../../../../state/use-thread-detail";
import { resolveFileLinkPath } from "../../../../files/filePath";
import {
  ChatMessageMenu,
  chatMenuAccessibilityActions,
  chatMessageAccessibility,
  chatReplyLinkActions,
  type ChatMessageMenuItem,
} from "../../chat/ChatMessageMenu";
import { useRequestAnswer } from "../../chat/cards/answeredRequests";
import { reactionControls } from "../../chat/MessageReactions";
import { useMessageReactions, type MessageReactions } from "../../chat/useMessageReactions";
import { ChatAttachments } from "../../chat/ChatAttachments";
import { copyTextWithHaptic } from "../../../../../lib/copyTextWithHaptic";
import {
  matterBotRoomsActions,
  newRoomNonce,
  usePolled,
  isRoomUploadError,
  type RoomDraftContext,
} from "../../api/matterBotRooms";
import {
  isBotReadCurrent,
  isMatterBotsRequestError,
  isMatterBotsUnreachable,
  matterBotsActions,
  useMatterBots,
} from "../../api/matterBots";
import { useChatGround } from "../../chat/chatColors";
import { ChatHeaderEdge } from "../../chat/ChatHeaderEdge";
import { useChatLinkHandlers, useChatMarkdownStyle } from "../../chat/chatMarkdown";
import {
  useMatterNavigation,
  useMatterRoute,
  type MatterRootParamList,
} from "../../navigation/matterRoutes";
import { useOpenLinkedChat } from "../../navigation/useOpenChat";
import { errorHaptic, selectionHaptic, successHaptic, tapHaptic } from "../../ui/haptics";
import { HIDES_KEYBOARD } from "../../ui/keyboardGround";
import { MButton } from "../../ui/MButton";
import { MMeasured } from "../../ui/MMeasured";
import { MEmptyState } from "../../ui/MEmptyState";
import { GlassControl, GlassLayer } from "../../ui/GlassMaterial";
import { MSymbol } from "../../ui/MSymbol";
import { MText } from "../../ui/MText";
import { ShellSideInsetsContext } from "../../navigation/shellChrome";
import { MATTER_AI_STATUS_LABELS } from "../../../chat/matterAiStatus";
import { MatterStatusText } from "../../ui/MatterStatusText";
import { useSentBubbleColor } from "../../ui/messageBubbleColor";
import {
  MatterColors,
  useAccessibilityTextSize,
  useBarReach,
  useUnderBarReach,
  useChatColumn,
  useLayoutMargin,
  useMatterTint,
} from "../../ui/tokens";
import { MatterBotAvatar } from "../avatar/MatterBotAvatar";
import { setBotPinned, useBotPins } from "../botPins";
import { describeBotError } from "../botErrors";
import { RoomGoalSheet, type PendingRoomGoal } from "./RoomGoalSheet";
import { RoomDiscussions } from "./RoomDiscussions";
import { discardRoomFiles } from "./RoomFiles";
import { usePageSlideDock } from "../../navigation/PageSlideLayout";
import { RoomComposer, type DiscussionDraft, type RoomReplyHandle } from "./RoomComposer";
import {
  liveRoomThread,
  roomDeliveryActivity,
  roomDeliveryDecision,
  roomDeliveryStillCurrent,
  roomDeliveryThread,
} from "./roomDelivery";
import {
  type RoomSubmission,
  canRetrySubmission,
  roomRosterKey,
  roomGoalAvailable,
  roomGoalMembers,
  roomReceiptDecision,
  receiptUnavailable,
  sameRoomDraft,
} from "./roomSubmission";
import { RoomQuote } from "./RoomQuote";
import { RoomPinsSheet, RoomSearch } from "./RoomSearch";
import { RoomFaces } from "./RoomFaces";
import { shareRoomTranscript } from "./shareRoomTranscript";
import { RoomBubble } from "./RoomBubble";
import {
  replyLanding,
  ROOM_ROW_GLIDE,
  RoomGhosts,
  TYPING_IN,
  useFollowGlide,
  useRoomLanding,
  type LiveRowPlace,
  type LiveRowPlaces,
} from "./roomLanding";
import {
  botsOf,
  continuesRun,
  roomClusterTime,
  startsCluster,
  roomAudienceNames,
  roomMessageAudience,
  roomPostPins,
  roomReplySources,
  roomSendNonce,
  roomSearch,
} from "./roomText";

type Bot = MatterBotWithActivity;
type ParkedDraft = DiscussionDraft & { readonly nonces: Map<string, string> };
type OpenGoal = (scope: string, origin: string) => void;
type RoomFind = (mode: "search" | "pins" | "discussions") => void;
type RoomExport = (host: EnvironmentId, roomId: string) => void;

type PostJump = { readonly id: string; readonly revision: number; readonly fromQuote: boolean };

const FAST_MS = 1_500;
const SLOW_MS = 6_000;

/**
 * A room: a group chat with two to six bots, laid out as Messages lays out a group. Your messages
 * are bubbles on the trailing side; each bot speaks under its face and name. Rooms have no event
 * stream, so the page reads the room every 1.5 s while bots are answering, else every 6 s.
 */
export function BotRoomScreen() {
  const { params } = useMatterRoute<MatterRootParamList, "BotRoom">();
  const environmentId = params.environmentId as EnvironmentId;
  const sessionId = useEnvironmentSessionId(environmentId);
  return (
    <RoomSession
      key={JSON.stringify([environmentId, sessionId])}
      params={params}
      sessionId={sessionId}
      environmentId={environmentId}
    />
  );
}
function RoomSession({
  params,
  sessionId,
  environmentId,
}: {
  params: MatterRootParamList["BotRoom"];
  sessionId: string | null;
  environmentId: EnvironmentId;
}) {
  const gt = useGT();
  const navigation = useMatterNavigation();
  const canOperate = useEnvironmentScope(environmentId, AuthOrchestrationOperateScope);
  const roster = useMatterBots();
  const ground = useChatGround().hex;
  const scope = JSON.stringify([environmentId, sessionId, params.roomId]);
  const [pending, setPending] = useState<readonly RoomSubmission[]>([]);
  const releasePending = useStableCallback(() => {
    for (const attempt of pending) discardRoomFiles(attempt.context?.files ?? []);
  });
  const parked = useRef(new Map<string, ParkedDraft>());
  const [arrival, setArrival] = useState<{ scope: string; draft: ParkedDraft } | null>(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a room owns its other discussions' file copies until the route closes or the session changes
  useEffect(() => {
    const drafts = parked.current;
    return () => {
      for (const draft of drafts.values()) discardRoomFiles(draft.files);
      drafts.clear();
      releasePending();
    };
  }, [releasePending]);
  const adopt = useStableCallback((key: string) => {
    parked.current.delete(key);
  });
  const switchTo = useStableCallback((roomId: string, draft: ParkedDraft) => {
    if (draft.text || draft.unsent.length || draft.quote || draft.files.length)
      parked.current.set(scope, draft);
    const target = JSON.stringify([environmentId, sessionId, roomId]);
    const saved = parked.current.get(target);
    setArrival(saved ? { scope: target, draft: saved } : null);
    navigation.setParams({ roomId });
  });
  const postPins = roomPostPins(environmentId, params.roomId, useBotPins());
  const hasPins = postPins.ids.size > 0;
  const connection = usePreparedConnection(environmentId);
  const origin =
    connection._tag === "Some" && connection.value.environmentId === environmentId
      ? connection.value.httpBaseUrl
      : null;
  const { reactions, beginRoomRead } = useMessageReactions(
    environmentId,
    {
      roomId: params.roomId,
    },
    canReact,
  );
  const detail = usePolled(
    scope,
    async () => {
      const accept = beginRoomRead();
      const result = await matterBotRoomsActions.detail(environmentId, params.roomId);
      accept(result);
      return { ...result, origin };
    },
    (value) => (value !== null && value.room.inFlight > 0 ? FAST_MS : SLOW_MS),
  );
  const room = detail.value?.room ?? null;
  const child = !!room && roomRoot(room) !== room.id;
  const shared = room?.discussion?.linked === true;
  const rootId = room?.discussion?.rootId;
  // The shared roster can still show a previous connection's members until its first refresh.
  const [rosterOrigin, setRosterOrigin] = useState<string | null>(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- read this session's bots when the room opens or its host changes
  useEffect(() => {
    let live = true;
    void matterBotsActions.refresh().then(() => {
      if (live) setRosterOrigin(origin);
    });
    return () => {
      live = false;
    };
  }, [origin]);
  const machineBots = useMemo(
    () =>
      roster.bots
        .filter((entry) => entry.environmentId === environmentId)
        .map((entry) => entry.bot),
    [roster.bots, environmentId],
  );
  const members = (room?.memberIds ?? []).flatMap((id) => {
    const bot = machineBots.find((entry) => entry.id === id);
    return bot ? [bot] : [];
  });
  // Who a send reaches is known once this machine's bots are read; a retired bot leaves that list.
  const machine = roster.machines.find((entry) => entry.environmentId === environmentId);
  const rosterFailed = roster.failedIds.includes(environmentId);
  const rosterReady = roster.loaded && machine !== undefined && !rosterFailed;
  const retired = rosterReady ? (room?.memberIds.length ?? 0) - members.length : 0;
  // A bots read that failed as the room opened is tried again, so Send can't stay off for good.
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- retries the bots read over HTTP until it lands
  useEffect(() => {
    if (rosterReady) return;
    const timer = setInterval(() => void matterBotsActions.refresh(), SLOW_MS);
    return () => clearInterval(timer);
  }, [rosterReady]);

  const change = useStableCallback((input: MatterBotRoomControlRequest, name: string) => {
    if (!canOperate || !room?.controls || room.archivedAt !== null) return;
    const apply = () =>
      matterBotRoomsActions.control(environmentId, params.roomId, input).then(
        () => {
          tapHaptic();
          detail.reload();
        },
        (error: unknown) => {
          errorHaptic();
          detail.reload();
          void matterBotsActions.refresh();
          Dialog.alert(
            input.action === "retry" ? gt`Couldn’t Retry Reply` : gt`Couldn’t Change Member`,
            isMatterBotsRequestError(error) && error.status === 409
              ? gt`Check the latest room and bot activity before trying again.`
              : describeBotError(error, gt),
          );
        },
      );
    if (input.action === "resume") {
      void apply();
      return;
    }
    const retry = input.action === "retry";
    Dialog.confirm({
      title: retry
        ? gt`Retry ${{ name }}’s Reply?`
        : input.applyToRoom
          ? gt`Hold ${{ name }} in All Discussions?`
          : gt`Hold ${{ name }} Here?`,
      message: retry
        ? gt`Only this bot gets the message again. It may repeat earlier actions. If the room reaches its limit, the retry waits for Continue.`
        : input.applyToRoom
          ? gt`This bot stops working in all discussions in this room and loses its waiting replies. Resume allows new messages only.`
          : gt`This bot stops working here and loses its waiting replies. After you resume, it answers new messages only. Other chats stay active.`,
      cancelText: gt`Cancel`,
      confirmText: retry ? gt`Retry Reply` : input.applyToRoom ? gt`Hold in Room` : gt`Hold Here`,
      onConfirm: apply,
    });
  });
  const openSettings = useStableCallback(() =>
    navigation.navigate("BotRoomSettings", { environmentId, roomId: params.roomId }),
  );
  const archive = useStableCallback(() =>
    room && roomNeedsDiscussionArchive(room)
      ? Dialog.alert(gt`Archive Room`, gt`Archive the other discussions first.`)
      : Dialog.confirm({
          title: child ? gt`Archive This Discussion?` : gt`Archive This Room?`,
          message: gt`Its bots stop talking here. Their own chats keep everything they did.`,
          cancelText: gt`Cancel`,
          confirmText: child ? gt`Archive Discussion` : gt`Archive Room`,
          destructive: true,
          onConfirm: () =>
            matterBotRoomsActions.archive(environmentId, params.roomId).then(
              () => {
                successHaptic();
                navigation.goBack();
              },
              (error: unknown) => {
                errorHaptic();
                Dialog.alert(
                  child ? gt`Couldn’t Archive the Discussion` : gt`Couldn’t Archive the Room`,
                  describeBotError(error, gt),
                );
              },
            ),
        }),
  );

  const [restoring, setRestoring] = useState(false);
  const restore = useStableCallback(() => {
    if (!canOperate) return;
    setRestoring(true);
    matterBotRoomsActions
      .restore(environmentId, params.roomId)
      .then(
        () => {
          successHaptic();
          detail.reload();
        },
        (error: unknown) => {
          errorHaptic();
          Dialog.alert(
            child ? gt`Couldn’t Restore the Discussion` : gt`Couldn’t Restore the Room`,
            child && isMatterBotsRequestError(error) && error.status === 409
              ? gt`Restore the room before its discussions.`
              : describeBotError(error, gt),
          );
        },
      )
      .finally(() => setRestoring(false));
  });

  const findRoom = useRef<RoomFind>(null);
  const exportRoom = useRef<RoomExport>(null);
  const canRead = useEnvironmentScope(environmentId, AuthOrchestrationReadScope);
  const phase = useAtomValue(environmentPresentations.connectionPhaseAtom(environmentId));
  const { synced, hasError } = useEnvironmentShellReadiness(environmentId);
  const unconfirmed = useAtomValue(unconfirmedEnvironmentAtom(environmentId));
  const current =
    detail.error === null &&
    room?.id === params.roomId &&
    rosterReady &&
    canRead &&
    phase === "connected" &&
    synced &&
    !hasError &&
    !unconfirmed;
  const canExport =
    current &&
    connection._tag === "Some" &&
    connection.value.environmentId === environmentId &&
    !!detail.value &&
    hasRoomTranscript(params.roomId, detail.value);
  const canSwitch = !!sessionId && !!rootId && !room?.archivedAt && current;
  const available = room !== null;
  const state = room?.state ?? null;
  // An archived room is read-only until Restore: no Stop, settings or Archive in its bar.
  const archived = room !== null && room.archivedAt !== null;
  const busy =
    room !== null && !archived && state !== "stopped" && (room.inFlight > 0 || room.held > 0);
  const title = room?.title ?? "";
  const subtitle =
    room === null
      ? ""
      : archived
        ? gt`Archived`
        : state === "stopped"
          ? gt`Stopped`
          : // A cap can hold some replies while another bot is still answering: that room is working.
            room.inFlight > 0
            ? gt`Working`
            : state === "paused"
              ? gt`Paused`
              : child && room.discussion
                ? room.discussion.roomTitle
                : members.map((bot) => `@${bot.handle}`).join(" ");
  const working = room !== null && !archived && state !== "stopped" && room.inFlight > 0;
  const loaded = room !== null && !archived && canOperate;
  const controls = loaded && current ? room.controls : undefined;
  const replyRevision = detail.value?.replyRevision;
  const mounted = useRef(false);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- native menus and alerts can outlive this route or session
  useLayoutEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const allowed = useStableCallback(
    (target: string) =>
      mounted.current &&
      target === scope &&
      navigation.isFocused() &&
      AppState.currentState === "active" &&
      current &&
      loaded &&
      !!sessionId &&
      connection._tag === "Some" &&
      connection.value.environmentId === environmentId &&
      Option.getOrNull(
        appAtomRegistry.get(environmentSession.preparedConnectionValueAtom(environmentId)),
      ) === connection.value &&
      appAtomRegistry.get(environmentSession.sessionStateValueAtom(environmentId))?.sessionId ===
        sessionId &&
      readEnvironmentScope(environmentId, AuthOrchestrationReadScope) &&
      readEnvironmentScope(environmentId, AuthOrchestrationOperateScope),
  );
  function canReact(messageId: string): boolean {
    return (
      allowed(scope) &&
      detail.value?.origin === origin &&
      !!detail.value?.reactions &&
      detail.value.messages.some(
        (message) => message.roomId === params.roomId && message.id === messageId,
      )
    );
  }
  const openGoal = useRef<OpenGoal>(null);
  const [pendingGoals, setPendingGoals] = useState<readonly PendingRoomGoal[]>([]);
  const pendingGoal = pendingGoals.find((item) => item.roomId === params.roomId);
  const expiresAt = useAtomValue(
    environmentSession.sessionStateValueAtom(environmentId),
    (session) => session?.expiresAt?.epochMilliseconds ?? null,
  );
  const expired = useDeadlinePassed(expiresAt);
  const goalOrigin =
    current &&
    loaded &&
    sessionId &&
    !expired &&
    origin &&
    rosterOrigin === origin &&
    detail.value?.origin === origin &&
    detail.value.goals &&
    replyRevision &&
    (!pendingGoal || pendingGoal.origin === origin)
      ? origin
      : null;
  const showGoal =
    !!goalOrigin &&
    !!detail.value &&
    (!!pendingGoal ||
      (roomGoalAvailable(detail.value) && roomGoalMembers(detail.value, members).length > 0));
  const goalAllowed = useStableCallback(
    (target: string, source: string, ids: readonly string[]) => {
      const active = navigation.getState();
      const route = active?.routes[active.index];
      return (
        allowed(target) &&
        !!sessionId &&
        source === goalOrigin &&
        (!expiresAt || expiresAt > Date.now()) &&
        route?.name === "BotRoom" &&
        !!route.params &&
        "roomId" in route.params &&
        route.params.roomId === params.roomId &&
        "environmentId" in route.params &&
        route.params.environmentId === environmentId &&
        ids.every((botId) =>
          isBotReadCurrent({ environmentId, botId }, { sessionId, origin: source }),
        )
      );
    },
  );
  const acting = useRef(false);
  const act = useStableCallback(
    async (target: string, action: "continue" | "stop", revision: string | undefined) => {
      if (acting.current || !allowed(target)) return false;
      const stale = () => {
        detail.reload();
        Dialog.alert(gt`Replies Changed`, gt`Review the latest replies before trying again.`);
      };
      if (revision !== replyRevision || (action === "stop" ? !busy : state !== "paused")) {
        stale();
        return false;
      }
      const updateReplies = async () => {
        try {
          await matterBotRoomsActions.replies(environmentId, params.roomId, action, revision);
          if (!allowed(target)) return false;
          detail.reload();
          return true;
        } catch (error) {
          if (!allowed(target)) return false;
          errorHaptic();
          if (isMatterBotsRequestError(error) && error.status === 409) stale();
          else
            Dialog.alert(
              action === "stop" ? gt`Couldn’t Stop the Room` : gt`Couldn’t Continue`,
              describeBotError(error, gt),
            );
          return false;
        }
      };
      acting.current = true;
      tapHaptic();
      return updateReplies().finally(() => {
        acting.current = false;
      });
    },
  );
  const computersKey = JSON.stringify(
    rosterReady && loaded
      ? members
          .filter((bot) => bot.enabled && bot.grants.browser)
          .map(({ id, name }) => ({ id, name }))
      : [],
  );
  const memberKey = JSON.stringify(
    controls
      ? members.flatMap((bot) => {
          const held = controls.heldBotIds.includes(bot.id);
          return held || bot.enabled
            ? [{ id: bot.id, handle: bot.handle, held, revision: controls.revision }]
            : [];
        })
      : [],
  );
  // The faces by value: the roster hands new objects on every refresh.
  const facesKey = JSON.stringify(members.map((bot) => ({ id: bot.id, avatar: bot.avatar })));
  const headerTitle = useMemo(() => {
    const faces = JSON.parse(facesKey) as ReadonlyArray<Pick<Bot, "id" | "avatar">>;
    return () => <RoomTitle title={title} subtitle={subtitle} members={faces} working={working} />;
  }, [title, subtitle, facesKey, working]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the room’s title, Stop and its menu are native bar items
  useLayoutEffect(() => {
    const computers = JSON.parse(computersKey) as { id: string; name: string }[];
    const entries = JSON.parse(memberKey) as {
      id: string;
      handle: string;
      held: boolean;
      revision: number;
    }[];
    const find = {
      label: gt`Search Room`,
      icon: { type: "sfSymbol" as const, name: "magnifyingglass" as const },
      onPress: () => findRoom.current?.("search"),
    };
    const pins = {
      label: gt`Pinned Messages`,
      icon: { type: "sfSymbol" as const, name: "pin.fill" as const },
      onPress: () => findRoom.current?.("pins"),
    };
    const exportAction = {
      type: "action" as const,
      label: gt`Export Conversation…`,
      description: gt`Messages and attachment names as Markdown`,
      icon: { type: "sfSymbol" as const, name: "square.and.arrow.up" as const },
      disabled: !canExport,
      onPress: () => exportRoom.current?.(environmentId, params.roomId),
    };
    navigation.setOptions({
      // VoiceOver reads the bar by its title, which the custom view doesn't give it.
      title,
      headerTitle,
      unstable_headerRightItems: (): NativeStackHeaderItem[] =>
        !available
          ? []
          : [
              // A paused room's Continue sits under the note that explains it.
              ...(loaded && busy && current
                ? [
                    {
                      type: "button" as const,
                      label: shared ? gt`Stop Discussion` : gt`Stop All`,
                      icon: { type: "sfSymbol" as const, name: "stop.fill" as const },
                      onPress: () => void act(scope, "stop", replyRevision),
                    },
                  ]
                : []),
              {
                type: "menu" as const,
                label: gt`More`,
                icon: { type: "sfSymbol" as const, name: "ellipsis" as const },
                menu: {
                  items: [
                    ...(canSwitch
                      ? [
                          {
                            type: "action" as const,
                            label: gt`Discussions`,
                            icon: {
                              type: "sfSymbol" as const,
                              name: "bubble.left.and.bubble.right" as const,
                            },
                            onPress: () => findRoom.current?.("discussions"),
                          },
                        ]
                      : []),
                    ...(showGoal && goalOrigin
                      ? [
                          {
                            type: "action" as const,
                            label: pendingGoal ? gt`Check Goal Delivery…` : gt`Run a Goal…`,
                            icon: { type: "sfSymbol" as const, name: "target" as const },
                            onPress: () => openGoal.current?.(scope, goalOrigin),
                          },
                        ]
                      : []),
                    { type: "action" as const, ...find },
                    ...(loaded || hasPins ? [{ type: "action" as const, ...pins }] : []),
                    exportAction,
                    ...(computers.length
                      ? [
                          {
                            type: "submenu" as const,
                            label: gt`Computer`,
                            icon: { type: "sfSymbol" as const, name: "desktopcomputer" as const },
                            items: computers.map(({ id, name }) => ({
                              type: "action" as const,
                              label: name,
                              onPress: () =>
                                navigation.navigate("BotComputer", { environmentId, botId: id }),
                            })),
                          },
                        ]
                      : []),
                    ...(entries.length
                      ? [
                          {
                            type: "submenu" as const,
                            label: gt`Members`,
                            icon: { type: "sfSymbol" as const, name: "person.2" as const },
                            items: entries.map(({ id, handle, held, revision }) => ({
                              type: "action" as const,
                              label: shared
                                ? held
                                  ? gt`Resume @${{ handle }} in Room`
                                  : gt`Hold @${{ handle }} in Room`
                                : held
                                  ? gt`Resume @${{ handle }} Here`
                                  : gt`Hold @${{ handle }} Here`,
                              icon: {
                                type: "sfSymbol" as const,
                                name: held ? ("play" as const) : ("pause" as const),
                              },
                              onPress: () =>
                                change(
                                  {
                                    action: held ? "resume" : "hold",
                                    botId: id,
                                    revision,
                                    ...(shared && rootId ? { applyToRoom: rootId } : {}),
                                  },
                                  `@${handle}`,
                                ),
                            })),
                          },
                        ]
                      : []),
                    ...(loaded
                      ? [
                          {
                            type: "action" as const,
                            label: gt`Room Settings`,
                            icon: { type: "sfSymbol" as const, name: "gearshape" as const },
                            onPress: openSettings,
                          },
                          {
                            type: "action" as const,
                            label: child ? gt`Archive Discussion` : gt`Archive Room`,
                            icon: { type: "sfSymbol" as const, name: "archivebox" as const },
                            destructive: true,
                            onPress: archive,
                          },
                        ]
                      : []),
                  ],
                },
              },
            ],
    });
  }, [
    navigation,
    gt,
    headerTitle,
    title,
    hasPins,
    canExport,
    params.roomId,
    available,
    shared,
    rootId,
    canSwitch,
    showGoal,
    goalOrigin,
    pendingGoal,
    child,
    loaded,
    busy,
    current,
    scope,
    replyRevision,
    act,
    openSettings,
    archive,
    memberKey,
    change,
    computersKey,
    environmentId,
  ]);

  if (detail.value === null) {
    return (
      <View style={[styles.page, { backgroundColor: ground }]}>
        {detail.error !== null ? (
          <MEmptyState
            page
            symbol="exclamationmark.bubble"
            title={gt`Couldn’t Open the Room`}
            description={describeBotError(detail.error, gt)}
          />
        ) : (
          <View style={styles.loading}>
            <ActivityIndicator color={MatterColors.secondaryLabel} />
          </View>
        )}
      </View>
    );
  }
  return (
    <RoomPage
      sessionId={sessionId}
      scope={scope}
      initial={arrival?.scope === scope ? arrival.draft : undefined}
      onAdopt={adopt}
      onSwitch={switchTo}
      findRoom={findRoom}
      openGoal={openGoal}
      goalAllowed={goalAllowed}
      goalOrigin={goalOrigin}
      pendingGoal={pendingGoal}
      onPendingGoal={(attempt) =>
        setPendingGoals((items) => [
          ...items.filter((item) => item.roomId !== params.roomId),
          ...(attempt ? [attempt] : []),
        ])
      }
      exportRoom={exportRoom}
      canExport={canExport}
      key={scope}
      postPins={postPins}
      onRetry={
        controls
          ? (delivery, name) =>
              change(
                {
                  action: "retry",
                  revision: controls.revision,
                  botId: delivery.botId,
                  deliveryId: delivery.id,
                  confirm: true,
                },
                name,
              )
          : undefined
      }
      environmentId={environmentId}
      detail={detail.value}
      reactions={
        detail.value.origin === origin && detail.value.reactions && reactions
          ? current && !archived
            ? reactions
            : { ...reactions, toggle: null }
          : null
      }
      current={current}
      members={members}
      retired={retired}
      connected={phase === "connected"}
      rosterFailed={rosterFailed}
      machine={machine?.label ?? ""}
      machineBots={machineBots}
      restoring={restoring}
      onRestore={restore}
      allowed={allowed}
      pending={pending}
      setPending={setPending}
      onStop={
        busy && current && loaded && replyRevision
          ? () => act(scope, "stop", replyRevision)
          : undefined
      }
      onContinue={canOperate ? () => void act(scope, "continue", replyRevision) : undefined}
      onChanged={detail.reload}
    />
  );
}

function RoomTitle(props: {
  readonly title: string;
  readonly subtitle: string;
  readonly members: ReadonlyArray<Pick<Bot, "id" | "avatar">>;
  readonly working: boolean;
}) {
  const dark = useColorScheme() === "dark";
  return (
    <View
      accessible
      accessibilityRole="header"
      accessibilityLabel={[props.title, props.subtitle].filter(Boolean).join(", ")}
      style={styles.title}
    >
      <GlassControl radius={999}>
        <View style={styles.titleRow}>
          {props.members.length > 0 ? (
            <RoomFaces
              bots={props.members}
              size={28}
              ground={dark ? "#000000" : "#F4F4F4"}
              activity={props.working ? "working" : "idle"}
            />
          ) : null}
          <View style={styles.titleText}>
            <MText variant="subheadline" weight="500" numberOfLines={1} maxFontSizeMultiplier={1.2}>
              {props.title}
            </MText>
            {props.subtitle ? (
              <MText
                variant="caption2"
                color="secondaryInk"
                numberOfLines={1}
                maxFontSizeMultiplier={1.2}
              >
                {props.subtitle}
              </MText>
            ) : null}
          </View>
        </View>
      </GlassControl>
    </View>
  );
}

function RoomDock(props: { readonly bottom: number; readonly children: ReactElement }) {
  const reach = useBarReach();
  const frame = usePageSlideDock(reach.left, reach.right);
  return (
    <KeyboardStickyView
      pointerEvents="box-none"
      style={StyleSheet.absoluteFill}
      offset={{ closed: 0, opened: props.bottom - 8 }}
    >
      <Animated.View pointerEvents="box-none" style={[styles.dock, frame]}>
        {props.children}
      </Animated.View>
    </KeyboardStickyView>
  );
}

function RoomPage(props: {
  readonly sessionId: string | null;
  readonly scope: string;
  readonly allowed: (target: string) => boolean;
  readonly pending: readonly RoomSubmission[];
  readonly setPending: (
    update: (prev: readonly RoomSubmission[]) => readonly RoomSubmission[],
  ) => void;
  readonly onStop: (() => Promise<boolean>) | undefined;
  readonly initial: ParkedDraft | undefined;
  readonly onAdopt: (scope: string) => void;
  readonly onSwitch: (id: string, draft: ParkedDraft) => void;
  readonly findRoom: Ref<RoomFind>;
  readonly openGoal: Ref<OpenGoal>;
  readonly goalAllowed: (scope: string, origin: string, ids: readonly string[]) => boolean;
  readonly goalOrigin: string | null;
  readonly pendingGoal: PendingRoomGoal | undefined;
  readonly onPendingGoal: (attempt: PendingRoomGoal | null) => void;
  readonly exportRoom: Ref<RoomExport>;
  readonly canExport: boolean;
  readonly postPins: ReturnType<typeof roomPostPins>;
  readonly environmentId: EnvironmentId;
  readonly detail: MatterBotRoomDetail;
  readonly reactions: MessageReactions | null;
  readonly current: boolean;
  readonly onRetry: ((delivery: MatterBotRoomDelivery, name: string) => void) | undefined;
  readonly members: ReadonlyArray<Bot>;
  readonly retired: number;
  readonly connected: boolean;
  readonly rosterFailed: boolean;
  readonly machine: string;
  readonly machineBots: ReadonlyArray<Bot>;
  readonly restoring: boolean;
  readonly onRestore: () => void;
  readonly onContinue: (() => void) | undefined;
  readonly onChanged: () => void;
}) {
  const gt = useGT();
  const ground = useChatGround();
  const insets = useSafeAreaInsets();
  const barInset = useBarInset();
  const margin = useLayoutMargin();
  // The list scrolls from under the bar and its column starts or ends on it, as a chat's does.
  const reach = useUnderBarReach();
  const barReach = useBarReach();
  const columnWidth = useChatColumn();
  const windowHeight = useWindowDimensions().height;
  const keyboard = useKeyboardState((state) => (state.isVisible ? state.height : 0));
  const { detail, environmentId } = props;
  const room = detail.room;
  const [discussionSheet, setDiscussionSheet] = useState<"open" | "closing" | null>(null);
  const [goalSheet, setGoalSheet] = useState<{ origin: string; visible: boolean } | null>(null);
  const destination = useRef<string | null>(null);
  const { onAdopt, scope } = props;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the mounted composer takes ownership of any stored attachment copies
  useLayoutEffect(() => {
    onAdopt(scope);
  }, [scope, onAdopt]);
  const list = useRef<KeyboardChatScrollViewRef>(null);
  const followingEnd = useRef(true);
  // A jump can leave the end while the sheet slides away. Wait for dismissal before marking read.
  const [pinSheet, setPinSheet] = useState<"open" | "closing" | null>(null);
  const [postJump, setPostJump] = useState<PostJump | null>(null);
  const [atEnd, setAtEnd] = useState(true);
  const [search, setSearch] = useState<{
    query: string;
    selected: string | null;
  } | null>(null);
  const [logWidth, setLogWidth] = useState<number | null>(null);
  const [composerHeight, setComposerHeight] = useState(64);
  const [searchHeight, setSearchHeight] = useState(92);
  const [noticeHeight, setNoticeHeight] = useState(NOTICE_HEIGHT);
  const [sent, setSent] = useState<ReadonlyArray<MatterBotRoomMessage>>([]);
  // A message starts the room again, so the notice leaves as it rises, not once the room is read.
  const starts = sent.some((message) => !detail.messages.some((known) => known.id === message.id));
  const notice =
    !starts &&
    !search &&
    room.archivedAt === null &&
    props.onContinue !== undefined &&
    (room.state === "paused" || room.state === "stopped");
  const dockHeight = search ? searchHeight : composerHeight + (notice ? noticeHeight : 0);
  const focused = useIsFocused();
  const acknowledged = useRef(0);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Background refresh and reading older replies must not clear unread state.
  useEffect(() => {
    const { id, read, lastSeq } = room;
    if (
      search ||
      pinSheet ||
      discussionSheet ||
      goalSheet ||
      !focused ||
      !atEnd ||
      !read?.unreadCount ||
      detail.messages.at(-1)?.seq !== lastSeq
    )
      return;
    const acknowledge = () => {
      if (
        !followingEnd.current ||
        acknowledged.current >= lastSeq ||
        AppState.currentState !== "active"
      )
        return;
      acknowledged.current = lastSeq;
      void matterBotRoomsActions.markRead(environmentId, id, lastSeq).catch(() => {
        if (acknowledged.current === lastSeq) acknowledged.current = 0;
      });
    };
    const frame = requestAnimationFrame(acknowledge);
    const listener = AppState.addEventListener("change", acknowledge);
    return () => {
      cancelAnimationFrame(frame);
      listener.remove();
    };
  }, [
    focused,
    atEnd,
    room,
    environmentId,
    detail.messages,
    search,
    pinSheet,
    discussionSheet,
    goalSheet,
  ]);
  const [sending, setSending] = useState(false);
  const sendingNow = useRef(false);
  const pending = props.pending.filter((attempt) => attempt.roomId === room.id);
  const [preview, setPreview] = useState<FilePreviewSource | null>(null);
  // One nonce per text and audience until it goes through: the same message tried again can't
  // post twice, even after another was sent meanwhile. One sent to other bots is a new message,
  // and so is one typed again after its first try was given up.
  const composer = useRef<RoomReplyHandle>(null);
  const nonces = useRef(props.initial?.nonces ?? new Map<string, string>());
  const archived = room.archivedAt !== null;
  const readOnly = props.onContinue === undefined;
  // An older machine checks neither who a send reaches nor what it replaces: the composer holds sends to it.
  const hostChecks = detail.checksRecipients === true;
  // A send while the room is paused replaces these waiting replies, and says so first.
  const waiting =
    room.state === "paused"
      ? detail.deliveries.filter((delivery) => delivery.state === "held").map((held) => held.id)
      : null;

  const messages = [
    ...detail.messages,
    ...sent.filter((message) => !detail.messages.some((known) => known.id === message.id)),
  ];

  const dockBottom = Math.max(insets.bottom, 12);
  const [end] = useState(makeChatEndState);
  const [pill, setPill] = useState<ChatScrollState["pill"]>(null);
  const scrollRef = useAnimatedRef<Animated.ScrollView>();
  const momentum = useSharedValue(false);
  const top = useSharedValue(barInset + 12);
  const bottom = useSharedValue(dockHeight + dockBottom + 12);
  const glide = useFollowGlide();
  const expectGlide = useStableCallback(glide.expect);
  const docked = useRef(dockHeight);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- tells the UI thread, before it hears of the new heights, that the next follow is for what the dock gained
  useLayoutEffect(() => {
    if (docked.current === dockHeight) return;
    docked.current = dockHeight;
    expectGlide();
  }, [dockHeight, expectGlide]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- publish the room's measured chrome to the UI thread
  useLayoutEffect(() => {
    top.set(barInset + 12);
    bottom.set(dockHeight + dockBottom + 12);
  }, [top, bottom, barInset, dockHeight, dockBottom]);
  const user = messages.findLast((message) => message.speaker === "user")?.id ?? null;
  const tail = messages.at(-1);
  const reply = tail && tail.speaker !== "user" ? tail.id : null;
  const reportRead = useStableCallback((atBottom: boolean) => {
    followingEnd.current = atBottom;
    setAtEnd(atBottom);
  });
  useAnimatedReaction(
    () => end.fromEnd.get() <= chatScrollTuning.bottom,
    (value, previous) => {
      if (value !== previous) runOnJS(reportRead)(value);
    },
  );
  const active = useAppActive();
  // Separate names: one object holding refs beside plain values reads as a ref to React Compiler.
  const {
    jump: jumpScroll,
    visibility: scrollVisibility,
    registry: scrollRowRegistry,
    onLayout: onScrollLayout,
    onScroll: onListScroll,
    restingOffset,
    head: headRef,
    marker: markerRef,
    spacer: spacerRef,
    roomStyle,
    dockStyle,
  } = useChatScroll({
    key: "room:" + scope,
    rows: {
      user,
      local: sent.some((message) => message.id === user),
      queued: [],
      answer: reply,
      rows: messages.map(({ id, speaker }) => ({
        id,
        kind: id === user ? "user" : speaker === "user" ? "work" : "answer",
      })),
      kind: reply ? "answer" : "work",
      revision: tail?.id ?? "",
    },
    ready: !search,
    active: focused && active,
    working: room.inFlight > 0,
    selected: false,
    card: null,
    needsInput: false,
    padding: 0,
    trailing: 0,
    end,
    composer: bottom,
    contentTop: top,
    scrollRef,
    momentum,
    anchored: false,
    holdsDock: true,
    typingRows: true,
    onPill: setPill,
    onFollow: glide.follow,
    onDrag: () => setPostJump(null),
  });
  // Retired bots are read only when the transcript names someone the machine no longer lists.
  const named = messages.flatMap((message) => [message.speaker, ...message.recipients]);
  const unlisted = [
    ...new Set(
      named.filter((id) => id !== "user" && !props.machineBots.some((bot) => bot.id === id)),
    ),
  ]
    .sort()
    .join();
  const [retired, setRetired] = useState<ReadonlyArray<MatterBot>>([]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- reads the machine's retired bots over HTTP once the transcript names one
  useEffect(() => {
    if (!unlisted) return;
    let live = true;
    matterBotsActions.retired(props.environmentId).then(
      (bots) => {
        if (live) setRetired(bots);
      },
      // An older machine, or none in reach: such a member stays "a former member".
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, [unlisted, props.environmentId]);

  useImperativeHandle(props.openGoal, () => (target, origin) => {
    if (
      target !== scope ||
      sendingNow.current ||
      discussionSheet ||
      pinSheet ||
      preview ||
      goalSheet ||
      !props.goalAllowed(scope, origin, []) ||
      (!props.pendingGoal && !roomGoalAvailable(detail))
    )
      return;
    setGoalSheet({ origin, visible: true });
  });
  useImperativeHandle(props.findRoom, () => (mode) => {
    setPostJump(null);
    if (mode === "discussions") {
      if (sendingNow.current) return;
      destination.current = null;
      setDiscussionSheet("open");
      return;
    }
    if (mode === "pins") {
      setPinSheet("open");
      return;
    }
    if (search) return;
    end.release.set(end.release.get() + 1);
    followingEnd.current = false;
    setSearch({ query: "", selected: null });
  });
  const author = (speaker: string) => {
    if (speaker === "user") return gt`You`;
    const bot =
      props.machineBots.find((entry) => entry.id === speaker) ??
      retired.find((entry) => entry.id === speaker);
    return bot ? `${bot.name} @${bot.handle}` : gt`Former member`;
  };
  const sharing = useRef<AbortController | null>(null);
  const exportReady = props.canExport && focused;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- cancel a pending file handoff on blur, host change or loss of access
  useLayoutEffect(() => {
    if (!exportReady) return;
    return () => sharing.current?.abort();
  }, [exportReady]);
  useImperativeHandle(props.exportRoom, () => (host, roomId) => {
    if (!exportReady || sharing.current || host !== environmentId || roomId !== room.id) return;
    const controller = new AbortController();
    const allowed = () =>
      !controller.signal.aborted &&
      AppState.currentState === "active" &&
      readEnvironmentScope(environmentId, AuthOrchestrationReadScope);
    if (!allowed()) return;
    const transcript =
      messages.length === detail.messages.length
        ? matterRoomTranscript(
            roomId,
            { ...detail, room: { ...room, title: roomDisplayTitle(room) } },
            author,
            gt`Attachments`,
          )
        : null;
    if (!transcript) {
      Dialog.alert(
        gt`Couldn’t Export Conversation`,
        gt`Wait for the full conversation to load before exporting.`,
      );
      return;
    }
    sharing.current = controller;
    void shareRoomTranscript(transcript, allowed)
      .catch(() => false)
      .then((opened) => {
        sharing.current = null;
        if (!opened && allowed()) {
          Dialog.alert(
            gt`Couldn’t Export Conversation`,
            gt`Could not open the share sheet. Try again.`,
          );
        }
      });
  });
  const result = roomSearch(messages, search?.query ?? "", search?.selected ?? null, author);
  const matchId = result.post?.id ?? null;
  if (search && matchId !== search.selected) setSearch({ ...search, selected: matchId });
  const closeSearch = () => {
    if (!search) return;
    setPostJump(null);
    followingEnd.current = atEnd;
    setSearch(null);
  };
  const jumpToQuote = useStableCallback((source: MatterBotRoomMessage) => {
    if (
      source.roomId !== room.id ||
      !messages.some((post) => post.roomId === room.id && post.id === source.id)
    ) {
      Dialog.alert(gt`Message unavailable`);
      return;
    }
    selectionHaptic();
    setPostJump((last) => ({
      id: source.id,
      revision: (last?.revision ?? 0) + 1,
      fromQuote: true,
    }));
  });
  const revealed = useRef<PostJump | null>(null);
  const revealMatch = useStableCallback((id: string, y: number, jump: PostJump | null) => {
    if (postJump !== jump || (jump?.id ?? matchId) !== id) return false;
    // Polls and keyboard changes can lay out the same marker again after VoiceOver has moved on.
    if (jump?.fromQuote && revealed.current === jump) return false;
    revealed.current = jump;
    // Row coordinates are relative to the log, which already starts below the navigation bar.
    const offset = Math.max(0, y - 56);
    // Don't follow or acknowledge arrivals between the jump and the native scroll event.
    // A short log already at its end may not emit a scroll event at all.
    if (!search) {
      followingEnd.current = false;
      setAtEnd(false);
    }
    jumpScroll(offset);
    return true;
  });

  const allowed = useStableCallback(
    () => props.allowed(scope) && hostChecks && !discussionSheet && !goalSheet && !search,
  );
  const sendAllowed = useStableCallback(
    (attempt: RoomSubmission) =>
      allowed() &&
      (!attempt.context || detail.acceptsContext === true) &&
      attempt.roster === roomRosterKey(detail, props.members),
  );
  const eligible = useStableCallback(
    (attempt: RoomSubmission) =>
      allowed() && pending.includes(attempt) && canRetrySubmission(attempt, detail, props.members),
  );
  const whileSending = <T,>(operation: () => Promise<T>) => {
    sendingNow.current = true;
    setSending(true);
    return operation().finally(() => {
      sendingNow.current = false;
      setSending(false);
    });
  };
  const forget = (attempt: RoomSubmission) => {
    props.setPending((prev) => prev.filter((item) => item !== attempt));
    discardRoomFiles(attempt.context?.files ?? []);
  };

  const sentMessage = (message: MatterBotRoomMessage) => {
    setPostJump(null);
    setSent((current) => [...current, message]);
    props.onChanged();
  };
  const send = useStableCallback(
    async (
      text: string,
      recipientIds: ReadonlyArray<string>,
      heldIds: ReadonlyArray<string>,
      unsent: ReadonlyArray<string>,
      context?: RoomDraftContext,
    ): Promise<"sent" | "failed" | "unconfirmed"> => {
      if (
        !allowed() ||
        sendingNow.current ||
        !recipientIds.length ||
        (context && !detail.acceptsContext)
      )
        return "failed";
      if (pending.some((item) => sameRoomDraft(item, text, context))) {
        Dialog.alert(
          gt`Delivery Unconfirmed`,
          gt`Check the original message before sending it again.`,
        );
        return "failed";
      }
      if (props.pending.length >= 8) {
        Dialog.alert(
          gt`Delivery Unconfirmed`,
          gt`Check or dismiss an unconfirmed message in this room or its other discussions first.`,
        );
        return "failed";
      }
      const legacy = detail.replyRevision
        ? null
        : roomSendNonce(nonces.current, text, recipientIds, newRoomNonce, [
            context?.replyTo ?? null,
            ...(context?.files.map((file) => file.id) ?? []),
            ...heldIds,
          ]);
      const attempt: RoomSubmission = {
        roomId: room.id,
        text,
        recipientIds: [...recipientIds].sort(),
        heldIds: [...heldIds],
        nonce: legacy?.nonce ?? newRoomNonce(),
        context,
        roster: roomRosterKey(detail, props.members),
      };
      return whileSending(async () => {
        try {
          const message = await matterBotRoomsActions.send(environmentId, attempt, () =>
            sendAllowed(attempt),
          );
          if (!message) {
            if (allowed())
              Dialog.alert(
                gt`Not Sent: This Room’s Bots Changed`,
                gt`Check who your message reaches now, then send it again.`,
              );
            return "failed";
          }
          if (legacy) legacy.sent(unsent);
          if (props.allowed(scope)) sentMessage(message);
          return "sent";
        } catch (error) {
          const rejected =
            isMatterBotsRequestError(error) &&
            error.status >= 400 &&
            error.status < 500 &&
            error.status !== 408;
          if (!legacy && !rejected && !isRoomUploadError(error)) {
            props.setPending((prev) => [...prev, attempt]);
            if (props.allowed(scope)) errorHaptic();
            return "unconfirmed";
          }
          if (!props.allowed(scope)) return "failed";
          errorHaptic();
          if (isRoomUploadError(error)) {
            Dialog.alert(
              gt`Upload Failed`,
              gt`Check the connection or remove the attachment and try again.`,
            );
          } else if (isMatterBotsRequestError(error) && error.status === 409) {
            void matterBotsActions.refresh();
            props.onChanged();
            if (error.code === "replies_waiting")
              Dialog.alert(
                gt`Not Sent: Replies Are Waiting`,
                gt`The room paused with replies waiting. Your message replaces them: send it again, or Continue first.`,
              );
            else
              Dialog.alert(
                gt`Not Sent: This Room’s Bots Changed`,
                gt`Check who your message reaches now, then send it again.`,
              );
          } else if (rejected) {
            Dialog.alert(gt`Couldn’t Send`, describeBotError(error, gt));
          } else {
            Dialog.alert(
              gt`Delivery Unconfirmed`,
              gt`Check the conversation before trying again. Update Matter on this machine to check delivery.`,
            );
          }
          return "failed";
        }
      });
    },
  );
  const recover = useStableCallback(
    async (attempt: RoomSubmission, mode: "check" | "retry" | "reconnect") => {
      if (!allowed() || sendingNow.current || !pending.includes(attempt) || !detail.replyRevision)
        return;
      const checkReceipt = async () => {
        const receipt = await matterBotRoomsActions
          .receipt(room.id, {
            environmentId,
            clientNonce: attempt.nonce,
          })
          .catch((error: unknown) => {
            if (isMatterBotsUnreachable(error)) return receiptUnavailable;
            throw error;
          });
        if (!allowed()) return;
        const decision = roomReceiptDecision(environmentId, room.id, receipt, mode);
        if (decision === "invalid" || decision === "unconfirmed") {
          if (mode !== "reconnect") {
            Dialog.alert(
              gt`Delivery Unconfirmed`,
              decision === "invalid"
                ? gt`Couldn’t verify this receipt. Check the connection and try again.`
                : gt`No receipt yet. Check again or retry the original message.`,
            );
          }
          return;
        }
        if (decision === "retry") {
          const fresh = await matterBotRoomsActions.retryTarget(environmentId, room.id);
          if (!allowed()) return;
          if (!eligible(attempt) || !canRetrySubmission(attempt, fresh.detail, fresh.members)) {
            props.onChanged();
            void matterBotsActions.refresh();
            Dialog.alert(
              gt`Couldn’t Retry Message`,
              gt`The room changed. Review the recipients and waiting replies before sending a new message.`,
            );
            return;
          }
          const message = await matterBotRoomsActions.send(
            environmentId,
            { ...attempt, retryRevision: fresh.detail.replyRevision },
            () => eligible(attempt),
          );
          if (!message || !allowed()) return;
          sentMessage(message);
        } else props.onChanged();
        forget(attempt);
        successHaptic();
        Dialog.alert(gt`Message Posted`, attempt.text);
      };
      return whileSending(checkReceipt).catch((error: unknown) => {
        if (mode === "reconnect" || !allowed()) return;
        props.onChanged();
        void matterBotsActions.refresh();
        Dialog.alert(
          gt`Delivery Unconfirmed`,
          isRoomUploadError(error)
            ? gt`Couldn’t upload the original files.`
            : isMatterBotsRequestError(error) && error.status === 409
              ? gt`Check the latest recipients and waiting replies before trying again.`
              : gt`Check the connection and try again.`,
        );
      });
    },
  );
  const reconnect = useRef(false);
  const checkPending = useStableCallback(async () => {
    for (const attempt of pending) await recover(attempt, "reconnect");
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- check receipts once after a lost connection, independently of the room poll
  useEffect(() => {
    if (!props.connected) reconnect.current = true;
    else if (reconnect.current && props.current && focused && !sending) {
      reconnect.current = false;
      void checkPending();
    }
  }, [props.connected, props.current, focused, sending, checkPending]);
  const review = (attempt: RoomSubmission) => {
    const names = props.members
      .filter((bot) => attempt.recipientIds.includes(bot.id))
      .map((bot) => bot.name)
      .join(", ");
    const files = attempt.context?.files.map((file) => file.name).join(", ");
    Dialog.alert(
      gt`Delivery Unconfirmed`,
      [
        attempt.text,
        files,
        names ? gt`To: ${{ names }}` : null,
        attempt.heldIds.length ? gt`Retrying replaces the waiting replies.` : null,
        !detail.replyRevision ? gt`Update Matter on this machine to check delivery.` : null,
      ]
        .filter(Boolean)
        .join("\n\n"),
      [
        ...(detail.replyRevision
          ? [
              { text: gt`Check Delivery`, onPress: () => void recover(attempt, "check") },
              { text: gt`Retry Original`, onPress: () => void recover(attempt, "retry") },
            ]
          : []),
        { text: gt`Copy Text`, onPress: () => copyTextWithHaptic(attempt.text) },
        {
          text: gt`Dismiss`,
          style: "destructive",
          onPress: () => {
            if (props.allowed(scope) && !sendingNow.current) forget(attempt);
          },
        },
        { text: gt`Cancel`, style: "cancel" },
      ],
    );
  };

  // The room between the bar and the card, less the keyboard: the composer's lists keep to it.
  const lift = keyboard > 0 ? Math.max(0, keyboard - (insets.bottom - 8)) : 0;
  const maxStack = Math.max(0, windowHeight - barInset - 8 - lift - dockBottom - dockHeight);
  const column = { width: "100%" as const, maxWidth: columnWidth, alignSelf: "center" as const };
  return (
    <View style={[styles.page, { backgroundColor: ground.hex }]}>
      <Animated.View {...HIDES_KEYBOARD} style={[styles.flex, scrollVisibility, reach.frame]}>
        <ChatScrollRefContext value={scrollRef}>
          <ScrollRowsContext value={scrollRowRegistry}>
            <KeyboardChatScrollView
              ref={list}
              ScrollViewComponent={CHAT_SCROLL_VIEW}
              removeClippedSubviews={false}
              style={styles.flex}
              contentInsetAdjustmentBehavior="never"
              scrollIndicatorInsets={{ top: barInset, bottom: dockHeight + dockBottom }}
              keyboardLiftBehavior="never"
              restingOffset={restingOffset}
              keyboardDismissMode="interactive"
              keyboardShouldPersistTaps="always"
              offset={insets.bottom - 8}
              contentContainerStyle={{
                paddingLeft: reach.content.paddingLeft + margin - barReach.left,
                paddingRight: reach.content.paddingRight + margin - barReach.right,
                paddingTop: barInset + 12,
                flexGrow: 1,
              }}
              onContentSizeChange={onScrollLayout}
              onLayout={onScrollLayout}
              onScroll={onListScroll}
              scrollEventThrottle={8}
            >
              <View ref={headRef} collapsable={false} />
              <MMeasured
                // As in Messages, a short conversation starts at the top, so nothing under it moves it.
                style={[column, messages.length === 0 ? styles.log : null]}
                onSize={(size) => setLogWidth(Math.floor(size.width))}
              >
                <RoomLog
                  glide={glide.style}
                  glideBelow={glide.below}
                  onArrive={expectGlide}
                  watched={props.current && focused && active && !search}
                  noticed={notice}
                  reactions={props.reactions}
                  logWidth={logWidth}
                  postPins={props.postPins}
                  postJump={postJump}
                  onJump={jumpToQuote}
                  matchId={matchId}
                  matchAttachmentId={result.attachmentId}
                  onMatchLayout={revealMatch}
                  retired={retired}
                  onReply={
                    detail.acceptsContext && !readOnly && !archived && !sending
                      ? (message) => {
                          closeSearch();
                          composer.current?.replyTo(message);
                        }
                      : undefined
                  }
                  detail={detail}
                  current={props.current && focused}
                  onRetry={props.onRetry}
                  messages={messages}
                  members={props.members}
                  machineBots={props.machineBots}
                  environmentId={environmentId}
                  onPreview={setPreview}
                />
              </MMeasured>
              <View ref={markerRef} collapsable={false} onLayout={onScrollLayout} />
              <Animated.View
                ref={spacerRef}
                onLayout={onScrollLayout}
                collapsable={false}
                style={roomStyle}
              />
              <Animated.View style={dockStyle} />
            </KeyboardChatScrollView>
          </ScrollRowsContext>
        </ChatScrollRefContext>
      </Animated.View>
      {/* The log scrolls under the bar; the page colour behind the title keeps it readable. */}
      <ChatHeaderEdge />
      <RoomDock bottom={insets.bottom}>
        <View
          pointerEvents="box-none"
          style={[
            column,
            {
              maxWidth: columnWidth + 2 * margin,
              paddingHorizontal: margin,
              paddingBottom: dockBottom,
            },
          ]}
        >
          <DockGround height={dockHeight + dockBottom} />
          <JumpToLatestButton
            pill={search ? null : pill}
            onPress={() => end.latest.set(end.latest.get() + 1)}
            style={JUMP_OVER_DOCK}
          />
          {search ? (
            <MMeasured onSize={(size) => setSearchHeight(Math.ceil(size.height))}>
              <RoomSearch
                query={search.query}
                result={result}
                partial={detail.messages.length < room.lastSeq}
                hasMessages={messages.length > 0}
                onQuery={(query) => {
                  setPostJump(null);
                  setSearch({ query, selected: null });
                }}
                onSelect={(selected) => {
                  setPostJump(null);
                  setSearch({ ...search, selected });
                }}
                onStart={() => {
                  setPostJump(null);
                  jumpScroll(0);
                }}
                onClose={closeSearch}
              />
            </MMeasured>
          ) : readOnly ? (
            <MMeasured onSize={(size) => setComposerHeight(Math.round(size.height))}>
              <GlassLayer radius={22} style={styles.archived}>
                <MText variant="subheadline" color="secondaryInk">{gt`Read only`}</MText>
              </GlassLayer>
            </MMeasured>
          ) : archived ? (
            <ArchivedBar
              discussion={roomRoot(room) !== room.id}
              restoring={props.restoring}
              onRestore={props.onRestore}
              onHeight={(height) => setComposerHeight(Math.round(height))}
            />
          ) : null}
          {notice ? (
            <RoomNotice
              room={room}
              waiting={botsOf(
                detail.deliveries.filter((delivery) => delivery.state === "held"),
              ).flatMap((id) => props.machineBots.find((bot) => bot.id === id)?.name ?? [])}
              onContinue={props.current ? props.onContinue : undefined}
              onHeight={(height) => setNoticeHeight(Math.round(height))}
            />
          ) : null}
          {/* Keep drafts and attachments while searching or waiting for Restore. */}
          <View
            pointerEvents="box-none"
            style={archived || readOnly || search ? styles.gone : null}
          >
            <RoomComposer
              shown={!(archived || readOnly || search)}
              initial={props.initial}
              ref={composer}
              onJump={jumpToQuote}
              acceptsContext={detail.acceptsContext === true}
              heldBotIds={room.controls?.heldBotIds ?? []}
              defaultResponder={room.defaultResponder ?? "everyone"}
              members={props.members}
              retired={props.retired}
              ready={props.current && focused && !!props.sessionId}
              dictationAllowed={
                archived ||
                readOnly ||
                search ||
                pinSheet ||
                discussionSheet ||
                goalSheet ||
                preview
                  ? null
                  : allowed
              }
              pending={pending}
              onReview={review}
              stopRevision={props.onStop ? detail.replyRevision : undefined}
              onStop={props.onStop}
              unreachable={props.rosterFailed}
              stopped={room.state === "stopped"}
              discussion={room.discussion?.linked === true}
              sending={sending}
              hostChecks={hostChecks}
              machine={props.machine || gt`that machine`}
              waiting={waiting}
              maxStack={maxStack}
              onSend={send}
              onHeight={(height) => {
                if (!archived && !readOnly && !search) setComposerHeight(Math.round(height));
              }}
            />
          </View>
        </View>
      </RoomDock>
      {goalSheet ? (
        <RoomGoalSheet
          visible={goalSheet.visible}
          environmentId={environmentId}
          origin={goalSheet.origin}
          detail={detail}
          members={props.members}
          pending={props.pendingGoal}
          onPending={props.onPendingGoal}
          ready={focused && props.goalOrigin === goalSheet.origin}
          allowed={(ids) => props.goalAllowed(scope, goalSheet.origin, ids)}
          onPosted={(message) => {
            if (message && !search) sentMessage(message);
            else props.onChanged();
          }}
          onReload={props.onChanged}
          onClose={() => setGoalSheet({ ...goalSheet, visible: false })}
          onDismiss={() => setGoalSheet(null)}
        />
      ) : null}
      {props.sessionId && room.discussion && discussionSheet ? (
        <RoomDiscussions
          environmentId={environmentId}
          sessionId={props.sessionId}
          room={room}
          writable={!readOnly && props.current && !archived}
          visible={discussionSheet === "open"}
          onClose={(id) => {
            destination.current = id ?? null;
            setDiscussionSheet("closing");
          }}
          onDismiss={() => {
            setDiscussionSheet(null);
            const next = destination.current;
            destination.current = null;
            if (!next || next === room.id || !props.current || !focused || sendingNow.current)
              return;
            const saved = composer.current?.park();
            if (!saved) {
              Dialog.alert(
                gt`Couldn’t Open Discussion`,
                gt`Wait for the current attachment or message to finish.`,
              );
              return;
            }
            props.onSwitch(next, { ...saved, nonces: nonces.current });
          }}
        />
      ) : null}
      <RoomPinsSheet
        visible={pinSheet === "open"}
        pins={props.postPins}
        messages={messages}
        author={author}
        onClose={() => setPinSheet("closing")}
        onDismiss={() => setPinSheet(null)}
        onSelect={(id) => {
          setPinSheet("closing");
          setPostJump({ id, revision: 0, fromQuote: false });
        }}
        onUnpin={(id) => setBotPinned(props.postPins.key(id), false)}
      />
      <FilePreviewModal source={preview} onRequestClose={() => setPreview(null)} />
    </View>
  );
}

/** Where the field would be in an archived room: it takes no messages until it is restored. */
function ArchivedBar(props: {
  readonly discussion: boolean;
  readonly restoring: boolean;
  readonly onRestore: () => void;
  readonly onHeight: (height: number) => void;
}) {
  const gt = useGT();
  return (
    <MMeasured onSize={(size) => props.onHeight(size.height)}>
      <GlassLayer radius={22} style={styles.archived}>
        <MSymbol name="archivebox" size={17} tintColor={MatterColors.secondaryLabel} />
        <View style={styles.archivedText}>
          <MText variant="subheadline" weight="600">
            {props.discussion ? gt`This discussion is archived` : gt`This room is archived`}
          </MText>
          <MText variant="footnote" color="secondaryInk">
            {gt`Restore it to send messages.`}
          </MText>
        </View>
        <MButton
          title={gt`Restore`}
          variant="tinted"
          size="small"
          loading={props.restoring}
          accessibilityHint={
            props.discussion
              ? gt`Puts the discussion back in its room`
              : gt`Puts the room back under Rooms`
          }
          onPress={props.onRestore}
        />
      </GlassLayer>
    </MMeasured>
  );
}

/** A room notice's height until it is measured: its title, two lines and the gap under it. */
const NOTICE_HEIGHT = 76;

/** Why the room is quiet, over the field, where the draft that would wake it is written. */
function RoomNotice(props: {
  readonly room: MatterBotRoomDetail["room"];
  /** The bots whose replies the cap holds. */
  readonly waiting: readonly string[];
  readonly onContinue: (() => void) | undefined;
  readonly onHeight: (height: number) => void;
}) {
  const gt = useGT();
  const large = useAccessibilityTextSize();
  const { room } = props;
  const paused = room.state === "paused";
  const lines = paused
    ? [
        // A message cap leaves the count at its limit; below it, only the round cap holds replies.
        room.used >= room.maxMessages
          ? gt`Reached Replies per send (${{ max: room.maxMessages }}).`
          : gt`Reached Rounds per send (${{ max: room.maxRounds }}).`,
        props.waiting.length > 0 ? gt`Waiting: ${{ names: props.waiting.join(", ") }}.` : null,
        gt`Continue starts a new count.`,
      ]
        .filter(Boolean)
        .join(" ")
    : room.discussion?.linked
      ? gt`Your next message starts this discussion again.`
      : gt`Your next message starts the room again.`;
  return (
    <MMeasured style={styles.notice} onSize={(size) => props.onHeight(size.height)}>
      <GlassLayer radius={22} style={[styles.archived, large ? styles.noticeStacked : null]}>
        <MSymbol
          name={paused ? "pause.fill" : "stop.fill"}
          size={15}
          tintColor={paused ? MatterColors.orange : MatterColors.secondaryLabel}
        />
        <View accessible accessibilityRole="alert" style={large ? null : styles.archivedText}>
          <MText variant="subheadline" weight="600">
            {paused ? gt`Paused` : gt`Stopped`}
          </MText>
          <MText variant="footnote" color="secondaryInk" numberOfLines={large ? undefined : 3}>
            {lines}
          </MText>
        </View>
        {paused && props.onContinue ? (
          <MButton
            title={gt`Continue`}
            icon="play.fill"
            variant="tinted"
            size="small"
            onPress={props.onContinue}
          />
        ) : null}
      </GlassLayer>
    </MMeasured>
  );
}

function RoomLog(props: {
  readonly glide: ReturnType<typeof useFollowGlide>["style"];
  /** For the rows under a note that comes in among them. */
  readonly glideBelow: ReturnType<typeof useFollowGlide>["below"];
  /** Before a new row is laid out, with the height of such a note. */
  readonly onArrive: (note: number) => void;
  /** The room is in front and up to date, so what arrives is seen arriving. */
  readonly watched: boolean;
  /** A notice stands over the field, in the room a row that left would keep. */
  readonly noticed: boolean;
  readonly logWidth: number | null;
  readonly postPins: ReturnType<typeof roomPostPins>;
  readonly postJump: PostJump | null;
  readonly onJump: (source: MatterBotRoomMessage) => void;
  readonly matchId: string | null;
  readonly matchAttachmentId: string | null;
  readonly onMatchLayout: (id: string, y: number, jump: PostJump | null) => boolean;
  readonly retired: readonly MatterBot[];
  readonly onReply: ((message: MatterBotRoomMessage) => void) | undefined;
  readonly detail: MatterBotRoomDetail;
  readonly reactions: MessageReactions | null;
  readonly current: boolean;
  readonly onRetry: ((delivery: MatterBotRoomDelivery, name: string) => void) | undefined;
  readonly messages: ReadonlyArray<MatterBotRoomMessage>;
  readonly members: ReadonlyArray<Bot>;
  readonly machineBots: ReadonlyArray<Bot>;
  readonly environmentId: EnvironmentId;
  readonly onPreview: (source: FilePreviewSource) => void;
}) {
  const gt = useGT();
  const dark = useColorScheme() === "dark";
  const openLinked = useOpenLinkedChat();
  const { detail, messages, machineBots } = props;
  const margin = useLayoutMargin();
  const columnWidth = useChatColumn();
  const width = useWindowDimensions().width;
  const reach = useBarReach();
  const sides = use(ShellSideInsetsContext);
  const page = width - sides.left - sides.right - 2 * margin + reach.left + reach.right;
  const available = Math.max(96, props.logWidth ?? Math.min(columnWidth, page));
  const quotes = roomReplySources(detail.room.id, messages);
  const quoteTarget = useRef<ComponentRef<typeof View>>(null);
  const room = detail.room;
  const botFor = (id: string) => machineBots.find((bot) => bot.id === id);
  const answering =
    room.archivedAt !== null || room.state === "stopped"
      ? []
      : detail.deliveries.filter(
          (delivery) =>
            (delivery.state === "pending" || delivery.state === "dispatched") &&
            props.members.some((member) => member.id === delivery.botId),
        );
  const unanswered = detail.deliveries.filter(
    (delivery) => delivery.state === "interrupted" || delivery.state === "failed",
  );
  const { plan, places } = useRoomLanding(
    messages,
    answering,
    unanswered,
    detail,
    props.watched,
    props.noticed,
  );
  const { under } = plan;
  const pushes = (delivery: MatterBotRoomDelivery) =>
    plan.notes.has(delivery.id) && delivery.messageId === messages[under]?.id;
  const reduced = useReducedMotion();
  const { onArrive } = props;
  // Rows this old are off the page; the ones from here on glide.
  const [glidesFrom] = useState(() => Math.max(0, messages.length - 40));
  const noteViews = useRef(new Map<string, ComponentRef<typeof View>>());
  const arrive = useStableCallback(() => {
    const heights = unanswered
      .filter(pushes)
      .map(({ id }) => noteViews.current.get(id)?.getBoundingClientRect().height ?? 0);
    onArrive(heights.reduce((sum, height) => sum + height, 0));
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- tells the UI thread, before it hears of the new rows, that the next follow makes way for them
  useLayoutEffect(() => {
    if (plan.live) arrive();
  }, [plan, arrive]);
  const formerFor = (id: string) => props.retired.find((bot) => bot.id === id);
  /** Saved bot ids as handles; one who can no longer be named is "a former member", as on web. */
  const handles = (ids: ReadonlyArray<string>) => {
    const { names, former } = roomAudienceNames(ids, (id) => {
      const bot = botFor(id) ?? formerFor(id);
      return bot ? `@${bot.handle}` : undefined;
    });
    return [
      ...names,
      ...(former === 1
        ? [gt`a former member`]
        : former > 1
          ? [gt`${{ count: former }} former members`]
          : []),
    ].join(", ");
  };
  const goals = new Map(detail.goals?.map((goal) => [goal.messageId, goal]));
  const caption = (message: MatterBotRoomMessage) => {
    const goal = goals.get(message.id);
    const coordinator = message.goalCoordinatorId ?? goal?.coordinatorId;
    if (!coordinator) {
      const audience = roomMessageAudience(message.recipients, room.memberIds);
      return audience ? gt`to ${{ names: handles(audience) }}` : null;
    }
    const name = handles([coordinator]);
    const label = gt`Goal coordinated by ${{ name }}`;
    switch (goal?.state) {
      case "gathering":
        return gt`${{ label }} · Gathering replies (${{ count: goal.answeredCount }} of ${{ total: goal.contributorIds.length }})`;
      case "coordinating":
        return gt`${{ label }} · Preparing answer`;
      case "answered":
        return gt`${{ label }} · Answer posted`;
      case "incomplete":
        return gt`${{ label }} · No final answer`;
      case "stopped":
        return gt`${{ label }} · Stopped`;
      default:
        return label;
    }
  };
  const openChat = (thread: ScopedThreadRef) => {
    tapHaptic();
    startOpeningEnvironmentThread(thread.environmentId, thread.threadId);
    openLinked(thread);
  };
  const navigation = useMatterNavigation();
  const sessionId = useEnvironmentSessionId(props.environmentId);
  const connection = usePreparedConnection(props.environmentId);
  const openDelivery = useStableCallback(
    (thread: ScopedThreadRef, delivery: MatterBotRoomDelivery) => {
      const { environmentId } = thread;
      const active = navigation.getState();
      const route = active?.routes[active.index];
      const member = props.members.find((bot) => bot.id === delivery.botId);
      if (
        !props.current ||
        !member ||
        (delivery.state === "dispatched" &&
          (room.archivedAt !== null || room.state === "stopped")) ||
        roomDeliveryThread(environmentId, room.id, member, delivery)?.threadId !==
          thread.threadId ||
        !sessionId ||
        environmentId !== props.environmentId ||
        !navigation.isFocused() ||
        route?.name !== "BotRoom" ||
        !route.params ||
        !("roomId" in route.params) ||
        !("environmentId" in route.params) ||
        route.params.roomId !== room.id ||
        route.params.environmentId !== environmentId ||
        connection._tag !== "Some" ||
        !isBotReadCurrent(
          { environmentId, botId: delivery.botId },
          { sessionId, origin: connection.value.httpBaseUrl },
        ) ||
        delivery.threadId !== thread.threadId ||
        !roomDeliveryStillCurrent(detail.deliveries, delivery)
      )
        return;
      openChat(thread);
    },
  );
  const openChatOf = (bot: Bot) => {
    if (bot.mainThreadId !== null)
      openChat({ environmentId: props.environmentId, threadId: bot.mainThreadId });
  };

  const quoteFor = (source: MatterBotRoomMessage | null | undefined) =>
    source === undefined ? null : (
      <RoomQuote
        source={source}
        author={
          !source
            ? ""
            : source.speaker === "user"
              ? gt`You`
              : ((botFor(source.speaker) ?? formerFor(source.speaker))?.name ?? gt`Former member`)
        }
        onJump={props.onJump}
      />
    );

  const [firstUnread] = useState(room.read?.firstUnreadSeq);
  if (messages.length === 0 && answering.length === 0) {
    return (
      <View style={styles.empty}>
        {props.members.length > 0 ? (
          <RoomFaces bots={props.members} size={64} ground={dark ? "#000000" : "#F4F4F4"} />
        ) : null}
        <MText variant="title3" weight="600" style={styles.center}>
          {room.title}
        </MText>
        <MText variant="subheadline" color="secondaryInk" style={styles.center}>
          {room.archivedAt !== null
            ? gt`Nothing was said here before the room was archived.`
            : room.defaultResponder && room.defaultResponder !== "everyone"
              ? gt`Use @handle to ask one bot or @all to ask all active bots. All members can read the conversation.`
              : gt`All active bots get a message without an @mention. Use @handle to ask one bot; bots hand work to each other the same way.`}
        </MText>
      </View>
    );
  }
  const follows = (index: number) => {
    const message = messages[index];
    return (
      message !== undefined &&
      message.seq !== firstUnread &&
      !startsCluster(messages[index - 1], message) &&
      continuesRun(messages[index - 1], message)
    );
  };
  const ghosts = plan.ghosts.length ? (
    <Animated.View key="ghosts" style={under >= 0 ? props.glideBelow : props.glide}>
      <RoomGhosts plan={plan} avatarOf={(id) => botFor(id)?.avatar} />
    </Animated.View>
  ) : null;
  return (
    <>
      {messages.map((message, index) => {
        const matched = props.matchId === message.id;
        const jump =
          props.postJump?.id === message.id && message.roomId === room.id ? props.postJump : null;
        const jumped = jump !== null;
        const pinned = props.postPins.ids.has(message.id);
        const grouped = follows(index);
        const divider = startsCluster(messages[index - 1], message);
        const missed = unanswered.filter((delivery) => delivery.messageId === message.id);
        const reply: ChatMessageMenuItem | null = props.onReply
          ? {
              id: "reply",
              title: gt`Reply`,
              symbol: "arrowshape.turn.up.left.fill",
              onPress: () => props.onReply?.(message),
            }
          : null;
        const reactions = reactionControls(
          message.roomId === room.id && index < detail.messages.length ? props.reactions : null,
          message.id,
          gt,
        );
        const menu: ChatMessageMenuItem[] = [
          ...(reply ? [reply] : []),
          ...reactions.items,
          {
            id: pinned ? "unpin" : "pin",
            title: pinned ? gt`Unpin Message` : gt`Pin Message on This Device`,
            symbol: pinned ? "pin.slash" : "pin",
            onPress: () => {
              tapHaptic();
              setBotPinned(props.postPins.key(message.id), !pinned);
            },
          },
          {
            id: "copy",
            title: gt`Copy`,
            symbol: "doc.on.doc",
            onPress: () => copyTextWithHaptic(message.text),
          },
          {
            id: "share",
            title: gt`Share`,
            symbol: "square.and.arrow.up",
            onPress: () => void Share.share({ message: message.text }).catch(() => undefined),
          },
        ];
        const source = quotes.get(message.id);
        const firstAttachment = jump?.fromQuote
          ? (message.attachments?.find(
              (file) => file.type === "image" || imageMimeType(file) !== null,
            ) ?? message.attachments?.[0])
          : null;
        const quote = quoteFor(source);
        const moves = under >= 0 && index > under ? props.glideBelow : props.glide;
        const glide = index >= glidesFrom ? moves : null;
        const unread = message.seq === firstUnread;
        const landing = plan.landed.has(message.id)
          ? replyLanding(
              divider || unread ? null : (plan.landed.get(message.id) ?? null),
              { paddingTop: grouped ? 4 : 12, grouped, drop: BOT_FACE_DROP },
              plan.displaces,
              reduced,
            )
          : undefined;
        return (
          <Fragment key={message.id}>
            {message.id === plan.first && plan.firstNote === null ? ghosts : null}
            {divider || unread ? (
              <Animated.View style={glide}>
                {divider ? (
                  <MText variant="caption1" color="secondaryInk" style={styles.time}>
                    {roomClusterTime(message.createdAt)}
                  </MText>
                ) : null}
                {unread ? (
                  <View style={styles.unread}>
                    <View style={styles.unreadRule} />
                    <MText variant="caption1" weight="600" color="secondaryInk">
                      {gt`New replies`}
                    </MText>
                    <View style={styles.unreadRule} />
                  </View>
                ) : null}
              </Animated.View>
            ) : null}
            {matched ? (
              <View
                onLayout={(event) =>
                  props.onMatchLayout(message.id, event.nativeEvent.layout.y, null)
                }
              />
            ) : null}
            {jump ? (
              <View
                key={jump.revision}
                onLayout={(event) => {
                  if (!props.onMatchLayout(message.id, event.nativeEvent.layout.y, jump)) return;
                  if (jump.fromQuote && quoteTarget.current) {
                    AccessibilityInfo.sendAccessibilityEvent(quoteTarget.current, "focus");
                  }
                }}
              />
            ) : null}
            <MeasuredRow id={message.id}>
              <Animated.View style={glide}>
                {message.speaker === "user" ? (
                  <UserMessage
                    matched={jumped || (matched && !props.matchAttachmentId)}
                    matchAttachmentId={
                      (matched ? props.matchAttachmentId : null) ?? firstAttachment?.id ?? null
                    }
                    chips={reactions.chips}
                    menu={menu}
                    quote={quote}
                    ref={jump?.fromQuote ? quoteTarget : null}
                    onPreview={props.onPreview}
                    environmentId={props.environmentId}
                    width={Math.min(300, Math.floor(available * 0.82))}
                    message={message}
                    grouped={grouped}
                    last={!follows(index + 1)}
                    caption={caption(message)}
                  />
                ) : (
                  <BotMessage
                    landing={landing}
                    matched={jumped || (matched && !props.matchAttachmentId)}
                    matchAttachmentId={
                      (matched ? props.matchAttachmentId : null) ?? firstAttachment?.id ?? null
                    }
                    chips={reactions.chips}
                    width={Math.floor((available - BOT_GUTTER) * 0.92)}
                    menu={menu}
                    quote={quote}
                    ref={jump?.fromQuote ? quoteTarget : null}
                    message={message}
                    bot={botFor(message.speaker)}
                    formerName={formerFor(message.speaker)?.name}
                    grouped={grouped}
                    last={!follows(index + 1)}
                    handedTo={message.recipients.length > 0 ? handles(message.recipients) : null}
                    environmentId={props.environmentId}
                    onOpenChat={openChatOf}
                    onPreview={props.onPreview}
                  />
                )}
              </Animated.View>
            </MeasuredRow>
            {missed.map((delivery) => {
              const bot = botFor(delivery.botId);
              return bot ? (
                <Fragment key={delivery.id}>
                  {delivery.id === plan.firstNote ? ghosts : null}
                  <View
                    ref={(view) => {
                      if (view) noteViews.current.set(delivery.id, view);
                      else noteViews.current.delete(delivery.id);
                    }}
                    style={[styles.missedRoom, { minHeight: plan.noteRooms.get(delivery.id) }]}
                  >
                    <Animated.View
                      entering={plan.notes.has(delivery.id) && !reduced ? TYPING_IN : undefined}
                    >
                      <Animated.View
                        style={[styles.missedRow, pushes(delivery) ? props.glideBelow : glide]}
                      >
                        <MissedNote
                          bot={bot}
                          roomId={room.id}
                          delivery={delivery}
                          environmentId={props.environmentId}
                          current={
                            props.current &&
                            message.roomId === room.id &&
                            room.memberIds.includes(bot.id)
                          }
                          onOpen={openDelivery}
                        />
                        {props.onRetry && bot.enabled && canRetryRoomDelivery(room, delivery) ? (
                          <MButton
                            title={gt`Retry`}
                            variant="tinted"
                            size="small"
                            accessibilityHint={gt`Retry ${{ name: bot.name }}’s reply`}
                            onPress={() => props.onRetry?.(delivery, bot.name)}
                          />
                        ) : null}
                      </Animated.View>
                    </Animated.View>
                  </View>
                </Fragment>
              ) : null;
            })}
          </Fragment>
        );
      })}
      {plan.first === null && plan.firstNote === null ? ghosts : null}
      {answering.map((delivery, index) => {
        const bot = props.members.find((member) => member.id === delivery.botId);
        return bot ? (
          <RoomDeliveryRow
            key={`${plan.epoch}:${delivery.id}`}
            places={places}
            arrives={plan.live && !reduced}
            glide={props.glide}
            bot={bot}
            delivery={delivery}
            environmentId={props.environmentId}
            current={props.current && !room.controls?.heldBotIds.includes(bot.id)}
            roomId={room.id}
            onOpen={openDelivery}
            named={index > 0 || messages.at(-1)?.speaker !== bot.id}
            quote={
              delivery.messageId === messages.at(-1)?.id
                ? null
                : quoteFor(
                    messages.find(
                      (post) => post.id === delivery.messageId && post.roomId === room.id,
                    ) ?? null,
                  )
            }
          />
        ) : null;
      })}
      {/* A bot that ends without a reply leaves its row's room, so the words over it hold still. */}
      {plan.tail > 0 && !props.noticed ? <View style={{ height: plan.tail }} /> : null}
    </>
  );
}

function UserMessage({
  ref,
  ...props
}: {
  readonly matchAttachmentId: string | null;
  readonly matched: boolean;
  readonly menu: readonly ChatMessageMenuItem[];
  readonly chips: ReactElement | null;
  readonly quote: ReactElement | null;
  readonly ref: Ref<ComponentRef<typeof View>>;
  readonly environmentId: EnvironmentId;
  readonly onPreview: (source: FilePreviewSource) => void;
  readonly width: number;
  readonly message: MatterBotRoomMessage;
  readonly grouped: boolean;
  /** The last of its run: the corners between two of its bubbles tighten. */
  readonly last: boolean;
  readonly caption: string | null;
}) {
  const scheme = useColorScheme() === "dark" ? "dark" : "light";
  const fill = useSentBubbleColor() ?? NEUTRAL_SENT_BUBBLE[scheme];
  return (
    <View style={[styles.userRow, { paddingTop: props.grouped ? 4 : 14 }]}>
      {props.message.attachments?.length ? (
        <ChatAttachments
          environmentId={props.environmentId}
          attachments={props.message.attachments}
          highlightedId={props.matchAttachmentId}
          align="trailing"
          width={props.width}
          messageActions={props.menu.filter((item) => item.reaction || item.id === "reply")}
          onPreview={props.onPreview}
        />
      ) : null}
      {props.quote}
      <ChatMessageMenu
        items={props.menu}
        style={[
          styles.userMenu,
          props.message.attachments?.length && !props.quote ? styles.afterFiles : null,
        ]}
      >
        <View
          ref={ref}
          style={[
            styles.bubble,
            {
              backgroundColor: fill,
              borderTopRightRadius: props.grouped ? 6 : 19,
              borderBottomRightRadius: props.last ? 19 : 6,
            },
            props.matched && styles.match,
          ]}
          accessible
          accessibilityLabel={props.message.text}
          {...chatMenuAccessibilityActions(props.menu)}
        >
          <MText style={styles.bubbleText}>{props.message.text}</MText>
        </View>
      </ChatMessageMenu>
      {props.chips}
      {props.caption ? (
        <MText variant="caption1" color="secondaryInk" style={styles.caption}>
          {props.caption}
        </MText>
      ) : null}
    </View>
  );
}

function BotMessage({
  ref,
  ...props
}: {
  readonly width: number;
  readonly chips: ReactElement | null;
  readonly matchAttachmentId: string | null;
  readonly matched: boolean;
  readonly menu: readonly ChatMessageMenuItem[];
  readonly quote: ReactElement | null;
  readonly ref: Ref<ComponentRef<typeof View>>;
  readonly message: MatterBotRoomMessage;
  readonly bot: Bot | undefined;
  /** The speaker's name when the machine has retired it. */
  readonly formerName: string | undefined;
  readonly grouped: boolean;
  /** The last of its run, which carries the bot's face. */
  readonly last: boolean;
  readonly handedTo: string | null;
  readonly landing: BotFrameLanding | undefined;
  readonly environmentId: EnvironmentId;
  readonly onOpenChat: (bot: Bot) => void;
  readonly onPreview: (source: FilePreviewSource) => void;
}) {
  const gt = useGT();
  const { bot } = props;
  const name = bot?.name ?? props.formerName ?? gt`Former member`;
  const menu: readonly ChatMessageMenuItem[] =
    bot && bot.mainThreadId !== null
      ? [
          ...props.menu,
          {
            id: "open-chat",
            title: gt`Open ${{ name }}’s Chat`,
            symbol: "bubble.left",
            onPress: () => props.onOpenChat(bot),
          },
        ]
      : props.menu;
  const body = (
    <View style={styles.botBody}>
      {props.quote}
      <ChatMessageMenu items={menu}>
        <RoomBubble
          maxTextWidth={props.width - 2 * BOT_BUBBLE_INSET_X}
          matched={props.matched}
          lead={!props.grouped}
          last={props.last}
        >
          {bot && bot.mainThreadId !== null ? (
            <BotMarkdown
              ref={ref}
              speaker={name}
              menu={menu}
              markdown={props.message.text}
              bot={bot}
              threadId={bot.mainThreadId}
              environmentId={props.environmentId}
              onOpenChat={props.onOpenChat}
              onPreview={props.onPreview}
            />
          ) : (
            <PlainBotMarkdown ref={ref} speaker={name} menu={menu} markdown={props.message.text} />
          )}
        </RoomBubble>
      </ChatMessageMenu>
      {props.message.attachments?.length ? (
        <ChatAttachments
          environmentId={props.environmentId}
          attachments={props.message.attachments}
          highlightedId={props.matchAttachmentId}
          align="leading"
          width={Math.min(props.width, 360)}
          messageActions={menu.filter((item) => item.reaction || item.id === "reply")}
          onPreview={props.onPreview}
        />
      ) : null}
      {props.chips}
      {props.handedTo ? (
        <MText variant="caption1" color="secondaryInk" style={styles.handed}>
          {gt`Handed to ${{ names: props.handedTo }}`}
        </MText>
      ) : null}
    </View>
  );
  return (
    <View style={{ paddingTop: props.grouped ? 4 : 12 }}>
      {bot ? (
        <BotMessageFrame
          bot={{ direct: false, id: bot.id, name, avatar: bot.avatar }}
          lead={!props.grouped}
          last={props.last}
          landing={props.landing}
        >
          {body}
        </BotMessageFrame>
      ) : (
        <Animated.View entering={props.landing?.body} style={styles.former}>
          {props.grouped ? null : (
            <MText variant="caption1" color="secondaryInk" style={styles.formerName}>
              {name}
            </MText>
          )}
          {body}
        </Animated.View>
      )}
    </View>
  );
}

/**
 * A bot's words with its links live, as its own chat opens them: a file opens from the bot's
 * main chat and workspace, another chat as a chat, the web in Safari. A file path that can't be
 * placed in that workspace opens the bot's chat instead, where the reply has its context.
 */
function BotMarkdown(props: {
  readonly ref: Ref<ComponentRef<typeof View>>;
  readonly speaker: string;
  readonly menu: readonly ChatMessageMenuItem[];
  readonly markdown: string;
  readonly bot: Bot;
  readonly threadId: ThreadId;
  readonly environmentId: EnvironmentId;
  readonly onOpenChat: (bot: Bot) => void;
  readonly onPreview: (source: FilePreviewSource) => void;
}) {
  const { ref, speaker, markdown, menu } = props;
  const style = useChatMarkdownStyle();
  const thread = { environmentId: props.environmentId, threadId: props.threadId };
  const shell = useQuietThreadShell(thread);
  const project = useProject(
    shell === null ? null : { environmentId: props.environmentId, projectId: shell.projectId },
  );
  const workspaceRoot = shell?.worktreePath ?? project?.workspaceRoot ?? null;
  const links = useChatLinkHandlers({ thread, workspaceRoot, onPreview: props.onPreview });
  const open = (href: string) => {
    const link = resolveMarkdownLinkPresentation(href);
    if (link.kind === "file" && resolveFileLinkPath(workspaceRoot, link.path) === null) {
      props.onOpenChat(props.bot);
      return;
    }
    links.onLinkPress?.(href);
  };
  return (
    <View ref={ref} {...roomMessageAccessibility({ speaker, markdown, menu }, open)}>
      <SelectableMarkdownText
        markdown={markdown}
        textStyle={style}
        blockMenus={false}
        {...links}
        onLinkPress={open}
      />
    </View>
  );
}

function roomMessageAccessibility(
  props: { speaker: string; markdown: string; menu: readonly ChatMessageMenuItem[] },
  open: (href: string) => void,
) {
  return chatMessageAccessibility(
    `${props.speaker}, ${stripReplyMarkdownToPlainText(props.markdown)}`,
    [...props.menu, ...chatReplyLinkActions(props.markdown, open)],
  );
}

/** A former member's words, or a bot with no chat yet: only web links have somewhere to go. */
function PlainBotMarkdown(props: {
  readonly ref: Ref<ComponentRef<typeof View>>;
  readonly speaker: string;
  readonly markdown: string;
  readonly menu: readonly ChatMessageMenuItem[];
}) {
  const { ref, speaker, markdown, menu } = props;
  const style = useChatMarkdownStyle();
  const open = (href: string) => void tryOpenWebLink(href);
  return (
    <View ref={ref} {...roomMessageAccessibility({ speaker, markdown, menu }, open)}>
      <SelectableMarkdownText
        markdown={markdown}
        textStyle={style}
        blockMenus={false}
        onLinkPress={open}
      />
    </View>
  );
}

interface DeliveryProps {
  readonly environmentId: EnvironmentId;
  readonly roomId: string;
  readonly bot: Bot;
  readonly delivery: MatterBotRoomDelivery;
  readonly current: boolean;
  readonly onOpen: (thread: ScopedThreadRef, delivery: MatterBotRoomDelivery) => void;
}

function useDeliveryTarget(props: DeliveryProps) {
  const { environmentId, roomId, bot, delivery } = props;
  const thread = props.current ? roomDeliveryThread(environmentId, roomId, bot, delivery) : null;
  const shell = useQuietThreadShell(thread);
  const main = useQuietThreadShell(
    thread && bot.mainThreadId && thread.threadId !== bot.mainThreadId
      ? { environmentId, threadId: bot.mainThreadId }
      : null,
  );
  return liveRoomThread(thread, roomId, bot.id, bot.projectId, shell, main);
}

function MissedNote(props: DeliveryProps) {
  const gt = useGT();
  const tint = useMatterTint();
  const target = useDeliveryTarget(props);
  const openMissed = useStableCallback((thread: ScopedThreadRef, shown: MatterBotRoomDelivery) => {
    if (
      target?.thread.environmentId === thread.environmentId &&
      target.thread.threadId === thread.threadId
    ) {
      props.onOpen(thread, shown);
    }
  });
  const missed =
    props.delivery.state === "interrupted"
      ? gt`${{ name: props.bot.name }}’s reply was interrupted.`
      : gt`${{ name: props.bot.name }} didn’t answer`;
  if (!target)
    return (
      <View style={styles.missed}>
        <MText variant="footnote" color="secondaryInk" style={styles.center}>
          {missed}
        </MText>
      </View>
    );
  return (
    <Pressable
      accessibilityRole="link"
      accessibilityLabel={missed}
      accessibilityHint={gt`Open ${{ name: props.bot.name }}’s chat`}
      onPress={() => openMissed(target.thread, props.delivery)}
      style={({ pressed }) => [styles.missed, pressed ? styles.pressedNote : null]}
    >
      <MText variant="footnote" color="secondaryInk" style={styles.center}>
        {missed}
        {" · "}
        <MText variant="footnote" weight="600" style={{ color: tint }}>
          {gt`Open Chat`}
        </MText>
      </MText>
    </Pressable>
  );
}

const NO_STATUS = Atom.make("empty" as const);
const NO_ERROR = Atom.make<ThreadSyncError | null>(null);

function RoomDeliveryRow(
  props: DeliveryProps & {
    readonly quote: ReactElement | null;
    /** False while it goes on from this bot's own last message, which carries the name. */
    readonly named: boolean;
    readonly places: LiveRowPlaces;
    readonly glide: ReturnType<typeof useFollowGlide>["style"];
    /** It is seen arriving. */
    readonly arrives: boolean;
  },
) {
  const { bot, delivery, places } = props;
  // Another bot's reply can land over a row that shows: it keeps the lines it came with, so it
  // never grows under the reader.
  const [named] = useState(props.named);
  const [quoted] = useState(props.quote !== null);
  const place = (part: Partial<LiveRowPlace>) => {
    const known = places.get(delivery.id);
    places.set(delivery.id, {
      ...(known ?? {
        height: 0,
        name: named ? bot.name : null,
        nameHeight: 0,
        lineTop: 0,
        lineHeight: 0,
        words: "",
      }),
      ...part,
    });
  };
  const said = useStableCallback((words: string) => place({ words }));
  const { fontScale } = useWindowDimensions();
  // As tall as a one-line reply, which then takes its place without the chat getting shorter.
  const lineHeight = useChatMarkdownStyle().lineHeight * fontScale + 2 * BOT_BUBBLE_INSET_Y;
  const gt = useGT();
  const ground = useChatGround().hex;
  const tint = useMatterTint();
  const target = useDeliveryTarget(props);
  const activity = roomDeliveryActivity(target, delivery);
  const typing = activity === "typing";
  const candidate = activity === "typing" ? null : activity;
  const answered =
    useRequestAnswer(candidate?.thread ?? null, candidate?.pending.id ?? null) !== null;
  const detail = useQuietThreadStructure(candidate?.thread ?? null);
  const status = useAtomValue(
    candidate ? environmentThreadDetails.statusAtom(candidate.thread) : NO_STATUS,
  );
  const error = useAtomValue(
    candidate ? environmentThreadDetails.errorAtom(candidate.thread) : NO_ERROR,
  );
  const decision =
    candidate && !answered && detail && status === "live" && error === null
      ? roomDeliveryDecision(candidate, delivery, detail)
      : null;
  const openDecision = useStableCallback((requestId: string, shown: MatterBotRoomDelivery) => {
    if (decision && candidate?.pending.id === requestId) props.onOpen(candidate.thread, shown);
  });
  const label =
    decision === "approval"
      ? gt`Needs approval`
      : decision === "question"
        ? gt`Needs your input`
        : gt({ context: "bot state" })`Waiting`;
  return (
    <Animated.View entering={props.arrives ? TYPING_IN : undefined} layout={ROOM_ROW_GLIDE}>
      <Animated.View
        style={[styles.typingRow, named ? null : styles.typingGrouped, props.glide]}
        onLayout={(event) => place({ height: event.nativeEvent.layout.height })}
      >
        {named ? (
          <MText
            variant="caption1"
            color="secondaryInk"
            numberOfLines={1}
            onLayout={(event) => place({ nameHeight: event.nativeEvent.layout.height })}
            style={styles.typingName}
            importantForAccessibility="no"
            accessibilityElementsHidden
          >
            {bot.name}
          </MText>
        ) : null}
        {quoted && props.quote ? <View style={styles.typingQuote}>{props.quote}</View> : null}
        <View
          style={[styles.botRow, { minHeight: lineHeight }]}
          onLayout={(event) =>
            place({
              lineTop: event.nativeEvent.layout.y,
              lineHeight: event.nativeEvent.layout.height,
            })
          }
        >
          <MatterBotAvatar
            avatar={bot.avatar}
            identity={bot.id}
            size={BOT_AVATAR_SIZE}
            activity={decision ? "needs-you" : typing ? "working" : "waiting"}
            ground={ground}
          />
          {typing && target ? (
            <RoomTypingPhrase
              thread={target.thread}
              title={target.source.title}
              runId={delivery.runId}
              onPhrase={said}
              spoken={gt`${{ name: bot.name }} is answering`}
            />
          ) : decision && candidate ? (
            <Pressable
              accessibilityRole="link"
              accessibilityLabel={`${bot.name}, ${label}`}
              accessibilityHint={gt`Open ${{ name: bot.name }}’s chat`}
              onPress={() => openDecision(candidate.pending.id, delivery)}
              hitSlop={4}
              style={({ pressed }) => [styles.deliveryLink, pressed && styles.pressedNote]}
            >
              <MText variant="subheadline" weight="500" style={{ color: MatterColors.needsInk }}>
                {label}
              </MText>
              <MText variant="subheadline" weight="600" style={{ color: tint }}>
                {decision === "approval" ? gt`Review approval` : gt`Answer question`}
              </MText>
            </Pressable>
          ) : (
            <MText
              variant="subheadline"
              color="secondaryInk"
              accessibilityLabel={`${bot.name}, ${label}`}
              style={styles.typingWords}
            >
              {label}
            </MText>
          )}
        </View>
      </Animated.View>
    </Animated.View>
  );
}

/** What the bot is doing now, in the words its own chat's typing row uses. */
function RoomTypingPhrase(props: {
  readonly thread: ScopedThreadRef;
  readonly title: string;
  readonly runId: MatterBotRoomDelivery["runId"];
  readonly spoken: string;
  readonly onPhrase: (words: string) => void;
}) {
  const m = useMessages();
  const entries = useAtomValue(environmentThreadDetails.timelineVisibleTurnItemsAtom(props.thread));
  const phrase = props.runId
    ? deriveLiveActivityPhrase(
        { runs: [{ id: props.runId }], visibleTurnItems: entries },
        props.title,
        m,
      )
    : null;
  const words = phrase ?? m(MATTER_AI_STATUS_LABELS.thinking);
  const { onPhrase } = props;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- keeps the last words for the copy that fades when the row leaves
  useLayoutEffect(() => onPhrase(words), [words, onPhrase]);
  return (
    <View accessible accessibilityLabel={props.spoken} style={styles.typingWords}>
      <MatterStatusText
        text={words}
        variant="subheadline"
        color={MatterColors.secondaryInk}
        glint={MatterColors.label}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  gone: { display: "none" },
  page: { flex: 1 },
  loading: { flex: 1, alignItems: "center", justifyContent: "center" },
  dock: { position: "absolute", left: 0, right: 0, bottom: 0 },
  log: { flexGrow: 1 },
  title: { maxWidth: 260 },
  titleRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    minHeight: 44,
    paddingLeft: 8,
    paddingRight: 16,
  },
  titleText: { flexShrink: 1, minWidth: 0 },
  empty: {
    flexGrow: 1,
    alignItems: "center",
    justifyContent: "center",
    gap: 10,
    paddingHorizontal: 24,
    paddingVertical: 48,
  },
  center: { textAlign: "center" },
  match: { outlineWidth: 2, outlineColor: MatterColors.ink, outlineOffset: 3 },
  userRow: { alignItems: "flex-end", gap: 4 },
  userMenu: { maxWidth: "82%" },
  afterFiles: { marginTop: 4 },
  bubble: {
    borderRadius: 19,
    borderCurve: "continuous",
    paddingHorizontal: BOT_BUBBLE_INSET_X,
    paddingVertical: BOT_BUBBLE_INSET_Y,
  },
  bubbleText: { color: MatterColors.white },
  caption: { paddingRight: 6, textAlign: "right" },
  // The bot chats' group rhythm: the time over a cluster, the name over a run, the face at its foot.
  time: { textAlign: "center", paddingTop: 16, paddingBottom: 4 },
  unread: { flexDirection: "row", alignItems: "center", gap: 10, paddingTop: 14 },
  unreadRule: {
    flex: 1,
    height: StyleSheet.hairlineWidth,
    backgroundColor: MatterColors.separator,
  },
  former: { paddingLeft: BOT_GUTTER },
  formerName: { paddingBottom: 2 },
  botRow: { flexDirection: "row", alignItems: "center", gap: BOT_AVATAR_GAP },
  botBody: { alignItems: "flex-start", gap: 4 },
  handed: { paddingTop: 2 },
  missedRoom: { justifyContent: "center" },
  missedRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "center",
    justifyContent: "center",
  },
  missed: {
    flexShrink: 1,
    minHeight: 44,
    paddingVertical: 8,
    paddingHorizontal: 16,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: 12,
  },
  pressedNote: { backgroundColor: MatterColors.fill },
  archived: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    paddingLeft: 16,
    paddingRight: 10,
    paddingVertical: 10,
  },
  archivedText: { flex: 1, gap: 1 },
  notice: { paddingBottom: 8 },
  noticeStacked: { flexDirection: "column", alignItems: "flex-start" },
  typingRow: { paddingTop: 12 },
  typingGrouped: { paddingTop: 4 },
  typingName: { paddingLeft: BOT_GUTTER, paddingBottom: 2 },
  typingQuote: { paddingLeft: BOT_GUTTER, paddingTop: 2, alignItems: "flex-start" },
  typingWords: { flexShrink: 1, minWidth: 0 },
  deliveryLink: {
    flexShrink: 1,
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "center",
    columnGap: 10,
    rowGap: 4,
    minHeight: 36,
    borderRadius: 8,
  },
});
