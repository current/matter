import { useAtomValue } from "@effect/atom-react";
import { useMatterAgentMarks, useMatterWork, useOpenMatterWork } from "../../ribbon/useMatterWork";
import { resolveThreadRequest } from "@t3tools/client-runtime/state/thread-status";
import {
  matterWhisperTurnClock,
  type MatterWhisperRow,
  type MatterWhisperSegmentKind,
  type MatterWhisperSegments,
  type MatterWhisperTurnClock,
} from "@t3tools/client-runtime/matter/whisper";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import type {
  OrchestrationV2PendingBackgroundTask,
  OrchestrationV2Subagent,
} from "@t3tools/contracts/orchestrationV2";
import type { ServerProvider } from "@t3tools/contracts/server";
import type { SFSymbol } from "expo-symbols";
import { useGT, plural, part } from "gt-react-native";
import { useState, type ReactNode } from "react";
import {
  ScrollView,
  Pressable,
  StyleSheet,
  useColorScheme,
  View,
  type ColorValue,
} from "react-native";
import Animated, {
  Easing,
  FadeIn,
  FadeOut,
  LinearTransition,
  ReduceMotion,
  useReducedMotion,
  type SharedValue,
} from "react-native-reanimated";

import { ProviderIcon } from "../../../../components/ProviderIcon";
import { useSideChats } from "../../../../state/entities";
import { ThreadSideChatButtons } from "../../../threads/ThreadSideChatsRow";
import { environmentThreadDetails } from "../../../../state/threads";
import { ComposerFold } from "../composer/ComposerFold";
import { composerCircleLook } from "../composer/composerLogic";
import { useFloatingQuietInk } from "../composer/ComposerRow";
import { ComposerSurface } from "../composer/ComposerSurface";
import { tapHaptic } from "../ui/haptics";
import { matterSymbol, type MatterGlyphName } from "../ui/matterGlyphs";
import { MATTER_REDUCED_FADE_MS, MATTER_SPRING } from "../ui/motion";
import { MStateMark } from "../ui/MStateMark";
import { MSymbol } from "../ui/MSymbol";
import { MText } from "../ui/MText";
import { MatterColors, MatterSpace, useLayoutMargin } from "../ui/tokens";
import { useBotChat } from "./bot/BotChatContext";
import { NO_ENTRIES_ATOM, useTurnElapsed } from "./cards/AiStatusRow";
import { useChatCreationDetail } from "./chatCreation";
import { useChatGround } from "./chatColors";
import { DOCK_ARROW } from "./dockKeyboard";
import type { QueuedCount } from "./QueuedPreview";

// A step under the header discs' 44pt, so it reads as part of the composer, not the bar; its
// segments keep 44pt targets through their slop.
export const PILL_HEIGHT = 36;
/** What a lane with side chats keeps over its capsules, whose own targets are taller. */
export const SIDE_CHAT_PAD = 4;
const SEGMENT_SLOP = { top: (MatterSpace.hit - PILL_HEIGHT) / 2, bottom: 4 } as const;
const STOP_DISC = 26;
const PILL_EASE = Easing.out(Easing.cubic);
// A segment arriving or leaving resizes the capsule on the composer's spring.
const RESIZE = LinearTransition.springify()
  .duration(MATTER_SPRING.duration)
  .dampingRatio(MATTER_SPRING.dampingRatio)
  .reduceMotion(ReduceMotion.Never);
const RESIZE_REDUCED = LinearTransition.duration(MATTER_REDUCED_FADE_MS)
  .easing(PILL_EASE)
  .reduceMotion(ReduceMotion.Never);
const LIST_IN = FadeIn.duration(180).easing(PILL_EASE).reduceMotion(ReduceMotion.Never);
const LIST_OUT = FadeOut.duration(140).easing(PILL_EASE).reduceMotion(ReduceMotion.Never);
const LIST_REDUCED_IN = FadeIn.duration(MATTER_REDUCED_FADE_MS)
  .easing(PILL_EASE)
  .reduceMotion(ReduceMotion.Never);
const LIST_REDUCED_OUT = FadeOut.duration(MATTER_REDUCED_FADE_MS)
  .easing(PILL_EASE)
  .reduceMotion(ReduceMotion.Never);

interface PillContent {
  readonly summary: MatterWhisperSegments;
  readonly serverPorts: ReadonlyArray<number>;
  readonly canStop: boolean;
}

interface ChatWork {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly work: PillContent | null;
  /** The turn's clock while nothing above the pill keeps the time. */
  readonly clock: MatterWhisperTurnClock | null;
  /** Messages waiting for the turn, while the Queued line gives way to the keyboard. */
  readonly queued: QueuedCount | null;
  readonly onOpenQueue: (() => void) | undefined;
  /** The round arrow stands at the end of its row. */
  readonly arrow: boolean;
  /** How much of its lane is open, frame by frame. */
  readonly height: SharedValue<number>;
  readonly providers: ReadonlyArray<ServerProvider> | undefined;
  /** Upstream's background-work Stop: interrupts the thread's pending background tasks. */
  readonly stop: { readonly enabled: boolean; readonly pending: boolean; readonly run: () => void };
}

/** What runs beside the chat's own turn, by the rules in `@t3tools/client-runtime/matter/whisper`. */
export function useChatWork(props: {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly subagents: ReadonlyArray<OrchestrationV2Subagent>;
  readonly backgroundTasks: ReadonlyArray<OrchestrationV2PendingBackgroundTask>;
}): PillContent | null {
  const { summary, servers } = useMatterWork(props);
  if (summary.segments.length === 0) return null;
  return {
    summary,
    serverPorts: servers.map((server) => server.port),
    canStop: props.backgroundTasks.length > 0,
  };
}

/**
 * The glass capsule on the composer's leading edge. It folds in and out inside the dock's measured
 * height, so the transcript moves with it, and keeps its last counts drawn while it folds away. It
 * comes from behind the composer's edge: held in place, the fold would cut it across the middle.
 */
export function ChatWorkPill(props: ChatWork) {
  const { work: current } = props;
  const margin = useLayoutMargin();
  const linked = useSideChats({ environmentId: props.environmentId, threadId: props.threadId });
  const sideChats = [...new Map(linked.map((chat) => [chat.id, chat])).values()];
  const hasSideChats = sideChats.length > 0;
  // The last work stays drawn while the capsule folds away.
  const [shown, setShown] = useState(current);
  if (current !== null && (shown === null || pillKey(current) !== pillKey(shown))) {
    setShown(current);
  }
  if (hasSideChats && current === null && shown !== null) setShown(null);
  const content = current ?? shown;
  const work =
    content !== null ? (
      <PillCapsule {...props} content={content} />
    ) : props.queued === null ? null : (
      <PillGlass>
        <View style={styles.row}>
          <QueuedSegment {...props} queued={props.queued} divided={false} />
        </View>
      </PillGlass>
    );

  return (
    <ComposerFold
      open={current !== null || hasSideChats}
      anchor="top"
      fade={false}
      height={props.height}
    >
      {hasSideChats ? (
        <SideChatLane
          key={JSON.stringify([props.environmentId, props.threadId])}
          margin={margin}
          chats={sideChats}
          arrow={props.arrow}
        >
          {work}
        </SideChatLane>
      ) : work === null ? null : (
        <View style={[styles.lane, { paddingHorizontal: margin }]} pointerEvents="box-none">
          {work}
        </View>
      )}
    </ComposerFold>
  );
}

function SideChatLane(props: {
  readonly margin: number;
  readonly arrow: boolean;
  readonly children: ReactNode;
  readonly chats: ReturnType<typeof useSideChats>;
}) {
  const gt = useGT();
  const reduced = useReducedMotion();
  const quietInk = useFloatingQuietInk();
  const [expanded, setExpanded] = useState(false);
  const multiple = props.chats.length > 1;
  if (!multiple && expanded) setExpanded(false);
  const titles = new Map<string, number>();
  if (expanded) {
    for (const { title } of props.chats) titles.set(title, (titles.get(title) ?? 0) + 1);
  }
  const needs = props.chats.map(resolveThreadRequest);
  const waits = needs.some((request) => request !== null);
  const label = gt`Side chats`;
  if (!multiple && props.children === null) {
    return (
      <View
        style={{ flexDirection: "row", paddingHorizontal: props.margin, paddingBottom: 4 }}
        pointerEvents="box-none"
      >
        <ThreadSideChatButtons sideChats={props.chats} renderPill={renderSideChatPill} />
      </View>
    );
  }
  return (
    <>
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={[
          styles.pills,
          {
            paddingLeft: props.margin,
            paddingRight: props.margin + (props.arrow ? DOCK_ARROW.room : 0),
          },
        ]}
      >
        {props.children}
        {multiple ? (
          <Pressable
            accessibilityRole="button"
            accessibilityState={{ expanded }}
            accessibilityLabel={label}
            accessibilityValue={{ text: String(props.chats.length) }}
            onPress={() => {
              tapHaptic();
              setExpanded(!expanded);
            }}
            style={styles.toggle}
          >
            <PillGlass>
              <View style={styles.sideChat}>
                {waits ? <MStateMark state="needs" size={7} /> : null}
                <MText variant="subheadline" weight="500" numberOfLines={1} style={styles.title}>
                  {label}
                </MText>
                <MText variant="footnote" tabular style={{ color: quietInk }}>
                  {props.chats.length}
                </MText>
                <Glyph name={expanded ? "chevron.up" : "chevron.down"} size={11} />
              </View>
            </PillGlass>
          </Pressable>
        ) : (
          <ThreadSideChatButtons sideChats={props.chats} renderPill={renderSideChatPill} />
        )}
      </ScrollView>
      {expanded && multiple ? (
        <Animated.View
          entering={reduced ? LIST_REDUCED_IN : LIST_IN}
          exiting={reduced ? LIST_REDUCED_OUT : LIST_OUT}
        >
          <ScrollView
            keyboardShouldPersistTaps="handled"
            style={[styles.chatList, { marginHorizontal: props.margin }]}
          >
            <ThreadSideChatButtons
              sideChats={props.chats.map((chat, index) =>
                (titles.get(chat.title) ?? 0) > 1
                  ? { ...chat, title: chat.title + " · " + (index + 1) }
                  : chat,
              )}
              onClose={() => setExpanded(false)}
              renderPill={(title, indicator) => (
                <View style={styles.chatChoice}>
                  {indicator}
                  <MText variant="subheadline" numberOfLines={2} style={styles.choiceTitle}>
                    {title}
                  </MText>
                  <Glyph name="chevron.right" size={11} />
                </View>
              )}
            />
          </ScrollView>
        </Animated.View>
      ) : null}
    </>
  );
}

function PillGlass({ children }: { readonly children: ReactNode }) {
  const ground = useChatGround().hex;
  return (
    <ComposerSurface ground={ground} radius={PILL_HEIGHT / 2}>
      {children}
    </ComposerSurface>
  );
}

function renderSideChatPill(title: string, indicator: ReactNode) {
  return (
    <PillGlass>
      <View style={styles.sideChat}>
        {indicator}
        <MText
          variant="subheadline"
          weight="500"
          numberOfLines={1}
          maxFontSizeMultiplier={1.6}
          style={styles.title}
        >
          {title}
        </MText>
      </View>
    </PillGlass>
  );
}

/** What the capsule draws; equal keys draw the same capsule. */
function pillKey(content: PillContent): string {
  const { summary } = content;
  return JSON.stringify([
    summary.segments,
    summary.agents.map((row) => [row.key, row.driver, row.providerInstanceId, row.startedAtMs]),
    summary.commands.length,
    summary.runningAutomationCount,
    content.serverPorts,
    content.canStop,
  ]);
}

function PillCapsule(props: ChatWork & { readonly content: PillContent }) {
  const gt = useGT();
  const dark = useColorScheme() === "dark";
  const reduced = useReducedMotion();
  const resize = reduced ? RESIZE_REDUCED : RESIZE;
  const { summary, serverPorts, canStop } = props.content;
  const open = useOpenMatterWork(props);
  const direct = useBotChat()?.direct === true;
  // Three counts and the time would run under the arrow.
  const { queued: waiting } = props;
  const fits = !props.arrow || summary.segments.length + (waiting === null ? 0 : 1) < 3;
  const clock =
    direct || !fits ? null : props.clock && matterWhisperTurnClock(props.clock, summary.agents);
  const solo = summary.segments.length === 1;
  const stopLook = composerCircleLook({
    kind: "stop",
    disabled: props.stop.pending,
    busy: false,
    dark,
  });

  const segment = (kind: MatterWhisperSegmentKind, index: number) => {
    const divided = index > 0;
    if (kind === "agents") {
      const count = summary.agents.length;
      const queued = summary.agents.filter((row) => row.waitingForAccount).length;
      const agentLabel = gt`${plural(
        { count },
        { one: part`${{ count }} agent`, other: part`${{ count }} agents` },
      )}`;
      return (
        <Segment
          key={kind}
          divided={divided}
          accessibilityLabel={
            queued > 0
              ? `${agentLabel} · ${gt`${{ count: queued }} queued`}`
              : gt`${plural(
                  { count },
                  {
                    one: part`${{ count }} agent running`,
                    other: part`${{ count }} agents running`,
                  },
                )}`
          }
          accessibilityHint={gt`Opens this chat's agents`}
          onPress={() => open(kind)}
        >
          <AgentStack rows={summary.agents} providers={props.providers} />
          <Count>
            {/* Beside waiting messages, "2 queued" would say too little of the agents. */}
            {queued === count && waiting === null ? gt`${{ count }} queued` : agentLabel}
          </Count>
          {clock === null ? null : <Elapsed thread={props} startedAt={clock} />}
        </Segment>
      );
    }
    if (kind === "commands") {
      const count = summary.commands.length;
      return (
        <Segment
          key={kind}
          divided={divided}
          accessibilityLabel={gt`${plural(
            { count },
            {
              one: part`${{ count }} background command`,
              other: part`${{ count }} background commands`,
            },
          )}`}
          accessibilityHint={gt`Opens this chat's background work`}
          onPress={() => open(kind)}
        >
          <Thing name="terminal" />
          <Count>{solo ? gt`${{ count }} running` : String(count)}</Count>
        </Segment>
      );
    }
    if (kind === "servers") {
      const count = serverPorts.length;
      return (
        <Segment
          key={kind}
          divided={divided}
          accessibilityLabel={gt`Servers on ports ${{ ports: serverPorts.join(", ") }}`}
          accessibilityHint={gt`Opens the browser preview`}
          onPress={() => open(kind)}
        >
          <Thing name="server" />
          <Count>
            {solo
              ? gt`${plural(
                  { count },
                  { one: part`${{ count }} server`, other: part`${{ count }} servers` },
                )}`
              : String(count)}
          </Count>
        </Segment>
      );
    }
    const count = summary.runningAutomationCount;
    return (
      <Segment
        key={kind}
        divided={divided}
        accessibilityLabel={gt`${plural(
          { count },
          {
            one: part`${{ count }} automation running`,
            other: part`${{ count }} automations running`,
          },
        )}`}
        accessibilityHint={gt`Opens scheduled tasks`}
        onPress={() => open(kind)}
      >
        <Thing name="automations" />
        <Count>{String(count)}</Count>
      </Segment>
    );
  };

  return (
    <Animated.View layout={resize}>
      <PillGlass>
        <View style={styles.row}>
          {summary.segments.map(segment)}
          {waiting === null ? null : <QueuedSegment {...props} queued={waiting} divided />}
          {canStop && props.stop.enabled ? (
            <Animated.View layout={resize} style={styles.stopSlot}>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={props.stop.pending ? gt`Stopping...` : gt`Stop background work`}
                accessibilityState={{ disabled: props.stop.pending, busy: props.stop.pending }}
                disabled={props.stop.pending}
                hitSlop={{ top: 9, bottom: 9, left: 6, right: 9 }}
                onPress={() => {
                  tapHaptic();
                  props.stop.run();
                }}
                style={({ pressed }) => [
                  styles.stop,
                  { backgroundColor: stopLook.fill, opacity: pressed ? 0.7 : 1 },
                ]}
              >
                <MSymbol name="stop.fill" size={10} tintColor={stopLook.ink} />
              </Pressable>
            </Animated.View>
          ) : null}
        </View>
      </PillGlass>
    </Animated.View>
  );
}

function QueuedSegment(props: {
  readonly queued: QueuedCount;
  readonly onOpenQueue: (() => void) | undefined;
  readonly divided: boolean;
}) {
  return (
    <Segment
      divided={props.divided}
      accessibilityLabel={props.queued.spoken}
      onPress={props.onOpenQueue}
    >
      <Count>{props.queued.shown}</Count>
    </Segment>
  );
}

function Segment(props: {
  readonly divided: boolean;
  readonly accessibilityLabel: string;
  readonly accessibilityHint?: string;
  readonly onPress: (() => void) | undefined;
  readonly children: ReactNode;
}) {
  const reduced = useReducedMotion();
  return (
    <Animated.View layout={reduced ? RESIZE_REDUCED : RESIZE} style={styles.segmentSlot}>
      {props.divided ? <View style={styles.divider} /> : null}
      <Pressable
        accessibilityRole={props.onPress ? "button" : "text"}
        disabled={!props.onPress}
        accessibilityLabel={props.accessibilityLabel}
        accessibilityHint={props.accessibilityHint}
        hitSlop={SEGMENT_SLOP}
        onPress={props.onPress}
        style={({ pressed }) => [styles.segment, { opacity: pressed ? 0.55 : 1 }]}
      >
        {props.children}
      </Pressable>
    </Animated.View>
  );
}

function Glyph(props: {
  readonly name: SFSymbol;
  readonly color?: ColorValue;
  readonly size?: number;
}) {
  const quietInk = useFloatingQuietInk();
  return (
    <MSymbol
      name={props.name}
      size={props.size ?? 13}
      weight="medium"
      tintColor={props.color ?? quietInk}
    />
  );
}

/** What runs, in the symbol of the Mac's glyph for it. */
function Thing(props: { readonly name: MatterGlyphName }) {
  return <Glyph name={matterSymbol(props.name)} size={14} />;
}

function Count(props: { readonly children: ReactNode }) {
  return (
    <MText variant="subheadline" weight="500" tabular numberOfLines={1} maxFontSizeMultiplier={1.6}>
      {props.children}
    </MText>
  );
}

/** Ticks alone, so the capsule around it doesn't re-render every second. */
function Elapsed(props: { readonly thread: ScopedThreadRef; readonly startedAt: string }) {
  const { environmentId, threadId } = props.thread;
  const thread = { environmentId, threadId };
  const quietInk = useFloatingQuietInk();
  const { detailRef } = useChatCreationDetail(thread);
  const entries = useAtomValue(
    detailRef === null
      ? NO_ENTRIES_ATOM
      : environmentThreadDetails.timelineVisibleTurnItemsAtom(detailRef),
  );
  const elapsed = useTurnElapsed({
    thread,
    detailRef,
    entries,
    startedAt: props.startedAt,
    ticking: true,
  });
  return (
    <MText
      variant="footnote"
      tabular
      numberOfLines={1}
      maxFontSizeMultiplier={1.6}
      // Centred beside the 15pt count, the smaller face's baseline would sit a point high.
      style={{ color: quietInk, marginTop: 1 }}
    >
      {elapsed}
    </MText>
  );
}

/** Who is working, one mark per agent kind, overlapping like a stack of discs. */
function AgentStack(props: {
  readonly rows: ReadonlyArray<MatterWhisperRow>;
  readonly providers: ReadonlyArray<ServerProvider> | undefined;
}) {
  const shown = useMatterAgentMarks(props.rows, props.providers);
  return (
    <View style={styles.stack} accessibilityElementsHidden>
      {shown.map(({ row, provider, driver }, index) => {
        return (
          <View
            key={row.key}
            style={[styles.avatar, { zIndex: shown.length - index }, index > 0 && styles.overlap]}
          >
            {driver === null ? (
              <Thing name="subagent" />
            ) : (
              <ProviderIcon provider={driver} iconUrl={provider?.iconUrl} size={14} />
            )}
          </View>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  lane: { flexDirection: "row", paddingBottom: 8 },
  pills: { alignItems: "center", gap: 8, paddingBottom: 4 },
  toggle: { paddingVertical: SIDE_CHAT_PAD },
  chatList: {
    maxHeight: 176,
    marginBottom: 8,
    borderRadius: 18,
    backgroundColor: MatterColors.groupedCell,
  },
  chatChoice: {
    minHeight: 36,
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    paddingHorizontal: 14,
  },
  choiceTitle: { flex: 1 },
  sideChat: {
    flexDirection: "row",
    alignItems: "center",
    minHeight: PILL_HEIGHT,
    maxWidth: 210,
    gap: 6,
    paddingHorizontal: 12,
  },
  title: { flexShrink: 1 },
  row: { flexDirection: "row", alignItems: "center", minHeight: PILL_HEIGHT, paddingHorizontal: 4 },
  segmentSlot: { flexDirection: "row", alignItems: "center" },
  segment: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    minHeight: PILL_HEIGHT,
    paddingHorizontal: 10,
  },
  divider: { width: StyleSheet.hairlineWidth, height: 16, backgroundColor: MatterColors.separator },
  stopSlot: { paddingLeft: 2, paddingRight: 1 },
  stop: {
    width: STOP_DISC,
    height: STOP_DISC,
    borderRadius: STOP_DISC / 2,
    alignItems: "center",
    justifyContent: "center",
  },
  stack: { flexDirection: "row", alignItems: "center" },
  avatar: {
    width: 20,
    height: 20,
    borderRadius: 10,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: MatterColors.groupedCell,
  },
  overlap: { marginLeft: -6 },
});
