import type { ChatScrollState } from "@t3tools/client-runtime/matter/chat-scroll";
import { useEffect } from "react";
import { StyleSheet, View, useWindowDimensions } from "react-native";
import { useKeyboardState } from "react-native-keyboard-controller";
import Animated, {
  Easing,
  FadeIn,
  FadeOut,
  ReduceMotion,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withSpring,
  withTiming,
} from "react-native-reanimated";

import { voiceOrbState } from "../../../../../../../matter/voice-assistant/voiceOrbState";
import { JumpToLatestButton } from "../chat/JumpToLatestButton";
import { useChatGround } from "../chat/chatColors";
import { MATTER_SPRING } from "../ui/motion";
import { MText } from "../ui/MText";
import {
  VOICE_BAR_TEXT_SCALE,
  VoiceCaption,
  VoiceEndButton,
  VoiceMuteButton,
  VoiceStateAction,
  VoiceStateLine,
  VoiceWorkTray,
  useLinesHeight,
  useShownVoiceWork,
  useVoiceAnnouncements,
  useVoiceStateLabel,
  voiceOrbStill,
  voiceSpeechStoppable,
  voiceStateNeedsWords,
  voiceStateNeedsYou,
  voiceWorkRowHeight,
} from "./VoiceControls";
import { matterNavigationRef } from "../navigation/matterLinking";
import { VoiceBotAvatar, useVoiceBotForChat } from "./VoiceBotAvatar";
import { voiceChatCovered, voiceChatKey } from "./voiceModeScope";
import { VoiceOrb } from "./VoiceOrb";
import { useVoiceOrbStyle } from "./voiceOrbStyleStore";
import {
  endVoiceMode,
  getVoiceModeSnapshot,
  useVoiceMode,
  useVoiceModeInChat,
} from "./voiceModeStore";

const ORB_BOX = 112;
const CONTROL = 52;
/** One line of state words, two of a bot's caption; empty in most states. */
const STATE_LINE = 22;
/** The one thing a state asks of you: Resume, Open chat, Stop speaking. */
const ACTION_ROOM = 44;
const STAGE_FOOT = 8;
/** The words end in this much of the stage's own top, clear of the orb. */
const EDGE_FADE = 18;
/** The bar: Mute and End at their least size, and the orb beside them. */
const BAR = 56;
const BAR_CONTROL = 44;
const BAR_ORB = 52;
const BAR_JUMP_GAP = 12;
/** Taller than any keyboard the dock rides on. */
const UNDER_KEYBOARD = 600;
/** The chat's title over the transcript, and what is always left of the transcript under it. */
const HEADER = 64;
const TRANSCRIPT_LEAST = 72;
const STAGE_EASE = Easing.out(Easing.cubic);
const STAGE_IN = FadeIn.duration(260).easing(STAGE_EASE).reduceMotion(ReduceMotion.Never);
const STAGE_OUT = FadeOut.duration(180).easing(STAGE_EASE).reduceMotion(ReduceMotion.Never);
const STAGE_REDUCED_IN = FadeIn.duration(200).easing(STAGE_EASE).reduceMotion(ReduceMotion.Never);
const STAGE_REDUCED_OUT = FadeOut.duration(200).easing(STAGE_EASE).reduceMotion(ReduceMotion.Never);

export interface VoiceChatStageProps {
  readonly environmentId: string | null;
  readonly threadId: string | null;
  /** The composer is the tabletop deck's pad: the transcript ends above it. */
  readonly pad: boolean;
  /** The chat's jump button, which stands on the stage while Voice Mode runs. */
  readonly pill: ChatScrollState["pill"];
  readonly onJumpToLatest: () => void;
}

/**
 * Voice Mode in its chat. At the chat's end the orb stands over the composer with Mute and End
 * beside it, on the page's own ground, so the messages end above it. Scrolled away from the end, or
 * where there is no room for that, it is a bar on the composer. What is said lands in the chat.
 */
export function VoiceChatStage(props: VoiceChatStageProps) {
  const here = useVoiceModeInChat(props.environmentId, props.threadId);
  if (!here) return null;
  return <Stage {...props} />;
}

/** Chats hosting the session's stage right now; leaving the last one ends the session. */
const hosts = new Map<string, number>();

function Stage(props: VoiceChatStageProps) {
  const key = voiceChatKey(props);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- leaving the chat must close the mic, or it would listen with nothing on screen to end it
  useEffect(() => {
    if (!key) return;
    hosts.set(key, (hosts.get(key) ?? 0) + 1);
    return () => {
      const remaining = (hosts.get(key) ?? 1) - 1;
      if (remaining) hosts.set(key, remaining);
      else hosts.delete(key);
      // A tick later, so a remount (or the same chat moving to another layout) keeps it.
      setTimeout(() => {
        const { runtime, scope } = getVoiceModeSnapshot();
        if (!hosts.has(key) && runtime.open && voiceChatKey(scope) === key) endVoiceMode();
      }, 0);
    };
  }, [key]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a chat pushed over this one, or a drawer section in Home's place, keeps it mounted underneath, so the mic would listen with nothing of the session on screen
  useEffect(
    () =>
      matterNavigationRef.addListener("state", () => {
        const root = matterNavigationRef.getRootState();
        if (!key || !voiceChatCovered(key, root?.routes[root.index])) return;
        if (voiceChatKey(getVoiceModeSnapshot().scope) === key) endVoiceMode();
      }),
    [key],
  );
  return <StageBody {...props} />;
}

function StageBody(props: VoiceChatStageProps) {
  const snapshot = useVoiceMode();
  const { runtime, view } = snapshot;
  const style = useVoiceOrbStyle();
  const bot = useVoiceBotForChat(props.environmentId, props.threadId);
  const reduced = useReducedMotion();
  const ground = useChatGround();
  const { height: windowHeight, fontScale } = useWindowDimensions();
  const keyboard = useKeyboardState((state) => (state.isVisible ? state.height : 0));
  const label = useVoiceStateLabel(snapshot);
  useVoiceAnnouncements(snapshot);
  const scale = Math.max(fontScale, 1);
  const work = useShownVoiceWork(runtime.workItems);
  // A bot is sent what you say, so its chat doesn't show the words as they come; the stage does.
  const captioned = Boolean(snapshot.scope?.expectedBotId);
  const captionHeight = useLinesHeight(2, "callout");
  const words = captioned ? captionHeight : Math.ceil(STATE_LINE * scale);
  const action = Math.ceil(Math.max(ACTION_ROOM, 28 * scale));
  const whole = ORB_BOX + words + action + STAGE_FOOT;
  const composer = 88 + 24 * scale;
  const room =
    (props.pad && keyboard === 0
      ? windowHeight / 2
      : windowHeight - HEADER - TRANSCRIPT_LEAST - keyboard) - composer;
  const row = voiceWorkRowHeight(fontScale);
  // Mute and End come first: where the whole stage and a task don't fit, both shrink to the bar.
  const small = room < whole + (work.length > 0 ? row : 0);
  const trayRoom = Math.min(
    room + (small ? TRANSCRIPT_LEAST - BAR - STAGE_FOOT - EDGE_FADE : -whole),
    3.4 * (row + 6),
  );
  const docks = !props.pad;
  const away = docks && props.pill !== null;
  const still = voiceOrbStill(snapshot);
  const face = (size: number) =>
    bot && bot.bot.avatar.kind === "mascot" ? (
      <VoiceBotAvatar
        avatar={bot.bot.avatar}
        identity={bot.bot.id}
        snapshot={snapshot}
        size={size}
        still={still}
        ground="chat"
      />
    ) : (
      <VoiceOrb style={style} state={voiceOrbState(view)} size={size} still={still} />
    );

  const barred = small || away;
  const progress = useSharedValue(barred ? 1 : 0);
  const lowered = useSharedValue(away ? 1 : 0);
  const box = useSharedValue({ width: 0, height: 0 });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- moves the stage between the orb and the bar as the reader leaves the chat's end or comes back
  useEffect(() => {
    const move = (to: boolean) =>
      reduced
        ? withTiming(to ? 1 : 0, REDUCED_DOCK)
        : withSpring(to ? 1 : 0, { ...MATTER_SPRING, reduceMotion: ReduceMotion.Never });
    progress.set(move(barred));
    lowered.set(move(away));
  }, [away, barred, lowered, progress, reduced]);
  const wholeStyle = useAnimatedStyle(() => ({ opacity: 1 - Math.min(1, progress.get() * 2) }));
  const barStyle = useAnimatedStyle(() => ({ opacity: Math.max(0, progress.get() * 2 - 1) }));
  const groundStyle = useAnimatedStyle(() => ({
    transform: [{ translateY: lowered.get() * Math.max(0, box.get().height - BAR - STAGE_FOOT) }],
  }));
  const trayStyle = useAnimatedStyle(() => ({ opacity: 1 - Math.min(1, lowered.get() * 2) }));
  // One orb travels between its two places, so its light never restarts.
  const orbStyle = useAnimatedStyle(() => {
    const at = progress.get();
    const { width, height } = box.get();
    const from = (width - ORB_BOX) / 2;
    const to = STAGE_SIDE - (ORB_BOX - BAR_ORB) / 2;
    const low = height - STAGE_FOOT - BAR / 2 - ORB_BOX / 2;
    return {
      opacity: width === 0 ? 0 : reduced ? Math.abs(2 * at - 1) : 1,
      transform: [
        { translateX: from + (to - from) * at },
        { translateY: low * at },
        { scale: 1 + (BAR_ORB / ORB_BOX - 1) * at },
      ],
    };
  });

  const needsYou = voiceStateNeedsYou(snapshot);
  const asks = needsYou || voiceSpeechStoppable(snapshot);
  const heard = view.state === "user-speaking" ? view.userCaption : "";
  const tray = (
    <VoiceWorkTray items={work} cancellingTaskIds={runtime.cancellingTaskIds} room={trayRoom} />
  );
  return (
    <Animated.View
      entering={reduced ? STAGE_REDUCED_IN : STAGE_IN}
      exiting={reduced ? STAGE_REDUCED_OUT : STAGE_OUT}
      pointerEvents="box-none"
      onLayout={(event) => {
        const { width, height } = event.nativeEvent.layout;
        box.set({ width, height });
      }}
    >
      {docks ? (
        // The messages dissolve at the stage's top edge and show nowhere under it.
        <Animated.View pointerEvents="none" style={[styles.ground, groundStyle]}>
          <View
            style={{
              height: EDGE_FADE,
              experimental_backgroundImage: `linear-gradient(to bottom, rgba(${ground.rgb}, 0), rgb(${ground.rgb}))`,
            }}
          />
          <View style={[styles.fill, { backgroundColor: ground.hex }]} />
        </Animated.View>
      ) : null}
      {small ? (
        <Animated.View
          pointerEvents={away ? "none" : "auto"}
          accessibilityElementsHidden={away}
          style={[styles.small, trayStyle]}
        >
          {work.length > 0 && trayRoom >= row ? <View style={styles.trayLead}>{tray}</View> : null}
          <View style={{ height: BAR }} />
        </Animated.View>
      ) : (
        <Animated.View
          pointerEvents={barred ? "none" : "auto"}
          accessibilityElementsHidden={barred}
          style={[styles.stage, wholeStyle]}
        >
          <View style={styles.row}>
            <VoiceMuteButton muted={runtime.muted} size={CONTROL} />
            <VoiceEndButton size={CONTROL} />
          </View>
          {/* Fixed rooms, so a state's words or its action never move Mute and End under a finger. */}
          <View style={[styles.words, { height: words }]}>
            {captioned && !needsYou && !voiceStateNeedsWords(snapshot) ? (
              <VoiceCaption view={view} lines={2} variant="callout" ground="chat" />
            ) : (
              <VoiceStateLine snapshot={snapshot} room={0} withAction={false} />
            )}
          </View>
          <View style={[styles.action, { height: action }]}>
            {asks ? <VoiceStateAction snapshot={snapshot} /> : null}
          </View>
          {tray}
        </Animated.View>
      )}
      <Animated.View pointerEvents="none" style={[styles.orb, orbStyle]}>
        {face(ORB_BOX)}
      </Animated.View>
      <Animated.View
        pointerEvents={barred ? "box-none" : "none"}
        accessibilityElementsHidden={!barred}
        style={[styles.bar, barStyle]}
      >
        <MText
          variant="subheadline"
          color={heard ? "secondaryInk" : "label"}
          numberOfLines={1}
          ellipsizeMode={heard ? "head" : "tail"}
          maxFontSizeMultiplier={VOICE_BAR_TEXT_SCALE}
          style={styles.fill}
        >
          {heard || label}
        </MText>
        {asks ? <VoiceStateAction snapshot={snapshot} bar /> : null}
        <VoiceMuteButton muted={runtime.muted} size={BAR_CONTROL} />
        <VoiceEndButton size={BAR_CONTROL} />
      </Animated.View>
      {docks ? (
        <JumpToLatestButton pill={props.pill} onPress={props.onJumpToLatest} style={styles.jump} />
      ) : null}
    </Animated.View>
  );
}

const REDUCED_DOCK = {
  duration: 200,
  easing: STAGE_EASE,
  reduceMotion: ReduceMotion.Never,
} as const;
const STAGE_SIDE = 20;

const styles = StyleSheet.create({
  fill: { flex: 1 },
  ground: { position: "absolute", top: 0, left: -200, right: -200, bottom: -UNDER_KEYBOARD },
  stage: { paddingHorizontal: STAGE_SIDE, paddingBottom: STAGE_FOOT },
  small: { paddingHorizontal: STAGE_SIDE, paddingBottom: STAGE_FOOT },
  trayLead: { paddingTop: EDGE_FADE },
  row: {
    height: ORB_BOX,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  words: { justifyContent: "center", paddingHorizontal: 8 },
  action: { alignItems: "center", justifyContent: "center" },
  orb: { position: "absolute", top: 0, left: 0, width: ORB_BOX, height: ORB_BOX },
  bar: {
    position: "absolute",
    left: STAGE_SIDE + BAR_ORB + 8,
    right: STAGE_SIDE,
    bottom: STAGE_FOOT,
    height: BAR,
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
  },
  jump: { position: "absolute", bottom: STAGE_FOOT + BAR + BAR_JUMP_GAP, alignSelf: "center" },
});
