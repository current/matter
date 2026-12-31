import type { NativeStackHeaderItem } from "@react-navigation/native-stack";
import { pickMachine } from "@t3tools/client-runtime/matter/machine-scope";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { UsageProviderKind } from "@t3tools/contracts/usage";
import { toggleUsageProvider } from "@t3tools/client-runtime/state/usage";
import { usageProgress } from "@t3tools/client-runtime/state/usage-progress";
import {
  enumerateDays,
  enumerateHourStarts,
  formatCount,
  formatPercent,
  formatTokens,
  formatUsd,
  makeWindow,
} from "@t3tools/shared/usageFormat";
import {
  formatCacheSavings,
  formatUsageContractMismatch,
  usageSourceMessages,
} from "@t3tools/shared/usageFormatCopy";
import {
  isModelCostUnknown,
  splitOutputTokens,
  type DailyTotals,
  type MergedUsage,
} from "@t3tools/shared/usageMerge";
import { part, plural, useGT, useLocale, useMessages } from "gt-react-native";
import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { StyleSheet, View } from "react-native";

import { ProviderIcon } from "../../../../components/ProviderIcon";
import { useFormattingLocale } from "../../../../i18n/formattingLocale";
import { useStableCallback } from "../../../../lib/useStableCallback";
import { useUsage } from "../../../../state/usage";
import { UsageAccessCard } from "../../../usage/UsageAccessCard";
import { usageAxisDayLabel, usageAxisHourLabel } from "../../../usage/usageAxisLabels";
import { UsageDailyChart } from "../../../usage/UsageDailyChart";
import {
  PROVIDER_LABEL,
  PROVIDER_ORDER,
  useProviderColors,
  useUsageMixColors,
} from "../../../usage/usageProviders";
import { useMatterNavigation } from "../navigation/matterRoutes";
import { MachineNotes, type MachineNote } from "../tasks/MachineNotes";
import { MachinesAway } from "../tasks/MachinesAway";
import { noteMenusShut, useFilterGlyph } from "../ui/filterGlyph";
import { PopUpButton } from "../ui/PopUpButton";
import { SectionHeader } from "../ui/SectionHeader";
import { MSkeletonSection } from "../ui/MSkeleton";
import { MRow, MSection, useMatterRowText } from "../ui/MList";
import { MText } from "../ui/MText";
import {
  MatterSpace,
  readableColumn,
  useAccessibilityTextSize,
  useMatterGlyphScale,
  usePageMargins,
} from "../ui/tokens";
import { UsageGauge } from "./UsageGauge";

export type SpendMetric = "cost" | "tokens";

/** What a view of Usage hands the page around it. */
export interface UsagePage {
  readonly refreshing: boolean;
  /** Null while there is no machine to ask. */
  readonly refresh: (() => void) | null;
  readonly body: ReactNode;
}

const PERIODS = [1, 7, 30, 90] as const;
const CHART_HEIGHT = 156;
const FOLDED_DAYS = 14;

const windowFor = (days: number) => makeWindow(days, undefined, days === 1 ? "hour" : "day");
const providerLabel = (provider: UsageProviderKind) => PROVIDER_LABEL[provider];
const providerDriver = (provider: UsageProviderKind) =>
  provider === "claude" ? "claudeAgent" : provider;

/** What agents cost or processed: the total and its chart, then who and what it went to. */
export function useSpendPage(metric: SpendMetric | null, focused: boolean): UsagePage {
  const gt = useGT();
  const m = useMessages();
  const navigation = useMatterNavigation();
  const [period, setPeriod] = useState(() => ({ days: 30, window: windowFor(30) }));
  const [machines, setMachines] = useState<ReadonlySet<EnvironmentId> | null>(null);
  const [hidden, setHidden] = useState<ReadonlySet<UsageProviderKind>>(() => new Set());
  const [refreshing, setRefreshing] = useState(false);
  const inFlight = useRef(false);
  const showing = metric !== null;
  const usage = useUsage(period.window, machines, hidden, showing && focused);
  const { merged, environments, selectedEnvironments } = usage;

  const { glyph, hold } = useFilterGlyph(machines !== null || hidden.size > 0);
  const toggleMachine = useStableCallback((id: EnvironmentId | null) => {
    // Picking a machine leaves the menu open.
    if (id === null) noteMenusShut();
    else hold();
    setMachines((picked) => (id === null ? null : pickMachine(picked, environments, id)));
  });
  const toggleProvider = useStableCallback((provider: UsageProviderKind | null) => {
    noteMenusShut();
    setHidden((current) => toggleUsageProvider(current, provider));
  });
  // The usage atom answers with new arrays as it streams; the menu changes only with these.
  const machinesKey = JSON.stringify(
    environments.map((environment) => [
      environment.environmentId,
      environment.label,
      machines?.has(environment.environmentId) ?? false,
    ]),
  );
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the filter is a native bar item, set through the navigator's options
  useLayoutEffect(() => {
    const listed = JSON.parse(machinesKey) as [EnvironmentId, string, boolean][];
    const choice = (label: string, on: boolean, onPress: () => void) => ({
      type: "action" as const,
      label,
      state: on ? ("on" as const) : ("off" as const),
      onPress,
    });
    navigation.setOptions({
      unstable_headerRightItems: (): NativeStackHeaderItem[] =>
        !showing || listed.length === 0
          ? []
          : [
              {
                type: "menu",
                label: gt`Filter`,
                icon: { type: "sfSymbol", name: glyph },
                menu: {
                  items: [
                    ...(listed.length > 1
                      ? [
                          {
                            type: "submenu" as const,
                            label: gt`Machines`,
                            inline: true,
                            items: [
                              choice(gt`All Machines`, machines === null, () =>
                                toggleMachine(null),
                              ),
                              ...listed.map(([id, label, on]) => ({
                                ...choice(label, on, () => toggleMachine(id)),
                                keepsMenuPresented: true,
                              })),
                            ],
                          },
                        ]
                      : []),
                    {
                      type: "submenu",
                      label: gt`Providers`,
                      inline: true,
                      items: [
                        choice(gt`All Providers`, hidden.size === 0, () => toggleProvider(null)),
                        ...PROVIDER_ORDER.map((provider) =>
                          choice(PROVIDER_LABEL[provider], !hidden.has(provider), () =>
                            toggleProvider(provider),
                          ),
                        ),
                      ],
                    },
                  ],
                },
              },
            ],
    });
  }, [
    navigation,
    gt,
    showing,
    glyph,
    machinesKey,
    machines,
    hidden,
    toggleMachine,
    toggleProvider,
  ]);

  const refresh = () => {
    if (inFlight.current) return;
    inFlight.current = true;
    setRefreshing(true);
    // The window ends now, so a pull also moves it forward.
    const window = windowFor(period.days);
    setPeriod({ days: period.days, window });
    void usage.refresh(window).finally(() => {
      inFlight.current = false;
      setRefreshing(false);
    });
  };
  const page = (body: ReactNode): UsagePage => ({
    refreshing,
    refresh: environments.length === 0 ? null : refresh,
    body,
  });
  if (metric === null) return page(null);

  const away = (
    <MachinesAway
      none={gt`Connect a machine to see what its agents used.`}
      offline={gt`It may be asleep. Its usage comes back when it is on.`}
    />
  );
  if (environments.length === 0) return page(away);
  const prompts = selectedEnvironments.flatMap((environment) =>
    environment.accessRequests.map((request) => ({
      ...request,
      environmentId: environment.environmentId,
      environmentLabel: environment.label,
    })),
  );
  if (prompts.length > 0) return page(<UsageAccessPrompts prompts={prompts} />);
  const reported = selectedEnvironments.some((environment) => environment.summary !== null);
  if (!reported) {
    if (usage.isPending) return page(<MSkeletonSection face={null} rows={4} />);
    // Picked in the filter while another machine is connected, an away one is named in the notes.
    if (environments.every((environment) => !environment.isConnected)) return page(away);
  }

  const mismatched = new Map(
    merged.contractMismatches.map((mismatch) => [mismatch.environmentId, mismatch]),
  );
  const notes: MachineNote[] = [
    ...selectedEnvironments.flatMap((environment) => {
      const machine = environment.label;
      const mismatch = mismatched.get(environment.environmentId);
      const text = mismatch
        ? formatUsageContractMismatch(machine, mismatch, m)
        : !environment.isConnected
          ? environment.summary
            ? gt`${{ machine }} isn’t connected. This is the usage it last reported.`
            : gt`${{ machine }} isn’t connected, so its usage isn’t counted.`
          : environment.error
            ? gt`${{ machine }} couldn’t report its usage.`
            : null;
      return text === null ? [] : [{ key: environment.environmentId, text }];
    }),
    ...usageSourceMessages(
      selectedEnvironments.flatMap((environment) => environment.summary?.sources ?? []),
      m,
    ).map((text) => ({ key: text, text })),
  ];
  if (!reported) return page(<MachineNotes notes={notes} />);

  const { window } = period;
  const hourly = period.days === 1;
  const slots =
    hourly && window.sinceTime !== undefined && window.untilTime !== undefined
      ? enumerateHourStarts(window.sinceTime, window.untilTime)
      : enumerateDays(window.sinceDay, window.untilDay);
  const totals: readonly DailyTotals[] = hourly
    ? merged.hourly.map((hour) => ({ ...hour, day: hour.hourStart }))
    : merged.daily;
  const progress = usageProgress(selectedEnvironments, { refreshing, providerLabel }, m);
  const shared = { merged, metric, hourly, timeZone: window.timeZone, totals };
  return page(
    <>
      <ChartSection
        {...shared}
        slots={slots}
        days={period.days}
        updating={progress.label}
        onDays={(days) => setPeriod({ days, window: windowFor(days) })}
      />
      {merged.totalTokens > 0 ? (
        <>
          <ProvidersSection {...shared} />
          <TotalsSection merged={merged} />
          <MixSection {...shared} />
          <BreakdownSection key={hourly ? "hour" : "day"} {...shared} />
        </>
      ) : null}
      {merged.duplicateSources.length > 0 ? (
        <Footnote>
          {gt`Counted once, since these machines share a history folder: ${{ machines: merged.duplicateSources.join(", ") }}.`}
        </Footnote>
      ) : null}
      <MachineNotes notes={notes} />
    </>,
  );
}

type Prompts = Parameters<typeof UsageAccessCard>[0]["prompts"];

function UsageAccessPrompts(props: { readonly prompts: Prompts }) {
  const margins = usePageMargins();
  return (
    <View style={readableColumn(margins)}>
      <UsageAccessCard prompts={props.prompts} />
    </View>
  );
}

function Footnote(props: { readonly children: string }) {
  const margins = usePageMargins();
  return (
    <MText variant="footnote" color="secondaryLabel" style={readableColumn(margins, 16)}>
      {props.children}
    </MText>
  );
}

interface SpendProps {
  readonly merged: MergedUsage;
  readonly metric: SpendMetric;
  readonly hourly: boolean;
  readonly timeZone: string;
  /** Each day's, or for a day's window each hour's, totals. */
  readonly totals: readonly DailyTotals[];
}

function useSlotLabel(hourly: boolean, timeZone: string) {
  const locale = useLocale();
  return (slot: string) =>
    hourly ? usageAxisHourLabel(slot, locale, timeZone) : usageAxisDayLabel(slot, locale);
}

/** "272M tokens", said in full by VoiceOver. */
function useTokensLabel() {
  const gt = useGT();
  const locale = useFormattingLocale();
  return (count: number, spoken = false) => {
    const tokens = spoken ? formatCount(count, locale) : formatTokens(count, locale);
    return gt`${plural(
      { count },
      { one: part`${{ tokens }} token`, other: part`${{ tokens }} tokens` },
    )}`;
  };
}

function useSessionsLabel() {
  const gt = useGT();
  const locale = useFormattingLocale();
  return (count: number) => {
    const formatted = formatCount(count, locale);
    return gt`${plural(
      { count },
      { one: part`${{ formatted }} session`, other: part`${{ formatted }} sessions` },
    )}`;
  };
}

function ChartSection(
  props: SpendProps & {
    readonly slots: readonly string[];
    readonly days: number;
    /** Who hasn't answered yet, in words. */
    readonly updating: string | null;
    readonly onDays: (days: number) => void;
  },
) {
  const gt = useGT();
  const locale = useFormattingLocale();
  const slotLabel = useSlotLabel(props.hourly, props.timeZone);
  const tokensLabel = useTokensLabel();
  const sessionsLabel = useSessionsLabel();
  const { merged, slots, totals } = props;
  const cost = props.metric === "cost";
  const amount = (total: { readonly costUsd: number; readonly totalTokens: number }) =>
    cost ? total.costUsd : total.totalTokens;
  const peak = totals.reduce<DailyTotals | null>(
    (most, total) => (most === null || amount(total) > amount(most) ? total : most),
    null,
  );
  const title = props.hourly
    ? cost
      ? gt`Hourly Cost`
      : gt`Hourly Processed Tokens`
    : cost
      ? gt`Daily Cost`
      : gt`Daily Processed Tokens`;
  const periods: Record<number, string> = {
    1: gt`Past 24 Hours`,
    7: gt`7 Days`,
    30: gt`30 Days`,
    90: gt`90 Days`,
  };
  const active = peak !== null && amount(peak) > 0;
  const figure = cost
    ? formatUsd(merged.costUsd, locale)
    : formatTokens(merged.totalTokens, locale);
  const caption =
    props.updating ??
    [sessionsLabel(merged.sessions), cost ? gt`API estimate` : null]
      .filter(Boolean)
      .join("\u00a0· ");
  return (
    <View>
      <SectionHeader
        title={title}
        trailing={
          <PopUpButton
            label={gt`Period`}
            value={periods[props.days] ?? ""}
            groups={[
              PERIODS.map((days) => ({
                id: String(days),
                label: periods[days] ?? "",
                on: days === props.days,
              })),
            ]}
            onSelect={(id) => props.onDays(Number(id))}
          />
        }
      />
      <MSection>
        <View style={styles.chartCard}>
          <View
            accessible
            accessibilityLabel={`${cost ? figure : tokensLabel(merged.totalTokens, true)}, ${caption}`}
          >
            <MText variant="largeTitle" weight="700" tabular adjustsFontSizeToFit numberOfLines={1}>
              {figure}
            </MText>
            <MText variant="subheadline" color="secondaryLabel">
              {caption}
            </MText>
          </View>
          {active ? (
            <View
              accessible
              accessibilityRole="image"
              accessibilityLabel={gt`${{ title }}, highest ${{
                amount: cost
                  ? formatUsd(peak.costUsd, locale)
                  : tokensLabel(peak.totalTokens, true),
              }}, ${{ when: slotLabel(peak.day) }}`}
            >
              <UsageDailyChart
                days={slots}
                daily={totals}
                metric={props.metric}
                height={CHART_HEIGHT}
              />
              <View style={styles.axis}>
                <MText variant="caption1" color="secondaryLabel">
                  {slotLabel(slots[0] ?? "")}
                </MText>
                <MText variant="caption1" color="secondaryLabel">
                  {slotLabel(slots.at(-1) ?? "")}
                </MText>
              </View>
            </View>
          ) : (
            <View style={styles.noActivity}>
              <MText color="secondaryLabel">{gt`No activity in this window.`}</MText>
            </View>
          )}
        </View>
      </MSection>
    </View>
  );
}

/** Whatever used it, most first: its name and figure, its share, and a bar of that share. */
function ShareRow(props: {
  readonly provider: UsageProviderKind;
  readonly name: string;
  readonly aside?: string;
  readonly figure: string;
  readonly spokenFigure?: string;
  readonly detail: string;
  readonly share: number;
}) {
  const colors = useProviderColors();
  const scale = useMatterGlyphScale();
  const stacked = useAccessibilityTextSize();
  const rowText = useMatterRowText();
  return (
    <View
      accessible
      accessibilityLabel={[
        props.name,
        props.aside,
        props.spokenFigure ?? props.figure,
        props.detail,
      ]
        .filter(Boolean)
        .join(", ")}
      style={styles.shareRow}
    >
      <ProviderIcon provider={providerDriver(props.provider)} size={24 * scale} />
      <View style={styles.shareText} {...rowText}>
        <View style={stacked ? null : styles.shareLine}>
          <MText style={stacked ? null : styles.fill}>
            {props.name}
            {props.aside ? (
              <MText variant="footnote" color="secondaryLabel">{`  ${props.aside}`}</MText>
            ) : null}
          </MText>
          <MText tabular>{props.figure}</MText>
        </View>
        <UsageGauge value={props.share} color={colors[props.provider]} />
        <MText variant="footnote" color="secondaryLabel" tabular>
          {props.detail}
        </MText>
      </View>
    </View>
  );
}

const ranked = <Entry extends { readonly costUsd: number; readonly totalTokens: number }>(
  entries: readonly Entry[],
  metric: SpendMetric,
) =>
  [...entries].sort((a, b) =>
    metric === "cost"
      ? b.costUsd - a.costUsd || b.totalTokens - a.totalTokens
      : b.totalTokens - a.totalTokens || b.costUsd - a.costUsd,
  );

function useShareWords(metric: SpendMetric) {
  const gt = useGT();
  const locale = useFormattingLocale();
  const tokensLabel = useTokensLabel();
  return (entry: {
    readonly costUsd: number;
    readonly totalTokens: number;
    readonly costShare: number;
    readonly tokenShare: number;
  }) => {
    const cost = metric === "cost";
    const share = formatPercent(cost ? entry.costShare : entry.tokenShare, undefined, locale);
    return {
      figure: cost ? formatUsd(entry.costUsd, locale) : formatTokens(entry.totalTokens, locale),
      spokenFigure: cost ? undefined : tokensLabel(entry.totalTokens, true),
      other: cost ? tokensLabel(entry.totalTokens) : formatUsd(entry.costUsd, locale),
      ofTotal: cost ? gt`${{ share }} of cost` : gt`${{ share }} of tokens`,
      share: cost ? entry.costShare : entry.tokenShare,
    };
  };
}

function ProvidersSection(props: SpendProps) {
  const gt = useGT();
  const sessionsLabel = useSessionsLabel();
  const words = useShareWords(props.metric);
  return (
    <MSection header={gt`Providers`}>
      {ranked(props.merged.providers, props.metric).map((entry) => {
        const { other, ofTotal, ...row } = words(entry);
        return (
          <ShareRow
            key={entry.provider}
            provider={entry.provider}
            name={PROVIDER_LABEL[entry.provider]}
            aside={sessionsLabel(entry.sessions)}
            detail={`${ofTotal}\u00a0· ${other}`}
            {...row}
          />
        );
      })}
    </MSection>
  );
}

function TotalsSection(props: { readonly merged: MergedUsage }) {
  const gt = useGT();
  const m = useMessages();
  const locale = useFormattingLocale();
  const { merged } = props;
  const { thinking } = splitOutputTokens(merged);
  return (
    <MSection header={gt`Totals`}>
      <MRow
        key="processed"
        title={gt`Processed Tokens`}
        value={formatTokens(merged.totalTokens, locale)}
      />
      <MRow
        key="cached"
        title={gt`Cached Input`}
        value={formatTokens(merged.cachedInputTokens, locale)}
      />
      <MRow
        key="uncached"
        title={gt`Uncached Input`}
        value={formatTokens(merged.uncachedInputTokens, locale)}
      />
      <MRow
        key="output"
        title={gt({ context: "output tokens" })`Output`}
        subtitle={
          thinking > 0 ? gt`Including ${{ tokens: formatTokens(thinking, locale) }} thinking` : null
        }
        value={formatTokens(merged.outputTokens, locale)}
      />
      <MRow
        key="savings"
        title={gt`Cache Savings`}
        value={formatCacheSavings(merged.costQuality, m, locale)}
      />
    </MSection>
  );
}

function MixSection(props: SpendProps) {
  const gt = useGT();
  const colors = useUsageMixColors();
  const { merged } = props;
  const tokens = props.metric === "tokens";
  const { categoryCost, speedCost } = merged;
  const { thinking, otherOutput } = splitOutputTokens(merged);
  const input = gt({ context: "input tokens" })`Input`;
  const output = gt({ context: "output tokens" })`Output`;
  const read = gt`Cache Read`;
  const write = gt`Cache Write`;
  const byType = tokens
    ? [
        { label: input, value: merged.uncachedInputTokens, color: colors.input },
        { label: read, value: merged.cachedInputTokens, color: colors.cacheRead },
        { label: write, value: merged.cacheCreationTokens, color: colors.cacheWrite },
        { label: gt`Thinking`, value: thinking, color: colors.other },
        {
          label: thinking > 0 ? gt`Other Output` : output,
          value: otherOutput,
          color: colors.output,
        },
      ]
    : [
        { label: input, value: categoryCost.input, color: colors.input },
        { label: read, value: categoryCost.cacheRead, color: colors.cacheRead },
        { label: write, value: categoryCost.cacheWrite, color: colors.cacheWrite },
        { label: output, value: categoryCost.output, color: colors.output },
        {
          label: gt({ context: "cost category" })`Other`,
          // Reported cost no rate can split. Under a cent it is rounding, not usage.
          value: categoryCost.unsplit >= 0.005 ? categoryCost.unsplit : 0,
          color: colors.other,
        },
      ];
  return (
    <>
      <MixCard
        title={tokens ? gt`Tokens by Type` : gt`Cost by Type`}
        segments={byType}
        tokens={tokens}
      />
      {!tokens && speedCost.fast + speedCost.ultrafast > 0 ? (
        <MixCard
          title={gt`Cost by Speed`}
          tokens={false}
          segments={[
            {
              label: gt({ context: "model speed tier" })`Standard`,
              value: speedCost.standard,
              color: colors.standard,
            },
            {
              label: gt({ context: "model speed tier" })`Fast`,
              value: speedCost.fast,
              color: colors.fast,
            },
            {
              label: gt({ context: "model speed tier" })`Ultrafast`,
              value: speedCost.ultrafast,
              color: colors.ultrafast,
            },
          ]}
        />
      ) : null}
    </>
  );
}

/** One split bar over its legend, as iPhone Storage draws what fills the phone. */
function MixCard(props: {
  readonly title: string;
  readonly tokens: boolean;
  readonly segments: readonly {
    readonly label: string;
    readonly value: number;
    readonly color: string;
  }[];
}) {
  const locale = useFormattingLocale();
  const scale = useMatterGlyphScale();
  const shown = props.segments.filter((segment) => segment.value > 0);
  const total = shown.reduce((sum, segment) => sum + segment.value, 0);
  if (total <= 0) return null;
  return (
    <MSection header={props.title}>
      <View style={styles.mix}>
        <View style={styles.mixBar}>
          {shown.map((segment) => (
            <View
              key={segment.label}
              // Shares of 100: flex values that sum under 1 leave part of the bar empty.
              style={{ flex: (segment.value / total) * 100, backgroundColor: segment.color }}
            />
          ))}
        </View>
        <View style={styles.legend}>
          {shown.map((segment) => (
            <View key={segment.label} accessible style={styles.legendItem}>
              <View
                style={{
                  width: 9 * scale,
                  height: 9 * scale,
                  borderRadius: 4.5 * scale,
                  backgroundColor: segment.color,
                }}
              />
              <MText variant="subheadline" color="secondaryLabel">
                {segment.label}
              </MText>
              <MText variant="subheadline" tabular>
                {props.tokens
                  ? formatTokens(segment.value, locale)
                  : formatUsd(segment.value, locale)}
              </MText>
            </View>
          ))}
        </View>
      </View>
    </MSection>
  );
}

function BreakdownSection(props: SpendProps) {
  const gt = useGT();
  const locale = useFormattingLocale();
  const slotLabel = useSlotLabel(props.hourly, props.timeZone);
  const tokensLabel = useTokensLabel();
  const words = useShareWords(props.metric);
  const [by, setBy] = useState<"model" | "time">("model");
  const [expanded, setExpanded] = useState(false);
  const cost = props.metric === "cost";
  const model = gt({ context: "breakdown by AI model" })`Model`;
  const time = props.hourly
    ? gt({ context: "breakdown by hour" })`Hour`
    : gt({ context: "breakdown by day" })`Day`;
  const times = props.totals
    .filter((total) => total.totalTokens > 0)
    .sort((a, b) => (a.day < b.day ? 1 : -1));
  const shownTimes =
    expanded || props.hourly || times.length <= FOLDED_DAYS + 1
      ? times
      : times.slice(0, FOLDED_DAYS);
  return (
    <View>
      <SectionHeader
        title={gt`Breakdown`}
        trailing={
          <PopUpButton
            label={gt`Break Down By`}
            value={by === "model" ? model : time}
            groups={[
              [
                { id: "model", label: model, on: by === "model" },
                { id: "time", label: time, on: by === "time" },
              ],
            ]}
            onSelect={(id) => setBy(id === "time" ? "time" : "model")}
          />
        }
      />
      <MSection>
        {by === "model"
          ? ranked(props.merged.models, props.metric).map((entry) => {
              const unpriced = isModelCostUnknown(entry);
              const { other, ofTotal, ...row } = words(entry);
              const noPrice = gt({ context: "model with no known price" })`Unpriced`;
              return (
                <ShareRow
                  key={`${entry.provider}:${entry.model}`}
                  provider={entry.provider}
                  name={entry.model}
                  {...row}
                  figure={cost && unpriced ? noPrice : row.figure}
                  detail={[cost && unpriced ? null : ofTotal, !cost && unpriced ? noPrice : other]
                    .filter(Boolean)
                    .join("\u00a0· ")}
                />
              );
            })
          : [
              ...shownTimes.map((total) => (
                <MRow
                  key={total.day}
                  title={slotLabel(total.day)}
                  subtitle={
                    cost ? tokensLabel(total.totalTokens) : formatUsd(total.costUsd, locale)
                  }
                  value={
                    cost
                      ? formatUsd(total.costUsd, locale)
                      : formatTokens(total.totalTokens, locale)
                  }
                />
              )),
              ...(shownTimes.length < times.length
                ? [
                    <MRow
                      key="all"
                      title={gt`Show All ${{ count: times.length }} Days`}
                      action
                      accessory="none"
                      onPress={() => setExpanded(true)}
                    />,
                  ]
                : []),
            ]}
      </MSection>
    </View>
  );
}

const styles = StyleSheet.create({
  chartCard: { padding: 16, gap: 16 },
  axis: { flexDirection: "row", justifyContent: "space-between", paddingTop: 6 },
  noActivity: { height: CHART_HEIGHT, alignItems: "center", justifyContent: "center" },
  shareRow: {
    paddingHorizontal: 16,
    paddingVertical: MatterSpace.rowVertical + 2,
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
  },
  shareText: { flex: 1, minWidth: 0, gap: 6 },
  shareLine: { flexDirection: "row", alignItems: "baseline", gap: 12 },
  fill: { flex: 1, minWidth: 0 },
  mix: { padding: 16, gap: 14 },
  mixBar: { flexDirection: "row", gap: 2, height: 16, borderRadius: 5, overflow: "hidden" },
  legend: { flexDirection: "row", flexWrap: "wrap", columnGap: 18, rowGap: 8 },
  legendItem: { flexDirection: "row", alignItems: "center", gap: 6 },
});
