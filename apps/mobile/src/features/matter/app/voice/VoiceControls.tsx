import {
  effectiveVoiceWorkStatus,
  voiceRuntimeSessionInput,
  selectVisibleVoiceWorkItems,
  type VoiceRuntimeWorkItem,
} from "@t3tools/client-runtime/matter/voice-runtime";
import { useGT } from "gt-react-native";
import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import {
  AccessibilityInfo,
  Linking,
  Pressable,
  ScrollView,
  StyleSheet,
  View,
  useColorScheme,
  useWindowDimensions,
  type ScrollViewInstance,
} from "react-native";
import Animated, { useReducedMotion } from "react-native-reanimated";

import {
  deriveVoiceSessionView,
  type VoiceSessionView,
} from "../../../../../../../matter/voice-assistant/voiceSessionView";
import { useChatGround } from "../chat/chatColors";
import { selectionHaptic, tapHaptic } from "../ui/haptics";
import { usePressScale } from "../ui/motion";
import { MSymbol } from "../ui/MSymbol";
import { MText, type MTextProps } from "../ui/MText";
import { MatterColors } from "../ui/tokens";
import {
  cancelVoiceLaunch,
  cancelVoiceWork,
  endVoiceMode,
  openVoiceApprovalChat,
  resumeVoiceMode,
  stopVoiceSpeech,
  toggleVoiceMute,
  type VoiceModeSnapshot,
} from "./voiceModeStore";

/**
 * Mute: one filled circle on every surface, red while muted (as desktop and FaceTime). The reply
 * keeps playing while muted; only your microphone closes.
 */
export function VoiceMuteButton(props: { readonly muted: boolean; readonly size: number }) {
  const gt = useGT();
  const press = usePressScale({ scale: 0.95 });
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={gt`Mute`}
      accessibilityState={{ selected: props.muted }}
      accessibilityHint={
        props.muted ? gt`Turns your microphone back on` : gt`Turns your microphone off`
      }
      onPressIn={press.onPressIn}
      onPressOut={press.onPressOut}
      onPress={() => {
        selectionHaptic();
        toggleVoiceMute();
      }}
      hitSlop={8}
    >
      <Animated.View
        style={[
          styles.circle,
          {
            width: props.size,
            height: props.size,
            borderRadius: props.size / 2,
            backgroundColor: props.muted ? MatterColors.red : MatterColors.fill,
            transitionProperty: "backgroundColor",
            transitionDuration: 160,
            transitionTimingFunction: "ease-out",
          },
          press.style,
        ]}
      >
        <MSymbol
          // The slashed mic in both states, as FaceTime draws Mute: a plain mic would read as "talk".
          name="mic.slash.fill"
          size={Math.round(props.size * 0.4)}
          weight="semibold"
          color={props.muted ? "white" : "label"}
        />
      </Animated.View>
    </Pressable>
  );
}

/** End: the same circle with an ×; Voice Mode closes and the chat's composer comes back. */
export function VoiceEndButton(props: { readonly size: number }) {
  const gt = useGT();
  const press = usePressScale({ scale: 0.95 });
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={gt`End Voice Mode`}
      onPressIn={press.onPressIn}
      onPressOut={press.onPressOut}
      onPress={() => {
        tapHaptic();
        endVoiceMode();
      }}
      hitSlop={8}
    >
      <Animated.View
        style={[
          styles.circle,
          {
            width: props.size,
            height: props.size,
            borderRadius: props.size / 2,
            backgroundColor: MatterColors.fill,
          },
          press.style,
        ]}
      >
        <MSymbol
          name="xmark"
          size={Math.round(props.size * 0.36)}
          weight="semibold"
          color="label"
        />
      </Animated.View>
    </Pressable>
  );
}

/** A state's words, said every time under Reduce Motion (the orb then holds still). */
export function useVoiceStateLabel(snapshot: VoiceModeSnapshot): string {
  const gt = useGT();
  const { view, runtime } = snapshot;
  if (runtime.paused) return gt`Paused`;
  if (runtime.reconnecting) return gt`Reconnecting…`;
  if (runtime.status === "connecting" && view.state !== "error") return gt`Connecting…`;
  if (runtime.idleWarning && view.state === "listening") return gt`Ending soon due to inactivity`;
  if (runtime.audioGapMs > 0 && view.state === "listening" && !view.muted) {
    return gt`Some audio was missed while reconnecting`;
  }
  switch (view.state) {
    case "no-permission":
      return gt`Matter can't use the microphone`;
    case "error":
      return view.detail ?? gt`Voice Mode stopped`;
    case "approval":
      return gt`Needs your input`;
    case "tool":
      return view.pendingLaunch
        ? view.launchTarget
          ? gt`Starting a ${view.launchTarget} chat`
          : gt`Starting a chat`
        : (view.detail ?? gt`Working…`);
    case "thinking":
      return gt`Thinking`;
    case "speaking":
      return gt`Speaking`;
    case "interrupted":
      return gt`Listening`;
    case "user-speaking":
      return view.muted ? gt`Muted` : gt`Listening`;
    default:
      return view.muted ? gt`Muted` : gt`Listening`;
  }
}

/** The same in the small pill, where a failure's whole sentence doesn't fit; the stage has it. */
export function useVoicePillLabel(snapshot: VoiceModeSnapshot): string {
  const gt = useGT();
  const label = useVoiceStateLabel(snapshot);
  if (snapshot.view.state === "error") return gt`Stopped`;
  if (snapshot.view.state === "no-permission")
    return gt({ context: "Voice Mode status" })`Microphone blocked`;
  return label;
}

/**
 * The session as it stands apart from a task waiting on you, for a screen that lists that task: its
 * row asks, so the words and the button beside the orb don't ask again.
 */
export function withoutListedAsk(snapshot: VoiceModeSnapshot): VoiceModeSnapshot {
  if (snapshot.view.state !== "approval") return snapshot;
  const runtime = { ...snapshot.runtime, pendingApproval: null };
  return {
    ...snapshot,
    runtime,
    view: deriveVoiceSessionView(voiceRuntimeSessionInput(runtime)),
  };
}

/** Whether the label shows when motion is on: only for what the orb can't say by itself. */
export function voiceStateNeedsWords(snapshot: VoiceModeSnapshot): boolean {
  const { view, runtime } = snapshot;
  return (
    runtime.paused ||
    runtime.reconnecting ||
    runtime.idleWarning ||
    runtime.audioGapMs > 0 ||
    runtime.status === "connecting" ||
    view.muted ||
    view.state === "error" ||
    view.state === "no-permission" ||
    view.state === "approval" ||
    view.pendingLaunch
  );
}

/** Whether the state waits on you, so its capsule matters more than the words. */
export function voiceStateNeedsYou(snapshot: VoiceModeSnapshot): boolean {
  const { view, runtime } = snapshot;
  return (
    runtime.paused ||
    view.state === "no-permission" ||
    view.state === "error" ||
    view.state === "approval" ||
    view.pendingLaunch
  );
}

/** Whether a reply is playing that Stop speaking would cut. */
export function voiceSpeechStoppable({ runtime, view }: VoiceModeSnapshot): boolean {
  return !runtime.reconnecting && view.state === "speaking";
}

/** The orb holds one still frame while nothing runs: paused, or stopped on an error. */
export function voiceOrbStill(snapshot: VoiceModeSnapshot): boolean {
  const { view, runtime } = snapshot;
  return runtime.paused || view.state === "error" || view.state === "no-permission";
}

interface VoiceAsk {
  readonly label: string;
  readonly name?: string;
  readonly run: () => void;
}

/**
 * The one thing a state asks of you: Resume, Try Again, Open Settings, Open chat, Cancel, Stop
 * speaking. Stop speaking never cancels background work or ends the call.
 */
export function useVoiceAsk(snapshot: VoiceModeSnapshot): VoiceAsk | null {
  const gt = useGT();
  const { view, runtime } = snapshot;
  const approval = runtime.pendingApproval;
  if (runtime.paused) return { label: gt`Resume`, run: resumeVoiceMode };
  if (view.state === "no-permission")
    return { label: gt`Open Settings`, run: () => void Linking.openSettings() };
  if (view.state === "error") return { label: gt`Try Again`, run: resumeVoiceMode };
  if (view.state === "approval" && approval)
    return { label: gt`Open chat`, run: () => openVoiceApprovalChat(approval) };
  if (view.pendingLaunch) return { label: gt`Cancel`, run: cancelVoiceLaunch };
  return voiceSpeechStoppable(snapshot) ? { label: gt`Stop speaking`, run: stopVoiceSpeech } : null;
}

/** What a state asks of you, as a capsule. */
export function VoiceStateAction(props: { readonly snapshot: VoiceModeSnapshot }) {
  const ask = useVoiceAsk(props.snapshot);
  return ask ? <VoiceAskButton ask={ask} /> : null;
}

export function VoiceAskButton(props: {
  readonly ask: VoiceAsk;
  /** Beside the buttons in a chat's pill, whose height and words stay a bar's at any text size. */
  readonly bar?: boolean;
}) {
  const { ask } = props;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={ask.name ?? ask.label}
      onPress={() => {
        tapHaptic();
        ask.run();
      }}
      hitSlop={{ top: 8, bottom: 8, left: 6, right: 6 }}
      style={({ pressed }) => [
        styles.action,
        props.bar ? styles.barAction : null,
        { opacity: pressed ? 0.6 : 1 },
      ]}
    >
      <MText
        variant="subheadline"
        weight="600"
        color="label"
        numberOfLines={1}
        maxFontSizeMultiplier={props.bar ? VOICE_BAR_TEXT_SCALE : undefined}
      >
        {ask.label}
      </MText>
    </Pressable>
  );
}

/** How far words in a chat's Voice Mode bar and on its tasks' buttons grow, as a system bar's do. */
export const VOICE_BAR_TEXT_SCALE = 1.5;
export const VOICE_BAR_ACTION_PADDING = 14;

/** How long a task that ended well stays listed, long enough to read that it did. */
const WORK_DONE_MS = 6_000;
const endedAt = new Map<string, number>();

/** The session's tasks worth a row: the ones going, waiting or failed, and any that just ended. */
export function useShownVoiceWork(
  items: ReadonlyArray<VoiceRuntimeWorkItem>,
): ReadonlyArray<VoiceRuntimeWorkItem> {
  const [now, setNow] = useState(() => Date.now());
  const ended = items.filter((item) => item.status === "completed" || item.status === "cancelled");
  const next = Math.min(
    ...ended.flatMap((item) => {
      const until = (endedAt.get(item.taskId) ?? now) + WORK_DONE_MS;
      return until > now ? [until] : [];
    }),
  );
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- notes when each task ended, and wakes once the next one has been read
  useEffect(() => {
    for (const item of items) {
      if (item.status !== "completed" && item.status !== "cancelled") endedAt.delete(item.taskId);
      else if (!endedAt.has(item.taskId)) endedAt.set(item.taskId, Date.now());
    }
    if (next === Infinity) return;
    const timer = setTimeout(() => setNow(Date.now()), Math.max(50, next - Date.now()));
    return () => clearTimeout(timer);
  }, [items, next]);
  return items.filter(
    (item) => !ended.includes(item) || (endedAt.get(item.taskId) ?? now) + WORK_DONE_MS > now,
  );
}

const WORK_GAP = 6;
const WORK_ROW_PADDING = 8;

/** A task row's height before one has been measured: its name over its state. */
export function voiceWorkRowHeight(fontScale: number): number {
  return Math.ceil(2 * WORK_ROW_PADDING + (20 + 16) * Math.max(fontScale, 1));
}

/**
 * How tall the tray stands in the room it is offered: every row when they fit, else whole rows and
 * part of the next, so it reads as a list that scrolls. 0 when not even one fits.
 */
export function voiceWorkTrayHeight(count: number, room: number, row: number): number {
  const step = row + WORK_GAP;
  const whole = count * step - WORK_GAP;
  if (count === 0 || room < row) return 0;
  if (whole <= room) return whole;
  const rows = Math.max(1, Math.floor((room - row * 0.4) / step));
  return rows === 1 && room < step + row * 0.4 ? row : Math.round(rows * step + row * 0.4);
}

/** The tasks the tray lists, those that wait on you first, so a short tray never hides one. */
function voiceWorkRows(
  items: ReadonlyArray<VoiceRuntimeWorkItem>,
): ReadonlyArray<VoiceRuntimeWorkItem> {
  const waits = (item: VoiceRuntimeWorkItem) => item.status === "needsInput";
  const waiting = items.filter(waits);
  const rest = items.filter((item) => !waits(item));
  const shown = selectVisibleVoiceWorkItems([...rest, ...waiting], 4);
  return [...shown.filter(waits), ...shown.filter((item) => !waits(item))];
}

/**
 * The session's background tasks, each with its own Cancel, or Open chat while it waits on you.
 * `room` is all the height the screen can give it.
 */
export function VoiceWorkTray(props: {
  readonly items: ReadonlyArray<VoiceRuntimeWorkItem>;
  readonly cancellingTaskIds?: ReadonlyArray<string>;
  readonly room: number;
}) {
  const gt = useGT();
  const { fontScale } = useWindowDimensions();
  const dark = useColorScheme() === "dark";
  const [measured, setMeasured] = useState<{ scale: number; height: number } | null>(null);
  const cancellingTaskIds = props.cancellingTaskIds ?? [];
  const visible = voiceWorkRows(props.items);
  const rowHeight = measured?.scale === fontScale ? measured.height : voiceWorkRowHeight(fontScale);
  const height = voiceWorkTrayHeight(visible.length, props.room, rowHeight);
  if (height === 0) return null;
  const rows = visible.map((item, index) => {
    const status = effectiveVoiceWorkStatus(item, cancellingTaskIds);
    const canCancel = status === "queued" || status === "running";
    const needsInput =
      status === "needsInput" &&
      item.runId.trim().length > 0 &&
      typeof item.requestId === "string" &&
      item.requestId.trim().length > 0;
    const statusLabel =
      status === "queued"
        ? gt`Queued`
        : status === "running"
          ? gt`Running`
          : status === "needsInput"
            ? gt`Needs input`
            : status === "cancelling"
              ? gt`Stopping…`
              : status === "cancelled"
                ? gt`Cancelled`
                : status === "completed"
                  ? gt`Done`
                  : gt`Failed`;
    const name = item.summary.trim();
    const action = needsInput
      ? {
          label: gt`Open chat`,
          name: name ? gt`Open chat, ${{ task: name }}` : gt`Open chat`,
          run: () => {
            openVoiceApprovalChat({
              environmentId: item.environmentId,
              threadId: item.threadId,
              runId: item.runId,
              requestId: item.requestId,
            });
          },
        }
      : canCancel
        ? {
            label: gt`Cancel`,
            name: name ? gt`Cancel ${{ task: name }}` : gt`Cancel task`,
            run: () => cancelVoiceWork(item.taskId),
          }
        : null;
    return (
      <View
        key={item.taskId}
        style={styles.workRow}
        onLayout={
          index === 0
            ? (event) => {
                const { height: tall } = event.nativeEvent.layout;
                setMeasured((last) =>
                  last?.scale === fontScale && last.height === tall
                    ? last
                    : { scale: fontScale, height: tall },
                );
              }
            : undefined
        }
      >
        <View
          accessible
          accessibilityLabel={name ? `${name}, ${statusLabel}` : statusLabel}
          style={styles.workCopy}
        >
          <MText variant="subheadline" weight="600" color="label" numberOfLines={1}>
            {name || statusLabel}
          </MText>
          {name ? (
            <MText
              variant="caption1"
              color={
                status === "needsInput"
                  ? "label"
                  : status === "failed"
                    ? "errorInk"
                    : "secondaryInk"
              }
              numberOfLines={1}
            >
              {statusLabel}
            </MText>
          ) : null}
        </View>
        {action ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={action.name}
            onPress={() => {
              tapHaptic();
              action.run();
            }}
            hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
            style={({ pressed }) => [
              styles.workChip,
              dark ? styles.workChipDark : null,
              { opacity: pressed ? 0.6 : 1 },
            ]}
          >
            <MText
              variant="footnote"
              weight="600"
              color="label"
              maxFontSizeMultiplier={VOICE_BAR_TEXT_SCALE}
            >
              {action.label}
            </MText>
          </Pressable>
        ) : null}
      </View>
    );
  });
  return (
    <ScrollView
      style={[styles.workTrayScroll, { height }]}
      contentContainerStyle={styles.workTray}
      showsVerticalScrollIndicator
      nestedScrollEnabled
      bounces={false}
    >
      {rows}
    </ScrollView>
  );
}

/** VoiceOver is on, read live, so Voice Mode can say in words what the orb shows. */
let screenReader = false;
const screenReaderListeners = new Set<() => void>();
void AccessibilityInfo.isScreenReaderEnabled().then((on) => {
  screenReader = on;
  for (const listener of screenReaderListeners) listener();
});
AccessibilityInfo.addEventListener("screenReaderChanged", (on) => {
  screenReader = on;
  for (const listener of screenReaderListeners) listener();
});
function useScreenReader(): boolean {
  return useSyncExternalStore(
    (listener) => {
      screenReaderListeners.add(listener);
      return () => screenReaderListeners.delete(listener);
    },
    () => screenReader,
  );
}

/** VoiceOver hears a state that needs you (paused, an error, a launch) once, as it comes. */
export function useVoiceAnnouncements(snapshot: VoiceModeSnapshot) {
  const reader = useScreenReader();
  const label = useVoiceStateLabel(snapshot);
  const asks = voiceStateNeedsYou(snapshot);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- speaks through VoiceOver; iOS has no live regions
  useEffect(() => {
    if (reader && asks) AccessibilityInfo.announceForAccessibility(label);
  }, [reader, asks, label]);
}

/**
 * The fixed room under the orb: a state's words only when the orb can't say it (and always under
 * Reduce Motion or VoiceOver), with the button that state needs unless the screen puts it beside
 * the controls. Fixed and grown with Dynamic Type, so nothing here moves what is under it.
 */
export function VoiceStateLine(props: {
  readonly snapshot: VoiceModeSnapshot;
  readonly align?: MTextProps["align"];
  readonly room: number;
  readonly withAction?: boolean;
}) {
  const reduced = useReducedMotion();
  const reader = useScreenReader();
  const { fontScale } = useWindowDimensions();
  const label = useVoiceStateLabel(props.snapshot);
  const needed = voiceStateNeedsWords(props.snapshot);
  const shown = reduced || reader || needed;
  const { view } = props.snapshot;
  const tone = view.state === "error" || view.state === "no-permission" ? "red" : "secondaryLabel";
  // The spoken line already says it is starting a thread, so the room names only where and what.
  const launch = view.pendingLaunch
    ? [view.launchTarget, view.detail].filter(Boolean).join(" · ")
    : "";
  return (
    <View
      style={[
        styles.stateLine,
        props.room > 0
          ? { height: Math.ceil(props.room * Math.max(fontScale, 1)), paddingTop: GLOW_CLEAR }
          : null,
        props.align === "left" ? { alignItems: "flex-start" } : null,
      ]}
    >
      {shown ? (
        <>
          <MText
            variant="subheadline"
            color={tone}
            align={props.align ?? "center"}
            numberOfLines={launch ? 1 : 2}
          >
            {launch || label}
          </MText>
          {props.withAction === false ? null : <VoiceStateAction snapshot={props.snapshot} />}
        </>
      ) : null}
    </View>
  );
}

/** Room between the orb's glow and the words under it. */
const GLOW_CLEAR = 10;

/** What the words sit on: Voice Mode's own page, or a chat's grey ground. */
export type VoiceGround = "page" | "chat";

/** The ground colour as RGB, for the fade that lets words slide out under an edge. */
function useGroundRgb(ground: VoiceGround): string {
  const chat = useChatGround();
  const dark = useColorScheme() === "dark";
  if (ground === "chat") return chat.rgb;
  return dark ? "0, 0, 0" : "255, 255, 255";
}

/** The caption's text styles and their line heights at the default text size (MText's). */
const CAPTION_LINE = { title3: 25, headline: 22, callout: 21 } as const;
type CaptionVariant = keyof typeof CAPTION_LINE;

/** How tall `lines` lines of `variant` stand at the reader's text size. */
export function useLinesHeight(lines: number, variant: CaptionVariant): number {
  const { fontScale } = useWindowDimensions();
  return Math.ceil(lines * CAPTION_LINE[variant] * Math.max(fontScale, 1));
}

/**
 * The words of the moment: yours while you speak and it thinks, then the reply as it is spoken.
 * Its box is a fixed height, so the orb above never moves: the words start at its top and grow
 * down, and once they fill it they scroll so the newest stay in view, the older ones fading out
 * under the top edge. You can drag back to read them.
 */
export function VoiceCaption(props: {
  readonly view: VoiceSessionView;
  readonly lines: number;
  readonly align?: MTextProps["align"];
  readonly variant?: CaptionVariant;
  readonly ground?: VoiceGround;
}) {
  const variant = props.variant ?? "title3";
  const height = useLinesHeight(props.lines, variant);
  const { view } = props;
  const yours = view.state === "user-speaking" || view.state === "thinking";
  const text =
    view.state === "approval"
      ? (view.detail ?? "")
      : yours
        ? view.userCaption
        : view.assistantCaption;
  return (
    <FollowingScroll height={height} empty={!text} ground={props.ground ?? "page"}>
      {text ? (
        <MText
          variant={variant}
          weight={yours ? "400" : "500"}
          color={yours ? "secondaryLabel" : "label"}
          align={props.align ?? "center"}
        >
          {text}
        </MText>
      ) : null}
    </FollowingScroll>
  );
}

/**
 * The conversation so far, oldest at the top and the newest at the bottom: your words in
 * secondary ink, the replies in full ink, and what you are saying now as it is heard.
 */
export function VoiceTranscript(props: { readonly snapshot: VoiceModeSnapshot }) {
  const gt = useGT();
  const { runtime } = props.snapshot;
  const live = runtime.liveTranscript;
  return (
    <FollowingScroll fill ground="page">
      <View style={styles.turns}>
        {runtime.turns.map((turn) => (
          <View key={turn.id} style={styles.turn}>
            <MText
              variant={turn.role === "user" ? "body" : "title3"}
              weight={turn.role === "user" ? "400" : "500"}
              color={turn.role === "user" ? "secondaryLabel" : "label"}
            >
              {turn.text}
            </MText>
            {turn.cut ? (
              <MText variant="footnote" color="tertiaryLabel">
                {gt`Interrupted`}
              </MText>
            ) : null}
          </View>
        ))}
        {live ? (
          <MText variant="body" color="secondaryLabel">
            {live}
          </MText>
        ) : null}
      </View>
    </FollowingScroll>
  );
}

/**
 * A scroll view that keeps its end in view as its words grow, until you drag it; it follows
 * again once you bring it back to the end. Words above the top edge fade out under it.
 */
function FollowingScroll(props: {
  readonly height?: number;
  readonly fill?: boolean;
  readonly empty?: boolean;
  readonly ground: VoiceGround;
  readonly children: ReactNode;
}) {
  const reduced = useReducedMotion();
  const ground = useGroundRgb(props.ground);
  const ref = useRef<ScrollViewInstance>(null);
  const following = useRef(true);
  const box = useRef(0);
  const [overflows, setOverflows] = useState(false);
  const fill = props.fill === true;
  return (
    <View style={fill ? styles.fill : { height: props.height }}>
      <ScrollView
        ref={ref}
        style={styles.fill}
        contentContainerStyle={fill ? styles.toEnd : null}
        showsVerticalScrollIndicator={fill}
        scrollEnabled={overflows}
        onLayout={(event) => {
          box.current = event.nativeEvent.layout.height;
        }}
        onScrollBeginDrag={() => {
          following.current = false;
        }}
        onMomentumScrollEnd={(event) => {
          const { contentOffset, contentSize, layoutMeasurement } = event.nativeEvent;
          following.current = contentOffset.y + layoutMeasurement.height >= contentSize.height - 8;
        }}
        onScrollEndDrag={(event) => {
          const { contentOffset, contentSize, layoutMeasurement } = event.nativeEvent;
          following.current = contentOffset.y + layoutMeasurement.height >= contentSize.height - 8;
        }}
        onContentSizeChange={(_width, height) => {
          setOverflows(height > box.current + 1);
          // A new caption starts at the top again.
          if (props.empty || height <= box.current + 1) following.current = true;
          // A page's lines glide up; a chat's two-line caption would be read mid-glide, cut in half.
          if (following.current)
            ref.current?.scrollToEnd({ animated: !reduced && props.ground === "page" });
        }}
      >
        {props.children}
      </ScrollView>
      {overflows ? (
        <View
          pointerEvents="none"
          style={[
            styles.topFade,
            {
              experimental_backgroundImage: `linear-gradient(to bottom, rgb(${ground}), rgba(${ground}, 0))`,
            },
          ]}
        />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  circle: { alignItems: "center", justifyContent: "center" },
  action: {
    minHeight: 36,
    paddingHorizontal: 16,
    borderRadius: 18,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: MatterColors.fill,
  },
  barAction: { flexShrink: 0, paddingHorizontal: VOICE_BAR_ACTION_PADDING },
  workTrayScroll: { alignSelf: "stretch", flexGrow: 0 },
  workTray: { alignSelf: "stretch", gap: WORK_GAP },
  workRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 10,
    paddingHorizontal: 12,
    paddingVertical: WORK_ROW_PADDING,
    borderRadius: 12,
    backgroundColor: MatterColors.fill,
  },
  workCopy: { flex: 1 },
  workChip: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 12,
    backgroundColor: MatterColors.groupedCell,
  },
  // The cell's own grey is the row's in dark, so the button is a step lighter there.
  workChipDark: { backgroundColor: "rgba(255, 255, 255, 0.16)" },
  stateLine: { alignItems: "center", justifyContent: "flex-start", gap: 2, overflow: "hidden" },
  fill: { flex: 1, alignSelf: "stretch" },
  toEnd: { flexGrow: 1, justifyContent: "flex-end" },
  turns: { gap: 18, paddingTop: 28, paddingBottom: 8 },
  turn: { gap: 4 },
  topFade: { position: "absolute", top: 0, left: 0, right: 0, height: 28 },
});
