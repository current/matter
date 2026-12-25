import type { ChatScrollState } from "@t3tools/client-runtime/matter/chat-scroll";
import { useGT } from "gt-react-native";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import { Pressable, StyleSheet, View, useColorScheme, useWindowDimensions } from "react-native";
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
import { useChatGround } from "../chat/chatColors";
import { useJumpLabel } from "../chat/useJumpLabel";
import { tapHaptic } from "../ui/haptics";
import { MATTER_SPRING } from "../ui/motion";
import { MSymbol } from "../ui/MSymbol";
import { MText } from "../ui/MText";
import { MatterColors, MatterSpace } from "../ui/tokens";
import {
  VOICE_BAR_ACTION_PADDING,
  VOICE_BAR_TEXT_SCALE,
  VoiceCaption,
  VoiceEndButton,
  VoiceMuteButton,
  VoiceAskButton,
  VoiceStateAction,
  VoiceStateLine,
  VoiceWorkTray,
  useLinesHeight,
  useShownVoiceWork,
  useVoiceAnnouncements,
  useVoiceAsk,
  useVoicePillLabel,
  voiceOrbStill,
  voiceSpeechStoppable,
  voiceStateNeedsWords,
  voiceStateNeedsYou,
  voiceWorkRowHeight,
  withoutListedAsk,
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
/**
 * The pill that stands where Jump to latest does: the orb small, then Mute and End at 44pt. Words
 * that don't fit beside them take a line of their own above, with the orb.
 */
const PILL = 52;
const PILL_INSET = 4;
const PILL_GAP = 4;
const PILL_WORDS_PADDING = 4;
/** Its share of the page's width. */
const PILL_SHARE = 0.94;
/** The chevron's width in it. */
const PILL_LATEST = MatterSpace.hit - 8;
const PILL_ORB = 1 / 3;
const PILL_ORB_SLOT = 40;
const PILL_WAVE_SLOT = 68;
/** Taller than any keyboard the dock rides on. */
const UNDER_KEYBOARD = 600;
/** The chat's title over the transcript, and what is always left of the transcript under it. */
const HEADER = 64;
const TRANSCRIPT_LEAST = 72;
/** Longer than the chat takes to come to its end. */
const GROWTH_MS = 900;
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
 * where there is no room for that, it is a small opaque pill the messages run behind. What is said
 * lands in the chat.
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
  const { runtime } = snapshot;
  const gt = useGT();
  const style = useVoiceOrbStyle();
  const bot = useVoiceBotForChat(props.environmentId, props.threadId);
  const reduced = useReducedMotion();
  const ground = useChatGround();
  const { height: windowHeight, width: windowWidth, fontScale } = useWindowDimensions();
  const keyboard = useKeyboardState((state) => (state.isVisible ? state.height : 0));
  const dark = useColorScheme() === "dark";
  const jumpLabel = useJumpLabel(props.pill);
  useVoiceAnnouncements(snapshot);
  const scale = Math.max(fontScale, 1);
  const shown = useShownVoiceWork(runtime.workItems);
  // This chat's own run shows in the chat; the tray lists what was started elsewhere.
  const work = shown.filter((item) => item.threadId !== snapshot.scope?.threadId);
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
  // Mute and End come first: where the whole stage and a task don't fit, both shrink to the pill.
  const small = room < whole + (work.length > 0 ? row : 0);
  // The room under a short stage's tasks is the pill's own height at the chat's end.
  const [pillRoom, setPillRoom] = useState(PILL);
  const trayRoom = Math.min(
    room + (small ? TRANSCRIPT_LEAST - pillRoom - STAGE_FOOT - EDGE_FADE : -whole),
    3.4 * (row + 6),
  );
  const listed = work.length > 0 && trayRoom >= row;
  const quiet = listed ? withoutListedAsk(snapshot) : snapshot;
  const docks = !props.pad;
  // A chat resting on its last answer stays put as the dock grows. When it is the stage's own growth
  // that covers the end, the reader hasn't left it: the chat follows, and the stage stays whole.
  const [growing, setGrowing] = useState(false);
  const stageHeight = useRef(0);
  const covers = growing && props.pill !== null;
  const away = docks && props.pill !== null && !growing;
  const follow = useEffectEvent(props.onJumpToLatest);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the scroll position lives in the chat's controller, which hears that the end is wanted
  useEffect(() => {
    if (covers) follow();
  }, [covers]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a timer: the growth has been laid out and followed by then
  useEffect(() => {
    if (!growing) return;
    const timer = setTimeout(() => setGrowing(false), GROWTH_MS);
    return () => clearTimeout(timer);
  }, [growing]);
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
      <VoiceOrb style={style} state={voiceOrbState(quiet.view)} size={size} still={still} />
    );

  const docked = small || away;
  const progress = useSharedValue(docked ? 1 : 0);
  const lowered = useSharedValue(away ? 1 : 0);
  const pillLeft = useSharedValue(0);
  const box = useSharedValue({ width: 0, height: 0 });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- moves the stage between the orb and the pill as the reader leaves the chat's end or comes back
  useEffect(() => {
    const move = (to: boolean) =>
      reduced
        ? withTiming(to ? 1 : 0, REDUCED_DOCK)
        : withSpring(to ? 1 : 0, { ...MATTER_SPRING, reduceMotion: ReduceMotion.Never });
    progress.set(move(docked));
    lowered.set(move(away));
  }, [away, docked, lowered, progress, reduced]);
  const wholeStyle = useAnimatedStyle(() => ({ opacity: 1 - Math.min(1, progress.get() * 2) }));
  const pillStyle = useAnimatedStyle(() => {
    const shown = Math.max(0, progress.get() * 2 - 1);
    return {
      opacity: shown,
      transform: reduced ? [] : [{ translateY: 8 * (1 - shown) }, { scale: 0.92 + 0.08 * shown }],
    };
  });
  const groundStyle = useAnimatedStyle(() => ({ opacity: 1 - Math.min(1, progress.get()) }));
  const trayStyle = useAnimatedStyle(() => ({ opacity: 1 - Math.min(1, lowered.get() * 2) }));
  const mascot = bot !== null && bot.bot.avatar.kind === "mascot";
  const slot = !mascot && style === "siri-wave" ? PILL_WAVE_SLOT : PILL_ORB_SLOT;

  // The tasks are out of sight while the chat is scrolled up, so there the pill asks for them.
  const said = away ? snapshot : quiet;
  const waits = said.view.state === "approval";
  const label = useVoicePillLabel(said);
  const ask = useVoiceAsk(said);
  // Scrolled up you can still talk over a reply; with no room for the stage, Stop is here.
  const asked = ask && (voiceStateNeedsYou(said) || !away) ? ask : null;
  const stop = asked !== null && voiceSpeechStoppable(said);
  // With the microphone shut there is nothing to mute, and the words need its room.
  const closed = said.view.state === "error" || said.view.state === "no-permission";
  // The orb says most states by itself; under Reduce Motion every one needs its words.
  const worded = reduced || voiceStateNeedsWords(said);
  // On one line, a waiting task's button says what it waits for instead of repeating it.
  const lineWords = worded && !(waits && asked) ? label : "";
  const lineAsk = asked && (waits ? label : stop ? gt`Stop` : asked.label);
  const [pageWidth, setPageWidth] = useState(windowWidth);
  const [widths, setWidths] = useState<Readonly<Record<string, number>>>({});
  const barScale = Math.min(scale, VOICE_BAR_TEXT_SCALE);
  const widthOf = (text: string) =>
    widths[`${fontScale} ${text}`] ?? Math.ceil(text.length * 8 * barScale);
  const measured = (text: string) => (width: number) =>
    setWidths((last) => {
      const key = `${fontScale} ${text}`;
      return last[key] === width ? last : { ...last, [key]: width };
    });
  const line =
    2 * PILL_INSET +
    slot +
    (lineWords ? PILL_GAP + 2 * PILL_WORDS_PADDING + widthOf(lineWords) : 0) +
    (lineAsk ? PILL_GAP + 2 * VOICE_BAR_ACTION_PADDING + widthOf(lineAsk) : 0) +
    (away ? PILL_GAP + PILL_LATEST : 0) +
    (closed ? 1 : 2) * (PILL_GAP + MatterSpace.hit);
  const stacked = Boolean(lineWords || lineAsk) && line > Math.floor(pageWidth * PILL_SHARE) - 1;
  const [leadHeight, setLeadHeight] = useState(0);
  const orbRise = stacked ? PILL_INSET + MatterSpace.hit + PILL_GAP + leadHeight / 2 : PILL / 2;
  // One orb travels between its two places, so its light never restarts.
  const orbStyle = useAnimatedStyle(() => {
    const at = progress.get();
    const { width, height } = box.get();
    const from = (width - ORB_BOX) / 2;
    const to = pillLeft.get() + PILL_INSET + (slot - ORB_BOX) / 2;
    const low = height - STAGE_FOOT - orbRise - ORB_BOX / 2;
    return {
      opacity: width === 0 ? 0 : reduced ? Math.abs(2 * at - 1) : 1,
      transform: [
        { translateX: from + (to - from) * at },
        { translateY: low * at },
        { scale: 1 + (PILL_ORB - 1) * at },
      ],
    };
  });

  const needsYou = voiceStateNeedsYou(quiet);
  const asks = needsYou || voiceSpeechStoppable(quiet);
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
        setPageWidth(width);
        if (height > stageHeight.current && props.pill === null) setGrowing(true);
        stageHeight.current = height;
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
          {listed ? <View style={styles.trayLead}>{tray}</View> : null}
          <View style={{ height: pillRoom }} />
        </Animated.View>
      ) : (
        <Animated.View
          pointerEvents={docked ? "none" : "auto"}
          accessibilityElementsHidden={docked}
          style={[styles.stage, wholeStyle]}
        >
          <View style={styles.row}>
            <VoiceMuteButton muted={runtime.muted} size={CONTROL} />
            <VoiceEndButton size={CONTROL} />
          </View>
          {/* Fixed rooms, so a state's words or its action never move Mute and End under a finger. */}
          <View style={[styles.words, { height: words }]}>
            {captioned && !needsYou && !voiceStateNeedsWords(quiet) ? (
              <VoiceCaption view={quiet.view} lines={2} variant="callout" ground="chat" />
            ) : (
              <VoiceStateLine snapshot={quiet} room={0} withAction={false} />
            )}
          </View>
          <View style={[styles.action, { height: action }]}>
            {asks ? <VoiceStateAction snapshot={quiet} /> : null}
          </View>
          {tray}
        </Animated.View>
      )}
      <Animated.View
        pointerEvents={docked ? "auto" : "none"}
        accessibilityElementsHidden={!docked}
        onLayout={(event) => {
          const { x, height } = event.nativeEvent.layout;
          pillLeft.set(x);
          if (!away) setPillRoom(height);
        }}
        style={[styles.pill, dark ? styles.pillDark : null, pillStyle]}
      >
        {lineWords ? (
          <PillMeasure text={lineWords} variant="footnote" onWidth={measured(lineWords)} />
        ) : null}
        {lineAsk ? (
          <PillMeasure text={lineAsk} variant="subheadline" onWidth={measured(lineAsk)} />
        ) : null}
        {stacked ? (
          <View
            onLayout={(event) => setLeadHeight(event.nativeEvent.layout.height)}
            style={styles.lead}
          >
            <View style={{ width: slot }} />
            <PillWords text={label} lines={3} />
          </View>
        ) : null}
        <View style={styles.controls}>
          {stacked ? null : <View style={{ width: slot }} />}
          {stacked || !lineWords ? null : <PillWords text={lineWords} lines={1} />}
          {stacked || lineWords || lineAsk ? null : (
            <MText variant="footnote" style={styles.unseen}>
              {label}
            </MText>
          )}
          {asked && lineAsk ? (
            <VoiceAskButton
              ask={{
                ...asked,
                label: stacked ? asked.label : lineAsk,
                name: waits && !stacked ? `${label}, ${asked.label}` : asked.label,
              }}
              bar
            />
          ) : null}
          {stacked ? <View style={styles.fill} /> : null}
          {away ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={jumpLabel}
              onPress={() => {
                tapHaptic();
                props.onJumpToLatest();
              }}
              style={({ pressed }) => [styles.latest, pressed ? styles.pressed : null]}
            >
              <MSymbol name="chevron.down" size={15} weight="semibold" color="secondaryInk" />
            </Pressable>
          ) : null}
          {closed ? null : <VoiceMuteButton muted={runtime.muted} size={MatterSpace.hit} />}
          <VoiceEndButton size={MatterSpace.hit} />
        </View>
      </Animated.View>
      <Animated.View pointerEvents="none" style={[styles.orb, orbStyle]}>
        {face(ORB_BOX)}
      </Animated.View>
    </Animated.View>
  );
}

function PillWords(props: { readonly text: string; readonly lines: number }) {
  return (
    <MText
      variant="footnote"
      weight="600"
      numberOfLines={props.lines}
      maxFontSizeMultiplier={VOICE_BAR_TEXT_SCALE}
      style={styles.pillWords}
    >
      {props.text}
    </MText>
  );
}

/** Reads how wide words stand on one line, unseen, to choose between the pill's two shapes. */
function PillMeasure(props: {
  readonly text: string;
  readonly variant: "footnote" | "subheadline";
  readonly onWidth: (width: number) => void;
}) {
  return (
    <View
      pointerEvents="none"
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={styles.measure}
    >
      <View style={styles.measureLine}>
        <MText
          variant={props.variant}
          weight="600"
          numberOfLines={1}
          maxFontSizeMultiplier={VOICE_BAR_TEXT_SCALE}
          onLayout={(event) => props.onWidth(Math.ceil(event.nativeEvent.layout.width))}
        >
          {props.text}
        </MText>
      </View>
    </View>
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
  pill: {
    position: "absolute",
    alignSelf: "center",
    bottom: STAGE_FOOT,
    maxWidth: `${PILL_SHARE * 100}%`,
    padding: PILL_INSET,
    gap: PILL_GAP,
    borderRadius: PILL / 2,
    borderCurve: "continuous",
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: "rgba(0, 0, 0, 0.1)",
    backgroundColor: MatterColors.groupedCell,
    boxShadow: "0 1px 2px rgba(0, 0, 0, 0.08), 0 6px 20px rgba(0, 0, 0, 0.12)",
  },
  pillDark: { borderColor: "rgba(255, 255, 255, 0.14)" },
  controls: {
    height: MatterSpace.hit,
    flexDirection: "row",
    alignItems: "center",
    gap: PILL_GAP,
  },
  lead: {
    minHeight: 32,
    flexDirection: "row",
    alignItems: "center",
    gap: PILL_GAP,
    paddingRight: 12,
  },
  measure: { position: "absolute", width: 0, height: 0, overflow: "hidden" },
  measureLine: { position: "absolute", width: 2000, flexDirection: "row" },
  pillWords: { flexShrink: 1, paddingHorizontal: PILL_WORDS_PADDING },
  unseen: { position: "absolute", width: 1, height: 1, opacity: 0.01 },
  latest: {
    width: PILL_LATEST,
    height: MatterSpace.hit,
    alignItems: "center",
    justifyContent: "center",
  },
  pressed: { opacity: 0.5 },
});
