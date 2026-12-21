import {
  evaluateVisibility,
  getByPath,
  isSafeJsonRenderUrl,
  parseAndValidateMatterUiSpec,
  resolveBindings,
  resolveElementProps,
  setByPath,
  type MatterJsonRenderBadgeVariant,
  type Spec,
  type StateModel,
  type UIElement,
} from "@t3tools/shared/matterJsonRenderCatalog";
import { useGT } from "gt-react-native";
import { useMemo, useState, type ReactNode } from "react";
import {
  Linking,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  TextInput,
  View,
  type ColorValue,
} from "react-native";
import Svg, { Line, Path, Rect } from "react-native-svg";

import { MButton } from "../ui/MButton";
import { MText } from "../ui/MText";
import { MatterColors, useMatterTint } from "../ui/tokens";

const CHART_PALETTE = ["#3478f6", "#2f9e5a", "#c7782a", "#8b5cf6", "#e5484d", "#0891b2"] as const;

function chartHex(index: number, explicit?: string): string {
  if (explicit && /^#[0-9a-fA-F]{3,8}$/.test(explicit.trim())) return explicit.trim();
  return CHART_PALETTE[index % CHART_PALETTE.length]!;
}

function badgeColors(variant?: MatterJsonRenderBadgeVariant): {
  bg: ColorValue;
  fg: ColorValue;
} {
  switch (variant) {
    case "success":
      return { bg: "rgba(47,158,90,0.16)", fg: MatterColors.green };
    case "warning":
      return { bg: "rgba(199,120,42,0.16)", fg: MatterColors.orange };
    case "error":
    case "destructive":
      return { bg: "rgba(229,72,77,0.16)", fg: MatterColors.errorInk };
    case "info":
      return { bg: "rgba(52,120,246,0.16)", fg: MatterColors.blue };
    case "default":
      return { bg: MatterColors.blue, fg: MatterColors.white };
    case "outline":
      return { bg: "transparent", fg: MatterColors.label };
    default:
      return { bg: MatterColors.fill, fg: MatterColors.label };
  }
}

function NativeBadge({
  label,
  variant,
}: {
  label: string;
  variant?: MatterJsonRenderBadgeVariant | undefined;
}) {
  const { bg, fg } = badgeColors(variant);
  return (
    <View
      style={[
        styles.badge,
        { backgroundColor: bg },
        variant === "outline" && {
          borderWidth: StyleSheet.hairlineWidth,
          borderColor: MatterColors.separator,
        },
      ]}
    >
      <MText variant="caption1" weight="600" style={{ color: fg }}>
        {label}
      </MText>
    </View>
  );
}

interface RenderContext {
  state: StateModel;
  initialState: StateModel;
  setStateValue: (path: string, value: unknown) => void;
  runActions: (
    onField: unknown,
    repeatItem?: unknown,
    repeatIndex?: number,
    basePath?: string,
  ) => void;
  localTabs: Readonly<Record<string, string>>;
  setLocalTab: (key: string, value: string) => void;
  tableSorts: Readonly<Record<string, { key: string; dir: "asc" | "desc" }>>;
  toggleTableSort: (key: string, colKey: string) => void;
  tint: string;
  emptyTableLabel: string;
  searchPlaceholder: string;
}

function withStableKeys<T>(items: readonly T[], baseKey: (item: T) => string) {
  const counts = new Map<string, number>();
  return items.map((item) => {
    const base = baseKey(item);
    const seen = counts.get(base) ?? 0;
    counts.set(base, seen + 1);
    return { key: seen === 0 ? base : `${base}#${seen}`, item };
  });
}

function computePieSlices(
  data: ReadonlyArray<{ name: string; value: number; color?: string }>,
  width: number,
  height: number,
  donut: boolean,
) {
  const total = data.reduce((sum, d) => sum + Math.max(0, Number(d.value) || 0), 0) || 1;
  const cx = width / 2;
  const cy = height / 2;
  const r = Math.min(width, height) * 0.38;
  const ir = donut ? r * 0.55 : 0;
  let angle = -Math.PI / 2;
  return withStableKeys(data, (d) => d.name).map(({ key, item: d }, idx) => {
    const val = Math.max(0, Number(d.value) || 0);
    const sweep = (val / total) * Math.PI * 2;
    const a1 = angle;
    const a2 = angle + Math.min(sweep, Math.PI * 1.999);
    angle += sweep;
    const large = a2 - a1 > Math.PI ? 1 : 0;
    const x1 = cx + r * Math.cos(a1);
    const y1 = cy + r * Math.sin(a1);
    const x2 = cx + r * Math.cos(a2);
    const y2 = cy + r * Math.sin(a2);
    const dPath =
      ir > 0
        ? `M ${x1} ${y1} A ${r} ${r} 0 ${large} 1 ${x2} ${y2} L ${cx + ir * Math.cos(a2)} ${cy + ir * Math.sin(a2)} A ${ir} ${ir} 0 ${large} 0 ${cx + ir * Math.cos(a1)} ${cy + ir * Math.sin(a1)} Z`
        : `M ${cx} ${cy} L ${x1} ${y1} A ${r} ${r} 0 ${large} 1 ${x2} ${y2} Z`;
    return { key, path: dPath, color: chartHex(idx, d.color), name: d.name, val };
  });
}

function NativeChart({
  type,
  props,
}: {
  type: "BarChart" | "LineChart" | "AreaChart" | "PieChart";
  props: Record<string, unknown>;
}) {
  const title = typeof props.title === "string" ? props.title : undefined;
  const description = typeof props.description === "string" ? props.description : undefined;
  const height = Math.min(280, Math.max(150, Number(props.height) || 190));
  const width = 320;
  const showLegend = props.showLegend !== false;

  if (type === "PieChart") {
    const data = Array.isArray(props.data)
      ? (props.data as Array<{ name: string; value: number; color?: string }>)
      : [];
    const slices = computePieSlices(data, width, height, Boolean(props.donut));

    return (
      <View style={styles.card}>
        {title ? <MText variant="headline">{title}</MText> : null}
        {description ? (
          <MText variant="footnote" color="secondaryInk">
            {description}
          </MText>
        ) : null}
        <Svg width="100%" height={height} viewBox={`0 0 ${width} ${height}`}>
          {slices.map((slice) => (
            <Path key={slice.key} d={slice.path} fill={slice.color} />
          ))}
        </Svg>
        {showLegend && slices.length > 0 ? (
          <View style={styles.legend}>
            {slices.map((slice) => (
              <View key={slice.key} style={styles.legendItem}>
                <View style={[styles.legendDot, { backgroundColor: slice.color }]} />
                <MText variant="caption1" color="secondaryInk">
                  {slice.name} ({slice.val})
                </MText>
              </View>
            ))}
          </View>
        ) : null}
      </View>
    );
  }

  const data = Array.isArray(props.data)
    ? (props.data as Array<Record<string, string | number>>)
    : [];
  const xKey = typeof props.xKey === "string" ? props.xKey : "";
  const series = Array.isArray(props.series)
    ? (props.series as Array<{ key: string; label?: string; color?: string }>)
    : [];
  const stacked = Boolean(props.stacked);
  const padL = 12;
  const padR = 12;
  const padT = 12;
  const padB = 12;
  const cw = width - padL - padR;
  const ch = height - padT - padB;
  let maxVal = 0;
  for (const row of data) {
    if (stacked && (type === "BarChart" || type === "AreaChart")) {
      const sum = series.reduce((s, sr) => s + Math.max(0, Number(row[sr.key]) || 0), 0);
      if (sum > maxVal) maxVal = sum;
    } else {
      for (const sr of series) {
        const v = Math.max(0, Number(row[sr.key]) || 0);
        if (v > maxVal) maxVal = v;
      }
    }
  }
  if (maxVal <= 0) maxVal = 1;
  const step = cw / Math.max(1, data.length);

  return (
    <View style={styles.card}>
      {title ? <MText variant="headline">{title}</MText> : null}
      {description ? (
        <MText variant="footnote" color="secondaryInk">
          {description}
        </MText>
      ) : null}
      <Svg width="100%" height={height} viewBox={`0 0 ${width} ${height}`}>
        {[0, 0.25, 0.5, 0.75, 1].map((t) => {
          const y = padT + ch - ch * t;
          return (
            <Line
              key={t}
              x1={padL}
              y1={y}
              x2={width - padR}
              y2={y}
              stroke="#80808033"
              strokeWidth={1}
            />
          );
        })}
        {type === "BarChart"
          ? data.flatMap((row, idx) => {
              const xCenter = padL + step * idx + step / 2;
              const bw = Math.max(6, (step * 0.68) / (stacked ? 1 : Math.max(1, series.length)));
              let acc = 0;
              return series.map((sr, si) => {
                const v = Math.max(0, Number(row[sr.key]) || 0);
                const bh = (v / maxVal) * ch;
                const x = stacked ? xCenter - bw / 2 : xCenter - (bw * series.length) / 2 + si * bw;
                const y = padT + ch - bh - (stacked ? (acc / maxVal) * ch : 0);
                acc += v;
                return (
                  <Rect
                    key={`${idx}-${sr.key}`}
                    x={x}
                    y={y}
                    width={Math.max(2, bw - 2)}
                    height={bh}
                    rx={3}
                    fill={chartHex(si, sr.color)}
                  />
                );
              });
            })
          : series.map((sr, si) => {
              const pts = data.map((row, idx) => {
                const x = padL + (data.length === 1 ? cw / 2 : (cw * idx) / (data.length - 1));
                const y = padT + ch - (Math.max(0, Number(row[sr.key]) || 0) / maxVal) * ch;
                return [x, y] as const;
              });
              if (pts.length === 0) return null;
              const linePath = pts.map(([x, y], i) => `${i === 0 ? "M" : "L"} ${x} ${y}`).join(" ");
              const color = chartHex(si, sr.color);
              return (
                <Path
                  key={sr.key}
                  d={
                    type === "AreaChart"
                      ? `${linePath} L ${pts[pts.length - 1]![0]} ${padT + ch} L ${pts[0]![0]} ${padT + ch} Z`
                      : linePath
                  }
                  fill={type === "AreaChart" ? color : "none"}
                  fillOpacity={type === "AreaChart" ? 0.2 : 0}
                  stroke={color}
                  strokeWidth={2}
                />
              );
            })}
      </Svg>
      {data.length > 0 && xKey ? (
        <View style={styles.axisRow}>
          {withStableKeys(data, (row) => String(row[xKey] ?? "")).map(
            ({ key: axisKey, item: row }) => (
              <MText key={axisKey} variant="caption2" color="secondaryInk" numberOfLines={1}>
                {String(row[xKey] ?? "")}
              </MText>
            ),
          )}
        </View>
      ) : null}
      {showLegend && series.length > 1 ? (
        <View style={styles.legend}>
          {series.map((sr, si) => (
            <View key={sr.key} style={styles.legendItem}>
              <View style={[styles.legendDot, { backgroundColor: chartHex(si, sr.color) }]} />
              <MText variant="caption1" color="secondaryInk">
                {sr.label ?? sr.key}
              </MText>
            </View>
          ))}
        </View>
      ) : null}
    </View>
  );
}

function renderElement(
  spec: Spec,
  key: string,
  ctx: RenderContext,
  scope: {
    activeTab?: string | undefined;
    repeatItem?: unknown;
    repeatIndex?: number | undefined;
    repeatBasePath?: string | undefined;
  } = {},
): ReactNode {
  const element: UIElement | undefined = spec.elements[key];
  if (!element) return null;
  const visCtx = {
    stateModel: ctx.state,
    ...(scope.repeatItem !== undefined ? { repeatItem: scope.repeatItem } : {}),
    ...(scope.repeatIndex !== undefined ? { repeatIndex: scope.repeatIndex } : {}),
    ...(scope.repeatBasePath !== undefined ? { repeatBasePath: scope.repeatBasePath } : {}),
  };
  if (!evaluateVisibility(element.visible, visCtx)) return null;

  const rawProps = element.props ?? {};
  const bindings = resolveBindings(rawProps, visCtx);
  const props = resolveElementProps(rawProps, visCtx);

  const renderChildren = (childScope = scope): ReactNode => {
    if (element.repeat && typeof element.repeat.statePath === "string") {
      const arr = getByPath(ctx.state, element.repeat.statePath);
      if (!Array.isArray(arr)) return null;
      return withStableKeys(arr, (item) =>
        typeof item === "object" && item !== null && "id" in item
          ? String((item as Record<string, unknown>).id)
          : JSON.stringify(item),
      ).map(({ key: repeatKey, item }, idx) => (
        <View key={`${key}-repeat-${repeatKey}`} style={styles.gapSm}>
          {(element.children ?? []).map((childKey) => (
            <View key={`${childKey}-${repeatKey}`}>
              {renderElement(spec, childKey, ctx, {
                ...childScope,
                repeatItem: item,
                repeatIndex: idx,
                repeatBasePath: `${element.repeat!.statePath}/${idx}`,
              })}
            </View>
          ))}
        </View>
      ));
    }
    return (element.children ?? []).map((childKey) => (
      <View key={childKey}>{renderElement(spec, childKey, ctx, childScope)}</View>
    ));
  };

  switch (element.type) {
    case "Page": {
      const title = typeof props.title === "string" ? props.title : undefined;
      const subtitle = typeof props.subtitle === "string" ? props.subtitle : undefined;
      const badge = typeof props.badge === "string" ? props.badge : undefined;
      return (
        <View style={styles.page}>
          {title || subtitle || badge ? (
            <View style={styles.pageHeader}>
              <View style={styles.rowWrap}>
                {title ? (
                  <MText variant="title2" weight="700">
                    {title}
                  </MText>
                ) : null}
                {badge ? (
                  <NativeBadge
                    label={badge}
                    variant={props.badgeVariant as MatterJsonRenderBadgeVariant | undefined}
                  />
                ) : null}
              </View>
              {subtitle ? (
                <MText variant="subheadline" color="secondaryInk">
                  {subtitle}
                </MText>
              ) : null}
            </View>
          ) : null}
          {renderChildren()}
        </View>
      );
    }

    case "Section": {
      const title = typeof props.title === "string" ? props.title : undefined;
      const description = typeof props.description === "string" ? props.description : undefined;
      return (
        <View style={styles.section}>
          {title ? <MText variant="headline">{title}</MText> : null}
          {description ? (
            <MText variant="footnote" color="secondaryInk">
              {description}
            </MText>
          ) : null}
          {renderChildren()}
        </View>
      );
    }

    case "Stack": {
      const horizontal = props.direction === "horizontal";
      const gap = props.gap === "xs" ? 6 : props.gap === "sm" ? 8 : props.gap === "lg" ? 18 : 12;
      return (
        <View
          style={{
            flexDirection: horizontal ? "row" : "column",
            flexWrap: props.wrap ? "wrap" : "nowrap",
            gap,
            alignItems:
              props.align === "center"
                ? "center"
                : props.align === "end"
                  ? "flex-end"
                  : props.align === "start"
                    ? "flex-start"
                    : horizontal
                      ? "center"
                      : "stretch",
            justifyContent:
              props.justify === "between"
                ? "space-between"
                : props.justify === "center"
                  ? "center"
                  : props.justify === "end"
                    ? "flex-end"
                    : "flex-start",
          }}
        >
          {renderChildren()}
        </View>
      );
    }

    case "Grid": {
      const gap = props.gap === "xs" ? 6 : props.gap === "sm" ? 8 : props.gap === "lg" ? 16 : 10;
      const cols = props.columns === 1 ? 1 : 2;
      return (
        <View style={{ flexDirection: cols === 1 ? "column" : "row", flexWrap: "wrap", gap }}>
          {(element.children ?? []).map((childKey) => (
            <View
              key={childKey}
              style={cols === 1 ? undefined : { flexGrow: 1, flexBasis: "45%", minWidth: 140 }}
            >
              {renderElement(spec, childKey, ctx, scope)}
            </View>
          ))}
        </View>
      );
    }

    case "Tabs": {
      const tabs = Array.isArray(props.tabs)
        ? (props.tabs as Array<{ value: string; label: string; badge?: string }>)
        : [];
      const bindPath = bindings?.value;
      const active =
        (bindPath ? String(getByPath(ctx.state, bindPath) ?? "") : ctx.localTabs[key]) ||
        (typeof props.value === "string" ? props.value : "") ||
        (typeof props.defaultValue === "string" ? props.defaultValue : "") ||
        (tabs[0]?.value ?? "");
      return (
        <View style={styles.gapMd}>
          <ScrollView horizontal showsHorizontalScrollIndicator={false}>
            <View style={styles.tabBar} accessibilityRole="tablist">
              {tabs.map((tab) => {
                const selected = tab.value === active;
                return (
                  <Pressable
                    key={tab.value}
                    accessibilityRole="tab"
                    accessibilityState={{ selected }}
                    onPress={() => {
                      if (bindPath) ctx.setStateValue(bindPath, tab.value);
                      else ctx.setLocalTab(key, tab.value);
                      if (element.on?.change) {
                        ctx.runActions(
                          element.on.change,
                          scope.repeatItem,
                          scope.repeatIndex,
                          scope.repeatBasePath,
                        );
                      }
                    }}
                    style={[styles.tabPill, selected && styles.tabPillActive]}
                  >
                    <MText variant="footnote" weight={selected ? "600" : "400"}>
                      {tab.label}
                    </MText>
                    {tab.badge ? <NativeBadge label={tab.badge} variant="secondary" /> : null}
                  </Pressable>
                );
              })}
            </View>
          </ScrollView>
          {renderChildren({ ...scope, activeTab: active })}
        </View>
      );
    }

    case "TabPanel": {
      if (scope.activeTab !== undefined && props.value !== scope.activeTab) return null;
      return <View style={styles.gapMd}>{renderChildren()}</View>;
    }

    case "Divider": {
      const label = typeof props.label === "string" ? props.label : undefined;
      return (
        <View style={styles.dividerRow}>
          <View style={styles.dividerLine} />
          {label ? (
            <>
              <MText variant="caption1" color="secondaryInk">
                {label}
              </MText>
              <View style={styles.dividerLine} />
            </>
          ) : null}
        </View>
      );
    }

    case "Card": {
      const title = typeof props.title === "string" ? props.title : undefined;
      const description = typeof props.description === "string" ? props.description : undefined;
      const badge = typeof props.badge === "string" ? props.badge : undefined;
      return (
        <View style={styles.card}>
          {title || description || badge ? (
            <View style={styles.cardHeader}>
              <View style={{ flex: 1, gap: 2 }}>
                {title ? <MText variant="headline">{title}</MText> : null}
                {description ? (
                  <MText variant="footnote" color="secondaryInk">
                    {description}
                  </MText>
                ) : null}
              </View>
              {badge ? (
                <NativeBadge
                  label={badge}
                  variant={props.badgeVariant as MatterJsonRenderBadgeVariant | undefined}
                />
              ) : null}
            </View>
          ) : null}
          {renderChildren()}
        </View>
      );
    }

    case "Metric": {
      const delta = typeof props.delta === "string" ? props.delta : undefined;
      const trend =
        props.trend === "up" ? "success" : props.trend === "down" ? "error" : "secondary";
      return (
        <View style={styles.card}>
          <MText variant="caption1" color="secondaryInk">
            {String(props.label ?? "")}
          </MText>
          <View style={styles.metricRow}>
            <MText variant="title2" weight="700" style={styles.tabular}>
              {String(props.value ?? "")}
            </MText>
            {delta ? <NativeBadge label={delta} variant={trend} /> : null}
          </View>
          {typeof props.helper === "string" ? (
            <MText variant="caption1" color="secondaryInk">
              {props.helper}
            </MText>
          ) : null}
        </View>
      );
    }

    case "Table": {
      const columns = Array.isArray(props.columns)
        ? (props.columns as Array<{
            key: string;
            label: string;
            align?: "left" | "center" | "right";
            format?: "text" | "number" | "badge";
            sortable?: boolean;
          }>)
        : [];
      const rawRows = Array.isArray(props.rows)
        ? (props.rows as Array<Record<string, unknown>>)
        : [];
      const query = String(props.filterQuery ?? "")
        .trim()
        .toLowerCase();
      const filterCols =
        Array.isArray(props.filterColumns) && props.filterColumns.length > 0
          ? (props.filterColumns as string[])
          : columns.map((c) => c.key);
      let rows = query
        ? rawRows.filter((row) =>
            filterCols.some((ck) =>
              String(row[ck] ?? "")
                .toLowerCase()
                .includes(query),
            ),
          )
        : [...rawRows];
      const sort =
        ctx.tableSorts[key] ??
        (typeof props.defaultSortKey === "string"
          ? {
              key: props.defaultSortKey,
              dir: props.defaultSortDir === "desc" ? ("desc" as const) : ("asc" as const),
            }
          : undefined);
      if (sort) {
        rows = [...rows].sort((a, b) => {
          const av = a[sort.key];
          const bv = b[sort.key];
          const cmp =
            typeof av === "number" && typeof bv === "number"
              ? av - bv
              : String(av ?? "").localeCompare(String(bv ?? ""), undefined, { numeric: true });
          return sort.dir === "desc" ? -cmp : cmp;
        });
      }
      const keyedRows = withStableKeys(rows, (row) =>
        columns.map((col) => String(row[col.key] ?? "")).join("|"),
      );
      return (
        <View style={styles.tableCard}>
          {typeof props.caption === "string" ? (
            <View style={styles.tableCaption}>
              <MText variant="caption1" color="secondaryInk">
                {props.caption}
              </MText>
            </View>
          ) : null}
          <ScrollView horizontal showsHorizontalScrollIndicator={false}>
            <View>
              <View style={styles.tableHeaderRow}>
                {columns.map((col) => {
                  const isSorted = sort?.key === col.key;
                  const indicator = isSorted ? (sort.dir === "asc" ? " ↑" : " ↓") : "";
                  return (
                    <Pressable
                      key={col.key}
                      disabled={!col.sortable}
                      onPress={() => ctx.toggleTableSort(key, col.key)}
                      style={styles.tableCell}
                    >
                      <MText
                        variant="caption1"
                        weight="600"
                        color="secondaryInk"
                        style={col.align === "right" ? styles.alignRight : undefined}
                      >
                        {col.label}
                        {indicator}
                      </MText>
                    </Pressable>
                  );
                })}
              </View>
              {rows.length === 0 ? (
                <View style={styles.tableEmpty}>
                  <MText variant="footnote" color="secondaryInk">
                    {typeof props.emptyText === "string" ? props.emptyText : ctx.emptyTableLabel}
                  </MText>
                </View>
              ) : (
                keyedRows.map(({ key: rowKey, item: row }) => (
                  <View key={rowKey} style={styles.tableBodyRow}>
                    {columns.map((col) => {
                      const val = row[col.key];
                      return (
                        <View key={col.key} style={styles.tableCell}>
                          {col.format === "badge" &&
                          val !== null &&
                          val !== undefined &&
                          val !== "" ? (
                            <NativeBadge label={String(val)} variant="secondary" />
                          ) : (
                            <MText
                              variant="footnote"
                              style={[styles.tabular, col.align === "right" && styles.alignRight]}
                            >
                              {val === null || val === undefined ? "-" : String(val)}
                            </MText>
                          )}
                        </View>
                      );
                    })}
                  </View>
                ))
              )}
            </View>
          </ScrollView>
        </View>
      );
    }

    case "KeyValue": {
      const items = Array.isArray(props.items)
        ? (props.items as Array<{
            label: string;
            value: string | number;
            hint?: string;
            badge?: string;
            badgeVariant?: MatterJsonRenderBadgeVariant;
          }>)
        : [];
      return (
        <View style={styles.gapXs}>
          {withStableKeys(items, (item) => `${item.label}:${String(item.value)}`).map(
            ({ key: itemKey, item }) => (
              <View key={itemKey} style={styles.kvRow}>
                <View style={{ flex: 1 }}>
                  <MText variant="footnote" color="secondaryInk">
                    {item.label}
                  </MText>
                  {item.hint ? (
                    <MText variant="caption2" color="secondaryInk">
                      {item.hint}
                    </MText>
                  ) : null}
                </View>
                <View style={styles.rowWrap}>
                  <MText variant="footnote" weight="600" style={styles.tabular}>
                    {String(item.value)}
                  </MText>
                  {item.badge ? (
                    <NativeBadge label={item.badge} variant={item.badgeVariant} />
                  ) : null}
                </View>
              </View>
            ),
          )}
        </View>
      );
    }

    case "Badge":
      return (
        <View style={{ alignSelf: "flex-start" }}>
          <NativeBadge
            label={String(props.label ?? "")}
            variant={props.variant as MatterJsonRenderBadgeVariant | undefined}
          />
        </View>
      );

    case "Progress": {
      const max = Number(props.max) > 0 ? Number(props.max) : 100;
      const pct = Math.max(0, Math.min(100, (Number(props.value) / max) * 100));
      const fill =
        props.variant === "success"
          ? MatterColors.green
          : props.variant === "warning"
            ? MatterColors.orange
            : props.variant === "error"
              ? MatterColors.errorInk
              : ctx.tint;
      return (
        <View style={styles.gapXs}>
          {props.label || props.showValue !== false ? (
            <View style={styles.spaceBetween}>
              <MText variant="footnote" weight="600">
                {typeof props.label === "string" ? props.label : ""}
              </MText>
              {props.showValue !== false ? (
                <MText variant="caption1" color="secondaryInk" style={styles.tabular}>
                  {Math.round(pct)}%
                </MText>
              ) : null}
            </View>
          ) : null}
          <View style={styles.progressTrack}>
            <View style={[styles.progressFill, { width: `${pct}%`, backgroundColor: fill }]} />
          </View>
        </View>
      );
    }

    case "Callout": {
      const variant = props.variant ?? "info";
      const borderColor =
        variant === "success"
          ? MatterColors.green
          : variant === "warning"
            ? MatterColors.orange
            : variant === "destructive"
              ? MatterColors.errorInk
              : MatterColors.blue;
      return (
        <View style={[styles.callout, { borderLeftColor: borderColor }]}>
          {typeof props.title === "string" ? (
            <MText variant="footnote" weight="600">
              {props.title}
            </MText>
          ) : null}
          <MText variant="footnote" color="secondaryInk">
            {String(props.body ?? "")}
          </MText>
        </View>
      );
    }

    case "BarChart":
    case "LineChart":
    case "AreaChart":
    case "PieChart":
      return <NativeChart type={element.type} props={props} />;

    case "Select":
    case "SegmentedControl": {
      const options = Array.isArray(props.options)
        ? (props.options as Array<{ value: string; label: string }>)
        : [];
      const bindPath = bindings?.value;
      const current =
        (bindPath ? String(getByPath(ctx.state, bindPath) ?? "") : ctx.localTabs[key]) ||
        (typeof props.value === "string" ? props.value : "") ||
        (options[0]?.value ?? "");
      return (
        <View style={styles.gapXs}>
          {typeof props.label === "string" ? (
            <MText variant="caption1" weight="600" color="secondaryInk">
              {props.label}
            </MText>
          ) : null}
          <ScrollView horizontal showsHorizontalScrollIndicator={false}>
            <View style={styles.tabBar}>
              {options.map((opt) => {
                const selected = opt.value === current;
                return (
                  <Pressable
                    key={opt.value}
                    accessibilityRole="button"
                    accessibilityState={{ selected }}
                    onPress={() => {
                      if (bindPath) ctx.setStateValue(bindPath, opt.value);
                      else ctx.setLocalTab(key, opt.value);
                      if (element.on?.change) {
                        ctx.runActions(
                          element.on.change,
                          scope.repeatItem,
                          scope.repeatIndex,
                          scope.repeatBasePath,
                        );
                      }
                    }}
                    style={[styles.tabPill, selected && styles.tabPillActive]}
                  >
                    <MText variant="footnote" weight={selected ? "600" : "400"}>
                      {opt.label}
                    </MText>
                  </Pressable>
                );
              })}
            </View>
          </ScrollView>
        </View>
      );
    }

    case "SearchInput": {
      const bindPath = bindings?.value;
      const value = String((bindPath ? getByPath(ctx.state, bindPath) : props.value) ?? "");
      return (
        <View style={styles.gapXs}>
          {typeof props.label === "string" ? (
            <MText variant="caption1" weight="600" color="secondaryInk">
              {props.label}
            </MText>
          ) : null}
          <TextInput
            accessibilityLabel={
              typeof props.label === "string"
                ? props.label
                : typeof props.placeholder === "string"
                  ? props.placeholder
                  : ctx.searchPlaceholder
            }
            placeholder={
              typeof props.placeholder === "string" ? props.placeholder : ctx.searchPlaceholder
            }
            placeholderTextColor={MatterColors.placeholder}
            value={value}
            onChangeText={(next) => {
              if (bindPath) ctx.setStateValue(bindPath, next);
              if (element.on?.change) {
                ctx.runActions(
                  element.on.change,
                  scope.repeatItem,
                  scope.repeatIndex,
                  scope.repeatBasePath,
                );
              }
            }}
            style={styles.searchInput}
          />
        </View>
      );
    }

    case "Toggle": {
      const bindPath = bindings?.checked;
      const checked = Boolean(bindPath ? getByPath(ctx.state, bindPath) : props.checked);
      return (
        <View style={styles.toggleRow}>
          <View style={{ flex: 1, gap: 2 }}>
            <MText variant="footnote" weight="600">
              {String(props.label ?? "")}
            </MText>
            {typeof props.description === "string" ? (
              <MText variant="caption1" color="secondaryInk">
                {props.description}
              </MText>
            ) : null}
          </View>
          <Switch
            value={checked}
            onValueChange={(next) => {
              if (bindPath) ctx.setStateValue(bindPath, next);
              if (element.on?.change) {
                ctx.runActions(
                  element.on.change,
                  scope.repeatItem,
                  scope.repeatIndex,
                  scope.repeatBasePath,
                );
              }
            }}
          />
        </View>
      );
    }

    case "Slider": {
      const min = Number(props.min ?? 0);
      const max = Number(props.max ?? 100);
      const step = Number(props.step ?? 1);
      const bindPath = bindings?.value;
      const current = Number((bindPath ? getByPath(ctx.state, bindPath) : props.value) ?? min);
      const pct = max > min ? Math.max(0, Math.min(100, ((current - min) / (max - min)) * 100)) : 0;
      const update = (next: number) => {
        const clamped = Math.max(min, Math.min(max, next));
        if (bindPath) ctx.setStateValue(bindPath, clamped);
        if (element.on?.change) {
          ctx.runActions(
            element.on.change,
            scope.repeatItem,
            scope.repeatIndex,
            scope.repeatBasePath,
          );
        }
      };
      return (
        <View style={styles.gapXs}>
          <View style={styles.spaceBetween}>
            <MText variant="footnote" weight="600">
              {typeof props.label === "string" ? props.label : ""}
            </MText>
            <MText variant="caption1" color="secondaryInk" style={styles.tabular}>
              {current}
              {typeof props.unit === "string" ? props.unit : ""}
            </MText>
          </View>
          <View style={styles.sliderRow}>
            <MButton
              size="small"
              variant="tinted"
              title="−"
              onPress={() => update(current - step)}
            />
            <View style={[styles.progressTrack, { flex: 1 }]}>
              <View
                style={[styles.progressFill, { width: `${pct}%`, backgroundColor: ctx.tint }]}
              />
            </View>
            <MButton
              size="small"
              variant="tinted"
              title="+"
              onPress={() => update(current + step)}
            />
          </View>
        </View>
      );
    }

    case "Button":
      return (
        <View style={{ alignSelf: "flex-start" }}>
          <MButton
            size={props.size === "sm" ? "small" : "large"}
            variant={
              props.variant === "default"
                ? "filled"
                : props.variant === "ghost"
                  ? "plain"
                  : "tinted"
            }
            title={String(props.label ?? "")}
            disabled={Boolean(props.disabled)}
            onPress={() => {
              if (element.on?.press) {
                ctx.runActions(
                  element.on.press,
                  scope.repeatItem,
                  scope.repeatIndex,
                  scope.repeatBasePath,
                );
              }
            }}
          />
        </View>
      );

    case "Heading": {
      const level = Number(props.level ?? 2);
      const variant = level === 1 ? "title2" : level === 2 ? "title3" : "headline";
      return (
        <MText variant={variant} weight="600">
          {String(props.text ?? "")}
        </MText>
      );
    }

    case "Text":
      return (
        <MText
          variant={
            props.variant === "lead"
              ? "body"
              : props.variant === "muted"
                ? "footnote"
                : "subheadline"
          }
          color={props.variant === "muted" || props.variant === "lead" ? "secondaryInk" : "label"}
        >
          {String(props.text ?? "")}
        </MText>
      );

    case "Link": {
      const href = String(props.href ?? "");
      if (!isSafeJsonRenderUrl(href)) {
        return (
          <MText variant="footnote" color="secondaryInk">
            {String(props.label ?? "")}
          </MText>
        );
      }
      return (
        <Pressable accessibilityRole="link" onPress={() => void Linking.openURL(href)}>
          <MText variant="subheadline" weight="600" style={{ color: ctx.tint }}>
            {String(props.label ?? "")} ↗
          </MText>
        </Pressable>
      );
    }

    case "List": {
      const items = Array.isArray(props.items) ? props.items : [];
      return (
        <View style={styles.gapXs}>
          {withStableKeys(items, (item) =>
            typeof item === "string"
              ? item
              : `${(item as { title: string; description?: string }).title}:${(item as { description?: string }).description ?? ""}`,
          ).map(({ key: itemKey, item }, idx) => {
            if (typeof item === "string") {
              return (
                <View key={itemKey} style={styles.kvRow}>
                  <MText variant="subheadline">
                    {props.ordered ? `${idx + 1}. ` : "• "}
                    {item}
                  </MText>
                </View>
              );
            }
            const obj = item as {
              title: string;
              description?: string;
              badge?: string;
              badgeVariant?: MatterJsonRenderBadgeVariant;
              checked?: boolean;
            };
            const prefix = obj.checked === true ? "✓ " : obj.checked === false ? "○ " : "";
            return (
              <View key={itemKey} style={styles.kvRow}>
                <View style={{ flex: 1, gap: 2 }}>
                  <MText variant="footnote" weight="600">
                    {prefix}
                    {obj.title}
                  </MText>
                  {obj.description ? (
                    <MText variant="caption1" color="secondaryInk">
                      {obj.description}
                    </MText>
                  ) : null}
                </View>
                {obj.badge ? <NativeBadge label={obj.badge} variant={obj.badgeVariant} /> : null}
              </View>
            );
          })}
        </View>
      );
    }

    case "TimelineItem": {
      const dotColor =
        props.status === "done"
          ? MatterColors.green
          : props.status === "active"
            ? ctx.tint
            : MatterColors.separator;
      return (
        <View style={styles.timelineRow}>
          <View style={[styles.timelineDot, { backgroundColor: dotColor }]} />
          <View style={{ flex: 1, gap: 2 }}>
            {typeof props.time === "string" ? (
              <MText variant="caption2" color="secondaryInk" style={styles.tabular}>
                {props.time}
              </MText>
            ) : null}
            <View style={styles.rowWrap}>
              <MText variant="footnote" weight="600">
                {String(props.title ?? "")}
              </MText>
              {typeof props.badge === "string" ? (
                <NativeBadge
                  label={props.badge}
                  variant={props.badgeVariant as MatterJsonRenderBadgeVariant | undefined}
                />
              ) : null}
            </View>
            {typeof props.description === "string" ? (
              <MText variant="caption1" color="secondaryInk">
                {props.description}
              </MText>
            ) : null}
          </View>
        </View>
      );
    }

    default:
      return null;
  }
}

function ValidMobileUiSpec({ spec }: { spec: Spec }) {
  const gt = useGT();
  const tint = useMatterTint();
  const initialState = useMemo(() => structuredClone(spec.state ?? {}), [spec]);
  const [state, setState] = useState<StateModel>(() => structuredClone(initialState));
  const [localTabs, setLocalTabs] = useState<Record<string, string>>({});
  const [tableSorts, setTableSorts] = useState<
    Record<string, { key: string; dir: "asc" | "desc" }>
  >({});

  const setStateValue = (path: string, value: unknown) => {
    setState((prev) => {
      const next = structuredClone(prev);
      setByPath(next, path, value);
      return next;
    });
  };

  const runActions = (
    onField: unknown,
    repeatItem?: unknown,
    repeatIndex?: number,
    repeatBasePath?: string,
  ) => {
    const list = Array.isArray(onField) ? onField : [onField];
    setState((prev) => {
      const next = structuredClone(prev);
      const visCtx = {
        stateModel: next,
        ...(repeatItem !== undefined ? { repeatItem } : {}),
        ...(repeatIndex !== undefined ? { repeatIndex } : {}),
        ...(repeatBasePath !== undefined ? { repeatBasePath } : {}),
      };
      for (const item of list) {
        if (!item || typeof item !== "object") continue;
        const binding = item as { action?: string; params?: Record<string, unknown> };
        const params = resolveElementProps(binding.params ?? {}, visCtx);
        if (binding.action === "setState" && typeof params.statePath === "string") {
          setByPath(next, params.statePath, params.value);
        } else if (binding.action === "toggleState" && typeof params.statePath === "string") {
          setByPath(next, params.statePath, !getByPath(next, params.statePath));
        } else if (binding.action === "resetState") {
          if (typeof params.statePath === "string") {
            setByPath(
              next,
              params.statePath,
              structuredClone(getByPath(initialState, params.statePath)),
            );
          } else {
            return structuredClone(initialState);
          }
        } else if (binding.action === "pushState" && typeof params.statePath === "string") {
          const existing = getByPath(next, params.statePath);
          setByPath(
            next,
            params.statePath,
            Array.isArray(existing) ? [...existing, params.value] : [params.value],
          );
        } else if (binding.action === "removeState" && typeof params.statePath === "string") {
          const existing = getByPath(next, params.statePath);
          if (Array.isArray(existing)) {
            setByPath(
              next,
              params.statePath,
              existing.filter((_, i) => i !== Number(params.index)),
            );
          }
        }
      }
      return next;
    });
  };

  const ctx: RenderContext = {
    state,
    initialState,
    setStateValue,
    runActions,
    localTabs,
    setLocalTab: (k, v) => setLocalTabs((prev) => ({ ...prev, [k]: v })),
    tableSorts,
    toggleTableSort: (k, colKey) =>
      setTableSorts((prev) => {
        const cur = prev[k];
        return {
          ...prev,
          [k]:
            cur && cur.key === colKey
              ? { key: colKey, dir: cur.dir === "asc" ? "desc" : "asc" }
              : { key: colKey, dir: "asc" },
        };
      }),
    tint,
    emptyTableLabel: gt`No matching rows`,
    searchPlaceholder: gt`Search…`,
  };

  return <View style={styles.root}>{renderElement(spec, spec.root, ctx)}</View>;
}

export function BotUiArtifactView({ content }: { readonly content: string }) {
  const gt = useGT();
  const validated = useMemo(() => parseAndValidateMatterUiSpec(content), [content]);
  if (!validated.ok) {
    return (
      <View style={[styles.callout, { borderLeftColor: MatterColors.errorInk }]}>
        <MText variant="footnote" weight="600" color="errorInk">
          {gt`Invalid Interactive UI spec`}
        </MText>
        <MText variant="caption1" color="secondaryInk">
          {validated.error}
        </MText>
      </View>
    );
  }
  return <ValidMobileUiSpec key={content} spec={validated.spec} />;
}

const styles = StyleSheet.create({
  root: { gap: 12 },
  page: { gap: 16 },
  pageHeader: {
    gap: 4,
    paddingBottom: 12,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: MatterColors.separator,
  },
  section: { gap: 10 },
  gapXs: { gap: 6 },
  gapSm: { gap: 8 },
  gapMd: { gap: 12 },
  rowWrap: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 8 },
  spaceBetween: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
  },
  card: {
    backgroundColor: MatterColors.groupedCell,
    borderRadius: 14,
    borderCurve: "continuous",
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: MatterColors.separator,
    padding: 14,
    gap: 10,
  },
  cardHeader: { flexDirection: "row", alignItems: "flex-start", gap: 8 },
  metricRow: {
    flexDirection: "row",
    alignItems: "baseline",
    justifyContent: "space-between",
    gap: 8,
    flexWrap: "wrap",
  },
  badge: { paddingHorizontal: 8, paddingVertical: 2, borderRadius: 6 },
  tabular: { fontVariant: ["tabular-nums"] },
  tabBar: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    padding: 4,
    borderRadius: 10,
    backgroundColor: MatterColors.fill,
  },
  tabPill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 7,
  },
  tabPillActive: {
    backgroundColor: MatterColors.groupedCell,
  },
  dividerRow: { flexDirection: "row", alignItems: "center", gap: 8 },
  dividerLine: {
    flex: 1,
    height: StyleSheet.hairlineWidth,
    backgroundColor: MatterColors.separator,
  },
  tableCard: {
    backgroundColor: MatterColors.groupedCell,
    borderRadius: 12,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: MatterColors.separator,
    overflow: "hidden",
  },
  tableCaption: {
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: MatterColors.separator,
  },
  tableHeaderRow: {
    flexDirection: "row",
    backgroundColor: MatterColors.secondaryFill,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: MatterColors.separator,
  },
  tableBodyRow: {
    flexDirection: "row",
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: MatterColors.separator,
  },
  tableCell: { minWidth: 96, paddingHorizontal: 12, paddingVertical: 8, justifyContent: "center" },
  tableEmpty: { padding: 16, alignItems: "center" },
  alignRight: { textAlign: "right" },
  kvRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 10,
    paddingHorizontal: 12,
    paddingVertical: 9,
    borderRadius: 10,
    backgroundColor: MatterColors.secondaryFill,
  },
  progressTrack: {
    height: 8,
    borderRadius: 999,
    backgroundColor: MatterColors.fill,
    overflow: "hidden",
  },
  progressFill: { height: "100%", borderRadius: 999 },
  callout: {
    padding: 12,
    borderRadius: 10,
    borderLeftWidth: 3,
    backgroundColor: MatterColors.secondaryFill,
    gap: 3,
  },
  searchInput: {
    height: 38,
    paddingHorizontal: 12,
    borderRadius: 10,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: MatterColors.separator,
    backgroundColor: MatterColors.groupedCell,
    color: MatterColors.label,
    fontSize: 15,
  },
  toggleRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 12,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 12,
    backgroundColor: MatterColors.groupedCell,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: MatterColors.separator,
  },
  sliderRow: { flexDirection: "row", alignItems: "center", gap: 10 },
  timelineRow: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: 10,
    paddingVertical: 8,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: MatterColors.separator,
  },
  timelineDot: { width: 9, height: 9, borderRadius: 5, marginTop: 5 },
  legend: { flexDirection: "row", flexWrap: "wrap", gap: 10 },
  legendItem: { flexDirection: "row", alignItems: "center", gap: 5 },
  legendDot: { width: 8, height: 8, borderRadius: 2 },
  axisRow: { flexDirection: "row", justifyContent: "space-between", paddingHorizontal: 6 },
});
