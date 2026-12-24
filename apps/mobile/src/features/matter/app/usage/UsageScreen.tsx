import { useAtomValue } from "@effect/atom-react";
import { MaskedView } from "@expo/ui/community/masked-view";
import { useIsFocused } from "@react-navigation/native";
import { paceOf, usageLimitDisplayPercent } from "@t3tools/shared/usageLimits";
import { useGT, useMessages } from "gt-react-native";
import { ActivityIndicator, StyleSheet, View } from "react-native";

import { ProviderIcon } from "../../../../components/ProviderIcon";
import { RefreshControl } from "../../../../components/ui/RefreshControl";
import { useNowMinuteMs } from "../../../../lib/clock";
import { usageLimitsShowUsedAtom } from "../../../../state/preferences";
import { environmentPresentations } from "../../../../state/presentation";
import { useAtomValueWhileVisible } from "../../../home/home-route-visibility";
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

const ROW_PADDING = 16;
/** At or under this much left a window reads as nearly spent, in red and in words. */
const CRITICAL_PERCENT = 5;
const LOW_PERCENT = 25;

/** Every provider's limits across the connected machines, per account, with resets. */
export function UsageScreen() {
  const gt = useGT();
  const m = useMessages();
  const focused = useIsFocused();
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
    focused,
  );
  const { sections, notices } = buildUsageSections(presentations, now, m);
  const empty = sections.length === 0 && notices.length === 0;
  const refreshControl = (
    <RefreshControl refreshing={usage.refreshing} onRefresh={() => void usage.refresh()} />
  );

  if (empty && connected.length === 0) {
    return (
      <MGroupedScreen refreshControl={machines.length === 0 ? undefined : refreshControl}>
        <MachinesAway
          none={gt`Connect a machine to see its providers’ usage limits.`}
          offline={gt`It may be asleep. Its usage limits come back when it is on.`}
        />
      </MGroupedScreen>
    );
  }
  if (empty && connected.some(([, presentation]) => presentation.serverConfig === null)) {
    return (
      <MGroupedScreen refreshControl={refreshControl}>
        <View
          accessible
          accessibilityLabel={gt`Loading Usage…`}
          accessibilityLiveRegion="polite"
          style={styles.loading}
        >
          <ActivityIndicator color={MatterColors.secondaryLabel} />
        </View>
      </MGroupedScreen>
    );
  }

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
  return (
    <MGroupedScreen refreshControl={refreshControl}>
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
    </MGroupedScreen>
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
      <MText
        variant="subheadline"
        weight="600"
        color="secondaryInk"
        accessibilityRole="header"
        style={styles.flex}
      >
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
        <MText variant="footnote" color="secondaryInk">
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
            <MText variant="footnote" color="secondaryInk" tabular>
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
        <MText variant="footnote" color={warning ? "errorInk" : "secondaryInk"}>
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
      <MText variant="footnote" color="secondaryInk" style={styles.flex}>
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
  markFill: { flex: 1, backgroundColor: MatterColors.secondaryInk },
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
  loading: { paddingVertical: 96, alignItems: "center" },
});
