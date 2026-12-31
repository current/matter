import { matterAskCounts } from "@t3tools/client-runtime/matter/orchestrator-asks";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { part, plural, useGT } from "gt-react-native";
import { useState } from "react";
import { Keyboard, Pressable, StyleSheet, View } from "react-native";

import { useChatGround } from "../chat/chatColors";
import { type QueuedCount, QueuedTrace } from "../chat/QueuedPreview";
import { ComposerFold } from "../composer/ComposerFold";
import { useFloatingQuietInk } from "../composer/ComposerRow";
import type { ChatParams } from "../navigation/matterRoutes";
import { useMatterRootNavigation } from "../navigation/matterRoutes";
import { GlassControl } from "../ui/GlassMaterial";
import { MSymbol } from "../ui/MSymbol";
import { MText } from "../ui/MText";
import { MatterColors, MatterSpace, useLayoutMargin } from "../ui/tokens";
import { ORCHESTRATE_SYMBOL } from "./OrchestrateMark";
import { useMatterOrchestratorThread } from "./orchestratorStore";

const PILL_HEIGHT = 36;
const LIVE_RUNS = new Set(["preparing", "queued", "starting", "running", "waiting"]);

interface Counts {
  readonly open: number;
  readonly decisions: number;
}

/** An Orchestrate chat's open asks; null outside Orchestrate and with nothing open. */
export function useOpenAsks(
  thread: ChatParams,
  latestRun: { readonly runId: string; readonly status: string } | null,
): Counts | null {
  const ref = scopeThreadRef(thread.environmentId as EnvironmentId, thread.threadId as ThreadId);
  const state = useMatterOrchestratorThread(ref, {
    refreshKey: `${latestRun?.runId ?? ""}:${latestRun?.status ?? ""}`,
    live: latestRun !== null && LIVE_RUNS.has(latestRun.status),
  });
  const counts = state?.enabled ? matterAskCounts(state.asks) : null;
  return counts !== null && counts.open > 0 ? counts : null;
}

/**
 * An Orchestrate chat's open asks, in the lane over its composer as the call capsule sits:
 * "3 asks · 1 decision". Opens the asks sheet.
 */
export function OrchestrateAsksLane(props: {
  readonly thread: ChatParams;
  readonly asks: Counts | null;
  readonly queued: QueuedCount | null;
}) {
  const margin = useLayoutMargin();
  const current = props.asks;
  // Keeps the last counts drawn while the lane folds away.
  const [shown, setShown] = useState(current);
  if (current !== null && (shown?.open !== current.open || shown.decisions !== current.decisions)) {
    setShown(current);
  }
  const content = current ?? shown;
  return (
    <ComposerFold open={current !== null} anchor="bottom" fade={false}>
      {content === null ? null : (
        <View style={[styles.lane, { paddingHorizontal: margin }]} pointerEvents="box-none">
          <AsksPill thread={props.thread} counts={content} queued={props.queued} />
        </View>
      )}
    </ComposerFold>
  );
}

function AsksPill(props: {
  readonly thread: ChatParams;
  readonly counts: Counts;
  readonly queued: QueuedCount | null;
}) {
  const gt = useGT();
  const root = useMatterRootNavigation();
  const quietInk = useFloatingQuietInk();
  const ground = useChatGround().hex;
  const { open, decisions } = props.counts;
  const asks = gt`${plural(
    { count: open },
    {
      one: part`${{ count: open }} ask`,
      other: part`${{ count: open }} asks`,
    },
  )}`;
  const decisionText =
    decisions > 0
      ? gt`${plural(
          { count: decisions },
          {
            one: part`${{ count: decisions }} decision`,
            other: part`${{ count: decisions }} decisions`,
          },
        )}`
      : null;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={[asks, decisionText, props.queued?.spoken].filter(Boolean).join(", ")}
      accessibilityHint={gt`Lists what you asked the lead and where each ask stands`}
      onPress={() => {
        Keyboard.dismiss();
        root.navigate("OrchestrateAsks", props.thread);
      }}
      style={({ pressed }) => [styles.pillHit, { opacity: pressed ? 0.55 : 1 }]}
    >
      <GlassControl ground={ground} radius={PILL_HEIGHT / 2} style={styles.pill}>
        <MSymbol name={ORCHESTRATE_SYMBOL} size={13} weight="medium" tintColor={quietInk} />
        <MText variant="subheadline" weight="500" numberOfLines={1} maxFontSizeMultiplier={1.6}>
          {asks}
        </MText>
        {decisionText === null ? null : (
          <MText
            variant="subheadline"
            weight="600"
            numberOfLines={1}
            maxFontSizeMultiplier={1.6}
            style={[styles.shrink, { color: MatterColors.needsInk }]}
          >
            {`· ${decisionText}`}
          </MText>
        )}
        {props.queued === null ? null : <QueuedTrace queued={props.queued} />}
        <MSymbol name="chevron.up" size={10} weight="semibold" tintColor={quietInk} />
      </GlassControl>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  lane: { flexDirection: "row", paddingBottom: 8 },
  shrink: { flexShrink: 1 },
  // A 44pt target for the 36pt capsule: the lane's 8pt under it is part of the target.
  pillHit: {
    maxWidth: "100%",
    paddingBottom: MatterSpace.hit - PILL_HEIGHT,
    marginBottom: PILL_HEIGHT - MatterSpace.hit,
  },
  pill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    minHeight: PILL_HEIGHT,
    paddingHorizontal: 14,
    maxWidth: "100%",
  },
});
