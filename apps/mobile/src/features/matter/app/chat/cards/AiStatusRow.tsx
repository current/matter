import { matterBotAvatarState, matterBotLiveFace } from "@t3tools/client-runtime/matter/bot-avatar";
import { deriveLiveActivityPhrase } from "@t3tools/client-runtime/matter/live-activity-summary";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { ComposerFold } from "../../composer/ComposerFold";
import { useAtomValue } from "@effect/atom-react";
import { toServerClock } from "@t3tools/client-runtime/clock";
import { MATTER_AI_STATUS_PHASE_HOLD_MS } from "@t3tools/client-runtime/matter/ai-status";
import { parseThreadKey, threadKey } from "@t3tools/client-runtime/state/entities";
import { threadRuntimeIsActive } from "@t3tools/client-runtime/state/models";
import type { ScopedThreadRef } from "@t3tools/contracts";
import { formatDuration } from "@t3tools/shared/orchestrationTimingCopy";
import * as Option from "effect/Option";
import { Atom } from "effect/reactivity";
import { SymbolView } from "expo-symbols";
import { useGT, useMessages } from "gt-react-native";
import { use, useEffect, useState } from "react";
import { Pressable, StyleSheet, useWindowDimensions, View, type ColorValue } from "react-native";
import Animated, {
  Easing,
  FadeIn,
  FadeOut,
  LayoutAnimationConfig,
  LinearTransition,
  ZoomIn,
  ReduceMotion,
  cancelAnimation,
  useAnimatedStyle,
  useSharedValue,
  withDelay,
  withRepeat,
  withSequence,
  withTiming,
  type EntryExitAnimationFunction,
} from "react-native-reanimated";

import { useQuietThreadShell } from "../../../../../state/entities";
import { environmentThreadDetails } from "../../../../../state/threads";
import { useVisibleSecondClock } from "../../../../threads/use-visible-second-clock";
import { MATTER_AI_STATUS_LABELS } from "../../../chat/matterAiStatus";
import { selectionHaptic } from "../../ui/haptics";
import { MatterStatusText } from "../../ui/MatterStatusText";
import { MText } from "../../ui/MText";
import { MatterColors } from "../../ui/tokens";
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
import { DUO_STAGE, useDuoStage } from "../bot/duoStage";
import { StageGlint } from "../bot/StageGlint";
import { botStatusLine } from "../bot/botChatCopy";
import { useChatGround } from "../chatColors";
import { useChatCreationDetail } from "../chatCreation";
import { ChatShell, useHoldWhileRevealing } from "../ChatMotionHeight";
import { ChatLiveWorkContext } from "../ChatTranscriptContext";
import type { ChatTurnEntry } from "../chatTranscriptRows";
import { CrampedChatContext, SHORT_PAGE } from "../crampedChat";
import { DisclosureChevron } from "../DisclosureChevron";
import { MATTER_REDUCED_FADE_MS, MATTER_SPRING, useMatterMotion } from "../chatMotion";
import {
  chatAiStatusChangesAtOnce,
  chatAiStatusPhase,
  chatRequestWaitSpans,
  chatUserWaitMs,
  type ChatUserWaitSpan,
} from "./chatAiStatus";
import { PHASE_GLYPHS, WORK_GLYPH_WEIGHT } from "./workGlyph";
import { useWorkLane } from "./workLane";

// A short push: the old phase lifts away as the new one rises in under it. The new word starts
// once the old has faded most of the way, so the line is never blank between them.
const PUSH = 5;
// The stage's working face, and how far past the composer's edge it stands.
const STAGE_FACE = 25.5;
const STAGE_FACE_INDENT = 6.3;
const SWAP_OUT_MS = 130;
const SWAP_IN_DELAY_MS = 50;
const SWAP_IN: EntryExitAnimationFunction = () => {
  "worklet";
  const timing = {
    duration: 200,
    easing: Easing.out(Easing.cubic),
    reduceMotion: ReduceMotion.Never,
  };
  return {
    initialValues: { opacity: 0, transform: [{ translateY: PUSH }] },
    animations: {
      opacity: withDelay(SWAP_IN_DELAY_MS, withTiming(1, timing)),
      transform: [{ translateY: withDelay(SWAP_IN_DELAY_MS, withTiming(0, timing)) }],
    },
  };
};
const SWAP_OUT: EntryExitAnimationFunction = () => {
  "worklet";
  const timing = {
    duration: SWAP_OUT_MS,
    easing: Easing.out(Easing.quad),
    reduceMotion: ReduceMotion.Never,
  };
  return {
    initialValues: { opacity: 1, transform: [{ translateY: 0 }] },
    animations: {
      opacity: withTiming(0, timing),
      transform: [{ translateY: withTiming(-PUSH, timing) }],
    },
  };
};
// The label lane hugs its word, so the time beside it moves when the word changes: it slides there
// on the chat's spring while the words cross-fade, rather than jumping ahead of the fade.
const TIME_SLIDE = LinearTransition.springify()
  .duration(MATTER_SPRING.duration)
  .dampingRatio(MATTER_SPRING.dampingRatio)
  .reduceMotion(ReduceMotion.System);
const REDUCED_IN = FadeIn.duration(MATTER_REDUCED_FADE_MS).reduceMotion(ReduceMotion.Never);
const REDUCED_OUT = FadeOut.duration(MATTER_REDUCED_FADE_MS).reduceMotion(ReduceMotion.Never);
const GLYPH_TINT: ColorValue = MatterColors.secondaryLabel;
const PULSE = { effect: { type: "pulse" }, repeating: false } as const;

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

const NO_ENTRIES_ATOM = Atom.make<ReadonlyArray<ChatTurnEntry>>([]);
const NO_REQUESTS_ATOM = Atom.make(null);
const NO_WAITS_ATOM = Atom.make<ReadonlyArray<ChatUserWaitSpan>>([]);

/** A chat outside the thread store (Aside) hands the row its own state. */
export interface ExternalAiStatus {
  readonly entries: Atom.Atom<ReadonlyArray<ChatTurnEntry>>;
  readonly working: boolean;
  readonly awaitingUser: boolean;
  readonly startedAt: string | null;
}

/**
 * `value`, changing at most once per `holdMs`; a value that reverts within the hold never shows.
 * A change `immediate` names shows at once (a request arriving, or the user answering it).
 */
function useHeldValue<T>(value: T, holdMs: number, immediate: (from: T, to: T) => boolean): T {
  const [held, setHeld] = useState({ value, at: Number.NEGATIVE_INFINITY });
  if (!Object.is(value, held.value) && immediate(held.value, value)) {
    // oxlint-disable-next-line react/purity -- reads the clock only in the render-phase adjustment that shows a request change.
    setHeld({ value, at: Date.now() });
  }
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- debounces against wall-clock time; the timer ends with the change.
  useEffect(() => {
    if (Object.is(value, held.value)) return;
    const timer = setTimeout(
      () => setHeld({ value, at: Date.now() }),
      Math.max(0, held.at + holdMs - Date.now()),
    );
    return () => clearTimeout(timer);
  }, [value, held, holdMs]);
  return held.value;
}

const AVATAR_IN = ZoomIn.springify()
  .duration(340)
  .dampingRatio(0.72)
  .reduceMotion(ReduceMotion.System);

export function BotWorkingRow(props: {
  readonly bot: BotChatPresentation;
  readonly thread: ScopedThreadRef;
  readonly shell: EnvironmentThreadShell;
  readonly awaitingUser: boolean;
  readonly margin: number;
}) {
  const { shell } = props;
  const active = useHoldWhileRevealing(threadRuntimeIsActive(shell.runtime ?? null));
  return (
    <ComposerFold open={active && !props.awaitingUser} anchor="bottom">
      <BotWorkingContent {...props} />
    </ComposerFold>
  );
}

function BotWorkingContent({ bot, thread, shell, margin }: Parameters<typeof BotWorkingRow>[0]) {
  const stage = useDuoStage();
  const m = useMessages();
  const gt = useGT();
  const { reduced } = useMatterMotion();
  const ground = useChatGround();
  const entries = useAtomValue(environmentThreadDetails.timelineVisibleTurnItemsAtom(thread));
  const runId = shell.runtime?.activeRunId ?? shell.latestRun?.runId;
  const nowMs = toServerClock(thread.environmentId, useVisibleSecondClock(true));
  const phase = chatAiStatusPhase(entries, { awaitingUser: false, nowMs });
  const phrase = runId
    ? deriveLiveActivityPhrase(
        {
          runs: [{ id: runId }],
          visibleTurnItems: entries,
        },
        shell.title,
        m,
      )
    : null;
  const label = useHeldValue(
    shell.source.activityRunWaitingForAccount
      ? gt`Queued for this account`
      : (phrase ?? m(MATTER_AI_STATUS_LABELS.thinking)),
    MATTER_AI_STATUS_PHASE_HOLD_MS,
    () => false,
  );
  const shimmerOpacity = useSharedValue(1);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- drives a gentle Reanimated shimmer opacity loop on the working label while mounted
  useEffect(() => {
    if (reduced || stage) {
      shimmerOpacity.value = 1;
      return;
    }
    shimmerOpacity.value = withRepeat(
      withSequence(
        withTiming(0.52, { duration: 1100, easing: Easing.inOut(Easing.sin) }),
        withTiming(1, { duration: 1100, easing: Easing.inOut(Easing.sin) }),
      ),
      -1,
      false,
    );
    return () => cancelAnimation(shimmerOpacity);
  }, [reduced, shimmerOpacity, stage]);
  const shimmerStyle = useAnimatedStyle(() => ({ opacity: shimmerOpacity.value }));
  return (
    <View
      style={[
        styles.botWorking,
        { paddingHorizontal: margin },
        stage ? [styles.stageWorking, { paddingLeft: margin + STAGE_FACE_INDENT }] : null,
      ]}
      accessible
      accessibilityLabel={label}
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
          state={matterBotAvatarState("working", stage ? undefined : phase)}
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
        <Animated.View style={[styles.botPhraseWrap, shimmerStyle]}>
          <MatterStatusText
            text={label}
            variant="subheadline"
            color={MatterColors.secondaryInk}
            glint={MatterColors.label}
            style={styles.botPhrase}
          />
        </Animated.View>
      )}
    </View>
  );
}

/**
 * The live turn's last line: what the agent is doing now and for how long, or "Needs your input"
 * while a question or approval waits. It shows only while the chat works or waits on the user,
 * unfolding as a turn starts and folding away, on the phase it last showed, once it ends.
 */
export function AiStatusRow(props: {
  readonly thread: ScopedThreadRef;
  readonly external?: ExternalAiStatus;
  /** When the message now on its way was sent: the row shows before its run reports. */
  readonly sendingSince?: string | null;
}) {
  const direct = useBotChat()?.direct;
  const external = props.external ?? null;
  const { detailRef } = useChatCreationDetail(external === null ? props.thread : null);
  const shell = useQuietThreadShell(props.thread);
  // The request list the cards answer from, not the shell's flags, which lag an answer by a beat.
  const requests = useAtomValue(
    external === null && detailRef !== null
      ? environmentThreadDetails.pendingRequestsAtom(detailRef)
      : NO_REQUESTS_ATOM,
  );
  const awaitingUser =
    external?.awaitingUser ??
    (requests === null
      ? shell?.hasPendingApprovals === true || shell?.hasPendingUserInput === true
      : requests.approvals.length > 0 || requests.userInputs.length > 0);
  const sendingSince = props.sendingSince ?? null;
  const working =
    external?.working ?? (sendingSince !== null || threadRuntimeIsActive(shell?.runtime ?? null));
  // The turn's end waits for its reply to finish growing in, so the row folds after it lands.
  const live = useHoldWhileRevealing(
    (external !== null || shell !== null) && (working || awaitingUser),
  );
  // From the send, not the run's start: a run that first prepares its workspace would count up,
  // then start again from 0 once it began.
  const startedAt =
    external === null
      ? (sendingSince ?? shell?.latestRun?.requestedAt ?? shell?.latestRun?.startedAt ?? null)
      : external.startedAt;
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
  if (shown === null || (direct && !shown.awaitingUser)) return null;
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
        detailRef={detailRef}
        entries={external?.entries ?? null}
        awaitingUser={shown.awaitingUser}
        waitingForAccount={external === null && shell?.source.activityRunWaitingForAccount === true}
        startedAt={shown.startedAt}
        settling={!live}
        covered={shown.awaitingUser && (cramped || short)}
      />
    </ChatShell>
  );
}

function LiveStatus(props: {
  readonly thread: ScopedThreadRef;
  readonly detailRef: ScopedThreadRef | null;
  readonly waitingForAccount: boolean;
  readonly entries: Atom.Atom<ReadonlyArray<ChatTurnEntry>> | null;
  readonly awaitingUser: boolean;
  readonly startedAt: string | null;
  /** The turn ended: the row holds its last phase and time while it folds. */
  readonly settling: boolean;
  /** A waiting card says it all: the line keeps its place unseen, so answering moves nothing. */
  readonly covered: boolean;
}) {
  const gt = useGT();
  const m = useMessages();
  const { reduced } = useMatterMotion();
  // With work details hidden, the line stands in for the live group's header and unfolds it.
  const steps = use(ChatLiveWorkContext);
  // A bot's chat says who works, as a messenger says someone is typing.
  const bot = useBotChat();
  const ground = useChatGround();
  const entries = useAtomValue(
    props.entries ??
      (props.detailRef === null
        ? NO_ENTRIES_ATOM
        : environmentThreadDetails.timelineVisibleTurnItemsAtom(props.detailRef)),
  );
  const requestWaits = useAtomValue(
    props.entries === null && props.detailRef !== null
      ? requestWaitSpans(threadKey(props.detailRef))
      : NO_WAITS_ATOM,
  );
  const ticking =
    !props.waitingForAccount && !props.awaitingUser && !props.settling && props.startedAt !== null;
  const nowMs = toServerClock(props.thread.environmentId, useVisibleSecondClock(ticking));
  const derived = chatAiStatusPhase(entries, { awaitingUser: props.awaitingUser, nowMs });
  const held = useHeldValue(derived, MATTER_AI_STATUS_PHASE_HOLD_MS, chatAiStatusChangesAtOnce);
  const [last, setLast] = useState(held);
  if (!props.settling && last !== held) setLast(held);
  const phase = props.settling ? last : held;
  const label = props.waitingForAccount
    ? gt`Queued for this account`
    : bot === null
      ? m(MATTER_AI_STATUS_LABELS[phase])
      : botStatusLine(gt, bot.name, phase);
  const startMs = props.startedAt === null ? null : Date.parse(props.startedAt);
  const groupTail = use(BotGroupTailContext);
  const continuesGroup =
    groupTail !== null && startMs !== null && startMs - groupTail < BOT_GROUP_GAP_MS;
  const seconds =
    startMs === null
      ? null
      : Math.max(
          0,
          Math.floor(
            (nowMs - startMs - chatUserWaitMs(entries, startMs, nowMs, requestWaits)) / 1000,
          ),
        );
  const elapsed =
    props.waitingForAccount || seconds === null || phase === "input"
      ? null
      : seconds > 0
        ? formatDuration(seconds * 1000, m)
        : gt`${{ seconds: 0 }}s`;
  const { glyph, lane, gap } = useWorkLane();
  const swapIn = reduced ? REDUCED_IN : SWAP_IN;
  const swapOut = reduced ? REDUCED_OUT : SWAP_OUT;
  return (
    // The row's own shell fades the first phase in; only later phases swap.
    <LayoutAnimationConfig skipEntering>
      <Pressable
        accessible={!props.covered}
        accessibilityElementsHidden={props.covered}
        disabled={props.covered}
        accessibilityLabel={elapsed ? gt`${{ status: label }}, ${{ elapsed }}` : label}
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
          <Animated.View key={phase} entering={swapIn} exiting={swapOut} style={styles.layer}>
            {phase === "input" ? (
              <View style={[styles.dot, { width: glyph * 0.6, height: glyph * 0.6 }]} />
            ) : (
              <SymbolView
                name={props.waitingForAccount ? "clock" : PHASE_GLYPHS[phase]}
                size={glyph}
                weight={WORK_GLYPH_WEIGHT}
                tintColor={GLYPH_TINT as string}
                // A native symbol effect, run once in Core Animation.
                {...(reduced || props.settling ? {} : { animationSpec: PULSE })}
                style={{ width: glyph, height: glyph }}
              />
            )}
          </Animated.View>
        </View>
        <View style={styles.labelLane}>
          {/* Sizes the lane at every text size; the visible labels swap over it. */}
          <MText variant="subheadline" weight="500" numberOfLines={1} style={styles.sizer}>
            {label}
          </MText>
          <Animated.View
            key={`label:${phase}`}
            entering={swapIn}
            exiting={swapOut}
            style={styles.layer}
          >
            <MText
              variant="subheadline"
              weight="500"
              numberOfLines={1}
              color={phase === "input" ? "label" : "secondaryLabel"}
            >
              {label}
            </MText>
          </Animated.View>
        </View>
        {elapsed ? (
          <Animated.View entering={swapIn} exiting={swapOut} layout={TIME_SLIDE}>
            <MText variant="footnote" color="secondaryLabel" tabular>
              {elapsed}
            </MText>
          </Animated.View>
        ) : null}
        {steps === null ? null : <DisclosureChevron open={steps.open} />}
      </Pressable>
    </LayoutAnimationConfig>
  );
}

const styles = StyleSheet.create({
  botWorking: { minHeight: 36, paddingTop: 8, flexDirection: "row", alignItems: "center", gap: 10 },
  stageWorking: {
    minHeight: DUO_STAGE.workRoom,
    paddingTop: 0,
    paddingBottom: 22,
    gap: 13.5,
  },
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
  botPhrase: { fontSize: 14, lineHeight: 20, includeFontPadding: false },
  row: { flexDirection: "row", alignItems: "center", minHeight: 36, paddingTop: 4 },
  avatar: {
    width: BOT_AVATAR_SIZE,
    height: BOT_AVATAR_SIZE,
    alignItems: "center",
    justifyContent: "center",
  },
  glyphLane: { alignItems: "center", justifyContent: "center" },
  layer: { ...StyleSheet.absoluteFill, justifyContent: "center" },
  // Hugs its label so the elapsed time follows it, left-aligned.
  labelLane: { flexShrink: 1, justifyContent: "center" },
  sizer: { opacity: 0 },
  dot: { alignSelf: "center", borderRadius: 99, backgroundColor: MatterColors.orange },
});
