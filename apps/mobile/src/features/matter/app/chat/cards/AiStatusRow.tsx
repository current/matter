import { useAtomValue } from "@effect/atom-react";
import { toServerClock } from "@t3tools/client-runtime/clock";
import {
  MATTER_AI_STATUS_PHASE_HOLD_MS,
  type MatterAiStatusPhase,
} from "@t3tools/client-runtime/matter/ai-status";
import { threadRuntimeIsActive } from "@t3tools/client-runtime/state/models";
import type { ScopedThreadRef } from "@t3tools/contracts";
import { formatDuration } from "@t3tools/shared/orchestrationTimingCopy";
import type { SFSymbol } from "expo-symbols";
import { useGT, useMessages } from "gt-react-native";
import { useEffect, useRef, useState } from "react";
import { StyleSheet, View } from "react-native";
import Animated, { FadeIn, ReduceMotion } from "react-native-reanimated";

import { useQuietThreadShell } from "../../../../../state/entities";
import { environmentThreadDetails } from "../../../../../state/threads";
import { useVisibleSecondClock } from "../../../../threads/use-visible-second-clock";
import { MATTER_AI_STATUS_LABELS } from "../../../chat/matterAiStatus";
import { MSymbol } from "../../ui/MSymbol";
import { MText } from "../../ui/MText";
import { MatterColors, useMatterGlyphScale } from "../../ui/tokens";
import { chatAiStatusPhase } from "./chatAiStatus";

const SWAP_IN = FadeIn.duration(200).reduceMotion(ReduceMotion.System);

const PHASE_SYMBOLS: Record<Exclude<MatterAiStatusPhase, "input">, SFSymbol> = {
  thinking: "brain",
  searching: "magnifyingglass",
  reading: "doc.text",
  browsing: "globe",
  editing: "pencil.line",
  running: "terminal",
  delegating: "person.2",
  working: "gearshape",
  writing: "text.cursor",
  compacting: "arrow.down.right.and.arrow.up.left",
  setup: "folder.badge.gearshape",
};

/** `value`, changing at most once per `holdMs`; a value that reverts within the hold never shows. */
function useHeldValue<T>(value: T, holdMs: number): T {
  const [held, setHeld] = useState(value);
  const shownAt = useRef(Number.NEGATIVE_INFINITY);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- debounces against wall-clock time; the timer ends with the change.
  useEffect(() => {
    if (Object.is(value, held)) return;
    const timer = setTimeout(
      () => {
        shownAt.current = Date.now();
        setHeld(value);
      },
      Math.max(0, shownAt.current + holdMs - Date.now()),
    );
    return () => clearTimeout(timer);
  }, [value, held, holdMs]);
  return held;
}

/**
 * The live turn's last line: what the agent is doing now and for how long, or "Needs your input"
 * while a question or approval waits. It shows only while the chat works or waits on the user.
 */
export function AiStatusRow(props: { readonly thread: ScopedThreadRef }) {
  const shell = useQuietThreadShell(props.thread);
  const awaitingUser = shell?.hasPendingApprovals === true || shell?.hasPendingUserInput === true;
  const working = threadRuntimeIsActive(shell?.runtime ?? null);
  if (shell === null || (!working && !awaitingUser)) return null;
  const startedAt = shell.latestRun?.startedAt ?? shell.latestRun?.requestedAt ?? null;
  return <LiveStatus thread={props.thread} awaitingUser={awaitingUser} startedAt={startedAt} />;
}

function LiveStatus(props: {
  readonly thread: ScopedThreadRef;
  readonly awaitingUser: boolean;
  readonly startedAt: string | null;
}) {
  const gt = useGT();
  const m = useMessages();
  const scale = useMatterGlyphScale();
  const entries = useAtomValue(environmentThreadDetails.timelineVisibleTurnItemsAtom(props.thread));
  const phase = useHeldValue(
    chatAiStatusPhase(entries, { awaitingUser: props.awaitingUser }),
    MATTER_AI_STATUS_PHASE_HOLD_MS,
  );
  const ticking = phase !== "input" && props.startedAt !== null;
  const nowMs = toServerClock(props.thread.environmentId, useVisibleSecondClock(ticking));
  const label = m(MATTER_AI_STATUS_LABELS[phase]);
  const seconds =
    props.startedAt === null
      ? null
      : Math.max(0, Math.floor((nowMs - Date.parse(props.startedAt)) / 1000));
  const elapsed =
    seconds === null || !ticking
      ? null
      : seconds > 0
        ? formatDuration(seconds * 1000, m)
        : gt("{seconds}s", { seconds: 0 });
  const glyph = 15 * scale;
  return (
    <View
      accessible
      accessibilityLabel={elapsed ? gt("{status}, {elapsed}", { status: label, elapsed }) : label}
      style={styles.row}
    >
      <Animated.View key={phase} entering={SWAP_IN} style={[styles.glyph, { width: glyph + 4 }]}>
        {phase === "input" ? (
          <View style={[styles.dot, { width: 8 * scale, height: 8 * scale }]} />
        ) : (
          <MSymbol name={PHASE_SYMBOLS[phase]} size={glyph} color="secondaryLabel" />
        )}
      </Animated.View>
      <Animated.View key={`label:${phase}`} entering={SWAP_IN} style={styles.label}>
        <MText
          variant="subheadline"
          weight="500"
          color={phase === "input" ? "label" : "secondaryLabel"}
        >
          {label}
        </MText>
      </Animated.View>
      {elapsed ? (
        <MText variant="footnote" color="tertiaryLabel" tabular>
          {elapsed}
        </MText>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: "row", alignItems: "center", gap: 8, minHeight: 36, paddingTop: 4 },
  glyph: { alignItems: "center", justifyContent: "center" },
  dot: { borderRadius: 99, backgroundColor: MatterColors.orange },
  label: { flexShrink: 1 },
});
