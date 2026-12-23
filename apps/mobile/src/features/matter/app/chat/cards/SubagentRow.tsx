import { useAtomValue } from "@effect/atom-react";
import {
  matterSubagentCounts,
  matterSubagentDetail,
  matterSubagentTone,
} from "@t3tools/client-runtime/matter/subagent-rows";
import { formatSubagentDisplayTitle } from "@t3tools/client-runtime/state/subagent-display";
import { formatDuration } from "@t3tools/shared/orchestrationTimingCopy";
import * as DateTime from "effect/DateTime";
import { useGT, useMessages } from "gt-react-native";
import { Pressable, StyleSheet, View } from "react-native";

import { ProviderIcon } from "../../../../../components/ProviderIcon";
import { environmentThreadDetails } from "../../../../../state/threads";
import { useSubagentProvider } from "../../../../threads/SubagentRow";
import { MatterProviderMark } from "../../../timeline/MatterProviderMark";
import { useOpenLinkedChat } from "../../navigation/useOpenChat";
import { useChatThread } from "../ChatThreadContext";
import { useChatTranscript } from "../ChatTranscriptContext";
import { selectionHaptic } from "../../ui/haptics";
import { MSymbol } from "../../ui/MSymbol";
import { MText } from "../../ui/MText";
import { MatterSpace, useAccessibilityTextSize, useMatterGlyphScale } from "../../ui/tokens";
import type { MatterChatCardProps } from "./index";
import { subagentBatch, type SubagentItem } from "./subagentBatch";
import { useWorkLane } from "./workLane";

// The transcript's frame around each card brings a row to 44pt, its slop included.
const ROW_SLOP = 6;
const ROW_HEIGHT = MatterSpace.hit - 2 * ROW_SLOP;

/**
 * One subagent on one line: its provider's mark (in colour while it runs), its task and latest
 * word, and how long it took. A run of parallel subagents gets one summary line above the first.
 */
export function SubagentRow(props: MatterChatCardProps) {
  const item = props.entry.item;
  if (item.type !== "subagent") return null;
  return <SubagentLine item={item} />;
}

function SubagentLine(props: { readonly item: SubagentItem }) {
  const gt = useGT();
  const m = useMessages();
  const thread = useChatThread();
  const openLinked = useOpenLinkedChat();
  const scale = useMatterGlyphScale();
  const large = useAccessibilityTextSize();
  const { item } = props;
  const { provider, driver } = useSubagentProvider(thread.environmentId, item);
  // A string compares by value, so the row re-renders only when its own batch summary changes.
  const batchSummary = useAtomValue(
    useChatTranscript().externalEntries ??
      environmentThreadDetails.timelineVisibleTurnItemsAtom(thread),
    (entries) => {
      const statuses = subagentBatch(entries, item.id);
      return statuses === null ? null : batchSummaryText(statuses, gt);
    },
  );
  const tone = matterSubagentTone(item.status);
  const running = tone === "running";
  const title = formatSubagentDisplayTitle(item.title?.trim() || gt`Subagent`);
  const detail = running
    ? matterSubagentDetail(item.progress, title)
    : matterSubagentDetail(item.result ?? item.progress);
  const durationMs =
    item.startedAt && item.completedAt
      ? DateTime.toEpochMillis(item.completedAt) - DateTime.toEpochMillis(item.startedAt)
      : null;
  // The coloured mark says it runs, and the pill over the composer counts and times the work.
  const trailing = running
    ? null
    : tone === "failed"
      ? gt`Failed`
      : tone === "stopped"
        ? gt`Stopped`
        : durationMs !== null
          ? formatDuration(Math.max(0, durationMs), m)
          : null;
  const { lane, gap } = useWorkLane();
  // The provider mark fills the work log's glyph column, so titles start on the steps' edge.
  const mark = lane;
  const opens = item.childThreadId !== null;

  return (
    <View>
      {batchSummary ? (
        <MText variant="footnote" weight="600" color="secondaryLabel" style={styles.batch}>
          {batchSummary}
        </MText>
      ) : null}
      <Pressable
        accessibilityRole={opens ? "button" : undefined}
        accessibilityLabel={[
          title,
          detail,
          running ? gt({ context: "a subagent still working" })`Running` : trailing,
        ]
          .filter(Boolean)
          .join(", ")}
        accessibilityHint={opens ? gt`Opens the subagent's chat` : undefined}
        disabled={!opens}
        hitSlop={{ top: ROW_SLOP, bottom: ROW_SLOP }}
        onPress={() => {
          if (item.childThreadId === null) return;
          selectionHaptic();
          openLinked({
            environmentId: String(thread.environmentId),
            threadId: String(item.childThreadId),
          });
        }}
        style={({ pressed }) => [styles.row, { gap, opacity: pressed ? 0.55 : 1 }]}
      >
        <View style={{ width: mark, height: mark }}>
          {running ? (
            <ProviderIcon provider={driver} iconUrl={provider?.iconUrl} size={mark} />
          ) : (
            <MatterProviderMark
              provider={driver}
              iconUrl={provider?.iconUrl}
              size={mark}
              fillClassName="bg-foreground-muted"
            />
          )}
        </View>
        <MText
          variant="subheadline"
          color={running ? "label" : "secondaryLabel"}
          numberOfLines={large ? 4 : 1}
          style={styles.text}
        >
          <MText variant="subheadline" weight="500" color={running ? "label" : "secondaryLabel"}>
            {title}
          </MText>
          {detail ? (
            <MText variant="subheadline" color="secondaryLabel">
              {`  ${detail}`}
            </MText>
          ) : null}
        </MText>
        {trailing ? (
          <MText
            variant="footnote"
            tabular
            color={tone === "failed" ? "red" : "secondaryLabel"}
            style={styles.trailing}
          >
            {trailing}
          </MText>
        ) : null}
        {opens ? (
          <MSymbol
            name="chevron.right"
            size={12 * Math.min(scale, 1.5)}
            weight="semibold"
            color="tertiaryLabel"
          />
        ) : null}
      </Pressable>
    </View>
  );
}

function batchSummaryText(
  statuses: ReadonlyArray<SubagentItem["status"]>,
  gt: ReturnType<typeof useGT>,
): string {
  const counts = matterSubagentCounts(statuses);
  const parts = [gt`${{ count: statuses.length }} subagents`];
  // Some still run: how many are done says the rest, as the Mac's batch row does.
  if (counts.done !== statuses.length) {
    if (counts.done > 0) parts.push(gt`${{ count: counts.done }} done`);
    if (counts.failed > 0) parts.push(gt`${{ count: counts.failed }} failed`);
    if (counts.stopped > 0) parts.push(gt`${{ count: counts.stopped }} stopped`);
  }
  return parts.join(" · ");
}

const styles = StyleSheet.create({
  row: { flexDirection: "row", alignItems: "center", minHeight: ROW_HEIGHT },
  text: { flex: 1, minWidth: 0 },
  trailing: { flexShrink: 0 },
  batch: { paddingTop: 4, paddingBottom: 2 },
});
