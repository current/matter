import type { ChatScrollState } from "@t3tools/client-runtime/matter/chat-scroll";
import { useAtomMount } from "@effect/atom-react";
import { Atom } from "effect/reactivity";
import { asideSessionIdOfThread } from "@t3tools/client-runtime/matter/aside";
import { threadRuntimeIsActive } from "@t3tools/client-runtime/state/models";
import { threadHandoffClosesComposer } from "@t3tools/client-runtime/state/peerLinks";
import { NavigationRouteContext, useIsFocused } from "@react-navigation/native";
import {
  AuthOrchestrationOperateScope,
  AuthOrchestrationReadScope,
  EnvironmentId,
  isProviderNativeSubagentThread,
  MATTER_ROOM_THREAD_PREFIX,
  matterBotMainThreadId,
  matterRoomThreadBinding,
  ThreadId,
  type ScopedThreadRef,
} from "@t3tools/contracts";
import { readAloudController } from "../../../read-aloud/playback";
import { use, useEffect, useRef, useState } from "react";
import { StyleSheet, View } from "react-native";
import type { KeyboardChatScrollViewRef } from "react-native-keyboard-controller";
import { useAnimatedReaction, useSharedValue } from "react-native-reanimated";

import { useBotForChat, useMachineBot } from "../api/matterBots";
import { BotChatContext, useBotChatPresentation } from "./bot/BotChatContext";
import { liveRoomThread } from "../bots/rooms/roomDelivery";
import { botChatReadOnly, isBotConversation } from "../bots/botTopics";
import { BotChatAssignments } from "../bots/BotChatAssignments";
import { BotChatArtifacts } from "../bots/BotChatArtifacts";
import { AsideChat } from "../aside/AsideChat";
import { useComposerBottomInset } from "../../../../components/ComposerSurface";
import { scopedThreadKey } from "../../../../lib/scopedEntities";
import {
  FilePreviewModal,
  type FilePreviewSource,
} from "../../../../components/ui/FilePreviewModal";
import { useProject, useQuietThreadShell } from "../../../../state/entities";
import { useEnvironmentScope } from "../../../../state/session";
import { useEnvironmentShellReadiness } from "../../../../state/shell";
import { environmentThreads } from "../../../../state/threads";
import { markFailedThreadCreationSeen } from "../../../../state/pending-thread-creation";
import { useSelectedThreadWorktree } from "../../../../state/use-selected-thread-worktree";
import { COMPOSER_COLLAPSED_CHROME } from "../../../threads/ThreadComposer";
import {
  ThreadInspectorNavigationContext,
  type ThreadInspectorTarget,
} from "../../../threads/thread-inspector-navigation";
import { normalizeThreadRequestFocus } from "../../../threads/threadRequestFocus";
import {
  useMatterRoute,
  type ChatParams,
  type MatterRootParamList,
} from "../navigation/matterRoutes";
import { chatKey } from "../navigation/chatPlacement";
import { LatestReplyCapture } from "../drawer/latestReplies";
import { ShellChromeContext } from "../navigation/shellChrome";
import { useOpenLinkedChat } from "../navigation/useOpenChat";
import { usePageBarCapacity, useTabletopDeck } from "../navigation/useShellLayout";
import { useChatGround } from "./chatColors";
import { COMPOSER_HIT } from "../composer/composerLogic";
import { composerKeyboardOffset, useComposerRestPadding } from "../composer/ComposerCard";
import { BotTopicFamily, BotTopicUndo, ReadOnlyBotDock } from "./BotTopicDock";
import { CrampedChatContext } from "./crampedChat";
import { ChatBandContext, opensWorking, useChatBandSpace } from "./chatBandSpace";
import { CHAT_BAND } from "./ChatLiveLine";
import { dockKeyboardMoves, makeDockKeyboard } from "./dockKeyboard";
import { ChatComposerDock, openingDockHeight, shellAwaitsQuestion } from "./ChatComposerDock";
import { DUO_STAGE, useDuoStageFor } from "./bot/duoStage";
import { ChatDeckBar } from "./ChatDeckBar";
import { ChatFocusedReplyBackdrop } from "./ChatFocusedReply";
import { useChatCreationDetail } from "./chatCreation";
import { useChatHeader } from "./chatHeader";
import { ChatHeaderEdge, useSideStatusBar } from "./ChatHeaderEdge";
import { ComposerStandIn } from "../composer/ComposerStandIn";
import { oneRowRoom } from "../composer/oneRowBox";
import { ChatRevealContext, makeChatEndState } from "./ChatMotionHeight";
import { ChatTranscript } from "./ChatTranscript";
import { PlainGlassContext } from "../ui/GlassSurface";
import { chatVisitTracker } from "./chatVisit";
import { SUBAGENT_BAR_HEIGHT } from "./SubagentBar";

/** @public The root stack mounts the chat's sheets from here, beside `Chat`. */
export { CHAT_ROUTES, type ChatRouteParamList } from "./chatRoutes";

const TRANSCRIPT_DOCK_GAP = 14;

/** The pushed chat (a linked or side chat, or any chat under the Tab Bar): the bar has Back. */
export function ChatScreen() {
  const route = useMatterRoute<MatterRootParamList, "Chat">();
  if (asideSessionIdOfThread(route.params.threadId) !== null)
    return <AsideChat key={chatKey(route.params)} chat={route.params} placement="pushed" />;
  return <PushedChat key={chatKey(route.params)} chat={route.params} />;
}

function PushedChat(props: { readonly chat: ChatParams }) {
  return (
    <>
      <PushedChatHeader chat={props.chat} />
      <ChatBody chat={props.chat} placement="pushed" />
    </>
  );
}

function PushedChatHeader(props: { readonly chat: ChatParams }) {
  useChatHeader(props.chat, "pushed", usePageBarCapacity());
  return null;
}

/**
 * The chat in Home's place: under the phone's drawer, or beside the iPad's sidebar. Its bar leads
 * with the menu button instead of Back. The thread hooks read their chat from the route's params,
 * so it gets a Chat route of its own.
 */
export function PageChat(props: { readonly chat: ChatParams }) {
  return (
    <NavigationRouteContext.Provider
      value={{
        key: `Chat-${props.chat.environmentId}-${props.chat.threadId}`,
        name: "Chat",
        params: props.chat,
      }}
    >
      {asideSessionIdOfThread(props.chat.threadId) !== null ? (
        <AsideChat key={chatKey(props.chat)} chat={props.chat} placement="page" />
      ) : (
        <>
          <PageChatHeader chat={props.chat} />
          <ChatBody key={chatKey(props.chat)} chat={props.chat} placement="page" />
        </>
      )}
    </NavigationRouteContext.Provider>
  );
}

function PageChatHeader(props: { readonly chat: ChatParams }) {
  useChatHeader(props.chat, "page");
  return null;
}

function ChatBody(props: { readonly chat: ChatParams; readonly placement: "pushed" | "page" }) {
  const thread = {
    environmentId: EnvironmentId.make(props.chat.environmentId),
    threadId: ThreadId.make(props.chat.threadId),
  };
  const chrome = use(ShellChromeContext);
  const zen = chrome?.zen;
  const focused = useIsFocused();
  const speechPrefix = `${thread.environmentId}:${thread.threadId}:`;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Speech belongs to the focused chat and can outlive its screen.
  useEffect(() => {
    if (!focused) return;
    return () => {
      if (readAloudController.getSnapshot().id?.startsWith(speechPrefix)) {
        readAloudController.stop();
      }
    };
  }, [focused, speechPrefix]);
  const canRead = useEnvironmentScope(thread.environmentId, AuthOrchestrationReadScope);
  const canReply = useEnvironmentScope(thread.environmentId, AuthOrchestrationOperateScope);
  const { selectedThreadCwd } = useSelectedThreadWorktree();
  // The selection catches up with a new chat a beat late; the chat's own thread knows its folder.
  const shell = useQuietThreadShell(thread);
  const owner = useBotForChat(props.chat, shell);
  const conversations = owner?.bot.topicsSupported === true;
  const readOnly = botChatReadOnly(thread.threadId, owner);
  const reserved = thread.threadId.startsWith(MATTER_ROOM_THREAD_PREFIX);
  const binding = matterRoomThreadBinding(thread.threadId);
  const bot = useMachineBot(thread.environmentId, binding?.botId ?? "")?.bot;
  const main = useQuietThreadShell(
    binding
      ? {
          environmentId: thread.environmentId,
          threadId: matterBotMainThreadId(binding.botId),
        }
      : null,
  );
  const { synced, hasError } = useEnvironmentShellReadiness(binding ? thread.environmentId : null);
  const discussion =
    binding &&
    canRead &&
    synced &&
    !hasError &&
    (!bot || bot.mainThreadId === main?.id) &&
    liveRoomThread(thread, binding.roomId, binding.botId, bot?.projectId ?? null, shell, main)
      ? binding.roomId
      : null;
  // The bot's own conversations speak as it: Main, its topics and its side of a room.
  const sideStatusBar = useSideStatusBar();
  const botChat = useBotChatPresentation(
    owner?.bot ?? (discussion !== null && bot !== undefined ? bot : null),
    !reserved,
  );
  const capsuleBar = botChat !== null;
  const showsRailTitle = sideStatusBar && !zen && botChat === null;
  const project = useProject(
    shell === null ? null : { environmentId: thread.environmentId, projectId: shell.projectId },
  );
  const workspaceRoot = shell?.worktreePath ?? project?.workspaceRoot ?? selectedThreadCwd;
  const listRef = useRef<KeyboardChatScrollViewRef | null>(null);
  const [end] = useState(makeChatEndState);
  const stage = useDuoStageFor(botChat?.direct === true);
  const latest = () => end.latest.set(end.latest.get() + 1);
  const composerBottomInset = useComposerBottomInset();
  const restPadding = useComposerRestPadding(stage !== null);
  // The dock measures itself on its first layout; until then the height it had before, or what
  // the question it opens on leaves of it.
  const [openingComposerHeight] = useState(() =>
    openingDockHeight(
      scopedThreadKey(thread.environmentId, thread.threadId),
      COMPOSER_COLLAPSED_CHROME + composerBottomInset,
      shellAwaitsQuestion(shell) ? restPadding : null,
      botChat?.direct
        ? (stage ? DUO_STAGE.composer.height + DUO_STAGE.workRoom - CHAT_BAND.room : COMPOSER_HIT) +
            restPadding
        : shell !== null && isProviderNativeSubagentThread(shell.source)
          ? SUBAGENT_BAR_HEIGHT + restPadding
          : null,
    ),
  );
  const dockHeight = useSharedValue(openingComposerHeight);
  // In the Duo's tabletop pose the transcript's end rests above the crease, and the dock and the keyboard share the lower half, so the keyboard lifts the
  // transcript only past it.
  const deck = useTabletopDeck();
  const [opening] = useState(() => ({
    open: opensWorking(shell),
    room:
      readOnly || stage || threadHandoffClosesComposer(shell?.handoff ?? null) ? 0 : CHAT_BAND.room,
  }));
  const { space, spare } = useChatBandSpace(opening, end);
  const openingRoom = Math.max(
    openingComposerHeight + TRANSCRIPT_DOCK_GAP - (opening.open ? 0 : opening.room),
    deck,
  );
  const contentInsetEndAdjustment = useSharedValue(openingRoom);
  const [dockKeyboard] = useState(makeDockKeyboard);
  const dockRoom = () => {
    "worklet";
    const up = dockKeyboard.up.get();
    const closed = Math.max(up ? dockKeyboard.row.get() : 0, spare.get());
    const box = up ? oneRowRoom(dockKeyboard.box) : 0;
    return Math.max(dockHeight.get() - closed - box + TRANSCRIPT_DOCK_GAP, deck);
  };
  useAnimatedReaction(dockRoom, (room) => contentInsetEndAdjustment.set(room));
  // Before the chat's new place is worked out, so UIKit carries it there in the keyboard's one move.
  const onKeyboard = (inset: number) => {
    "worklet";
    dockKeyboardMoves(dockKeyboard, inset);
    contentInsetEndAdjustment.set(dockRoom());
  };
  const keyboardOffset =
    deck > 0
      ? deck - COMPOSER_COLLAPSED_CHROME
      : composerKeyboardOffset(restPadding, stage !== null);
  const [pill, setPill] = useState<ChatScrollState["pill"]>(null);
  const [cramped, setCramped] = useState(false);
  const [preview, setPreview] = useState<FilePreviewSource | null>(null);
  const openLinked = useOpenLinkedChat();
  const focusRequest = normalizeThreadRequestFocus(props.chat);
  const ground = useChatGround(stage).hex;
  // Side chats and other threads a chat links to open as chats of their own.
  const openLinkedThread = (target: ThreadInspectorTarget) => {
    if (target.type !== "thread") return;
    openLinked({ environmentId: target.environmentId, threadId: target.threadId });
  };

  return (
    <ThreadInspectorNavigationContext value={openLinkedThread}>
      <ChatRevealContext value={end.revealing}>
        <KeepThreadLoaded thread={thread} />
        {focused ? <RefusalSeen thread={thread} /> : null}
        {zen &&
        focused &&
        canRead &&
        shell?.latestRun?.status === "completed" &&
        !threadRuntimeIsActive(shell.runtime) ? (
          <LatestReplyCapture threadRef={thread} />
        ) : null}
        {!reserved && (owner || readOnly) ? <BotTopicFamily thread={thread} owner={owner} /> : null}
        {/* The ground is a leaf rather than this view's own fill, so the view stays flat: every
          level above a message counts against the 64 XCTest reads. */}
        <PlainGlassContext value={stage !== null}>
          <BotChatContext value={botChat}>
            <CrampedChatContext value={cramped}>
              <View style={styles.screen}>
                <View
                  pointerEvents="none"
                  style={[StyleSheet.absoluteFill, { backgroundColor: ground }]}
                />
                <BotChatArtifacts
                  thread={thread}
                  bot={owner}
                  working={threadRuntimeIsActive(shell?.runtime ?? null)}
                >
                  <BotChatAssignments thread={thread} owner={owner} shell={shell}>
                    <ChatTranscript
                      thread={thread}
                      focusRequest={focusRequest}
                      reactionBotId={
                        owner && shell?.id === thread.threadId && isBotConversation(owner, shell)
                          ? owner.bot.id
                          : null
                      }
                      workspaceRoot={workspaceRoot}
                      canReply={canReply && !readOnly}
                      chatArtifacts={canRead && canReply && !readOnly && !owner}
                      discussionId={discussion}
                      listRef={listRef}
                      contentInsetEndAdjustment={contentInsetEndAdjustment}
                      keyboardOffset={keyboardOffset}
                      end={end}
                      pane={props.placement}
                      onPreview={setPreview}
                      onPill={setPill}
                      onCramped={setCramped}
                      onKeyboard={onKeyboard}
                    />
                  </BotChatAssignments>
                </BotChatArtifacts>
                {!showsRailTitle ? (
                  capsuleBar && chrome?.sidebarFold ? (
                    <ChatHeaderEdge
                      height={stage ? DUO_STAGE.headerEdge : chrome.barTop + 44}
                      bare={stage !== null}
                    />
                  ) : (
                    <ChatHeaderEdge />
                  )
                ) : null}
                <ChatFocusedReplyBackdrop
                  threadKey={scopedThreadKey(thread.environmentId, thread.threadId)}
                />
                {deck > 0 ? (
                  <ChatDeckBar
                    chat={props.chat}
                    placement={props.placement}
                    pill={pill}
                    onJumpToLatest={latest}
                    fromEnd={end.fromEnd}
                  />
                ) : null}
                {readOnly ? (
                  shell && (
                    <ReadOnlyBotDock
                      shell={shell}
                      paused={owner?.bot.enabled === false}
                      discussionId={discussion}
                      pill={deck === 0 ? pill : null}
                      onJumpToLatest={latest}
                      canOperate={canReply && (!reserved || discussion !== null)}
                      onHeight={(height) => dockHeight.set(height)}
                    />
                  )
                ) : (
                  <>
                    <ComposerStandIn
                      thread={thread}
                      height={openingComposerHeight - CHAT_BAND.room}
                    />
                    <ChatBandContext value={space}>
                      <ChatComposerDock
                        pane={props.placement}
                        thread={thread}
                        contentInsetEndAdjustment={dockHeight}
                        dockKeyboard={dockKeyboard}
                        pill={pill}
                        onJumpToLatest={latest}
                      />
                    </ChatBandContext>
                  </>
                )}
                {conversations && owner.bot.mainThreadId === thread.threadId ? (
                  <BotTopicUndo bottom={openingRoom + 8} />
                ) : null}
                <FilePreviewModal source={preview} onRequestClose={() => setPreview(null)} />
              </View>
            </CrampedChatContext>
          </BotChatContext>
        </PlainGlassContext>
      </ChatRevealContext>
    </ThreadInspectorNavigationContext>
  );
}

const NO_THREAD_ATOM = Atom.make(null);

/**
 * Subscribing keeps the thread loaded and streaming while it is open, and counts as visiting it.
 * The whole thread changes with every event of a running turn, so this renders nothing of its own.
 */
function KeepThreadLoaded(props: { readonly thread: ScopedThreadRef }) {
  const { detailRef } = useChatCreationDetail(props.thread);
  useAtomMount(
    detailRef === null
      ? NO_THREAD_ATOM
      : environmentThreads.stateAtom(detailRef.environmentId, detailRef.threadId),
  );
  useAtomMount(chatVisitTracker(props.thread));
  return null;
}

/** A refused chat has no thread to visit: its page showing the reason is what reads it. */
function RefusalSeen(props: { readonly thread: ScopedThreadRef }) {
  const refused = useChatCreationDetail(props.thread).failedCreation !== null;
  const threadKey = scopedThreadKey(props.thread.environmentId, props.thread.threadId);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- records that the page showed, as a visit does for a thread
  useEffect(() => {
    if (refused) markFailedThreadCreationSeen(threadKey);
  }, [refused, threadKey]);
  return null;
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
});
