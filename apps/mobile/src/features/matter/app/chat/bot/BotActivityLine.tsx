import { formatDuration } from "@t3tools/shared/orchestrationTimingCopy";
import { n, part, plural, useGT, useMessages } from "gt-react-native";
import { Pressable, StyleSheet, View } from "react-native";

import { MSymbol } from "../../ui/MSymbol";
import { MText } from "../../ui/MText";
import { MatterSpace } from "../../ui/tokens";
import { PHASE_GLYPHS, WORK_GLYPH_WEIGHT } from "../cards/workGlyph";
import { useWorkLane } from "../cards/workLane";
import { useDeferredWorkGroup, WorkGroupLoadingSkeleton } from "../ChatDeferredWork";
import { useChatTranscript } from "../ChatTranscriptContext";
import type { ChatWorkGroup } from "../chatTranscriptRows";
import { DisclosureChevron, useAccessibilityLines } from "../DisclosureChevron";
import { decodeBotActivity } from "./botChatRows";
import { botActivityPhrase } from "./botChatCopy";

/**
 * One run of a bot's work on one line ("Read 3 files · Used the browser · 1m 12s"), folded until
 * the reader shows its steps, which open under it as the work log's rows.
 */
export function BotActivityLine(props: { readonly group: ChatWorkGroup }) {
  const gt = useGT();
  const m = useMessages();
  const transcript = useChatTranscript();
  const { glyph, lane, gap } = useWorkLane();
  const lines = useAccessibilityLines();
  const { group } = props;
  const counts = decodeBotActivity(group.activity ?? "");
  const elapsedMs = group.endedAtMs - group.startedAtMs - group.waitedMs;
  const phrases =
    counts.length > 0
      ? counts.map((count) => botActivityPhrase(gt, count))
      : [gt`${plural({ count: group.count }, { one: part`${n} step`, other: part`${n} steps` })}`];
  // Steps with no completion time span a millisecond; that is no duration.
  const duration = elapsedMs >= 1000 ? formatDuration(elapsedMs, m) : null;
  const summary = [...phrases, ...(duration === null ? [] : [duration])].join(" · ");
  const failed = group.failed ?? 0;
  const failedText =
    failed > 0
      ? gt`${plural({ count: failed }, { one: part`${n} step failed`, other: part`${n} steps failed` })}`
      : null;
  const first = counts[0]?.phase;
  const firstPhase = first === undefined || first === "input" ? "working" : first;
  const deferred = useDeferredWorkGroup(group, () =>
    transcript.onToggleGroup(group.key, !group.open),
  );
  const accessibilityLabel = [summary, failedText, deferred.error].filter(Boolean).join(", ");
  return (
    <View>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={accessibilityLabel}
        accessibilityState={{ expanded: group.open, busy: deferred.loading }}
        accessibilityHint={group.open ? gt`Hides the steps` : gt`Shows the steps`}
        onPress={deferred.onPress}
        hitSlop={ROW_SLOP}
        style={({ pressed }) => [styles.row, { gap, opacity: pressed ? 0.55 : 1 }]}
      >
        <View style={[styles.glyph, { width: lane }]}>
          <MSymbol
            name={failed > 0 ? "exclamationmark.circle" : PHASE_GLYPHS[firstPhase]}
            size={glyph}
            weight={WORK_GLYPH_WEIGHT}
            color={failed > 0 ? "errorInk" : "secondaryLabel"}
          />
        </View>
        <MText variant="footnote" color="secondaryLabel" numberOfLines={lines} style={styles.text}>
          {summary}
          {failedText === null ? null : (
            <MText variant="footnote" weight="600" color="errorInk">
              {` · ${failedText}`}
            </MText>
          )}
          {deferred.error === null ? null : ` · ${deferred.error}`}
        </MText>
        <DisclosureChevron open={group.open} />
      </Pressable>
      {deferred.loading ? <WorkGroupLoadingSkeleton indent={lane + gap} /> : null}
    </View>
  );
}

// The line sits close to the bubbles around it, as one turn; the slop keeps its 44pt target.
const ROW_HEIGHT = 22;
const ROW_SLOP = {
  top: (MatterSpace.hit - ROW_HEIGHT) / 2,
  bottom: (MatterSpace.hit - ROW_HEIGHT) / 2,
};

const styles = StyleSheet.create({
  row: {
    flexDirection: "row",
    alignItems: "center",
    minHeight: ROW_HEIGHT,
    alignSelf: "flex-start",
    maxWidth: "100%",
  },
  glyph: { alignItems: "center" },
  text: { flexShrink: 1 },
});
