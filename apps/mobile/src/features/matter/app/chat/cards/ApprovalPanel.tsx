import {
  approvalTextParts,
  FULL_ACCESS_OVERRIDE_QUESTION,
  fullAccessOverrideExplanation,
  PUSH_HOOKS_APPROVAL_QUESTION,
  pushHooksApprovalRows,
  type ApprovalTextPart,
  type ThreadPendingApproval,
} from "@t3tools/client-runtime/state/thread-requests";
import type { ProviderApprovalDecision, ProviderApprovalOption } from "@t3tools/contracts";
import { part, plural, useGT, useMessages } from "gt-react-native";
import { useState } from "react";
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from "react-native";

import { MOBILE_MONO_FONT_FAMILIES } from "../../../../../lib/fontFamilies";
import { MSymbol } from "../../ui/MSymbol";
import { MText } from "../../ui/MText";
import {
  MatterColors,
  MatterSpace,
  useMatterFillInk,
  useMatterGlyphScale,
  useMatterTintFill,
  useMatterTintOnFill,
} from "../../ui/tokens";
import {
  APPROVAL_TITLES,
  approvalLayout,
  approvalOptions,
  isRefusalDecision,
} from "./approvalOptions";
import { CardHeader, CardNote, CardSurface } from "./cardSurface";
import { MONO_MAX_SCALE, ScrollWell } from "./ScrollWell";
import type { OperateAccess } from "./operateAccess";

const MONO = MOBILE_MONO_FONT_FAMILIES.system;

/**
 * An agent asking to go ahead. The ask, what it would run or touch, then the answers: Deny and
 * Allow side by side, or the provider's options stacked and numbered when there are more.
 */
export function ApprovalPanel(props: {
  readonly approval: ThreadPendingApproval;
  /** The subagent asking, for an approval raised in a child thread. */
  readonly from?: string | null;
  readonly access: OperateAccess;
  /** The decision on its way to the server, if one is. */
  readonly responding: ProviderApprovalDecision | null;
  /** The decision the server took; the buttons stay down until the request goes. */
  readonly sent?: ProviderApprovalDecision | null;
  readonly error?: string | null;
  /** Visually highlights this card when navigated directly from Voice Mode. */
  readonly highlighted?: boolean;
  readonly onRespond: (decision: ProviderApprovalDecision) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const tint = useMatterTintFill();
  const [explained, setExplained] = useState(false);
  const { approval } = props;
  const options = approvalOptions(approval.options, m);
  const layout = approvalLayout(options);
  const warning = options.find((option) => option.warning)?.warning;
  const live = approval.responseCapability === "live";
  const sent = props.sent ?? null;
  const disabled =
    !live || props.access !== "granted" || props.responding !== null || sent !== null;
  const title =
    (approval.pushHooks
      ? m(PUSH_HOOKS_APPROVAL_QUESTION)
      : m(APPROVAL_TITLES[approval.requestKind])) ?? "";
  const caption = props.from ? gt`From ${{ agent: props.from }}` : (approval.appName ?? null);
  const detail = !approval.pushHooks && approval.detail ? approvalTextParts(approval.detail) : null;

  return (
    <CardSurface style={props.highlighted ? { borderWidth: 2, borderColor: tint } : undefined}>
      <CardHeader
        symbol="hand.raised.fill"
        tint={MatterColors.orange}
        title={title}
        caption={caption}
      />
      {approval.pushHooks ? (
        <View style={styles.hooks}>
          {pushHooksApprovalRows(approval.pushHooks, m).map((row, index) => (
            // oxlint-disable-next-line react/no-array-index-key -- rows never reorder and two hooks may read alike
            <View key={index} style={styles.hookRow}>
              <MText variant="footnote" color="secondaryLabel">
                {row.label}
              </MText>
              <View style={styles.well}>
                <Text
                  selectable
                  maxFontSizeMultiplier={MONO_MAX_SCALE}
                  style={[styles.code, { color: MatterColors.label }]}
                >
                  {row.name ? `${row.name}  ` : null}
                  {row.code}
                </Text>
              </View>
            </View>
          ))}
        </View>
      ) : null}
      {detail ? (
        <View style={styles.well}>
          {detail.hiddenLength > 0 ? (
            <>
              <ScrollWell maxHeight={200}>
                <ApprovalText parts={detail.parts} />
              </ScrollWell>
              <MText variant="footnote" color="secondaryLabel" style={styles.gapNote}>
                {gt`${plural(
                  { count: detail.hiddenLength },
                  {
                    one: part`… ${{ hidden: detail.hiddenLength.toLocaleString() }} character in the middle is not shown.`,
                    other: part`… ${{ hidden: detail.hiddenLength.toLocaleString() }} characters in the middle are not shown.`,
                  },
                )} The text ends with:`}
              </MText>
              <ScrollWell maxHeight={120}>
                <ApprovalText parts={detail.tail} />
              </ScrollWell>
            </>
          ) : (
            <ScrollWell maxHeight={200}>
              <ApprovalText parts={detail.parts} />
            </ScrollWell>
          )}
        </View>
      ) : null}
      {approval.reason ? (
        <MText variant="subheadline" color="secondaryLabel">
          {approval.reason}
        </MText>
      ) : null}
      {approval.fullAccessOverride ? (
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ expanded: explained }}
          hitSlop={{ top: 8, bottom: 8 }}
          onPress={() => setExplained((open) => !open)}
          style={({ pressed }) => ({ opacity: pressed ? 0.6 : 1 })}
        >
          <MText variant="footnote" weight="600" color="secondaryLabel">
            {m(FULL_ACCESS_OVERRIDE_QUESTION)}
          </MText>
          {explained ? (
            <MText variant="footnote" color="secondaryLabel" style={styles.explained}>
              {fullAccessOverrideExplanation(approval.fullAccessOverride, m)}
            </MText>
          ) : null}
        </Pressable>
      ) : null}
      {warning ? (
        <View style={styles.warning}>
          <MSymbol name="exclamationmark.triangle.fill" size={13} tintColor={MatterColors.orange} />
          <MText variant="footnote" color="label" style={styles.warningText}>
            {warning}
          </MText>
        </View>
      ) : null}
      {!live ? (
        <CardNote>
          {gt`The agent that asked has stopped. Stop or restart the chat to continue.`}
        </CardNote>
      ) : props.access === "denied" ? (
        <CardNote>{gt`This connection can't answer approvals.`}</CardNote>
      ) : props.access === "connecting" ? (
        <CardNote busy>{gt`Waiting for this chat's machine to connect.`}</CardNote>
      ) : null}
      {layout.kind === "pair" ? (
        <View style={styles.pair}>
          <ApprovalButton
            option={layout.deny}
            role="deny"
            disabled={disabled}
            responding={props.responding === layout.deny.decision}
            sent={sent === layout.deny.decision}
            onPress={() => props.onRespond(layout.deny.decision)}
          />
          <ApprovalButton
            option={layout.allow}
            role="allow"
            disabled={disabled}
            responding={props.responding === layout.allow.decision}
            sent={sent === layout.allow.decision}
            onPress={() => props.onRespond(layout.allow.decision)}
          />
        </View>
      ) : (
        <View style={styles.stack}>
          {layout.options.map((option, index) => (
            <ApprovalButton
              key={option.decision}
              option={option}
              number={index + 1}
              role={isRefusalDecision(option.decision) ? "deny" : index === 0 ? "allow" : "other"}
              disabled={disabled}
              responding={props.responding === option.decision}
              sent={sent === option.decision}
              onPress={() => props.onRespond(option.decision)}
            />
          ))}
        </View>
      )}
      {props.error ? (
        <MText
          variant="footnote"
          accessibilityRole="alert"
          accessibilityLiveRegion="polite"
          style={{ color: MatterColors.red }}
        >
          {props.error}
        </MText>
      ) : null}
    </CardSurface>
  );
}

/** One answer as an iOS 26 alert button: a capsule, the default one filled with the tint. */
function ApprovalButton(props: {
  readonly option: ProviderApprovalOption;
  readonly role: "allow" | "deny" | "other";
  readonly number?: number;
  readonly disabled: boolean;
  readonly responding: boolean;
  readonly sent: boolean;
  readonly onPress: () => void;
}) {
  const gt = useGT();
  const scale = useMatterGlyphScale();
  const fill = useMatterTintFill();
  const fillInk = useMatterFillInk();
  const tintOnFill = useMatterTintOnFill();
  const filled = props.role === "allow";
  const ink = filled ? fillInk : props.role === "deny" ? MatterColors.red : tintOnFill;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={
        props.sent
          ? gt({
              context: "an approval answer that reached the agent",
            })`${{ answer: props.option.label }}, sent`
          : props.option.label
      }
      accessibilityState={{ disabled: props.disabled, busy: props.responding }}
      disabled={props.disabled}
      onPress={props.onPress}
      style={({ pressed }) => [
        styles.button,
        props.number === undefined ? styles.buttonFlex : null,
        { backgroundColor: filled ? fill : MatterColors.fill },
        { opacity: props.disabled && !props.responding && !props.sent ? 0.45 : pressed ? 0.7 : 1 },
      ]}
    >
      {props.number !== undefined ? (
        <MText variant="subheadline" tabular style={[styles.number, { color: ink, opacity: 0.6 }]}>
          {props.number}
        </MText>
      ) : null}
      {props.responding ? (
        <ActivityIndicator color={ink} />
      ) : props.sent ? (
        <View style={styles.sent}>
          <MSymbol
            name="checkmark"
            size={15 * Math.min(scale, 1.6)}
            weight="semibold"
            tintColor={ink}
          />
          <MText variant="body" weight="600" style={{ color: ink }}>
            {gt({ context: "an answer that reached the agent" })`Sent`}
          </MText>
        </View>
      ) : (
        <MText
          variant="body"
          weight="600"
          align={props.number === undefined ? "center" : "left"}
          style={[styles.buttonLabel, { color: ink }]}
        >
          {props.option.label}
        </MText>
      )}
    </Pressable>
  );
}

function ApprovalText(props: { readonly parts: ReadonlyArray<ApprovalTextPart> }) {
  return (
    <Text
      selectable
      maxFontSizeMultiplier={MONO_MAX_SCALE}
      style={[styles.code, { color: MatterColors.label }]}
    >
      {props.parts.map((part, index) =>
        part.named ? (
          // oxlint-disable-next-line react/no-array-index-key -- parts never reorder and two may read alike
          <Text key={index} style={{ color: MatterColors.orange }}>
            {part.text}
          </Text>
        ) : (
          part.text
        ),
      )}
    </Text>
  );
}

const styles = StyleSheet.create({
  hooks: { gap: 10 },
  hookRow: { gap: 4 },
  well: {
    backgroundColor: MatterColors.fill,
    borderRadius: 12,
    borderCurve: "continuous",
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  warning: { flexDirection: "row", alignItems: "flex-start", gap: 6 },
  warningText: { flex: 1, minWidth: 0 },
  code: { fontFamily: MONO, fontSize: 14, lineHeight: 20 },
  gapNote: { paddingVertical: 6 },
  explained: { paddingTop: 4 },
  pair: { flexDirection: "row", gap: 10, flexWrap: "wrap" },
  stack: { gap: 8 },
  button: {
    minHeight: MatterSpace.hit + 4,
    borderRadius: 999,
    paddingHorizontal: 18,
    paddingVertical: 12,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 12,
  },
  buttonFlex: { flexGrow: 1, flexBasis: 120 },
  number: { minWidth: 16, textAlign: "center" },
  sent: { flexDirection: "row", alignItems: "center", gap: 6 },
  buttonLabel: { flexShrink: 1, flexGrow: 1 },
});
