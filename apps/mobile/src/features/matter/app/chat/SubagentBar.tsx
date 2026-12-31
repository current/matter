import {
  deriveProviderSubagentStatus,
  formatModelSelectionEffort,
  formatProviderSubagentStatus,
  type ProviderSubagentStatus,
} from "@t3tools/client-runtime/state/thread-execution";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { isOrchestrationV2WorkActive } from "@t3tools/contracts/orchestrationV2";
import type { ServerProvider } from "@t3tools/contracts/server";
import { formatModelSlugName, resolveSelectableModel } from "@t3tools/shared/model";
import { useGT, useMessages } from "gt-react-native";
import { useState } from "react";
import { Pressable, StyleSheet, useColorScheme, View } from "react-native";

import { ProviderIcon } from "../../../../components/ProviderIcon";
import { useQuietThreadShell, useThreadReportedModelSelection } from "../../../../state/entities";
import { useQuietThreadStructure } from "../../../../state/use-thread-detail";
import { NativeChildWorkSheet } from "../../../threads/NativeChildWorkSheet";
import { useSubagentStop } from "../../../threads/useSubagentStop";
import { useVisibleSecondClock } from "../../../threads/use-visible-second-clock";
import { useThreadTurnSubagents } from "../../ribbon/useThreadTurnSubagents";
import { useComposerRestPadding } from "../composer/ComposerCard";
import { useComposerQuietInk } from "../composer/ComposerRow";
import { composerCircleLook } from "../composer/composerLogic";
import { ComposerSurface } from "../composer/ComposerSurface";
import { useOpenChat } from "../navigation/useOpenChat";
import { MButton } from "../ui/MButton";
import { MStatusDot, type MatterStatusTone } from "../ui/MStatusDot";
import { MSymbol } from "../ui/MSymbol";
import { MText } from "../ui/MText";
import { tapHaptic } from "../ui/haptics";
import {
  MatterSpace,
  useAccessibilityTextSize,
  useLayoutMargin,
  useMatterGlyphScale,
} from "../ui/tokens";

/** The bar's height at the default text size: the dock's room before it lays out. */
export const SUBAGENT_BAR_HEIGHT = 64;

const STOP_CIRCLE = 34;
// A bar's words stop growing before they take the chat's room, as the composer's chips do.
const MAX_TEXT_SCALE = 1.7;

function statusTone(status: ProviderSubagentStatus["status"] | undefined): MatterStatusTone {
  switch (status) {
    case "pending":
    case "running":
      return "running";
    case "waiting":
      return "needs";
    case "failed":
      return "failed";
    default:
      return "offline";
  }
}

/**
 * What stands in the composer's place in a provider's own subagent, which takes no messages: who
 * runs it and on what model, how it is doing, the way to the chat that started it, and Stop where
 * the provider can stop one agent. The Mac's subagent bar, as one card in the composer's material.
 */
export function SubagentBar(props: {
  readonly thread: ScopedThreadRef;
  readonly shell: EnvironmentThreadShell;
  readonly providers: ReadonlyArray<ServerProvider> | undefined;
  /** Nothing over the bar keeps the time. */
  readonly clock: boolean;
}) {
  const gt = useGT();
  const m = useMessages();
  const { thread, shell } = props;
  const margin = useLayoutMargin();
  const paddingBottom = useComposerRestPadding();
  const large = useAccessibilityTextSize();
  const scale = useMatterGlyphScale();
  const quietInk = useComposerQuietInk();
  const openChat = useOpenChat();
  const [inspecting, setInspecting] = useState(false);

  const { modelSelection, lineage } = shell.source;
  const provider = props.providers?.find(
    (candidate) => candidate.instanceId === modelSelection.instanceId,
  );
  // Providers report dated model ids and aliases, which the catalog knows by another slug.
  const slug = provider
    ? resolveSelectableModel(provider.driver, modelSelection.model, provider.models)
    : null;
  const model =
    provider?.models.find((candidate) => candidate.slug === slug)?.name ??
    formatModelSlugName(modelSelection.model);
  const reported = useThreadReportedModelSelection(thread);
  const effort = formatModelSelectionEffort(modelSelection, provider?.models, reported);

  const projection = useQuietThreadStructure(thread)?.projection;
  const status = projection ? deriveProviderSubagentStatus(projection) : null;
  const live = status !== null && isOrchestrationV2WorkActive(status.status);

  const parentId = lineage.parentThreadId;
  const parent = parentId === null ? null : { ...thread, threadId: parentId };
  const parentTitle = useQuietThreadShell(parent)?.title;
  const stop = useSubagentStop({
    environmentId: thread.environmentId,
    subagent:
      useThreadTurnSubagents(live ? parent : null)?.subagents.find(
        (candidate) => candidate.childThreadId === thread.threadId,
      ) ?? null,
    childThreadId: thread.threadId,
    active: live,
  });

  const description = effort === null ? model : `${model}, ${effort}`;
  const announced = formatProviderSubagentStatus(
    live ? { ...status, startedAt: null } : status,
    0,
    m,
  );
  const mark = Math.round(22 * Math.min(scale, 1.6));

  return (
    <View style={{ paddingHorizontal: margin, paddingBottom }}>
      <ComposerSurface radius={24}>
        <View style={[styles.bar, large ? styles.stacked : null]}>
          <View
            accessible
            accessibilityLabel={gt`${{ modelDescription: description }} subagent, ${{ statusLabel: announced }}. It runs on its own and cannot take messages.`}
            style={[styles.lead, large ? styles.leadStacked : null]}
          >
            {provider ? (
              <ProviderIcon provider={provider.driver} iconUrl={provider.iconUrl} size={mark} />
            ) : null}
            <View style={styles.words}>
              <MText
                variant="subheadline"
                weight="600"
                numberOfLines={large ? 2 : 1}
                maxFontSizeMultiplier={MAX_TEXT_SCALE}
              >
                {model}
                {effort === null ? null : (
                  <MText variant="subheadline" style={{ color: quietInk }}>
                    {`  ${effort}`}
                  </MText>
                )}
              </MText>
              <View style={styles.status}>
                <MStatusDot tone={statusTone(status?.status)} size={7} />
                <MText
                  variant="footnote"
                  tabular
                  numberOfLines={large ? 2 : 1}
                  maxFontSizeMultiplier={MAX_TEXT_SCALE}
                  style={[styles.statusText, { color: quietInk }]}
                >
                  {live && props.clock ? <LiveStatus status={status} /> : announced}
                </MText>
              </View>
            </View>
          </View>
          <View style={styles.actions}>
            {provider?.driver === "antigravity" ? (
              <MButton
                title={gt({ context: "noun, opens the subagent's work log" })`Work`}
                variant="tinted"
                size="small"
                onPress={() => setInspecting(true)}
              />
            ) : null}
            {parent === null ? null : (
              <MButton
                title={gt`Open Parent`}
                variant="tinted"
                size="small"
                {...(parentTitle ? { accessibilityHint: parentTitle } : {})}
                onPress={() =>
                  openChat({
                    environmentId: String(parent.environmentId),
                    threadId: String(parent.threadId),
                  })
                }
              />
            )}
            {stop === null ? null : <StopCircle {...stop} />}
          </View>
        </View>
      </ComposerSurface>
      {inspecting ? (
        <NativeChildWorkSheet {...thread} onClose={() => setInspecting(false)} />
      ) : null}
    </View>
  );
}

/** Ticks alone, so the bar around it doesn't render every second. */
function LiveStatus(props: { readonly status: ProviderSubagentStatus }) {
  const m = useMessages();
  return formatProviderSubagentStatus(props.status, useVisibleSecondClock(true), m);
}

/** The composer's Stop, where the composer has it. */
function StopCircle(props: NonNullable<ReturnType<typeof useSubagentStop>>) {
  const look = composerCircleLook({
    kind: "stop",
    disabled: props.disabled === true,
    busy: false,
    dark: useColorScheme() === "dark",
  });
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={props.accessibilityLabel}
      accessibilityState={{ disabled: props.disabled === true }}
      disabled={props.disabled}
      onPress={() => {
        tapHaptic();
        props.onPress();
      }}
      style={({ pressed }) => [styles.stopHit, { opacity: pressed ? 0.6 : 1 }]}
    >
      <View style={[styles.stop, { backgroundColor: look.fill }]}>
        <MSymbol name="stop.fill" size={12} tintColor={look.ink} />
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  bar: {
    minHeight: SUBAGENT_BAR_HEIGHT,
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    paddingLeft: 16,
    paddingRight: 12,
    paddingVertical: 10,
  },
  stacked: { flexDirection: "column", alignItems: "stretch", paddingVertical: 14 },
  lead: { flex: 1, minWidth: 0, flexDirection: "row", alignItems: "center", gap: 12 },
  leadStacked: { flex: 0 },
  words: { flex: 1, minWidth: 0, gap: 1 },
  status: { flexDirection: "row", alignItems: "center", gap: 6 },
  statusText: { flexShrink: 1 },
  actions: { flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: 8 },
  stopHit: {
    width: MatterSpace.hit,
    height: MatterSpace.hit,
    marginRight: -5,
    alignItems: "center",
    justifyContent: "center",
  },
  stop: {
    width: STOP_CIRCLE,
    height: STOP_CIRCLE,
    borderRadius: STOP_CIRCLE / 2,
    alignItems: "center",
    justifyContent: "center",
  },
});
