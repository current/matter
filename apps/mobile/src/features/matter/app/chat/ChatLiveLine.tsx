import { useAtomValue } from "@effect/atom-react";
import { toServerClock } from "@t3tools/client-runtime/clock";
import {
  resolveThreadWorkingStartedAt,
  threadRuntimeIsActive,
} from "@t3tools/client-runtime/state/models";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import type { MatterWhisperTurnClock } from "@t3tools/client-runtime/matter/whisper";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { backgroundWorkHoldsCompletion } from "@t3tools/shared/orchestrationV2PendingBackgroundWork";
import { useGT, useMessages } from "gt-react-native";
import { useState } from "react";
import { StyleSheet, View } from "react-native";
import Animated from "react-native-reanimated";

import { scopedThreadKey } from "../../../../lib/scopedEntities";
import { environmentThreadDetails } from "../../../../state/threads";
import { MATTER_AI_STATUS_LABELS } from "../../chat/matterAiStatus";
import { matterStateWord } from "../ui/stateWords";
import { BotWorkingLine, LiveStatus } from "./cards/AiStatusRow";
import { chatAiStatusPhase } from "./cards/chatAiStatus";
import { useLivePhrase } from "./cards/livePhrase";
import { useBotChat } from "./bot/BotChatContext";
import { useBandRoom, useTakesBand } from "./chatBandSpace";
import { CHAT_ACTIVITY } from "./chatSpacing";
import { useChatCreationDetail } from "./chatCreation";
import { useChatLiveFacts } from "./chatLiveLineStore";
import { useHoldWhileRevealing } from "./ChatMotionHeight";
import { Presence } from "./JumpToLatestButton";
import type { QueuedCount } from "./QueuedPreview";

/**
 * The working line's row over the composer, always kept. An idle chat ends in it (see
 * `useChatBandSpace`), and nothing moves the transcript as a turn ends or the reader scrolls.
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
 * approval, and what goes on after the turn. Work the capsule under it already names has no line.
 */
export function useChatLine(props: {
  readonly thread: ScopedThreadRef;
  readonly pane: string;
  readonly shell: EnvironmentThreadShell | null;
  /** Its machine is out of reach, so nobody can say what goes on there. */
  readonly away: boolean;
  readonly awaitingUser: boolean;
  /** The capsule over the composer names agents or commands at work. */
  readonly pill: boolean;
}): { readonly line: ChatLine | null; readonly clock: MatterWhisperTurnClock } {
  const { shell } = props;
  const gt = useGT();
  const m = useMessages();
  const { sendingSince } = useChatLiveFacts(
    `${props.pane}:${scopedThreadKey(props.thread.environmentId, props.thread.threadId)}`,
  );
  if (shell === null || props.away) return NO_LINE;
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
  const over = !runs && sendingSince === null;
  const ended = over && run?.startedAt ? (sentAt(run, run.startedAt) ?? run.startedAt) : null;
  return {
    line: chatLine({
      ...props,
      shell,
      runs,
      startedAt,
      sending: sendingSince !== null,
      queued: gt`Queued for this account`,
      waitingWord: matterStateWord("background", m),
    }),
    clock: { startedAt: startedAt ?? ended, over },
  };
}

const NO_LINE = { line: null, clock: { startedAt: null, over: true } } as const;

function chatLine(props: {
  readonly shell: EnvironmentThreadShell;
  readonly awaitingUser: boolean;
  readonly pill: boolean;
  readonly runs: boolean;
  readonly sending: boolean;
  readonly startedAt: string | null;
  readonly queued: string;
  readonly waitingWord: string;
}): ChatLine | null {
  const { shell, pill, runs, startedAt } = props;
  if (props.awaitingUser) return { kind: "input", text: null, startedAt };
  if (!runs && props.sending) return { kind: "work", text: null, startedAt };
  const waits =
    pill ||
    shell.remoteWorking === true ||
    backgroundWorkHoldsCompletion(shell.pendingBackgroundTasks);
  if (!runs && !waits) return null;
  if (shell.source.activityRunWaitingForAccount) {
    return { kind: "wait", text: props.queued, startedAt: null };
  }
  const waiting =
    !runs || shell.blockedOnThreadWait === true || shell.runtime?.status === "waiting";
  if (waiting && pill) return null;
  return waiting
    ? { kind: "wait", text: props.waitingWord, startedAt: null }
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

/**
 * The line as it shows, its last words held until it has left: a turn's end waits for its reply to
 * finish growing in, and what stands in the dock around the line waits with it. While the reader is
 * scrolled up it steps `aside` for the jump pill, which says what it would in the same row.
 */
export function useShownChatLine(line: ChatLine | null, aside: boolean) {
  const live = useHoldWhileRevealing(line !== null);
  const [shown, setShown] = useState(line);
  // From one turn straight into the next, the clock runs on until the new one has its start.
  const next =
    line?.kind === "work" && line.startedAt === null && shown?.kind === "work"
      ? { ...line, startedAt: shown.startedAt }
      : line;
  if (next !== null && JSON.stringify(next) !== JSON.stringify(shown)) setShown(next);
  // One that ends out of sight has nothing left to fade.
  if (aside && !live && shown !== null) setShown(null);
  return {
    shown,
    showing: live && !aside,
    settling: line === null,
    onGone: () => {
      if (!live) setShown(null);
    },
  };
}

/** The line itself. */
export function ChatLiveLine(props: {
  readonly thread: ScopedThreadRef;
  readonly pane: string;
  readonly title: string;
  readonly line: ReturnType<typeof useShownChatLine>;
  /** A waiting card says it all. */
  readonly covered: boolean;
  readonly queued: QueuedCount | null;
}) {
  const { shown, showing, settling, onGone } = props.line;
  if (shown === null) return null;
  return (
    <View
      pointerEvents={showing ? "box-none" : "none"}
      accessibilityElementsHidden={!showing}
      importantForAccessibility={showing ? "auto" : "no-hide-descendants"}
    >
      <Presence visible={showing} onGone={onGone} look="line">
        {/* Uncovered, it starts on its new words: the ones nobody saw would sweep away in view. */}
        <ChatLineContent
          key={props.covered ? "covered" : "open"}
          {...props}
          line={shown}
          settling={settling}
        />
      </Presence>
    </View>
  );
}

function ChatLineContent(
  props: Omit<Parameters<typeof ChatLiveLine>[0], "line"> & {
    readonly line: ChatLine;
    readonly settling: boolean;
  },
) {
  const { line, thread } = props;
  const m = useMessages();
  const bot = useBotChat();
  useTakesBand();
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
      steps={steps}
      awaitingUser={line.kind === "input"}
      startedAt={line.startedAt}
      settling={props.settling}
      covered={props.covered}
      queued={props.queued}
    />
  );
}

function BotLine(props: {
  readonly thread: ScopedThreadRef;
  readonly text: string;
  readonly bot: NonNullable<ReturnType<typeof useBotChat>>;
  readonly settling: boolean;
  readonly queued: QueuedCount | null;
}) {
  const phase = useAtomValue(
    environmentThreadDetails.timelineVisibleTurnItemsAtom(props.thread),
    (entries) =>
      chatAiStatusPhase(entries, {
        awaitingUser: false,
        nowMs: toServerClock(props.thread.environmentId, Date.now()),
      }),
  );
  return (
    <BotWorkingLine
      bot={props.bot}
      text={props.text}
      phase={phase}
      live={!props.settling}
      queued={props.queued}
    />
  );
}

/** The line's room, empty while nothing works. */
export function ChatBand(props: {
  readonly margin: number;
  readonly room: number;
  /** Kept clear at the row's end for the round arrow, at rest too, so the time never shifts. */
  readonly end: number;
  readonly children: React.ReactNode;
}) {
  const shows = useBandRoom(props.room);
  return (
    <Animated.View
      pointerEvents="box-none"
      style={[
        styles.band,
        {
          paddingLeft: props.margin,
          paddingRight: props.margin + props.end,
          minHeight: props.room,
        },
        shows,
      ]}
    >
      {props.children}
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  band: { justifyContent: "center", paddingBottom: CHAT_BAND.gap },
});
