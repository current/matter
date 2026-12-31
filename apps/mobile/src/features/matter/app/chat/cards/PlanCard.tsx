import { parseMatterPlanOverview } from "@t3tools/client-runtime/matter/plan-parser";
import { threadRuntimeIsActive } from "@t3tools/client-runtime/state/models";
import type { EnvironmentId, PlanId } from "@t3tools/contracts/baseSchemas";
import { stripDisplayedPlanMarkdown } from "@t3tools/shared/proposedPlanText";
import { useGT } from "gt-react-native";
import { useState, type ReactNode } from "react";
import { Modal, Pressable, ScrollView, StyleSheet, View } from "react-native";
import { useReducedMotion } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { useClosesForLinks } from "../../../../../native/presentedRoutes";
import { SelectableMarkdownText } from "../../../../../native/SelectableMarkdownText";
import { useQuietThreadShell } from "../../../../../state/entities";
import { useQuietThreadStructure } from "../../../../../state/use-thread-detail";
import { keyedMatterPlanSteps } from "../../../cards/matterPlanApproval";
import { useMatterProposedPlanApprove } from "../../../cards/useMatterPlanApproval.matter";
import { useChatThread } from "../ChatThreadContext";
import { useChatTranscript } from "../ChatTranscriptContext";
import { errorHaptic, selectionHaptic, successHaptic } from "../../ui/haptics";
import { MSymbol } from "../../ui/MSymbol";
import { MText } from "../../ui/MText";
import { SheetSides } from "../../ui/SheetSides";
import {
  MatterColors,
  MatterRadius,
  MatterSpace,
  useAccessibilityTextSize,
  useMatterGlyphScale,
  useMatterTint,
} from "../../ui/tokens";
import { CapsuleButton, CardHeader, CardSurface } from "./cardSurface";
import type { MatterChatCardProps } from "./index";

const SHOWN_STEPS = 5;

type PlanItem = Extract<MatterChatCardProps["entry"]["item"], { type: "proposed_plan" }>;

/** A proposed plan: its title, gist and to-dos, the whole plan on a sheet, and Approve. */
export function PlanCard(props: MatterChatCardProps) {
  const item = props.entry.item;
  if (item.type !== "proposed_plan") return null;
  return <PlanOverview item={item} />;
}

function PlanOverview(props: { readonly item: PlanItem }) {
  const gt = useGT();
  const scale = useMatterGlyphScale();
  const thread = useChatThread();
  const shell = useQuietThreadShell(thread);
  const structure = useQuietThreadStructure(thread);
  const [sheetOpen, setSheetOpen] = useState(false);
  const [allSteps, setAllSteps] = useState(false);
  const stacked = useAccessibilityTextSize();
  const { item } = props;
  const artifact = structure?.projection.plans.find(
    (plan) => plan.kind === "proposed_plan" && plan.id === item.planId,
  );
  const status = item.streaming ? "writing" : (artifact?.status ?? "active");
  const overview = parseMatterPlanOverview(item.markdown);
  const steps = keyedMatterPlanSteps(overview.steps);
  const working = threadRuntimeIsActive(shell?.runtime ?? null);
  const awaitingUser = shell?.hasPendingApprovals === true || shell?.hasPendingUserInput === true;
  const approvable =
    useChatTranscript().canReply && status === "active" && !working && !awaitingUser;
  const caption =
    status === "writing"
      ? gt`Writing plan…`
      : status === "completed"
        ? gt({ context: "a proposed plan the user approved" })`Approved`
        : status === "superseded"
          ? gt`Replaced by a newer plan`
          : null;
  const title = overview.title ?? gt({ context: "noun, an agent's proposed plan" })`Plan`;

  return (
    <CardSurface>
      <CardHeader
        symbol={status === "completed" ? "checkmark" : "checklist"}
        tone="done"
        title={gt`Plan Overview`}
        caption={caption}
      />
      <View style={styles.gist}>
        <MText variant="cardTitle">{title}</MText>
        {overview.summary ? (
          <MText variant="rowDetail" numberOfLines={2}>
            {overview.summary}
          </MText>
        ) : null}
      </View>
      {steps.length > 0 ? (
        <View style={styles.steps} accessibilityRole="list">
          <View style={styles.stepsHeader}>
            <MText variant="groupLabel">{gt`To-dos`}</MText>
            <MText variant="rowTime">{steps.length}</MText>
          </View>
          {steps.slice(0, allSteps ? undefined : SHOWN_STEPS).map(({ key, step }) => (
            <View key={key} style={styles.step}>
              <MSymbol
                name={step.done ? "checkmark.circle.fill" : "circle"}
                size={16 * Math.min(scale, 1.6)}
                color={step.done ? "green" : "tertiaryLabel"}
              />
              <MText
                variant="subheadline"
                color={step.done ? "secondaryLabel" : "label"}
                style={[styles.stepText, step.done ? styles.stepDone : null]}
              >
                {step.text}
              </MText>
            </View>
          ))}
          {steps.length > SHOWN_STEPS ? (
            <Pressable
              accessibilityRole="button"
              accessibilityState={{ expanded: allSteps }}
              hitSlop={{ top: 8, bottom: 12, left: 12, right: 24 }}
              onPress={() => {
                selectionHaptic();
                setAllSteps((shown) => !shown);
              }}
              style={({ pressed }) => [
                styles.moreSteps,
                { paddingLeft: 16 * Math.min(scale, 1.6) + 10, opacity: pressed ? 0.55 : 1 },
              ]}
            >
              <MText variant="groupLabel">
                {allSteps
                  ? gt`Show less`
                  : gt({ context: "button that reveals more plan steps" })`${{
                      count: steps.length - SHOWN_STEPS,
                    }} more`}
              </MText>
            </Pressable>
          ) : null}
        </View>
      ) : null}
      <View style={stacked ? styles.actionsStacked : styles.actions}>
        <CapsuleButton
          style={stacked ? undefined : styles.slot}
          title={gt`View Plan`}
          variant="tinted"
          disabled={status === "writing"}
          onPress={() => {
            selectionHaptic();
            setSheetOpen(true);
          }}
        />
        {approvable ? (
          <PlanApproveButton
            environmentId={thread.environmentId}
            planId={item.planId}
            markdown={item.markdown}
          />
        ) : null}
      </View>
      <PlanSheet
        open={sheetOpen}
        title={title}
        markdown={item.markdown}
        onClose={() => setSheetOpen(false)}
        approve={
          approvable ? (
            <PlanApproveButton
              environmentId={thread.environmentId}
              planId={item.planId}
              markdown={item.markdown}
              onApproved={() => setSheetOpen(false)}
            />
          ) : null
        }
      />
    </CardSurface>
  );
}

/**
 * Leaves plan mode and starts building it. Mounted only while the plan can be approved, since
 * the approval hook reads the whole thread, which changes with every streamed word.
 */
function PlanApproveButton(props: {
  readonly environmentId: EnvironmentId;
  readonly planId: PlanId;
  readonly markdown: string;
  readonly onApproved?: () => void;
}) {
  const gt = useGT();
  const [approving, setApproving] = useState(false);
  const [failed, setFailed] = useState(false);
  const approve = useMatterProposedPlanApprove(props);
  const stacked = useAccessibilityTextSize();
  return (
    <View style={[stacked ? null : styles.slot, styles.approve]}>
      <CapsuleButton
        title={gt({ context: "approve a plan" })`Approve`}
        variant="filled"
        loading={approving}
        disabled={approve === null}
        onPress={() => {
          if (approve === null || approving) return;
          setApproving(true);
          setFailed(false);
          void approve(props.markdown)
            .then((result) => {
              if (result._tag === "Success") {
                successHaptic();
                props.onApproved?.();
              } else {
                errorHaptic();
                setFailed(true);
              }
            })
            .finally(() => setApproving(false));
        }}
      />
      {failed ? (
        <MText variant="footnote" color="red" accessibilityRole="alert">
          {gt`Couldn't start the plan. Try again.`}
        </MText>
      ) : null}
    </View>
  );
}

/** The whole plan on a page sheet: Done to close, Approve at its end, once it has been read. */
export function PlanSheet(props: {
  readonly open: boolean;
  readonly title: string;
  readonly markdown: string;
  readonly onClose: () => void;
  readonly approve: ReactNode;
}) {
  const gt = useGT();
  const tint = useMatterTint();
  const insets = useSafeAreaInsets();
  const transcript = useChatTranscript();
  const reduced = useReducedMotion();
  const stacked = useAccessibilityTextSize();
  useClosesForLinks(props.open, props.onClose);
  return (
    <Modal
      visible={props.open}
      animationType={reduced ? "fade" : "slide"}
      presentationStyle="pageSheet"
      onRequestClose={props.onClose}
    >
      <View style={[styles.sheet, { backgroundColor: MatterColors.groupedCell }]}>
        <SheetSides>
          <View style={styles.sheetBar}>
            <Pressable
              accessibilityRole="button"
              onPress={props.onClose}
              hitSlop={8}
              style={({ pressed }) => [styles.sheetDone, { opacity: pressed ? 0.6 : 1 }]}
            >
              <MText variant="body" weight="600" style={{ color: tint }}>
                {gt({ context: "closes a sheet" })`Done`}
              </MText>
            </Pressable>
          </View>
          <ScrollView
            contentInsetAdjustmentBehavior="automatic"
            contentContainerStyle={[styles.sheetBody, { paddingBottom: insets.bottom + 24 }]}
          >
            <MText variant="title2" accessibilityRole="header">
              {props.title}
            </MText>
            <SelectableMarkdownText
              markdown={stripDisplayedPlanMarkdown(props.markdown)}
              textStyle={transcript.markdownStyle}
              {...transcript.links}
            />
            {props.approve ? (
              <View style={[styles.sheetApprove, stacked ? null : styles.sheetApproveRow]}>
                {props.approve}
              </View>
            ) : null}
          </ScrollView>
        </SheetSides>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  gist: { gap: 4 },
  steps: {
    gap: 8,
    padding: 12,
    borderRadius: MatterRadius.item,
    borderCurve: "continuous",
    backgroundColor: MatterColors.fill,
  },
  stepsHeader: { flexDirection: "row", alignItems: "center", gap: 6 },
  stepDone: { textDecorationLine: "line-through" },
  moreSteps: { alignSelf: "flex-start" },
  step: { flexDirection: "row", alignItems: "flex-start", gap: 10 },
  stepText: { flex: 1 },
  actions: { flexDirection: "row", gap: 10, flexWrap: "wrap" },
  // Approve on top, as an alert stacks its buttons.
  actionsStacked: { flexDirection: "column-reverse", gap: 8 },
  /** Each action shares the row, wrapping under the other when the text is large. */
  slot: { flexGrow: 1, flexBasis: 120 },
  approve: { gap: 6 },
  sheet: { flex: 1 },
  sheetBar: {
    flexDirection: "row",
    justifyContent: "flex-end",
    paddingHorizontal: 16,
    paddingTop: 8,
  },
  sheetDone: { minHeight: MatterSpace.hit, justifyContent: "center", paddingHorizontal: 4 },
  sheetBody: { paddingHorizontal: 20, gap: 16 },
  sheetApprove: { paddingTop: 8 },
  sheetApproveRow: { flexDirection: "row" },
});
