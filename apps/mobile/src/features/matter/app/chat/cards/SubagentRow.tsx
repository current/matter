import { useAtomValue } from "@effect/atom-react";
import { StackActions } from "@react-navigation/native";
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
import { MatterProviderMark } from "../../../timeline/MatterProviderMark";
import { useMatterRootNavigation } from "../../navigation/matterRoutes";
import { useChatThread } from "../ChatThreadContext";
import { selectionHaptic } from "../../ui/haptics";
import { MSymbol } from "../../ui/MSymbol";
import { MText } from "../../ui/MText";
import { MatterSpace, useAccessibilityTextSize, useMatterGlyphScale } from "../../ui/tokens";
import type { MatterChatCardProps } from "./index";
import { subagentBatch, type SubagentItem } from "./subagentBatch";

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
  const root = useMatterRootNavigation();
  const scale = useMatterGlyphScale();
  const large = useAccessibilityTextSize();
  const { item } = props;
  // A string, so the row re-renders only when its own batch changes, not with every transcript edit.
  const batchKey = useAtomValue(
    environmentThreadDetails.timelineVisibleTurnItemsAtom(thread),
    (entries) => subagentBatch(entries, item.id)?.join(",") ?? null,
  );
  const tone = matterSubagentTone(item.status);
  const running = tone === "running";
  const title = formatSubagentDisplayTitle(item.title?.trim() || gt("Subagent"));
  const detail = running
    ? matterSubagentDetail(item.progress, title)
    : matterSubagentDetail(item.result ?? item.progress);
  const durationMs =
    item.startedAt && item.completedAt
      ? DateTime.toEpochMillis(item.completedAt) - DateTime.toEpochMillis(item.startedAt)
      : null;
  const trailing = running
    ? gt("Running", { $context: "a subagent still working" })
    : tone === "failed"
      ? gt("Failed")
      : tone === "stopped"
        ? gt("Stopped")
        : durationMs !== null
          ? formatDuration(Math.max(0, durationMs), m)
          : null;
  const batch = batchKey === null ? null : (batchKey.split(",") as SubagentItem["status"][]);
  const mark = 17 * Math.min(scale, 1.6);
  const opens = item.childThreadId !== null;

  return (
    <View>
      {batch ? <BatchSummary statuses={batch} /> : null}
      <Pressable
        accessibilityRole={opens ? "button" : undefined}
        accessibilityLabel={[title, detail, trailing].filter(Boolean).join(", ")}
        accessibilityHint={opens ? gt("Opens the subagent's chat") : undefined}
        disabled={!opens}
        onPress={() => {
          if (item.childThreadId === null) return;
          selectionHaptic();
          // Push, not navigate: navigating to the focused Chat route would only swap its params.
          root.dispatch(
            StackActions.push("Chat", {
              environmentId: String(thread.environmentId),
              threadId: String(item.childThreadId),
            }),
          );
        }}
        style={({ pressed }) => [styles.row, { opacity: pressed ? 0.55 : 1 }]}
      >
        <View style={{ width: mark, height: mark }}>
          {running ? (
            <ProviderIcon provider={item.driver} iconUrl={undefined} size={mark} />
          ) : (
            <MatterProviderMark
              provider={item.driver}
              iconUrl={undefined}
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
            <MText variant="subheadline" color="tertiaryLabel">
              {`  ${detail}`}
            </MText>
          ) : null}
        </MText>
        {trailing ? (
          <MText
            variant="footnote"
            tabular
            color={tone === "failed" ? "red" : "tertiaryLabel"}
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

function BatchSummary(props: { readonly statuses: ReadonlyArray<SubagentItem["status"]> }) {
  const gt = useGT();
  const counts = matterSubagentCounts(props.statuses);
  const parts = [gt("{count} subagents", { count: props.statuses.length })];
  if (counts.done !== props.statuses.length) {
    if (counts.running > 0) parts.push(gt("{count} running", { count: counts.running }));
    if (counts.done > 0) parts.push(gt("{count} done", { count: counts.done }));
    if (counts.failed > 0) parts.push(gt("{count} failed", { count: counts.failed }));
    if (counts.stopped > 0) parts.push(gt("{count} stopped", { count: counts.stopped }));
  }
  return (
    <MText variant="footnote" weight="600" color="secondaryLabel" style={styles.batch}>
      {parts.join(" · ")}
    </MText>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: "row", alignItems: "center", gap: 10, minHeight: MatterSpace.hit },
  text: { flex: 1, minWidth: 0 },
  trailing: { flexShrink: 0 },
  batch: { paddingTop: 4, paddingBottom: 2 },
});
