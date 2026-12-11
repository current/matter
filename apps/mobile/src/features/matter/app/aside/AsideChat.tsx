import type { NativeStackNavigationOptions } from "@react-navigation/native-stack";
import { asideSessionIdOfThread } from "@t3tools/client-runtime/matter/aside";
import { shortHostLabel } from "@t3tools/client-runtime/matter/host-label";
import { EnvironmentId, ThreadId, type AsideSession } from "@t3tools/contracts";
import { useGT, useMessages } from "gt-react-native";
import { use, useEffect, useLayoutEffect, useRef, useState } from "react";
import { Alert, Keyboard, StyleSheet, View, type LayoutChangeEvent } from "react-native";
import {
  KeyboardStickyView,
  type KeyboardChatScrollViewRef,
} from "react-native-keyboard-controller";
import Animated, {
  runOnJS,
  runOnUI,
  useSharedValue,
  type SharedValue,
} from "react-native-reanimated";

import { useComposerBottomInset } from "../../../../components/ComposerSurface";
import {
  FilePreviewModal,
  type FilePreviewSource,
} from "../../../../components/ui/FilePreviewModal";
import type { AppBarMenuItem } from "../../../../components/ui/AppBar.types";
import { withNativeGlassHeaderItem } from "../../../layout/native-glass-header-items";
import { AiStatusRow } from "../chat/cards/AiStatusRow";
import { useChatGround } from "../chat/chatColors";
import { ComposerBackdrop } from "../chat/ChatComposerDock";
import { nativeMenuItems, PageChatBarContext, pageChatBar, sf } from "../chat/chatHeader";
import { ChatHeaderEdge } from "../chat/ChatHeaderEdge";
import { useMatterMotion } from "../chat/chatMotion";
import { ChatRevealContext, makeChatEndState } from "../chat/ChatMotionHeight";
import { makeSendPinState } from "../chat/chatSendToTop";
import { ChatTranscript, type ChatTranscriptSource } from "../chat/ChatTranscript";
import { JumpToLatestButton } from "../chat/JumpToLatestButton";
import { COMPOSER_COLLAPSED_CHROME } from "../../../threads/ThreadComposer";
import { openChatAction } from "../navigation/chatPlacement";
import {
  useMatterNavigation,
  useMatterRootNavigation,
  type ChatParams,
} from "../navigation/matterRoutes";
import { ShellChromeContext } from "../navigation/shellChrome";
import { useTabletopDeck } from "../navigation/useShellLayout";
import { MatterNotice } from "../../kit/MatterNotice.matter";
import { MButton } from "../ui/MButton";
import { errorHaptic } from "../ui/haptics";
import { PAGE_COLUMN, useBarReach, useLayoutMargin } from "../ui/tokens";
import { postAsideAction } from "./asideApi";
import { ASIDE_ACTIVITY_LABELS, asideErrorMessage, asideModelLabel } from "./asideCopy";
import {
  asideEntriesAtomFor,
  forgetAsideSession,
  pollAsideSoon,
  retainAsideTranscript,
  useAsideList,
  useAsideSession,
  useAsideTranscript,
} from "./asideStore";
import { AsideComposer, AsideSubagentFooter } from "./AsideComposer";
import { useMarkAsideSeen } from "./asideSeenStore";
import { AsideQuestionCard } from "./AsideQuestionCard";
import { AsideToolShotsContext } from "./AsideToolShots";

/** Where an Aside chat's dock last measured itself, for the chat's next open. */
const dockHeights = new Map<string, number>();

/**
 * An Aside chat, drawn by the app's own transcript and cards from the machine's Aside routes. It
 * reads only while it shows, and never touches the thread store: Aside chats aren't threads.
 */
export function AsideChat(props: {
  readonly chat: ChatParams;
  readonly placement: "pushed" | "page";
}) {
  const gt = useGT();
  const margin = useLayoutMargin();
  const environmentId = EnvironmentId.make(props.chat.environmentId);
  const sessionId = asideSessionIdOfThread(props.chat.threadId) ?? props.chat.threadId;
  const thread = { environmentId, threadId: ThreadId.make(props.chat.threadId) };
  const key = `${environmentId}\u0000${sessionId}`;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- reads the chat's transcript over HTTP while it shows
  useEffect(() => retainAsideTranscript(environmentId, sessionId), [environmentId, sessionId]);
  const state = useAsideTranscript(environmentId, sessionId);
  const session = state.session;
  const activity = session?.activity ?? "idle";
  const parentId = session?.parentId ?? null;
  const isChild = parentId !== null;
  const parent: ChatParams | null =
    parentId === null
      ? null
      : { environmentId: props.chat.environmentId, threadId: `aside:${parentId}` };
  const parentSession = useAsideSession(environmentId, parentId);
  const openParent = useOpenParentChat();
  useMarkAsideSeen(session);
  useAsideChatHeader(props.chat, props.placement, sessionId, session);

  const { reduced } = useMatterMotion();
  const listRef = useRef<KeyboardChatScrollViewRef | null>(null);
  const [end] = useState(makeChatEndState);
  const [sendPin] = useState(makeSendPinState);
  const scrollToEnd = (animated: boolean) => {
    const scroll = () => listRef.current?.scrollToEnd({ animated });
    runOnUI(() => {
      "worklet";
      end.pinned.set(true);
      end.epoch.set(end.epoch.get() + 1);
      end.holding.set(0);
      runOnJS(scroll)();
    })();
  };
  const composerBottomInset = useComposerBottomInset();
  const [openingDockHeight] = useState(
    () => dockHeights.get(key) ?? COMPOSER_COLLAPSED_CHROME + composerBottomInset,
  );
  const dockHeight = useSharedValue(openingDockHeight);
  // The deck's bar isn't drawn for Aside chats, so the keyboard lifts the end by the inset alone.
  const deck = useTabletopDeck();
  const keyboardOffset = deck > 0 ? deck - COMPOSER_COLLAPSED_CHROME : composerBottomInset;
  const [farFromEnd, setFarFromEnd] = useState(false);
  const [preview, setPreview] = useState<FilePreviewSource | null>(null);
  const ground = useChatGround().hex;
  const images = new Map<string, Array<(typeof state.images)[number]>>();
  for (const image of state.images) {
    images.set(image.itemId, [...(images.get(image.itemId) ?? []), image]);
  }
  const [shots, setShots] = useState({ source: state.images, environmentId, images });
  if (shots.source !== state.images || shots.environmentId !== environmentId)
    setShots({ source: state.images, environmentId, images });

  const source: ChatTranscriptSource = {
    entries: asideEntriesAtomFor(environmentId, sessionId),
    pending: state.pending,
    loading: !state.loaded,
    gone: false,
    working: state.error === null && activity === "running",
    cards:
      state.pendingQuestion === null || isChild ? null : (
        <AsideQuestionCard
          environmentId={environmentId}
          sessionId={sessionId}
          pending={state.pendingQuestion}
        />
      ),
    status: (
      <AiStatusRow
        thread={thread}
        external={{
          entries: asideEntriesAtomFor(environmentId, sessionId),
          working: state.error === null && activity === "running",
          awaitingUser: activity === "needs_input",
          startedAt: state.workStartedAt,
        }}
      />
    ),
  };

  return (
    <AsideToolShotsContext value={shots}>
      <ChatRevealContext value={end.revealing}>
        <View style={styles.screen}>
          <View
            pointerEvents="none"
            style={[StyleSheet.absoluteFill, { backgroundColor: ground }]}
          />
          <ChatTranscript
            thread={thread}
            source={source}
            workspaceRoot={null}
            canReply={false}
            listRef={listRef}
            contentInsetEndAdjustment={dockHeight}
            openingComposerHeight={openingDockHeight}
            keyboardOffset={keyboardOffset}
            end={end}
            sendToTop={false}
            sendPin={sendPin}
            onPreview={setPreview}
            onFarFromEndChange={setFarFromEnd}
          />
          <ChatHeaderEdge />
          <AsideComposerDock
            dockKey={key}
            height={dockHeight}
            jumpVisible={farFromEnd}
            onJumpToLatest={() => scrollToEnd(true)}
          >
            {state.error !== null ? (
              <View style={{ paddingHorizontal: margin, paddingBottom: 8 }}>
                <MatterNotice
                  floating
                  tone="warning"
                  message={asideErrorMessage(state.error, gt)}
                  actions={
                    <MButton
                      size="small"
                      variant="tinted"
                      title={gt`Try Again`}
                      onPress={() => pollAsideSoon(environmentId, sessionId)}
                    />
                  }
                />
              </View>
            ) : null}
            {parent !== null ? (
              <AsideSubagentFooter
                parentTitle={parentSession?.title.trim() || null}
                onOpenParent={() => openParent(parent)}
              />
            ) : (
              <AsideComposer
                environmentId={environmentId}
                sessionId={sessionId}
                activity={activity}
                sendBlocked={!state.loaded || state.error !== null}
                onSent={() => scrollToEnd(!reduced)}
              />
            )}
          </AsideComposerDock>
          <FilePreviewModal source={preview} onRequestClose={() => setPreview(null)} />
        </View>
      </ChatRevealContext>
    </AsideToolShotsContext>
  );
}

/** The composer pinned over the transcript's end, its height the transcript's bottom inset. */
function AsideComposerDock(props: {
  readonly dockKey: string;
  readonly height: SharedValue<number>;
  readonly jumpVisible: boolean;
  readonly onJumpToLatest: () => void;
  readonly children: React.ReactNode;
}) {
  const composerBottomInset = useComposerBottomInset();
  const reach = useBarReach();
  const column = { width: "100%", maxWidth: PAGE_COLUMN + 2 * useLayoutMargin() } as const;
  const measure = (event: LayoutChangeEvent) => {
    const { height } = event.nativeEvent.layout;
    dockHeights.set(props.dockKey, height);
    if (height !== props.height.get()) props.height.set(height);
  };
  return (
    <KeyboardStickyView
      pointerEvents="box-none"
      style={StyleSheet.absoluteFill}
      offset={{ closed: 0, opened: composerBottomInset }}
    >
      <Animated.View
        pointerEvents="box-none"
        style={[styles.dock, { left: -reach.left, right: -reach.right }]}
      >
        <View onLayout={measure} style={styles.overlay}>
          <JumpToLatestButton
            visible={props.jumpVisible}
            onPress={props.onJumpToLatest}
            style={styles.jump}
          />
          <View>
            <ComposerBackdrop />
            <View style={[column, styles.centred]}>{props.children}</View>
          </View>
        </View>
      </Animated.View>
    </KeyboardStickyView>
  );
}

/** Opens the chat a subagent works for where chats open, as the bar's Back does. */
function useOpenParentChat() {
  const root = useMatterRootNavigation();
  const chrome = use(ShellChromeContext);
  return (parent: ChatParams) => {
    if (chrome?.openChat) chrome.openChat(parent);
    else root.dispatch(openChatAction(parent, true));
  };
}

/**
 * The bar: the chat's title over its model and state, and More with Stop and Archive. A subagent
 * in Home's place leads with Back to the chat that started it.
 */
function useAsideChatHeader(
  chat: ChatParams,
  placement: "pushed" | "page",
  sessionId: string,
  session: AsideSession | null,
) {
  const gt = useGT();
  const messages = useMessages();
  const navigation = useMatterNavigation();
  const chrome = use(ShellChromeContext);
  const tabletop = useTabletopDeck() > 0;
  const ground = useChatGround().hex;
  const setPageBar = use(PageChatBarContext);
  const hasDrawer = !tabletop && (chrome?.menuDisc ?? null) !== null;
  const environmentId = EnvironmentId.make(chat.environmentId);
  const activity = session?.activity ?? null;
  const title = session?.title.trim() || gt`Untitled Aside Chat`;
  const subtitle = [
    asideModelLabel(session, messages),
    activity === null ? null : messages(ASIDE_ACTIVITY_LABELS[activity]),
  ]
    .filter((part): part is string => part !== null && part.length > 0)
    .join(" · ");
  const parentId = session?.parentId ?? null;
  const parent: ChatParams | null =
    parentId === null ? null : { environmentId: chat.environmentId, threadId: `aside:${parentId}` };

  const leave = () => {
    // The page stays mounted under the section it leaves for, and its field would keep the keyboard.
    Keyboard.dismiss();
    if (placement === "pushed") {
      if (navigation.canGoBack()) navigation.goBack();
      return;
    }
    // Deselect the page in Home too, so launch restore can't reopen a chat we just left.
    chrome?.openSection("HomeTab");
    if (chrome?.sections.includes("AsideTab")) chrome.openSection("AsideTab");
  };
  const act = (action: "stop" | "archive" | "open") =>
    postAsideAction(environmentId, { sessionId, action }).then(
      () => {
        if (action === "archive") {
          forgetAsideSession(environmentId, sessionId);
          leave();
        } else if (action === "stop") pollAsideSoon(environmentId, sessionId);
      },
      (cause: unknown) => {
        errorHaptic();
        Alert.alert(
          action === "stop"
            ? gt`Couldn’t Stop the Chat`
            : action === "open"
              ? gt`Couldn’t Open the Chat in Aside`
              : gt`Couldn’t Archive the Chat`,
          asideErrorMessage(cause, gt),
        );
      },
    );
  const host = useAsideList().machines.find((entry) => entry.environmentId === environmentId);
  const hostName = host ? shortHostLabel(host.label) : null;
  const more: AppBarMenuItem[] = [
    ...(activity === "running" || activity === "needs_input"
      ? [{ id: "stop", title: gt`Stop`, icon: "stop.circle", onPress: () => void act("stop") }]
      : []),
    {
      id: "open",
      title:
        hostName === null
          ? gt({ context: "menu item, opens the chat in the Aside app" })`Open in Aside`
          : gt({
              context: "menu item, opens the chat in the Aside app on a Mac",
            })`Open in Aside on ${{
              host: hostName,
            }}`,
      icon: "arrow.up.forward.app",
      onPress: () => void act("open"),
    },
    ...(parentId === null && session !== null
      ? [
          {
            id: "archive",
            title: gt({ context: "verb, moves an Aside chat to Aside's archive" })`Archive`,
            icon: "archivebox",
            onPress: () =>
              Alert.alert(
                gt({ context: "confirm title, archives an Aside chat" })`Archive This Chat?`,
                hostName === null
                  ? gt`It moves to Aside’s archive on your Mac and leaves this list.`
                  : gt`It moves to Aside’s archive on ${{ host: hostName }} and leaves this list.`,
                [
                  { text: gt`Cancel`, style: "cancel" },
                  {
                    text: gt({ context: "verb, confirms archiving an Aside chat" })`Archive`,
                    style: "destructive",
                    onPress: () => void act("archive"),
                  },
                ],
              ),
          },
        ]
      : []),
  ];
  const openParent = useOpenParentChat();
  const back =
    placement !== "page"
      ? null
      : parent !== null
        ? { label: gt`Back to the chat that started it`, open: () => openParent(parent) }
        : chrome?.sections.includes("AsideTab")
          ? { label: gt`Aside`, open: leave }
          : null;
  const items =
    more.length === 0
      ? []
      : [
          withNativeGlassHeaderItem({
            type: "menu" as const,
            label: "",
            accessibilityLabel: gt`More`,
            icon: sf("ellipsis"),
            menu: { items: nativeMenuItems(more) },
          }),
        ];
  const barKey = [
    title,
    subtitle,
    placement,
    hasDrawer,
    ground,
    parentId,
    back?.label,
    ...more.map((item) => item.id),
  ].join("\u0000");

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the bar is native; its title and UIMenu are set through the navigator's options, or by Home for a chat in its place
  useLayoutEffect(() => {
    const options = {
      ...(placement === "page"
        ? // oxlint-disable-next-line react/exhaustive-effect-dependencies -- the bar by its contents (barKey): Back and the menu's handlers are new every render
          pageChatBar(title, subtitle, hasDrawer, ground, back)
        : {
            title,
            unstable_headerSubtitle: subtitle.length > 0 ? subtitle : undefined,
            headerBackVisible: true,
            contentStyle: { backgroundColor: ground },
          }),
      unstable_headerRightItems: () => items,
    } as NativeStackNavigationOptions;
    if (placement === "page" && setPageBar !== null) setPageBar(chat, options);
    else navigation.setOptions(options);
  }, [navigation, setPageBar, chat, barKey]);
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  dock: { position: "absolute", left: 0, right: 0, bottom: 0 },
  overlay: { width: "100%" },
  centred: { alignSelf: "center" },
  jump: { position: "absolute", bottom: "100%", marginBottom: 16, alignSelf: "center" },
});
