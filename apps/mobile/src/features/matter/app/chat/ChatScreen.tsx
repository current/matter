import { useAtomMount } from "@effect/atom-react";
import { NavigationRouteContext, StackActions } from "@react-navigation/native";
import {
  AuthOrchestrationOperateScope,
  EnvironmentId,
  ThreadId,
  type ScopedThreadRef,
} from "@t3tools/contracts";
import { useRef, useState } from "react";
import { StyleSheet, View } from "react-native";
import type { KeyboardChatScrollViewRef } from "react-native-keyboard-controller";
import { runOnJS, runOnUI, useSharedValue } from "react-native-reanimated";

import { useComposerBottomInset } from "../../../../components/ComposerSurface";
import { scopedThreadKey } from "../../../../lib/scopedEntities";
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
import { composerRestPadding } from "../composer/ComposerCard";
import { ChatComposerDock, openingDockHeight, shellAwaitsQuestion } from "./ChatComposerDock";
import { useChatHeader } from "./chatHeader";
import { ChatHeaderEdge } from "./ChatHeaderEdge";
import { makeChatEndState } from "./ChatMotionHeight";
import { ChatTranscript } from "./ChatTranscript";
import { chatVisitTracker } from "./chatVisit";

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
  const listRef = useRef<KeyboardChatScrollViewRef | null>(null);
  const [end] = useState(makeChatEndState);
  // A reader already at the end stays there as a sent message grows in; one scrolled away is
  // brought back, and holds below the end go first so the scroll ends on the content's end.
  const scrollToEnd = (animated: boolean, always: boolean) => {
    const scroll = () => listRef.current?.scrollToEnd({ animated });
    runOnUI(() => {
      "worklet";
      const following = end.pinned.get();
      end.pinned.set(true);
      if (following && !always) return;
      end.epoch.set(end.epoch.get() + 1);
      end.holding.set(0);
      runOnJS(scroll)();
    })();
  };
  const scrollMessageToEnd = (options: { readonly animated: boolean }) =>
    scrollToEnd(options.animated, false);
  const composerBottomInset = useComposerBottomInset();
  // The dock measures itself on its first layout; until then the height it had before, or what
  // the question it opens on leaves of it.
  const [openingComposerHeight] = useState(() =>
    openingDockHeight(
      scopedThreadKey(thread.environmentId, thread.threadId),
      COMPOSER_COLLAPSED_CHROME + composerBottomInset,
      shellAwaitsQuestion(shell) ? composerRestPadding(composerBottomInset) : null,
    ),
  );
  const contentInsetEndAdjustment = useSharedValue(openingComposerHeight);
  const [farFromEnd, setFarFromEnd] = useState(false);
  const [preview, setPreview] = useState<FilePreviewSource | null>(null);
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
          openingComposerHeight={openingComposerHeight}
          keyboardOffset={composerBottomInset}
          end={end}
          onPreview={setPreview}
          onFarFromEndChange={setFarFromEnd}
        />
        <ChatHeaderEdge />
        <ChatComposerDock
          thread={thread}
          contentInsetEndAdjustment={contentInsetEndAdjustment}
          scrollMessageToEnd={scrollMessageToEnd}
          jumpVisible={farFromEnd}
          onJumpToLatest={() => scrollToEnd(true, true)}
        />
        <FilePreviewModal source={preview} onRequestClose={() => setPreview(null)} />
      </View>
    </ThreadInspectorNavigationContext>
  );
}

/**
 * Subscribing keeps the thread loaded and streaming while it is open, and counts as visiting it.
 * The whole thread changes with every event of a running turn, so this renders nothing of its own.
 */
function KeepThreadLoaded(props: { readonly thread: ScopedThreadRef }) {
  useEnvironmentThread(props.thread.environmentId, props.thread.threadId);
  useAtomMount(chatVisitTracker(props.thread));
  return null;
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: CHAT_GROUND },
});
