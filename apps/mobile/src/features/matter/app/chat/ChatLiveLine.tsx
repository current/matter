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
import { Presence } from "./JumpToLatestButton";

/**
 * The working line's row over the composer, always kept, so nothing moves the transcript as a turn
 * starts, ends or the reader scrolls.
 */
export const CHAT_BAND = {
  height: CHAT_ACTIVITY.height,
  gap: 8,
  room: CHAT_ACTIVITY.height + 8,
} as const;

/** How softly the line's own ground ends over and under it. */
const LINE_FADE = 8;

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
  readonly awaitingUser: boolean;
  /** The capsule over the composer names agents or commands at work. */
  readonly pill: boolean;
}): ChatLine | null {
  const { shell, pill } = props;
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
    pill ||
    shell.remoteWorking === true ||
    backgroundWorkHoldsCompletion(shell.pendingBackgroundTasks);
  if (!runs && !waits) return null;
  if (shell.source.activityRunWaitingForAccount) {
    return { kind: "wait", text: gt`Queued for this account`, startedAt: null };
  }
  const waiting =
    !runs || shell.blockedOnThreadWait === true || shell.runtime?.status === "waiting";
  if (waiting && pill) return null;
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

/**
 * The line as it shows, its last words held until it has left: a turn's end waits for its reply to
 * finish growing in, and what stands in the dock around the line waits with it.
 */
export function useShownChatLine(line: ChatLine | null) {
  const live = useHoldWhileRevealing(line !== null);
  const [shown, setShown] = useState(line);
  // From one turn straight into the next, the clock runs on until the new one has its start.
  const next =
    line?.kind === "work" && line.startedAt === null && shown?.kind === "work"
      ? { ...line, startedAt: shown.startedAt }
      : line;
  if (next !== null && JSON.stringify(next) !== JSON.stringify(shown)) setShown(next);
  return { shown, live, settling: line === null, onGone: () => setShown(null) };
}

/** The line itself. */
export function ChatLiveLine(props: {
  readonly thread: ScopedThreadRef;
  readonly pane: string;
  readonly title: string;
  readonly line: ReturnType<typeof useShownChatLine>;
  /** Reading above the end, a tap goes to it in place of unfolding steps nobody sees. */
  readonly onJump: (() => void) | null;
  /** A waiting card that needs the page says it all. */
  readonly covered: boolean;
}) {
  const { shown, live, settling, onGone } = props.line;
  if (shown === null) return null;
  return (
    <Presence visible={live} onGone={onGone} look="line">
      {props.covered ? null : <LineGround />}
      <ChatLineContent {...props} line={shown} settling={settling} />
    </Presence>
  );
}

/** The line has no glass, so where the chat runs on behind it, it brings a little ground of its own. */
function LineGround() {
  const { rgb } = useChatGround();
  return (
    <View
      pointerEvents="none"
      style={[
        styles.ground,
        {
          experimental_backgroundImage: `linear-gradient(to bottom, rgba(${rgb}, 0), rgb(${rgb}) ${LINE_FADE}px, rgb(${rgb}) ${CHAT_BAND.height + LINE_FADE}px, rgba(${rgb}, 0))`,
        },
      ]}
    />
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

/** The line's room, empty while nothing works. */
export function ChatBand(props: {
  readonly margin: number;
  readonly room: number;
  readonly children: React.ReactNode;
}) {
  return (
    <View
      pointerEvents="box-none"
      style={[styles.band, { paddingHorizontal: props.margin, minHeight: props.room }]}
    >
      {props.children}
    </View>
  );
}

const styles = StyleSheet.create({
  ground: { position: "absolute", top: -LINE_FADE, bottom: -LINE_FADE, left: -100, right: -100 },
  band: { justifyContent: "center", paddingBottom: CHAT_BAND.gap },
});
