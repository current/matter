import { useKeyboardScrollToEnd } from "@legendapp/list/keyboard";
import type { LegendListRef } from "@legendapp/list/react-native";
import { NavigationRouteContext, StackActions } from "@react-navigation/native";
import {
  AuthOrchestrationOperateScope,
  EnvironmentId,
  ThreadId,
  type ScopedThreadRef,
} from "@t3tools/contracts";
import { useRef, useState } from "react";
import { StyleSheet, View } from "react-native";
import { useReanimatedKeyboardAnimation } from "react-native-keyboard-controller";
import { runOnJS, useAnimatedReaction, useSharedValue } from "react-native-reanimated";

import { useComposerBottomInset } from "../../../../components/ComposerSurface";
import {
  FilePreviewModal,
  type FilePreviewSource,
} from "../../../../components/ui/FilePreviewModal";
import { useProject, useQuietThreadShell } from "../../../../state/entities";
import { useEnvironmentScope } from "../../../../state/session";
import { useEnvironmentThread } from "../../../../state/threads";
import { useSelectedThreadWorktree } from "../../../../state/use-selected-thread-worktree";
import { COMPOSER_COLLAPSED_CHROME } from "../../../threads/ThreadComposer";
import {
  ThreadInspectorNavigationContext,
  type ThreadInspectorTarget,
} from "../../../threads/thread-inspector-navigation";
import {
  useMatterRootNavigation,
  useMatterRoute,
  type ChatParams,
  type MatterRootParamList,
} from "../navigation/matterRoutes";
import { CHAT_GROUND } from "./chatColors";
import { ChatComposerDock } from "./ChatComposerDock";
import { useChatHeader } from "./chatHeader";
import { ChatHeaderEdge } from "./ChatHeaderEdge";
import { useMatterMotion } from "./chatMotion";
import { ChatTranscript } from "./ChatTranscript";

/** @public The root stack mounts the chat's sheets from here, beside `Chat`. */
export { CHAT_ROUTES, type ChatRouteParamList } from "./chatRoutes";

/** The pushed chat (a linked or side chat, or any chat under the Tab Bar): the bar has Back. */
export function ChatScreen() {
  const route = useMatterRoute<MatterRootParamList, "Chat">();
  useChatHeader(route.params, "pushed");
  return <ChatBody chat={route.params} />;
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
      <PageChatHeader chat={props.chat} />
      <ChatBody chat={props.chat} />
    </NavigationRouteContext.Provider>
  );
}

function PageChatHeader(props: { readonly chat: ChatParams }) {
  useChatHeader(props.chat, "page");
  return null;
}

function ChatBody(props: { readonly chat: ChatParams }) {
  const thread = {
    environmentId: EnvironmentId.make(props.chat.environmentId),
    threadId: ThreadId.make(props.chat.threadId),
  };
  const canReply = useEnvironmentScope(thread.environmentId, AuthOrchestrationOperateScope);
  const { selectedThreadCwd } = useSelectedThreadWorktree();
  // The selection catches up with a new chat a beat late; the chat's own thread knows its folder.
  const shell = useQuietThreadShell(thread);
  const project = useProject(
    shell === null ? null : { environmentId: thread.environmentId, projectId: shell.projectId },
  );
  const workspaceRoot = shell?.worktreePath ?? project?.workspaceRoot ?? selectedThreadCwd;
  const listRef = useRef<LegendListRef | null>(null);
  const { freeze, scrollMessageToEnd } = useKeyboardScrollToEnd({ listRef });
  const composerBottomInset = useComposerBottomInset();
  // The composer measures itself on its first layout; until then the collapsed estimate.
  const contentInsetEndAdjustment = useSharedValue(COMPOSER_COLLAPSED_CHROME + composerBottomInset);
  const [sending, setSending] = useState(false);
  const [farFromEnd, setFarFromEnd] = useState(false);
  const [preview, setPreview] = useState<FilePreviewSource | null>(null);
  const { reduced } = useMatterMotion();
  const keyboard = useReanimatedKeyboardAnimation();
  const sendingNow = useRef(false);
  const followDeferred = useRef(false);
  // The composer growing (more lines, a reply, a notice) keeps the newest message above it
  // while the reader follows the end. A moving keyboard lifts the list itself, so a resize
  // during its move is followed once it lands, gliding; a send scrolls on its own.
  const followEnd = (afterKeyboard: boolean) => {
    requestAnimationFrame(() => {
      const progress = keyboard.progress.get();
      if (progress > 0 && progress < 1) {
        followDeferred.current = true;
        return;
      }
      if (afterKeyboard && !followDeferred.current) return;
      followDeferred.current = false;
      const list = listRef.current;
      if (list === null || sendingNow.current || freeze.get()) return;
      if (!list.getState().isFollowingEnd) return;
      void list.scrollToEnd({ animated: afterKeyboard && !reduced });
    });
  };
  useAnimatedReaction(
    () => keyboard.progress.value === 0 || keyboard.progress.value === 1,
    (settled, wasSettled) => {
      if (settled && wasSettled === false) runOnJS(followEnd)(true);
    },
  );
  const setSendingNow = (value: boolean) => {
    sendingNow.current = value;
    setSending(value);
  };
  const root = useMatterRootNavigation();
  // Side chats and other threads a chat links to open as chats of their own.
  const openLinkedThread = (target: ThreadInspectorTarget) => {
    if (target.type !== "thread") return;
    root.dispatch(
      StackActions.push("Chat", { environmentId: target.environmentId, threadId: target.threadId }),
    );
  };

  return (
    <ThreadInspectorNavigationContext value={openLinkedThread}>
      <KeepThreadLoaded thread={thread} />
      <View style={styles.screen}>
        <ChatTranscript
          thread={thread}
          workspaceRoot={workspaceRoot}
          canReply={canReply}
          listRef={listRef}
          contentInsetEndAdjustment={contentInsetEndAdjustment}
          keyboardOffset={composerBottomInset}
          freeze={freeze}
          sending={sending}
          onPreview={setPreview}
          onFarFromEndChange={setFarFromEnd}
        />
        <ChatHeaderEdge />
        <ChatComposerDock
          thread={thread}
          contentInsetEndAdjustment={contentInsetEndAdjustment}
          onResize={() => followEnd(false)}
          scrollMessageToEnd={scrollMessageToEnd}
          freeze={freeze}
          onSendingChange={setSendingNow}
          jumpVisible={farFromEnd}
          onJumpToLatest={() => void listRef.current?.scrollToEnd({ animated: true })}
        />
        <FilePreviewModal source={preview} onRequestClose={() => setPreview(null)} />
      </View>
    </ThreadInspectorNavigationContext>
  );
}

/**
 * Subscribing keeps the thread loaded and streaming while it is open. The whole thread changes
 * with every event of a running turn, so the subscription renders nothing of its own.
 */
function KeepThreadLoaded(props: { readonly thread: ScopedThreadRef }) {
  useEnvironmentThread(props.thread.environmentId, props.thread.threadId);
  return null;
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: CHAT_GROUND },
});
