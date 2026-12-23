import {
  effectiveVoiceWorkStatus,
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

import type { VoiceSessionView } from "../../../../../../../matter/voice-assistant/voiceSessionView";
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
          ? gt`Starting a ${view.launchTarget} thread`
          : gt`Starting a thread`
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

/** Whether the label shows when motion is on: only for what the orb can't say by itself. */
function labelNeeded(snapshot: VoiceModeSnapshot): boolean {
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

/**
 * The one thing a state asks of you (Resume, Try Again, Open Settings, Open chat, Cancel, Stop
 * speaking), as a capsule. Stop speaking never cancels background work or ends the call.
 */
export function VoiceStateAction(props: {
  readonly snapshot: VoiceModeSnapshot;
  /** Words alone, for a row as tall as its text. */
  readonly plain?: boolean;
}) {
  const gt = useGT();
  const { view, runtime } = props.snapshot;
  const approval = runtime.pendingApproval;
  const action = runtime.paused
    ? { label: gt`Resume`, run: resumeVoiceMode }
    : view.state === "no-permission"
      ? { label: gt`Open Settings`, run: () => void Linking.openSettings() }
      : view.state === "error"
        ? { label: gt`Try Again`, run: resumeVoiceMode }
        : view.state === "approval" && approval
          ? { label: gt`Open chat`, run: () => openVoiceApprovalChat(approval) }
          : view.pendingLaunch
            ? { label: gt`Cancel`, run: cancelVoiceLaunch }
            : voiceSpeechStoppable(props.snapshot)
              ? { label: gt`Stop speaking`, run: stopVoiceSpeech }
              : null;
  if (!action) return null;
  return (
    <Pressable
      accessibilityRole="button"
      onPress={() => {
        tapHaptic();
        action.run();
      }}
      hitSlop={props.plain ? 12 : { top: 8, bottom: 8, left: 6, right: 6 }}
      style={({ pressed }) => [props.plain ? null : styles.action, { opacity: pressed ? 0.6 : 1 }]}
    >
      <MText variant="subheadline" weight="600" color="label" numberOfLines={1}>
        {action.label}
      </MText>
    </Pressable>
  );
}

/**
 * Compact tray of active/recent background jobs with independent per-job cancellation (`taskId`)
 * and chat-open for approval/question cards. Exposes all up to 4 concurrent jobs cleanly and
 * scrolls within `maxHeight` when bounded so it never overlaps the orb or controls.
 */
export function VoiceWorkTray(props: {
  readonly items: ReadonlyArray<VoiceRuntimeWorkItem>;
  readonly cancellingTaskIds?: ReadonlyArray<string>;
  readonly maxHeight?: number;
}) {
  const gt = useGT();
  if (props.items.length === 0) return null;
  const cancellingTaskIds = props.cancellingTaskIds ?? [];
  const visible = selectVisibleVoiceWorkItems(props.items, 4);
  const rows = visible.map((item) => {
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
    return (
      <View key={item.taskId} style={styles.workRow}>
        <View style={styles.workCopy}>
          <MText variant="footnote" weight="600" color="label" numberOfLines={1}>
            {statusLabel}
          </MText>
          {item.summary ? (
            <MText variant="footnote" color="secondaryLabel" numberOfLines={1}>
              {item.summary}
            </MText>
          ) : null}
        </View>
        {needsInput ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={gt`Open chat`}
            onPress={() => {
              tapHaptic();
              openVoiceApprovalChat({
                environmentId: item.environmentId,
                threadId: item.threadId,
                runId: item.runId,
                requestId: item.requestId,
              });
            }}
            style={({ pressed }) => [styles.workChip, { opacity: pressed ? 0.6 : 1 }]}
          >
            <MText variant="footnote" weight="600" color="label">
              {gt`Open chat`}
            </MText>
          </Pressable>
        ) : canCancel ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={gt`Cancel task`}
            onPress={() => {
              tapHaptic();
              cancelVoiceWork(item.taskId);
            }}
            style={({ pressed }) => [styles.workChip, { opacity: pressed ? 0.6 : 1 }]}
          >
            <MText variant="footnote" weight="600" color="label">
              {gt`Cancel`}
            </MText>
          </Pressable>
        ) : null}
      </View>
    );
  });
  if (props.maxHeight !== undefined) {
    return (
      <ScrollView
        style={[styles.workTrayScroll, { maxHeight: props.maxHeight }]}
        contentContainerStyle={styles.workTray}
        showsVerticalScrollIndicator
        nestedScrollEnabled
        bounces={false}
      >
        {rows}
      </ScrollView>
    );
  }
  return <View style={styles.workTray}>{rows}</View>;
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
  const needed = labelNeeded(props.snapshot);
  const shown = reduced || reader || needed;
  const { view } = props.snapshot;
  const tone = view.state === "error" || view.state === "no-permission" ? "red" : "secondaryLabel";
  const asks = voiceStateNeedsYou(props.snapshot);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- VoiceOver hears a state that needs you (paused, an error, a launch) once, as it comes; iOS has no live regions
  useEffect(() => {
    if (reader && asks) AccessibilityInfo.announceForAccessibility(label);
  }, [reader, asks, label]);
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
          if (following.current) ref.current?.scrollToEnd({ animated: !reduced });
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
  workTrayScroll: {
    alignSelf: "stretch",
  },
  workTray: {
    alignSelf: "stretch",
    gap: 5,
    paddingTop: 4,
  },
  workRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 10,
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 12,
    backgroundColor: MatterColors.fill,
  },
  workCopy: {
    flex: 1,
    gap: 2,
  },
  workChip: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 12,
    backgroundColor: MatterColors.groupedCell,
  },
  stateLine: { alignItems: "center", justifyContent: "flex-start", gap: 2, overflow: "hidden" },
  fill: { flex: 1, alignSelf: "stretch" },
  toEnd: { flexGrow: 1, justifyContent: "flex-end" },
  turns: { gap: 18, paddingTop: 28, paddingBottom: 8 },
  turn: { gap: 4 },
  topFade: { position: "absolute", top: 0, left: 0, right: 0, height: 28 },
});
