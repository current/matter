import { useAtomValue } from "@effect/atom-react";
import { MaskedView } from "@expo/ui/community/masked-view";
import { useIsFocused } from "@react-navigation/native";
import { paceOf, usageLimitDisplayPercent } from "@t3tools/shared/usageLimits";
import { useGT, useMessages } from "gt-react-native";
import { useState } from "react";
import { ActivityIndicator, StyleSheet, View } from "react-native";

import { ProviderIcon } from "../../../../components/ProviderIcon";
import { RefreshControl } from "../../../../components/ui/RefreshControl";
import { useNowMinuteMs } from "../../../../lib/clock";
import { usageLimitsShowUsedAtom } from "../../../../state/preferences";
import { environmentPresentations } from "../../../../state/presentation";
import { useAtomValueWhileVisible } from "../../../home/home-route-visibility";
import { useMatterRootNavigation } from "../navigation/matterRoutes";
import { MButton } from "../ui/MButton";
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

  if (machines.length === 0) {
    return (
      <MGroupedScreen>
        <MEmptyState
          symbol="desktopcomputer"
          title={gt`No Machines`}
          description={gt`Add or turn on a machine to see its providers’ usage limits.`}
        >
          <ConnectMachineButton />
        </MEmptyState>
      </MGroupedScreen>
    );
  }
  if (empty && connected.length === 0) {
    return (
      <MGroupedScreen refreshControl={refreshControl}>
        <MEmptyState
          symbol="wifi.slash"
          title={gt`No Machines Connected`}
          description={gt`Usage limits show once one of your machines is reachable.`}
        >
          <ConnectMachineButton />
        </MEmptyState>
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

function ConnectMachineButton() {
  const gt = useGT();
  const root = useMatterRootNavigation();
  return (
    <MButton
      title={gt`Connect a Machine`}
      size="small"
      variant="tinted"
      onPress={() =>
        root.navigate("Main", {
          screen: "SettingsTab",
          params: { screen: "Machines", initial: false },
        })
      }
    />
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
  const size = 15 * useMatterGlyphScale();
  // The mark centres on the first line, so a name that wraps hangs from it.
  const [firstLine, setFirstLine] = useState(size);
  return (
    <View style={[styles.header, readableColumn(margins, ROW_PADDING)]}>
      {props.driver ? (
        <View
          accessibilityElementsHidden
          importantForAccessibility="no-hide-descendants"
          style={{ marginTop: Math.max(0, (firstLine - size) / 2) }}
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
        color="secondaryLabel"
        accessibilityRole="header"
        style={styles.flex}
        onTextLayout={(event) => {
          const height = event.nativeEvent.lines[0]?.height;
          if (height !== undefined && height !== firstLine) setFirstLine(height);
        }}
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
  const value = showUsed
    ? gt`${{ percent: displayed }}% used`
    : gt`${{ percent: displayed }}% left`;
  const warning = critical
    ? remaining === 0
      ? gt`Limit reached`
      : gt({ context: "a usage limit with 5% or less left" })`Almost used up`
    : null;
  const details = [
    resetLabel(window, props.now),
    paceOf(window, props.now) === "ahead"
      ? gt({ context: "usage is being spent faster than time passes" })`Ahead of pace`
      : null,
  ].filter((part): part is string => part !== null);
  const color = critical ? MatterColors.red : remaining <= LOW_PERCENT ? MatterColors.orange : tint;
  return (
    <View
      accessible
      accessibilityRole="progressbar"
      accessibilityLabel={[label, warning, ...details].filter(Boolean).join(", ")}
      accessibilityValue={{ min: 0, max: 100, now: displayed, text: value }}
      style={[styles.row, styles.windowRow]}
    >
      <View style={stack ? null : styles.line}>
        <MText style={stack ? null : styles.flex}>{label}</MText>
        <MText
          color={critical ? "red" : "secondaryLabel"}
          weight={critical ? "600" : undefined}
          tabular
        >
          {value}
        </MText>
      </View>
      <UsageGauge value={displayed / 100} color={color} />
      {warning || details.length > 0 ? (
        <MText variant="footnote" color="secondaryLabel" tabular>
          {warning ? (
            <MText variant="footnote" color="red" weight="600">
              {warning}
            </MText>
          ) : null}
          {warning && details.length > 0 ? "\u00a0· " : ""}
          {details.join("\u00a0· ")}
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
  line: { flexDirection: "row", alignItems: "baseline", gap: 12 },
  noticeRow: { flexDirection: "row", alignItems: "flex-start", gap: 10 },
  flex: { flex: 1, minWidth: 0 },
  loading: { paddingVertical: 96, alignItems: "center" },
});
