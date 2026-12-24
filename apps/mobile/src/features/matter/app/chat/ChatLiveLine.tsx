import { useAtomValue } from "@effect/atom-react";
import { toServerClock } from "@t3tools/client-runtime/clock";
import {
  resolveThreadWorkingStartedAt,
  threadRuntimeIsActive,
} from "@t3tools/client-runtime/state/models";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import type { ScopedThreadRef } from "@t3tools/contracts";
import { backgroundWorkHoldsCompletion } from "@t3tools/shared/orchestrationV2PendingBackgroundWork";
import { useGT, useMessages } from "gt-react-native";
import { useState } from "react";
import { StyleSheet, View } from "react-native";
import Animated, {
  LinearTransition,
  ReduceMotion,
  useAnimatedStyle,
  type SharedValue,
} from "react-native-reanimated";

import { scopedThreadKey } from "../../../../lib/scopedEntities";
import { environmentThreadDetails } from "../../../../state/threads";
import { MATTER_AI_STATUS_LABELS } from "../../chat/matterAiStatus";
import { matterStateWord } from "../ui/stateWords";
import { BotWorkingLine, LiveStatus } from "./cards/AiStatusRow";
import { chatAiStatusPhase } from "./cards/chatAiStatus";
import { useLivePhrase } from "./cards/livePhrase";
import { useBotChat } from "./bot/BotChatContext";
import { CHAT_ACTIVITY } from "./chatSpacing";
import { useChatGround } from "./chatColors";
import { useChatCreationDetail } from "./chatCreation";
import { useChatLiveFacts } from "./chatLiveLineStore";
import { useHoldWhileRevealing } from "./ChatMotionHeight";
import { MATTER_SPRING } from "./chatMotion";
import { Presence } from "./JumpToLatestButton";

/**
 * The row over the composer, always kept, so nothing moves the transcript as a turn starts, ends or
 * the reader scrolls: the live line leads, the work capsule and the jump button trail.
 */
export const CHAT_BAND = {
  height: CHAT_ACTIVITY.height,
  gap: 8,
  room: CHAT_ACTIVITY.height + 8,
} as const;

export interface ChatLine {
  readonly kind: "input" | "work" | "wait";
  /** The words its Home row says too; null leaves them to what the agent does now. */
  readonly text: string | null;
  readonly startedAt: string | null;
}

/**
 * What of this chat works or waits, as one line: the turn from the tap that sends it, a question or
 * approval, and what goes on after the turn (subagents at any depth, work the agent resumes from).
 */
export function useChatLine(props: {
  readonly thread: ScopedThreadRef;
  readonly pane: string;
  readonly shell: EnvironmentThreadShell | null;
  readonly awaitingUser: boolean;
  readonly agents: number;
}): ChatLine | null {
  const { shell, agents } = props;
  const gt = useGT();
  const m = useMessages();
  const { sendingSince } = useChatLiveFacts(
    `${props.pane}:${scopedThreadKey(props.thread.environmentId, props.thread.threadId)}`,
  );
  if (shell === null) return null;
  const runs = threadRuntimeIsActive(shell.runtime ?? null);
  const run = shell.latestRun ?? null;
  // Until a run has started, only when it was asked for is known, which a queue makes long ago.
  const workingSince = resolveThreadWorkingStartedAt({
    latestRun: run?.startedAt ? run : null,
    runtime: shell.runtime ?? null,
  });
  const startedAt = runs
    ? (sentAt(run, workingSince) ?? workingSince ?? sendingSince)
    : (sendingSince ?? workingSince);
  if (props.awaitingUser) return { kind: "input", text: null, startedAt };
  if (!runs && sendingSince !== null) return { kind: "work", text: null, startedAt };
  const waits =
    agents > 0 ||
    shell.remoteWorking === true ||
    backgroundWorkHoldsCompletion(shell.pendingBackgroundTasks);
  if (!runs && !waits) return null;
  if (shell.source.activityRunWaitingForAccount) {
    return { kind: "wait", text: gt`Queued for this account`, startedAt: null };
  }
  const waiting =
    !runs || shell.blockedOnThreadWait === true || shell.runtime?.status === "waiting";
  return waiting
    ? { kind: "wait", text: matterStateWord("background", m), startedAt: null }
    : { kind: "work", text: null, startedAt };
}

// The clock starts at the tap. A run the server starts right after it keeps that count; one that
// waited in the queue counts from its own start, as on the Mac.
const SAME_COUNT_MS = 5_000;

function sentAt(run: EnvironmentThreadShell["latestRun"], workingSince: string | null) {
  if (!run?.startedAt || !run.requestedAt || workingSince === null) return null;
  const wait = Date.parse(workingSince) - Date.parse(run.requestedAt);
  return wait >= 0 && wait < SAME_COUNT_MS ? run.requestedAt : null;
}

/** The line itself; it holds its last words while it leaves. */
export function ChatLiveLine(props: {
  readonly thread: ScopedThreadRef;
  readonly pane: string;
  readonly title: string;
  readonly line: ChatLine | null;
  /** Reading above the end, a tap goes to it in place of unfolding steps nobody sees. */
  readonly onJump: (() => void) | null;
  /** A waiting card that needs the page says it all. */
  readonly covered: boolean;
}) {
  // The turn's end waits for its reply to finish growing in, so the line leaves after it lands.
  const live = useHoldWhileRevealing(props.line !== null);
  const [shown, setShown] = useState(props.line);
  // From one turn straight into the next, the clock runs on until the new one has its start.
  const line =
    props.line?.kind === "work" && props.line.startedAt === null && shown?.kind === "work"
      ? { ...props.line, startedAt: shown.startedAt }
      : props.line;
  if (line !== null && JSON.stringify(line) !== JSON.stringify(shown)) setShown(line);
  if (shown === null) return null;
  return (
    <Presence visible={live} onGone={() => setShown(null)} look="line">
      <ChatLineContent {...props} line={shown} settling={props.line === null} />
    </Presence>
  );
}

function ChatLineContent(
  props: Omit<Parameters<typeof ChatLiveLine>[0], "line"> & {
    readonly line: ChatLine;
    readonly settling: boolean;
  },
) {
  const { line, thread, onJump } = props;
  const m = useMessages();
  const bot = useBotChat();
  const { detailRef } = useChatCreationDetail(thread);
  const { steps } = useChatLiveFacts(
    `${props.pane}:${scopedThreadKey(thread.environmentId, thread.threadId)}`,
  );
  const phrase = useLivePhrase(
    line.kind === "work" && line.text === null ? thread : null,
    props.title,
  );
  // The turn's last words stand until its line leaves: its steps can end a moment before it does.
  const turn = line.startedAt;
  const [said, setSaid] = useState({ turn, phrase });
  if (said.turn !== turn || (phrase !== null && phrase !== said.phrase)) setSaid({ turn, phrase });
  const text = line.text ?? phrase ?? said.phrase;
  if (bot?.direct && line.kind !== "input") {
    return <BotLine {...props} text={text ?? m(MATTER_AI_STATUS_LABELS.thinking)} bot={bot} />;
  }
  return (
    <LiveStatus
      thread={thread}
      detailRef={detailRef}
      entries={null}
      text={text}
      waiting={line.kind === "wait"}
      steps={onJump ? null : steps}
      onPress={onJump}
      awaitingUser={line.kind === "input"}
      startedAt={line.startedAt}
      settling={props.settling}
      covered={props.covered}
    />
  );
}

function BotLine(props: {
  readonly thread: ScopedThreadRef;
  readonly text: string;
  readonly bot: NonNullable<ReturnType<typeof useBotChat>>;
  readonly settling: boolean;
}) {
  const phase = useAtomValue(
    environmentThreadDetails.timelineVisibleTurnItemsAtom(props.thread),
    (entries) =>
      chatAiStatusPhase(entries, {
        awaitingUser: false,
        nowMs: toServerClock(props.thread.environmentId, Date.now()),
      }),
  );
  return <BotWorkingLine bot={props.bot} text={props.text} phase={phase} live={!props.settling} />;
}

const MAKE_ROOM = LinearTransition.springify()
  .duration(MATTER_SPRING.duration)
  .dampingRatio(MATTER_SPRING.dampingRatio)
  .reduceMotion(ReduceMotion.System);

/** The line on the leading side; what trails it slides as another control joins. */
export function ChatBand(props: {
  readonly margin: number;
  readonly room: number;
  readonly line: React.ReactNode;
  readonly work: React.ReactNode;
  readonly jump: React.ReactNode;
}) {
  return (
    <View
      pointerEvents="box-none"
      style={[styles.band, { paddingHorizontal: props.margin, minHeight: props.room }]}
    >
      <View pointerEvents="box-none" style={styles.line}>
        {props.line}
      </View>
      <Animated.View layout={MAKE_ROOM} pointerEvents="box-none">
        {props.work}
      </Animated.View>
      {props.jump}
    </View>
  );
}

/** The gap the dock keeps under the chat's last line, so the fade never touches it at rest. */
const REST_FADE = 14;
/** How far up words begin to dissolve while more of the chat lies under the dock. */
const SCROLL_FADE = 44;
/** Taller than any keyboard the dock rides on. */
const UNDER_KEYBOARD = 600;
const FADE_STOPS = [
  [0, 0],
  [0.25, 0.1],
  [0.5, 0.42],
  [0.75, 0.82],
  [1, 1],
] as const;

/**
 * The page's own ground under everything in the dock: the chat dissolves into it over the live row
 * and nothing shows under or beside the card, nor through its glass or the keyboard's.
 */
export function DockGround(props: { readonly fromEnd: SharedValue<number> | null }) {
  const { rgb } = useChatGround();
  const { fromEnd } = props;
  const gradient = `linear-gradient(to bottom, ${FADE_STOPS.map(
    ([at, alpha]) => `rgba(${rgb}, ${alpha}) ${at * 100}%`,
  ).join(", ")})`;
  const scrolled = useAnimatedStyle(() => ({
    opacity: fromEnd === null ? 1 : Math.min(1, Math.max(0, fromEnd.get()) / 24),
  }));
  return (
    <View pointerEvents="none" style={styles.ground}>
      <Animated.View
        style={[
          styles.fade,
          { top: -SCROLL_FADE, height: SCROLL_FADE, experimental_backgroundImage: gradient },
          scrolled,
        ]}
      />
      <View
        style={[
          styles.fade,
          { top: -REST_FADE, height: REST_FADE, experimental_backgroundImage: gradient },
        ]}
      />
      <View style={[StyleSheet.absoluteFill, { backgroundColor: `rgb(${rgb})` }]} />
    </View>
  );
}

const styles = StyleSheet.create({
  band: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingBottom: CHAT_BAND.gap,
  },
  line: { flex: 1, minWidth: 0 },
  // Past the dock's own sides too: beside the Duo's bar the chat reaches further than the card.
  ground: { position: "absolute", top: 0, left: -100, right: -100, bottom: -UNDER_KEYBOARD },
  fade: { position: "absolute", left: 0, right: 0 },
});
