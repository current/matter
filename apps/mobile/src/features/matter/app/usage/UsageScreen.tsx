import { useAtomValue } from "@effect/atom-react";
import { MaskedView } from "@expo/ui/community/masked-view";
import { Host, Picker, Text as SwiftText } from "@expo/ui/swift-ui";
import { pickerStyle, tag } from "@expo/ui/swift-ui/modifiers";
import { useIsFocused } from "@react-navigation/native";
import { paceOf, usageLimitDisplayPercent } from "@t3tools/shared/usageLimits";
import { useGT, useMessages } from "gt-react-native";
import { useState, type ReactNode } from "react";
import { StyleSheet, View } from "react-native";

import { ProviderIcon } from "../../../../components/ProviderIcon";
import { RefreshControl } from "../../../../components/ui/RefreshControl";
import { useNowMinuteMs } from "../../../../lib/clock";
import { usageLimitsShowUsedAtom } from "../../../../state/preferences";
import { environmentPresentations } from "../../../../state/presentation";
import { useAtomValueWhileVisible } from "../../../home/home-route-visibility";
import { selectionHaptic } from "../ui/haptics";
import { MSkeletonSection } from "../ui/MSkeleton";
import { MEmptyState } from "../ui/MEmptyState";
import { MSection } from "../ui/MList";
import { MGroupedScreen } from "../ui/MScreen";
import { MSymbol } from "../ui/MSymbol";
import { MText } from "../ui/MText";
import {
  MatterColors,
  MatterSpace,
  readableColumn,
  useAccessibilityTextSize,
  useMatterGlyphScale,
  useMatterTint,
  usePageMargins,
} from "../ui/tokens";
import { MachinesAway } from "../tasks/MachinesAway";
import { MachineNotes, type MachineNote } from "../tasks/MachineNotes";
import { UsageGauge } from "./UsageGauge";
import {
  buildUsageSections,
  type UsageAccountModel,
  type UsageNotice,
  type UsageSectionModel,
  type UsageWindowModel,
} from "./usageModel";
import { useUsageRefresh } from "./useUsageRefresh";
import { useUsageResetLabel } from "./useUsageResetLabel";
import { useSpendPage, type SpendMetric, type UsagePage } from "./useSpendPage";

const ROW_PADDING = 16;
/** At or under this much left a window reads as nearly spent, in red and in words. */
const CRITICAL_PERCENT = 5;
const LOW_PERCENT = 25;

type UsageView = SpendMetric | "limits";

/** The view last looked at, kept while the app runs, as Health keeps a chart's range. */
let lastView: UsageView = "limits";

/**
 * Usage as the Mac orders it, on the page Settings gives Battery and Screen Time: what it cost,
 * what it processed, or what is left of every plan's limits.
 */
export function UsageScreen() {
  const gt = useGT();
  const margins = usePageMargins();
  const tint = useMatterTint();
  const focused = useIsFocused();
  const [view, setView] = useState<UsageView>(lastView);
  const limits = useLimitsPage(focused, view === "limits");
  const spend = useSpendPage(view === "limits" ? null : view, focused);
  const page = view === "limits" ? limits : spend;
  const choices: ReadonlyArray<{ readonly value: UsageView; readonly label: string }> = [
    { value: "cost", label: gt({ context: "usage view tab" })`Cost` },
    { value: "tokens", label: gt({ context: "usage view tab" })`Tokens` },
    { value: "limits", label: gt({ context: "usage view tab, subscription limits" })`Limits` },
  ];
  return (
    <MGroupedScreen
      refreshControl={
        page.refresh ? (
          <RefreshControl refreshing={page.refreshing} onRefresh={page.refresh} />
        ) : undefined
      }
    >
      {page.refresh ? (
        <View style={[readableColumn(margins), styles.views]}>
          <Host matchContents={{ vertical: true }} seedColor={tint} style={styles.stretch}>
            <Picker
              label={gt`Show`}
              selection={view}
              onSelectionChange={(value: UsageView | null) => {
                if (value === null) return;
                selectionHaptic();
                lastView = value;
                setView(value);
              }}
              modifiers={[pickerStyle("segmented")]}
            >
              {choices.map((choice) => (
                <SwiftText key={choice.value} modifiers={[tag(choice.value)]}>
                  {choice.label}
                </SwiftText>
              ))}
            </Picker>
          </Host>
        </View>
      ) : null}
      {page.body}
    </MGroupedScreen>
  );
}

/** Every provider's limits across the connected machines, per account, with resets. */
function useLimitsPage(focused: boolean, showing: boolean): UsagePage {
  const gt = useGT();
  const m = useMessages();
  const now = useNowMinuteMs(focused);
  const presentations = useAtomValueWhileVisible(
    environmentPresentations.presentationsWithProvidersAtom,
    focused,
  );
  const machines = [...presentations];
  const connected = machines.filter(
    ([, presentation]) => presentation.connection.phase === "connected",
  );
  const usage = useUsageRefresh(
    machines.map(([environmentId]) => environmentId),
    connected.map(([environmentId]) => environmentId),
    focused && showing,
  );
  const page = (body: ReactNode): UsagePage => ({
    refreshing: usage.refreshing,
    refresh: machines.length === 0 ? null : () => void usage.refresh(),
    body,
  });
  const { sections, notices } = buildUsageSections(presentations, now, m);
  const empty = sections.length === 0 && notices.length === 0;

  if (empty && connected.length === 0)
    return page(
      <MachinesAway
        none={gt`Connect a machine to see its providers’ usage limits.`}
        offline={gt`It may be asleep. Its usage limits come back when it is on.`}
      />,
    );
  if (empty && connected.some(([, presentation]) => presentation.serverConfig === null))
    return page(<MSkeletonSection leading={0} rows={4} />);

  const notes: MachineNote[] = machines.flatMap(([environmentId, presentation]) => {
    const machine = presentation.entry.target.label;
    if (presentation.connection.phase !== "connected")
      return [
        {
          key: `offline:${environmentId}`,
          text: gt`${{ machine }} isn’t connected. These are the last limits it reported.`,
        },
      ];
    if (usage.failedIds.has(environmentId))
      return [
        {
          key: `failed:${environmentId}`,
          text: gt`${{ machine }} couldn’t refresh its limits. These are the last ones it reported.`,
        },
      ];
    return [];
  });
  return page(
    <>
      <MachineNotes notes={notes} />
      {empty ? (
        <MEmptyState
          symbol="gauge.with.dots.needle.0percent"
          title={gt`No Limits Reported`}
          description={gt`None of the providers on your connected machines report subscription limits.`}
        />
      ) : null}
      {sections.map((section) => (
        <UsageSection key={section.key} section={section} now={now} />
      ))}
      {notices.length > 0 ? (
        <MSection header={gt`Usage Sources`}>
          {notices.map((notice) => (
            <UsageNoticeRow key={notice.key} notice={notice} />
          ))}
        </MSection>
      ) : null}
    </>,
  );
}

function UsageSection(props: { readonly section: UsageSectionModel; readonly now: number }) {
  const { section, now } = props;
  return (
    <View>
      <UsageSectionHeader title={section.title} driver={section.driver} />
      <MSection>
        {section.accounts.flatMap((account) => [
          ...(account.name === null
            ? []
            : [<UsageAccountRow key={`account:${account.key}`} account={account} />]),
          ...account.windows.map((window) => (
            <UsageWindowRow key={`${account.key}:${window.key}`} window={window} now={now} />
          )),
        ])}
        {section.notices.map((notice) => (
          <UsageNoticeRow key={`notice:${notice.key}`} notice={notice} />
        ))}
      </MSection>
    </View>
  );
}

/** MSection's header, with the provider's mark in the header's ink before the name. */
function UsageSectionHeader(props: { readonly title: string; readonly driver: string | null }) {
  const margins = usePageMargins();
  const scale = useMatterGlyphScale();
  const size = 15 * scale;
  return (
    <View style={[styles.header, readableColumn(margins, ROW_PADDING)]}>
      {props.driver ? (
        <View
          accessibilityElementsHidden
          importantForAccessibility="no-hide-descendants"
          // Centred on the first of the title's 20 pt lines, so a name that wraps hangs from it.
          style={{ marginTop: 2.5 * scale }}
        >
          <MaskedView
            style={{ width: size, height: size }}
            maskElement={<ProviderIcon provider={props.driver} size={size} />}
          >
            <View style={styles.markFill} />
          </MaskedView>
        </View>
      ) : null}
      <MText variant="sectionHeader" accessibilityRole="header" style={styles.flex}>
        {props.title}
      </MText>
    </View>
  );
}

function UsageAccountRow(props: { readonly account: UsageAccountModel }) {
  return (
    <View accessible accessibilityRole="header" style={styles.row}>
      <MText variant="headline">{props.account.name}</MText>
      {props.account.detail ? (
        <MText variant="footnote" color="secondaryLabel">
          {props.account.detail}
        </MText>
      ) : null}
    </View>
  );
}

function UsageWindowRow(props: { readonly window: UsageWindowModel; readonly now: number }) {
  const gt = useGT();
  const tint = useMatterTint();
  const stack = useAccessibilityTextSize();
  const resetLabel = useUsageResetLabel();
  const showUsed = useAtomValue(usageLimitsShowUsedAtom) === true;
  const { window, remaining, label } = props.window;
  const displayed = usageLimitDisplayPercent(remaining, showUsed);
  const critical = remaining <= CRITICAL_PERCENT;
  const value = showUsed ? gt`${{ used: displayed }}% used` : gt`${{ percent: displayed }}% left`;
  const warning = critical
    ? remaining === 0
      ? gt`Limit reached`
      : gt({ context: "a usage limit with 5% or less left" })`Almost used up`
    : null;
  const reset = resetLabel(window, props.now);
  const ahead =
    paceOf(window, props.now) === "ahead"
      ? gt({ context: "usage is being spent faster than time passes" })`Ahead of pace`
      : null;
  const color = critical ? MatterColors.red : remaining <= LOW_PERCENT ? MatterColors.orange : tint;
  return (
    <View
      accessible
      accessibilityRole="progressbar"
      accessibilityLabel={[label, warning, reset, ahead].filter(Boolean).join(", ")}
      accessibilityValue={{ min: 0, max: 100, now: displayed, text: value }}
      style={[styles.row, styles.windowRow]}
    >
      <View style={stack ? null : styles.line}>
        <MText style={stack ? null : styles.label}>{label}</MText>
        <View style={stack ? null : styles.reading}>
          {reset ? (
            <MText variant="footnote" color="secondaryLabel" tabular>
              {reset}
            </MText>
          ) : null}
          <MText variant="subheadline" color={critical ? "errorInk" : "label"} weight="600" tabular>
            {value}
          </MText>
        </View>
      </View>
      <UsageGauge value={displayed / 100} color={color} />
      {warning || ahead ? (
        <MText variant="footnote" color={warning ? "errorInk" : "secondaryLabel"}>
          {[warning, ahead].filter(Boolean).join("\u00a0· ")}
        </MText>
      ) : null}
    </View>
  );
}

function UsageNoticeRow(props: { readonly notice: UsageNotice }) {
  const scale = useMatterGlyphScale();
  const warning = props.notice.tone === "warning";
  return (
    <View accessible style={[styles.row, styles.noticeRow]}>
      <MSymbol
        name={warning ? "exclamationmark.triangle.fill" : "info.circle"}
        size={15 * scale}
        type="hierarchical"
        color={warning ? "orange" : "secondaryLabel"}
      />
      <MText variant="footnote" color="secondaryLabel" style={styles.flex}>
        {props.notice.text}
      </MText>
    </View>
  );
}

const styles = StyleSheet.create({
  header: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: 6,
    paddingHorizontal: ROW_PADDING,
    paddingBottom: 7,
  },
  markFill: { flex: 1, backgroundColor: MatterColors.secondaryLabel },
  row: {
    minHeight: MatterSpace.rowMinHeight + 8,
    paddingHorizontal: ROW_PADDING,
    paddingVertical: MatterSpace.rowVertical,
    justifyContent: "center",
    gap: 2,
  },
  windowRow: { gap: 8 },
  // The reset and the figure share the label's line, and drop under it whole when they don't fit.
  line: { flexDirection: "row", flexWrap: "wrap", alignItems: "baseline", columnGap: 12 },
  label: { flexGrow: 1, flexShrink: 1 },
  reading: { flexDirection: "row", alignItems: "baseline", gap: 8, marginLeft: "auto" },
  noticeRow: { flexDirection: "row", alignItems: "flex-start", gap: 10 },
  flex: { flex: 1, minWidth: 0 },
  views: { paddingBottom: 20 },
  stretch: { alignSelf: "stretch" },
});
