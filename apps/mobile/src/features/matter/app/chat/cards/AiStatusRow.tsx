import { matterBotAvatarState, matterBotLiveFace } from "@t3tools/client-runtime/matter/bot-avatar";
import { useAtomValue } from "@effect/atom-react";
import { toServerClock } from "@t3tools/client-runtime/clock";
import {
  MATTER_AI_STATUS_PHASE_HOLD_MS,
  type MatterAiStatusPhase,
} from "@t3tools/client-runtime/matter/ai-status";
import { parseThreadKey, threadKey } from "@t3tools/client-runtime/state/entities";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { formatDuration } from "@t3tools/shared/orchestrationTimingCopy";
import * as Option from "effect/Option";
import * as Atom from "effect/reactivity/Atom";
import { SymbolView } from "expo-symbols";
import { useGT, useMessages } from "gt-react-native";
import * as DateTime from "effect/DateTime";
import { use, useEffect, useEffectEvent, useState } from "react";
import { Pressable, StyleSheet, useWindowDimensions, View, type ColorValue } from "react-native";
import Animated, {
  FadeIn,
  FadeOut,
  LayoutAnimationConfig,
  ZoomIn,
  ReduceMotion,
  useAnimatedStyle,
  useSharedValue,
  withDelay,
  withTiming,
  type EntryExitAnimationFunction,
} from "react-native-reanimated";

import { environmentThreadDetails } from "../../../../../state/threads";
import { useVisibleSecondClock } from "../../../../threads/use-visible-second-clock";
import { MATTER_AI_STATUS_LABELS } from "../../../chat/matterAiStatus";
import { selectionHaptic } from "../../ui/haptics";
import { LiveGlint } from "../../ui/LiveGlint";
import { MatterStatusText } from "../../ui/MatterStatusText";
import { MStateMark } from "../../ui/MStateMark";
import { MText } from "../../ui/MText";
import { MatterColors, useAccessibilityTextSize } from "../../ui/tokens";
import { MatterBotAvatar } from "../../bots/avatar/MatterBotAvatar";
import {
  type BotChatPresentation,
  BOT_AVATAR_SIZE,
  BOT_GUTTER,
  BOT_WORK_INDENT,
  BotGroupTailContext,
  useBotChat,
} from "../bot/BotChatContext";
import { BOT_GROUP_GAP_MS } from "../bot/botChatRows";
import { useDuoStage } from "../bot/duoStage";
import { StageGlint } from "../bot/StageGlint";
import { botStatusLine } from "../bot/botChatCopy";
import { CHAT_ACTIVITY } from "../chatSpacing";
import { useChatGround } from "../chatColors";
import { ChatShell, useHoldWhileRevealing } from "../ChatMotionHeight";
import { ChatLiveWorkContext, type ChatLiveWorkToggle } from "../ChatTranscriptContext";
import type { ChatTurnEntry } from "../chatTranscriptRows";
import { CrampedChatContext, SHORT_PAGE } from "../crampedChat";
import { DisclosureChevron } from "../DisclosureChevron";
import { type QueuedCount, QueuedTrace } from "../QueuedPreview";
import { MATTER_FADE } from "../../ui/motion";
import { MATTER_REDUCED_FADE_MS, useMatterMotion } from "../chatMotion";
import {
  CHAT_REPLY_SETTLE_MS,
  chatAiStatusChangesAtOnce,
  chatAiStatusPhase,
  chatCarriedPhase,
  chatRequestWaitSpans,
  chatUserWaitMs,
  type ChatUserWaitSpan,
} from "./chatAiStatus";
import { PHASE_GLYPHS, WORK_GLYPH_WEIGHT } from "./workGlyph";
import { useWorkLane } from "./workLane";

// The stage's working face, and how far past the composer's edge it stands.
const STAGE_FACE = 25.5;
const STAGE_FACE_INDENT = 6.3;
/** Between the clock and the chevron after the words. */
const TRAILING_GAP = 8;
// The glyph changes as its phrase starts to: the old one shrinks away, then the new one grows in
// (rareui-chat.css), so there is one glyph at a time.
const GLYPH_SCALE = 0.8;
const GLYPH_OUT_MS = 100;
const GLYPH_IN: EntryExitAnimationFunction = () => {
  "worklet";
  const timing = { ...MATTER_FADE, duration: 133 };
  return {
    initialValues: { opacity: 0, transform: [{ scale: GLYPH_SCALE }] },
    animations: {
      opacity: withDelay(GLYPH_OUT_MS, withTiming(1, timing), ReduceMotion.Never),
      transform: [{ scale: withDelay(GLYPH_OUT_MS, withTiming(1, timing), ReduceMotion.Never) }],
    },
  };
};
const GLYPH_OUT: EntryExitAnimationFunction = () => {
  "worklet";
  const timing = { ...MATTER_FADE, duration: GLYPH_OUT_MS };
  return {
    initialValues: { opacity: 1, transform: [{ scale: 1 }] },
    animations: {
      opacity: withTiming(0, timing),
      transform: [{ scale: withTiming(GLYPH_SCALE, timing) }],
    },
  };
};
const REDUCED_IN = FadeIn.duration(MATTER_REDUCED_FADE_MS).reduceMotion(ReduceMotion.Never);
const REDUCED_OUT = FadeOut.duration(MATTER_REDUCED_FADE_MS).reduceMotion(ReduceMotion.Never);
const GLYPH_TINT: ColorValue = MatterColors.secondaryLabel;
// Native symbol effects, which Core Animation runs for as long as the turn does.
const PULSE = { effect: { type: "pulse" }, repeating: true } as const;
const DOTS = {
  variableAnimationSpec: { iterative: true, dimInactiveLayers: true, nonReversing: true },
  repeating: true,
} as const;

// The thread's request waits, kept by reference while they don't change, so the row renders on a
// request opening or closing, not on every update of the thread.
const requestWaitSpans = Atom.family((key: string) => {
  const ref = parseThreadKey(key);
  let previous: ReadonlyArray<ChatUserWaitSpan> = [];
  return Atom.make((get) => {
    const projection = Option.getOrNull(get(environmentThreadDetails.stateAtom(ref)).data);
    const next = chatRequestWaitSpans(projection?.runtimeRequests ?? []);
    const same =
      next.length === previous.length &&
      next.every(
        (span, index) =>
          span.startMs === previous[index]?.startMs && span.endMs === previous[index]?.endMs,
      );
    if (!same) previous = next;
    return previous;
  }).pipe(Atom.withLabel(`matter-chat-request-waits:${key}`));
});

export const NO_ENTRIES_ATOM = Atom.make<ReadonlyArray<ChatTurnEntry>>([]);
const NO_WAITS_ATOM = Atom.make<ReadonlyArray<ChatUserWaitSpan>>([]);

/** A chat outside the thread store (Aside) hands the row its own state. */
export interface ExternalAiStatus {
  readonly entries: Atom.Atom<ReadonlyArray<ChatTurnEntry>>;
  readonly working: boolean;
  readonly awaitingUser: boolean;
  readonly startedAt: string | null;
}

/**
 * What the turn is at, which changes by itself only once: a reply that just finished reads as
 * Writing for a moment more.
 */
function usePhase(
  environmentId: ScopedThreadRef["environmentId"],
  entries: ReadonlyArray<ChatTurnEntry>,
  awaitingUser: boolean,
): MatterAiStatusPhase {
  const last = entries.at(-1)?.item;
  const settlesAt =
    last?.type === "assistant_message" && !last.streaming
      ? DateTime.toEpochMillis(last.completedAt ?? last.updatedAt) + CHAT_REPLY_SETTLE_MS
      : null;
  const left = (at: number) => at - toServerClock(environmentId, Date.now());
  const [settled, setSettled] = useState(() =>
    settlesAt !== null && left(settlesAt) <= 0 ? settlesAt : null,
  );
  const settling = settlesAt !== null && settled !== settlesAt;
  const remaining = useEffectEvent(left);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a timer: the finished reply stops reading as Writing
  useEffect(() => {
    if (!settling) return;
    const timer = setTimeout(() => setSettled(settlesAt), Math.max(0, remaining(settlesAt)));
    return () => clearTimeout(timer);
  }, [settlesAt, settling]);
  return chatAiStatusPhase(entries, {
    awaitingUser,
    nowMs: settling ? settlesAt - 1 : Number.POSITIVE_INFINITY,
  });
}

const AVATAR_IN = ZoomIn.springify()
  .duration(340)
  .dampingRatio(0.72)
  .reduceMotion(ReduceMotion.System);

/** A bot's own chat says who works, with its live face. */
export function BotWorkingLine(props: {
  readonly bot: BotChatPresentation;
  readonly text: string;
  readonly phase: MatterAiStatusPhase;
  readonly live: boolean;
  readonly queued?: QueuedCount | null;
}) {
  const { bot, queued = null } = props;
  const stage = useDuoStage();
  const { reduced } = useMatterMotion();
  const ground = useChatGround();
  const label = props.text;
  return (
    <View
      style={[styles.botWorking, stage ? styles.stageWorking : null]}
      accessible
      accessibilityLabel={queued === null ? label : `${label}, ${queued.spoken}`}
    >
      <Animated.View
        entering={reduced ? REDUCED_IN : AVATAR_IN}
        style={[styles.botAvatar, stage ? styles.stageFace : null]}
      >
        <MatterBotAvatar
          avatar={bot.avatar}
          identity={bot.id}
          size={stage ? STAGE_FACE : BOT_AVATAR_SIZE}
          bleed={stage !== null}
          activity="working"
          state={matterBotAvatarState("working", stage ? undefined : props.phase)}
          ground={ground.hex}
        />
      </Animated.View>
      {stage ? (
        <StageGlint
          text={label}
          color={stage.colors?.working ?? MatterColors.secondaryInk}
          glint={stage.colors?.ink ?? MatterColors.label}
        />
      ) : (
        <View style={[styles.botPhraseWrap, queued === null ? null : styles.trailedPhrase]}>
          <MatterStatusText
            text={label}
            variant="subheadline"
            color={MatterColors.secondaryInk}
            glint={MatterColors.label}
            live={props.live}
            {...(reduced ? {} : { over: LiveGlint })}
            {...(queued === null ? {} : { trailing: <QueuedTrace queued={queued} /> })}
          />
        </View>
      )}
      {stage && queued !== null ? <QueuedTrace queued={queued} /> : null}
    </View>
  );
}

/**
 * The live turn's last line in a chat outside the thread store (Aside): what the agent is doing now
 * and for how long, or "Needs your input". Every other chat has it over the composer (ChatLiveLine).
 */
export function AiStatusRow(props: {
  readonly thread: ScopedThreadRef;
  readonly external: ExternalAiStatus;
}) {
  const { awaitingUser, startedAt, working } = props.external;
  const steps = use(ChatLiveWorkContext);
  // The turn's end waits for its reply to finish growing in, so the row folds after it lands.
  const live = useHoldWhileRevealing(working || awaitingUser);
  // Kept while the row folds away, so it never redraws empty on its way out.
  const [shown, setShown] = useState<{
    readonly awaitingUser: boolean;
    readonly startedAt: string | null;
  } | null>(live ? { awaitingUser, startedAt } : null);
  if (
    live &&
    (shown === null || shown.awaitingUser !== awaitingUser || shown.startedAt !== startedAt)
  ) {
    setShown({ awaitingUser, startedAt });
  }
  // On a page the card fills, the line would show as a sliver between the card and the composer.
  const cramped = use(CrampedChatContext);
  const short = useWindowDimensions().height < SHORT_PAGE;
  // The line a chat opens with is part of its first paint; one a later turn starts unfolds.
  const [atRest, setAtRest] = useState(live);
  if (shown === null) return null;
  return (
    // Folding away, it leaves its room to the rows above, so they don't settle as the turn ends.
    <ChatShell
      appear={!atRest}
      open={live}
      onClosed={() => {
        setShown(null);
        setAtRest(false);
      }}
    >
      <LiveStatus
        thread={props.thread}
        detailRef={null}
        entries={props.external.entries}
        steps={steps}
        awaitingUser={shown.awaitingUser}
        startedAt={shown.startedAt}
        settling={!live}
        covered={shown.awaitingUser && (cramped || short)}
      />
    </ChatShell>
  );
}

type LineMark = MatterAiStatusPhase | "waiting";

/** The turn's time, less what it waited on the reader. */
export function useTurnElapsed(props: {
  readonly thread: ScopedThreadRef;
  readonly detailRef: ScopedThreadRef | null;
  readonly entries: ReadonlyArray<ChatTurnEntry>;
  readonly startedAt: string;
  readonly ticking: boolean;
}): string {
  const m = useMessages();
  const waits = useAtomValue(
    props.detailRef === null ? NO_WAITS_ATOM : requestWaitSpans(threadKey(props.detailRef)),
  );
  const now = toServerClock(props.thread.environmentId, useVisibleSecondClock(props.ticking));
  const start = Date.parse(props.startedAt);
  const ms = now - start - chatUserWaitMs(props.entries, start, now, waits);
  const ran = formatDuration(Math.max(1, Math.floor(ms / 1000)) * 1000, m);
  const [elapsed, setElapsed] = useState(ran);
  if (props.ticking && elapsed !== ran) setElapsed(ran);
  return elapsed;
}

/** It ticks alone: the line never redraws for it. */
function Clock(props: Parameters<typeof useTurnElapsed>[0]) {
  const elapsed = useTurnElapsed(props);
  return (
    <MText variant="footnote" color="secondaryInk" tabular numberOfLines={1}>
      {elapsed}
    </MText>
  );
}

export function LiveStatus(props: {
  readonly thread: ScopedThreadRef;
  readonly detailRef: ScopedThreadRef | null;
  /** The words, once they are known; the phase's own until then. */
  readonly text?: string | null;
  /** It waits (for its subagents, background work or an account) rather than works. */
  readonly waiting?: boolean;
  readonly steps: ChatLiveWorkToggle | null;
  readonly entries: Atom.Atom<ReadonlyArray<ChatTurnEntry>> | null;
  readonly awaitingUser: boolean;
  readonly startedAt: string | null;
  /** The turn ended: the row holds its last phase and time while it folds. */
  readonly settling: boolean;
  /** A waiting card says it all: the line keeps its place unseen, so answering moves nothing. */
  readonly covered: boolean;
  /** Messages waiting for the turn, while the Queued line gives way to the keyboard. */
  readonly queued?: QueuedCount | null;
}) {
  const gt = useGT();
  const m = useMessages();
  const { reduced } = useMatterMotion();
  // With work details hidden, the line stands in for the live group's header and unfolds it.
  const { steps, queued = null } = props;
  const waiting = props.waiting === true;
  // A bot's chat says who works, as a messenger says someone is typing.
  const bot = useBotChat();
  const ground = useChatGround();
  const entries = useAtomValue(
    props.entries ??
      (props.detailRef === null
        ? NO_ENTRIES_ATOM
        : environmentThreadDetails.timelineVisibleTurnItemsAtom(props.detailRef)),
  );
  const phase = usePhase(props.thread.environmentId, entries, props.awaitingUser);
  const words =
    phase === "input" || !props.text
      ? bot === null
        ? m(MATTER_AI_STATUS_LABELS[phase])
        : botStatusLine(gt, bot.name, phase)
      : props.text;
  // The glyph belongs to the phrase on screen: it changes as that phrase does.
  const mark: LineMark = waiting
    ? "waiting"
    : phase === "thinking" && props.text
      ? (chatCarriedPhase(entries) ?? phase)
      : phase;
  const [drawn, setDrawn] = useState<{ readonly words: string; readonly mark: LineMark }>({
    words,
    mark,
  });
  const lags = !props.settling && drawn.words === words && drawn.mark !== mark;
  const atOnce =
    mark !== "waiting" && drawn.mark !== "waiting" && chatAiStatusChangesAtOnce(drawn.mark, mark);
  if (lags && atOnce) setDrawn({ words, mark });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a timer: under the same words, a step that comes and goes shows no glyph of its own
  useEffect(() => {
    if (!lags) return;
    const timer = setTimeout(() => setDrawn({ words, mark }), MATTER_AI_STATUS_PHASE_HOLD_MS);
    return () => clearTimeout(timer);
  }, [lags, mark, words]);
  // A line that leaves keeps what it says.
  const label = props.settling ? drawn.words : words;
  const startMs = props.startedAt === null ? null : Date.parse(props.startedAt);
  const groupTail = use(BotGroupTailContext);
  const continuesGroup =
    groupTail !== null && startMs !== null && startMs - groupTail < BOT_GROUP_GAP_MS;
  const works = !props.settling && phase !== "input";
  // Ink, glint and clock belong to the phrase on screen too, as its glyph does.
  const asks = drawn.mark === "input";
  const trail = useSharedValue(asks ? 0 : 1);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- drives the clock's fade on the UI thread as a question comes or goes
  useEffect(() => {
    trail.set(withTiming(asks ? 0 : 1, { ...MATTER_FADE, reduceMotion: ReduceMotion.Never }));
  }, [asks, trail]);
  const clockWidth = useSharedValue(0);
  const clockStyle = useAnimatedStyle(() => ({ opacity: trail.get() }));
  // The steps still open while it asks: their chevron closes up to the words.
  const chevronStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: (trail.get() - 1) * clockWidth.get() }],
  }));
  const { glyph, lane, gap } = useWorkLane();
  // At the accessibility sizes the time would leave room for a few letters of what it does.
  const large = useAccessibilityTextSize();
  const clockStart = large ? null : props.startedAt;
  return (
    // The row's own shell fades the first phase in; only later phases swap.
    <LayoutAnimationConfig skipEntering>
      <Pressable
        accessible={!props.covered}
        accessibilityElementsHidden={props.covered}
        disabled={props.covered}
        accessibilityLabel={queued === null ? label : `${label}, ${queued.spoken}`}
        {...(steps === null
          ? {}
          : {
              accessibilityRole: "button",
              accessibilityState: { expanded: steps.open },
              onPress: () => {
                selectionHaptic();
                steps.onToggle();
              },
            })}
        style={({ pressed }) => [
          styles.row,
          { gap, opacity: props.covered ? 0 : steps !== null && pressed ? 0.55 : 1 },
        ]}
      >
        {bot === null ? null : continuesGroup ? (
          // Inside the bot's run its messages already carry the avatar, as Messages' typing
          // bubble shows none under the sender's last message.
          <View style={styles.avatar} />
        ) : (
          // A picture, never animated: nothing loops for the length of a turn.
          <View style={styles.avatar}>
            <MatterBotAvatar
              avatar={bot.avatar}
              identity={bot.id}
              size={BOT_AVATAR_SIZE}
              activity="working"
              state={matterBotLiveFace(phase)}
              ground={ground.hex}
            />
          </View>
        )}
        <View
          style={[
            styles.glyphLane,
            { width: lane, height: lane },
            // A bot's glyph sits on its bubbles' text edge, as its activity lines do.
            bot === null ? null : { marginLeft: BOT_WORK_INDENT - BOT_GUTTER },
          ]}
        >
          <Animated.View
            key={drawn.mark}
            entering={reduced ? REDUCED_IN : GLYPH_IN}
            exiting={reduced ? REDUCED_OUT : GLYPH_OUT}
            style={styles.layer}
          >
            {drawn.mark === "input" || drawn.mark === "waiting" ? (
              <MStateMark
                state={drawn.mark === "waiting" ? "background" : "needs"}
                size={glyph * 0.6}
              />
            ) : (
              <SymbolView
                name={PHASE_GLYPHS[drawn.mark]}
                size={glyph}
                weight={WORK_GLYPH_WEIGHT}
                tintColor={GLYPH_TINT as string}
                {...(reduced || !works
                  ? {}
                  : { animationSpec: drawn.mark === "thinking" ? DOTS : PULSE })}
                style={{ width: glyph, height: glyph }}
              />
            )}
          </Animated.View>
        </View>
        <View style={styles.labelLane}>
          <MatterStatusText
            text={label}
            variant="subheadline"
            color={asks ? MatterColors.label : MatterColors.secondaryInk}
            glint={MatterColors.label}
            live={works}
            onChange={(next) => setDrawn({ words: next, mark })}
            {...(asks || waiting || reduced ? {} : { over: LiveGlint })}
            trailing={
              clockStart !== null || steps !== null || queued !== null ? (
                <View style={styles.trailing}>
                  {clockStart === null ? null : (
                    <Animated.View
                      style={clockStyle}
                      onLayout={(event) =>
                        clockWidth.set(event.nativeEvent.layout.width + TRAILING_GAP)
                      }
                    >
                      <Clock
                        thread={props.thread}
                        detailRef={props.entries === null ? props.detailRef : null}
                        entries={entries}
                        startedAt={clockStart}
                        ticking={works}
                      />
                    </Animated.View>
                  )}
                  {steps === null ? null : (
                    <Animated.View style={chevronStyle}>
                      <DisclosureChevron open={steps.open} />
                    </Animated.View>
                  )}
                  {queued === null ? null : <QueuedTrace queued={queued} />}
                </View>
              ) : null
            }
          />
        </View>
      </Pressable>
    </LayoutAnimationConfig>
  );
}

const styles = StyleSheet.create({
  botWorking: { minHeight: 36, flexDirection: "row", alignItems: "center", gap: 10 },
  stageWorking: { minHeight: STAGE_FACE, marginLeft: STAGE_FACE_INDENT, gap: 13.5 },
  stageFace: { width: STAGE_FACE, height: STAGE_FACE },
  botAvatar: {
    width: BOT_AVATAR_SIZE,
    height: BOT_AVATAR_SIZE,
    alignItems: "center",
    justifyContent: "center",
  },
  botPhraseWrap: {
    flex: 1,
    minHeight: BOT_AVATAR_SIZE,
    flexDirection: "row",
    alignItems: "center",
  },
  trailedPhrase: { flexDirection: "column", alignItems: "stretch", justifyContent: "center" },
  row: { flexDirection: "row", alignItems: "center", minHeight: CHAT_ACTIVITY.height },
  avatar: {
    width: BOT_AVATAR_SIZE,
    height: BOT_AVATAR_SIZE,
    alignItems: "center",
    justifyContent: "center",
  },
  glyphLane: { alignItems: "center", justifyContent: "center" },
  layer: { ...StyleSheet.absoluteFill, alignItems: "center", justifyContent: "center" },
  labelLane: { flex: 1, minWidth: 0, justifyContent: "center" },
  trailing: { flexDirection: "row", alignItems: "center", gap: TRAILING_GAP },
});
