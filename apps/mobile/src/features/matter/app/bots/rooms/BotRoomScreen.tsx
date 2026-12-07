import type { NativeStackHeaderItem } from "@react-navigation/native-stack";
import {
  ThreadId,
  type EnvironmentId,
  type MatterBotRoomDetail,
  type MatterBotRoomMessage,
  type MatterBotWithActivity,
} from "@t3tools/contracts";
import { useGT } from "gt-react-native";
import {
  Fragment,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ComponentPropsWithRef,
} from "react";
import {
  ActivityIndicator,
  Pressable,
  StyleSheet,
  useColorScheme,
  View,
  type LayoutChangeEvent,
} from "react-native";
import {
  KeyboardChatScrollView,
  KeyboardStickyView,
  type KeyboardChatScrollViewProps,
  type KeyboardChatScrollViewRef,
} from "react-native-keyboard-controller";
import Animated, {
  FadeIn,
  ReduceMotion,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withDelay,
  withRepeat,
  withSequence,
  withTiming,
} from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { useBarInset } from "../../../../../components/ui/useBarInset";

import * as Dialog from "../../../../../components/ui/Dialog";
import { tryOpenWebLink } from "../../../../../lib/openExternalUrl";
import { useStableCallback } from "../../../../../lib/useStableCallback";
import { NativeScrollViewMarker } from "../../../../../native/NativeScrollViewMarker";
import { SelectableMarkdownText } from "../../../../../native/SelectableMarkdownText";
import { startOpeningEnvironmentThread } from "../../../../../state/threads";
import { matterBotRoomsActions, newRoomNonce, usePolled } from "../../api/matterBotRooms";
import { useMatterBots } from "../../api/matterBots";
import { BUBBLE_COLOR, useChatGround } from "../../chat/chatColors";
import { ChatHeaderEdge } from "../../chat/ChatHeaderEdge";
import { useChatMarkdownStyle } from "../../chat/chatMarkdown";
import {
  useMatterNavigation,
  useMatterRoute,
  type MatterRootParamList,
} from "../../navigation/matterRoutes";
import { useOpenLinkedChat } from "../../navigation/useOpenChat";
import { errorHaptic, successHaptic, tapHaptic } from "../../ui/haptics";
import { MButton } from "../../ui/MButton";
import { MEmptyState } from "../../ui/MEmptyState";
import { MText } from "../../ui/MText";
import { MatterColors, PAGE_COLUMN, useLayoutMargin, useMatterTint } from "../../ui/tokens";
import { MatterBotAvatar } from "../avatar/MatterBotAvatar";
import { describeBotError } from "../botErrors";
import { RoomComposer } from "./RoomComposer";
import { RoomFaces } from "./RoomFaces";
import { useRoomTime } from "./RoomRow";
import { botsOf, continuesRun } from "./roomText";

type Bot = MatterBotWithActivity;

const AVATAR = 28;
const FAST_MS = 1_500;
const SLOW_MS = 6_000;

/**
 * A room: a group chat with two to six bots, laid out as Messages lays out a group. Your messages
 * are bubbles on the trailing side; each bot speaks under its face and name. Rooms have no event
 * stream, so the page reads the room every 1.5 s while bots are answering, else every 6 s.
 */
export function BotRoomScreen() {
  const gt = useGT();
  const navigation = useMatterNavigation();
  const { params } = useMatterRoute<MatterRootParamList, "BotRoom">();
  const environmentId = params.environmentId as EnvironmentId;
  const roster = useMatterBots();
  const ground = useChatGround().hex;
  const detail = usePolled(
    `${params.environmentId}:${params.roomId}`,
    () => matterBotRoomsActions.detail(environmentId, params.roomId),
    (value) => (value !== null && value.room.inFlight > 0 ? FAST_MS : SLOW_MS),
  );
  const room = detail.value?.room ?? null;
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

  const act = useStableCallback(async (action: "continue" | "stop") => {
    tapHaptic();
    try {
      await matterBotRoomsActions[action](environmentId, params.roomId);
      detail.reload();
    } catch (error) {
      errorHaptic();
      Dialog.alert(
        action === "stop" ? gt`Couldn’t Stop the Room` : gt`Couldn’t Continue`,
        describeBotError(error, gt),
      );
    }
  });
  const openSettings = useStableCallback(() =>
    navigation.navigate("BotRoomSettings", { environmentId, roomId: params.roomId }),
  );
  const archive = useStableCallback(() =>
    Dialog.confirm({
      title: gt`Archive This Room?`,
      message: gt`Its bots stop talking here. Their own chats keep everything they did.`,
      cancelText: gt`Cancel`,
      confirmText: gt`Archive Room`,
      destructive: true,
      onConfirm: () =>
        matterBotRoomsActions.archive(environmentId, params.roomId).then(
          () => {
            successHaptic();
            navigation.goBack();
          },
          (error: unknown) => {
            errorHaptic();
            Dialog.alert(gt`Couldn’t Archive the Room`, describeBotError(error, gt));
          },
        ),
    }),
  );

  const state = room?.state ?? null;
  const busy = room !== null && (room.inFlight > 0 || room.held > 0);
  const title = room?.title ?? "";
  const subtitle =
    room === null
      ? ""
      : state === "paused"
        ? gt`Paused`
        : room.inFlight > 0
          ? gt({ context: "bots in a room are answering" })`Answering…`
          : members.map((bot) => `@${bot.handle}`).join(" ");
  const working = room !== null && room.inFlight > 0;
  const loaded = room !== null;
  // The faces by value: the roster hands new objects on every refresh.
  const facesKey = JSON.stringify(members.map((bot) => ({ id: bot.id, avatar: bot.avatar })));
  const headerTitle = useMemo(() => {
    const faces = JSON.parse(facesKey) as ReadonlyArray<Pick<Bot, "id" | "avatar">>;
    return () => <RoomTitle title={title} subtitle={subtitle} members={faces} working={working} />;
  }, [title, subtitle, facesKey, working]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the room’s title, Stop and its menu are native bar items
  useLayoutEffect(() => {
    navigation.setOptions({
      headerTitle,
      unstable_headerRightItems: (): NativeStackHeaderItem[] =>
        !loaded
          ? []
          : [
              // A paused room's Continue sits under the note that explains it.
              ...(busy
                ? [
                    {
                      type: "button" as const,
                      label: gt`Stop All`,
                      icon: { type: "sfSymbol" as const, name: "stop.fill" as const },
                      onPress: () => void act("stop"),
                    },
                  ]
                : []),
              {
                type: "menu" as const,
                label: gt`More`,
                icon: { type: "sfSymbol" as const, name: "ellipsis" as const },
                menu: {
                  items: [
                    {
                      type: "action" as const,
                      label: gt`Room Settings`,
                      icon: { type: "sfSymbol" as const, name: "gearshape" as const },
                      onPress: openSettings,
                    },
                    {
                      type: "action" as const,
                      label: gt`Archive Room`,
                      icon: { type: "sfSymbol" as const, name: "archivebox" as const },
                      destructive: true,
                      onPress: archive,
                    },
                  ],
                },
              },
            ],
    });
  }, [navigation, gt, headerTitle, loaded, busy, act, openSettings, archive]);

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
      environmentId={environmentId}
      detail={detail.value}
      members={members}
      machineBots={machineBots}
      onContinue={() => void act("continue")}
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
      style={styles.titleRow}
    >
      {props.members.length > 0 ? (
        <RoomFaces
          bots={props.members}
          size={30}
          ground={dark ? "#000000" : "#F4F4F4"}
          activity={props.working ? "working" : "idle"}
        />
      ) : null}
      <View style={styles.titleText}>
        <MText variant="headline" numberOfLines={1} maxFontSizeMultiplier={1.4}>
          {props.title}
        </MText>
        {props.subtitle ? (
          <MText
            variant="caption1"
            color="secondaryLabel"
            numberOfLines={1}
            maxFontSizeMultiplier={1.4}
          >
            {props.subtitle}
          </MText>
        ) : null}
      </View>
    </View>
  );
}

// The composer floats over the list; the bar's edge and the composer's both blur softly.
const ROOM_SCROLL_EDGES = { top: "soft", bottom: "soft", left: "hidden", right: "hidden" } as const;

function RoomScrollView({ ref, ...props }: ComponentPropsWithRef<typeof Animated.ScrollView>) {
  return (
    <NativeScrollViewMarker style={styles.flex} scrollEdgeEffects={ROOM_SCROLL_EDGES}>
      <Animated.ScrollView ref={ref} {...props} />
    </NativeScrollViewMarker>
  );
}
const ROOM_SCROLL_VIEW = RoomScrollView as NonNullable<
  KeyboardChatScrollViewProps["ScrollViewComponent"]
>;

function RoomPage(props: {
  readonly environmentId: EnvironmentId;
  readonly detail: MatterBotRoomDetail;
  readonly members: ReadonlyArray<Bot>;
  readonly machineBots: ReadonlyArray<Bot>;
  readonly onContinue: () => void;
  readonly onChanged: () => void;
}) {
  const gt = useGT();
  const ground = useChatGround();
  const insets = useSafeAreaInsets();
  const barInset = useBarInset();
  const margin = useLayoutMargin();
  const { detail, environmentId } = props;
  const room = detail.room;
  const list = useRef<KeyboardChatScrollViewRef>(null);
  const pinned = useRef(true);
  const [composerHeight, setComposerHeight] = useState(64);
  const [sent, setSent] = useState<ReadonlyArray<MatterBotRoomMessage>>([]);
  const [sending, setSending] = useState(false);
  // One nonce per text until it goes through, so a retry of the same message can't post twice.
  const nonce = useRef<{ text: string; value: string } | null>(null);

  const messages = [
    ...detail.messages,
    ...sent.filter((message) => !detail.messages.some((known) => known.id === message.id)),
  ];

  const send = useStableCallback((text: string) => {
    if (nonce.current?.text !== text) nonce.current = { text, value: newRoomNonce() };
    setSending(true);
    return matterBotRoomsActions.send(environmentId, room.id, text, nonce.current.value).then(
      (message) => {
        nonce.current = null;
        pinned.current = true;
        setSending(false);
        setSent((current) => [...current, message]);
        props.onChanged();
        return true;
      },
      (error: unknown) => {
        setSending(false);
        errorHaptic();
        Dialog.alert(gt`Couldn’t Send`, describeBotError(error, gt));
        return false;
      },
    );
  });

  // A new message or typing row: keep it in view while the reader is at the end.
  const tail = `${messages.at(-1)?.id ?? ""}:${room.inFlight}`;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- scrolls the native list to its end when the log grows
  useEffect(() => {
    if (tail && pinned.current) list.current?.scrollToEnd({ animated: true });
  }, [tail]);

  const dockBottom = Math.max(insets.bottom, 12);
  const column = { width: "100%" as const, maxWidth: PAGE_COLUMN, alignSelf: "center" as const };
  return (
    <View style={[styles.page, { backgroundColor: ground.hex }]}>
      <KeyboardChatScrollView
        ref={list}
        ScrollViewComponent={ROOM_SCROLL_VIEW}
        style={styles.flex}
        contentInsetAdjustmentBehavior="never"
        scrollIndicatorInsets={{ top: barInset, bottom: composerHeight + dockBottom }}
        // The empty room keeps its welcome in place; a log lifts with the keyboard.
        keyboardLiftBehavior={messages.length === 0 ? "never" : "whenAtEnd"}
        keyboardDismissMode="interactive"
        keyboardShouldPersistTaps="handled"
        offset={insets.bottom}
        contentContainerStyle={{
          paddingHorizontal: margin,
          paddingTop: barInset + 12,
          paddingBottom: composerHeight + dockBottom + 12,
          flexGrow: 1,
        }}
        onContentSizeChange={() => {
          if (pinned.current) list.current?.scrollToEnd({ animated: false });
        }}
        onScroll={(event) => {
          const { contentOffset, contentSize, layoutMeasurement, contentInset } = event.nativeEvent;
          const fromEnd =
            contentSize.height +
            (contentInset?.bottom ?? 0) -
            contentOffset.y -
            layoutMeasurement.height;
          pinned.current = fromEnd < 64;
        }}
        scrollEventThrottle={32}
      >
        <View style={[column, styles.log]}>
          <RoomLog
            detail={detail}
            messages={messages}
            members={props.members}
            machineBots={props.machineBots}
            environmentId={environmentId}
            onContinue={props.onContinue}
          />
        </View>
      </KeyboardChatScrollView>
      {/* The log scrolls under the bar; the page colour behind the title keeps it readable. */}
      <ChatHeaderEdge />
      <KeyboardStickyView
        pointerEvents="box-none"
        style={styles.dock}
        offset={{ closed: 0, opened: insets.bottom - 8 }}
      >
        <ComposerEdge />
        <View
          pointerEvents="box-none"
          style={[column, { paddingHorizontal: margin - 4, paddingBottom: dockBottom }]}
        >
          <RoomComposer
            members={props.members}
            stopped={room.state === "stopped"}
            sending={sending}
            onSend={send}
            onLayout={(event: LayoutChangeEvent) =>
              setComposerHeight(Math.round(event.nativeEvent.layout.height))
            }
          />
        </View>
      </KeyboardStickyView>
    </View>
  );
}

/** The page colour behind the composer, fading in above it, so the log never reads through the field. */
function ComposerEdge() {
  const page = useChatGround().rgb;
  return (
    <View
      pointerEvents="none"
      style={[
        styles.dockEdge,
        {
          experimental_backgroundImage: `linear-gradient(to bottom, rgba(${page}, 0) 0%, rgba(${page}, 0.86) 34%, rgb(${page}) 58%)`,
        },
      ]}
    />
  );
}

function RoomLog(props: {
  readonly detail: MatterBotRoomDetail;
  readonly messages: ReadonlyArray<MatterBotRoomMessage>;
  readonly members: ReadonlyArray<Bot>;
  readonly machineBots: ReadonlyArray<Bot>;
  readonly environmentId: EnvironmentId;
  readonly onContinue: () => void;
}) {
  const gt = useGT();
  const dark = useColorScheme() === "dark";
  const openLinked = useOpenLinkedChat();
  const { detail, messages, machineBots } = props;
  const room = detail.room;
  const botFor = (id: string) => machineBots.find((bot) => bot.id === id);
  const answering = botsOf(
    detail.deliveries.filter(
      (delivery) => delivery.state === "pending" || delivery.state === "dispatched",
    ),
  );
  const held = botsOf(detail.deliveries.filter((delivery) => delivery.state === "held"));
  const unanswered = detail.deliveries.filter(
    (delivery) => delivery.state === "interrupted" || delivery.state === "failed",
  );
  const handles = (ids: ReadonlyArray<string>) =>
    ids
      .map((id) => botFor(id))
      .filter((bot): bot is Bot => bot !== undefined)
      .map((bot) => `@${bot.handle}`)
      .join(", ");
  const openChatOf = (bot: Bot) => {
    if (bot.mainThreadId === null) return;
    tapHaptic();
    startOpeningEnvironmentThread(props.environmentId, ThreadId.make(bot.mainThreadId));
    openLinked({ environmentId: props.environmentId, threadId: bot.mainThreadId });
  };

  if (messages.length === 0 && answering.length === 0) {
    return (
      <View style={styles.empty}>
        {props.members.length > 0 ? (
          <RoomFaces bots={props.members} size={64} ground={dark ? "#000000" : "#F4F4F4"} />
        ) : null}
        <MText variant="title3" weight="600" style={styles.center}>
          {room.title}
        </MText>
        <MText variant="subheadline" color="secondaryLabel" style={styles.center}>
          {gt`Everyone hears a message without a mention. Use @handle to ask one bot; bots hand work to each other the same way.`}
        </MText>
      </View>
    );
  }
  return (
    <>
      {messages.map((message, index) => {
        const grouped = continuesRun(messages[index - 1], message);
        const missed = botsOf(unanswered.filter((delivery) => delivery.messageId === message.id));
        return (
          <Fragment key={message.id}>
            {message.speaker === "user" ? (
              <UserMessage
                message={message}
                grouped={grouped}
                to={
                  message.recipients.length > 0 && message.recipients.length < props.members.length
                    ? handles(message.recipients)
                    : null
                }
              />
            ) : (
              <BotMessage
                message={message}
                bot={botFor(message.speaker)}
                grouped={grouped}
                handedTo={message.recipients.length > 0 ? handles(message.recipients) : null}
                onOpenChat={openChatOf}
              />
            )}
            {missed.map((botId) => {
              const bot = botFor(botId);
              return bot ? (
                <MissedNote key={`missed:${botId}`} bot={bot} onOpen={() => openChatOf(bot)} />
              ) : null;
            })}
          </Fragment>
        );
      })}
      {answering.map((botId) => {
        const bot = botFor(botId);
        return bot ? <TypingRow key={`typing:${botId}`} bot={bot} /> : null;
      })}
      {room.state === "paused" ? (
        <View style={styles.noteBlock}>
          <MText variant="footnote" color="secondaryLabel" style={styles.center}>
            {held.length > 0
              ? gt`Paused at the room’s limit. Continue lets ${{ names: handles(held) }} answer.`
              : gt`Paused at the room’s limit.`}
          </MText>
          <MButton
            title={gt`Continue`}
            icon="play.fill"
            variant="tinted"
            size="small"
            onPress={props.onContinue}
          />
        </View>
      ) : null}
      {room.state === "stopped" ? (
        <View style={styles.noteBlock}>
          <MText variant="footnote" color="secondaryLabel" style={styles.center}>
            {gt`Stopped. Your next message starts the room again.`}
          </MText>
        </View>
      ) : null}
    </>
  );
}

function UserMessage(props: {
  readonly message: MatterBotRoomMessage;
  readonly grouped: boolean;
  readonly to: string | null;
}) {
  const gt = useGT();
  return (
    <Animated.View
      entering={FadeIn.duration(180).reduceMotion(ReduceMotion.System)}
      style={[styles.userRow, { paddingTop: props.grouped ? 3 : 14 }]}
    >
      <View style={styles.bubble}>
        <MText selectable style={styles.bubbleText}>
          {props.message.text}
        </MText>
      </View>
      {props.to ? (
        <MText variant="caption1" color="secondaryLabel" style={styles.caption}>
          {gt`to ${{ names: props.to }}`}
        </MText>
      ) : null}
    </Animated.View>
  );
}

function BotMessage(props: {
  readonly message: MatterBotRoomMessage;
  readonly bot: Bot | undefined;
  readonly grouped: boolean;
  readonly handedTo: string | null;
  readonly onOpenChat: (bot: Bot) => void;
}) {
  const gt = useGT();
  const time = useRoomTime();
  const markdown = useChatMarkdownStyle();
  const ground = useChatGround().hex;
  const { bot } = props;
  const name = bot?.name ?? gt`Former member`;
  return (
    <Animated.View
      entering={FadeIn.duration(180).reduceMotion(ReduceMotion.System)}
      style={[styles.botRow, { paddingTop: props.grouped ? 2 : 14 }]}
    >
      <View style={styles.avatarColumn}>
        {bot && !props.grouped ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={gt`Open ${{ name }}’s chat`}
            onPress={() => props.onOpenChat(bot)}
            hitSlop={6}
          >
            <MatterBotAvatar
              avatar={bot.avatar}
              identity={bot.id}
              size={AVATAR}
              activity="idle"
              ground={ground}
            />
          </Pressable>
        ) : null}
      </View>
      <View style={styles.botBody}>
        {props.grouped ? null : (
          <View style={styles.meta}>
            <MText variant="subheadline" weight="600" numberOfLines={1} style={styles.name}>
              {name}
            </MText>
            <MText variant="caption1" color="secondaryLabel">
              {time(props.message.createdAt)}
            </MText>
          </View>
        )}
        <SelectableMarkdownText
          markdown={props.message.text}
          textStyle={markdown}
          onLinkPress={(href) => void tryOpenWebLink(href)}
        />
        {props.handedTo ? (
          <MText variant="caption1" color="secondaryLabel" style={styles.handed}>
            {gt`Handed to ${{ names: props.handedTo }}`}
          </MText>
        ) : null}
      </View>
    </Animated.View>
  );
}

/** A bot the room asked that never answered: say so, and offer its own chat to see why. */
function MissedNote(props: { readonly bot: Bot; readonly onOpen: () => void }) {
  const gt = useGT();
  const tint = useMatterTint();
  // The whole line opens the bot's chat, so the target is the row and not the two words.
  return (
    <Pressable
      accessibilityRole="link"
      accessibilityLabel={gt`${{ name: props.bot.name }} didn’t answer. Open ${{ name: props.bot.name }}’s chat`}
      onPress={props.onOpen}
      style={({ pressed }) => [styles.missed, pressed ? styles.pressedNote : null]}
    >
      <MText variant="footnote" color="secondaryLabel" style={styles.center}>
        {gt`${{ name: props.bot.name }} didn’t answer`}
        {" · "}
        <MText variant="footnote" weight="600" style={{ color: tint }}>
          {gt`Open Chat`}
        </MText>
      </MText>
    </Pressable>
  );
}

/** A bot at work on its answer: its face moving and three dots, as Messages shows typing. */
function TypingRow(props: { readonly bot: Bot }) {
  const gt = useGT();
  const ground = useChatGround().hex;
  return (
    <Animated.View
      entering={FadeIn.duration(180).reduceMotion(ReduceMotion.System)}
      accessible
      accessibilityLabel={gt`${{ name: props.bot.name }} is answering`}
      style={[styles.botRow, styles.typingRow]}
    >
      <View style={styles.avatarColumn}>
        <MatterBotAvatar
          avatar={props.bot.avatar}
          identity={props.bot.id}
          size={AVATAR}
          activity="working"
          ground={ground}
        />
      </View>
      <View style={styles.typingBubble}>
        <Dot index={0} />
        <Dot index={1} />
        <Dot index={2} />
      </View>
    </Animated.View>
  );
}

function Dot(props: { readonly index: number }) {
  const reduced = useReducedMotion();
  const opacity = useSharedValue(0.35);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- starts the dot's loop on the UI thread once it mounts
  useEffect(() => {
    if (reduced) return;
    opacity.set(
      withDelay(
        props.index * 160,
        withRepeat(
          withSequence(withTiming(1, { duration: 360 }), withTiming(0.35, { duration: 360 })),
          -1,
        ),
      ),
    );
  }, [opacity, props.index, reduced]);
  const style = useAnimatedStyle(() => ({ opacity: opacity.get() }));
  return <Animated.View style={[styles.dot, style]} />;
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  page: { flex: 1 },
  loading: { flex: 1, alignItems: "center", justifyContent: "center" },
  dock: { position: "absolute", left: 0, right: 0, bottom: 0 },
  dockEdge: { position: "absolute", left: 0, right: 0, top: -28, bottom: 0 },
  log: { flexGrow: 1, justifyContent: "flex-end" },
  titleRow: { flexDirection: "row", alignItems: "center", gap: 8, maxWidth: 300 },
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
  userRow: { alignItems: "flex-end", gap: 4 },
  bubble: {
    maxWidth: "82%",
    backgroundColor: BUBBLE_COLOR,
    borderRadius: 20,
    borderCurve: "continuous",
    paddingHorizontal: 14,
    paddingVertical: 9,
  },
  bubbleText: { color: MatterColors.label },
  caption: { paddingRight: 6 },
  botRow: { flexDirection: "row", alignItems: "flex-start", gap: 10 },
  avatarColumn: { width: AVATAR, paddingTop: 1 },
  botBody: { flex: 1, minWidth: 0, gap: 2 },
  meta: { flexDirection: "row", alignItems: "baseline", gap: 8 },
  name: { flexShrink: 1 },
  handed: { paddingTop: 2 },
  missed: {
    minHeight: 44,
    paddingVertical: 8,
    paddingHorizontal: 16,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: 12,
  },
  pressedNote: { backgroundColor: MatterColors.fill },
  noteBlock: { alignItems: "center", gap: 10, paddingVertical: 14, paddingHorizontal: 16 },
  typingRow: { paddingTop: 14, alignItems: "center" },
  typingBubble: {
    flexDirection: "row",
    gap: 4,
    paddingHorizontal: 12,
    paddingVertical: 11,
    borderRadius: 16,
    borderCurve: "continuous",
    backgroundColor: BUBBLE_COLOR,
  },
  dot: { width: 7, height: 7, borderRadius: 3.5, backgroundColor: MatterColors.secondaryLabel },
});
