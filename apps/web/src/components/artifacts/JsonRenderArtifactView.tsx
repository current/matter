import { createStateStore, getByPath, type Spec } from "@json-render/core";
import { defineRegistry, JSONUIProvider, Renderer, useBoundProp } from "@json-render/react";
import {
  isSafeJsonRenderUrl,
  matterJsonRenderCatalog,
  parseAndValidateMatterUiSpec,
  type MatterJsonRenderBadgeVariant,
} from "@t3tools/shared/matterJsonRenderCatalog";
import { useGT } from "gt-react";
import {
  AlertTriangleIcon,
  ArrowDownIcon,
  ArrowUpDownIcon,
  ArrowUpIcon,
  CheckCircle2Icon,
  CircleIcon,
  ExternalLinkIcon,
  InfoIcon,
  MinusIcon,
  SearchIcon,
  TrendingDownIcon,
  TrendingUpIcon,
  XCircleIcon,
  XIcon,
} from "lucide-react";
import { createContext, use, useState, type ReactNode } from "react";
import {
  Area,
  AreaChart as RechartsAreaChart,
  Bar,
  BarChart as RechartsBarChart,
  CartesianGrid,
  Cell,
  Legend,
  Line,
  LineChart as RechartsLineChart,
  Pie,
  PieChart as RechartsPieChart,
  ResponsiveContainer,
  Tooltip as RechartsTooltip,
  XAxis,
  YAxis,
} from "recharts";

import { cn } from "../../lib/utils";
import { MatterSegmented } from "../matter/kit/MatterSegmented";
import { Alert, AlertDescription, AlertTitle } from "../ui/alert";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { InputGroup, InputGroupAddon, InputGroupInput } from "../ui/input-group";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { Separator } from "../ui/separator";
import { Switch } from "../ui/switch";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "../ui/table";

const CHART_COLORS = [
  "var(--chart-1, var(--mk-accent, #3478f6))",
  "var(--chart-2, var(--mk-success, #2f9e5a))",
  "var(--chart-3, var(--mk-warning, #c7782a))",
  "var(--chart-4, #8b5cf6)",
  "var(--chart-5, var(--mk-danger, #e5484d))",
  "var(--chart-6, #0891b2)",
] as const;

const GAP_CLASSES = {
  xs: "gap-1.5",
  sm: "gap-2.5",
  md: "gap-4",
  lg: "gap-6",
} as const;

const GRID_COL_CLASSES = {
  1: "grid-cols-1",
  2: "grid-cols-1 @md:grid-cols-2",
  3: "grid-cols-1 @md:grid-cols-2 @2xl:grid-cols-3",
  4: "grid-cols-1 @sm:grid-cols-2 @2xl:grid-cols-4",
} as const;

const ALIGN_CLASSES = {
  start: "items-start",
  center: "items-center",
  end: "items-end",
  stretch: "items-stretch",
} as const;

const JUSTIFY_CLASSES = {
  start: "justify-start",
  center: "justify-center",
  end: "justify-end",
  between: "justify-between",
} as const;

const CARD_PADDING = {
  sm: "p-3.5",
  md: "p-4",
  lg: "p-5",
} as const;

const TabsContext = createContext<string | null>(null);

function chartColor(index: number, explicit?: string): string {
  if (explicit && /^#[0-9a-fA-F]{3,8}$|^var\(--[a-zA-Z0-9_-]+\)$/.test(explicit.trim())) {
    return explicit.trim();
  }
  return CHART_COLORS[index % CHART_COLORS.length]!;
}

function mapBadgeVariant(variant?: MatterJsonRenderBadgeVariant) {
  switch (variant) {
    case "default":
    case "secondary":
    case "outline":
    case "info":
    case "success":
    case "warning":
    case "error":
    case "destructive":
      return variant;
    default:
      return "secondary" as const;
  }
}

function ChartFrame({
  title,
  description,
  height,
  children,
}: {
  title?: string | undefined;
  description?: string | undefined;
  height: number;
  children: ReactNode;
}) {
  return (
    <div className="flex min-w-0 flex-col gap-3 rounded-xl border bg-card p-4 text-card-foreground shadow-xs">
      {title || description ? (
        <div className="flex flex-col gap-0.5">
          {title ? <h3 className="text-sm font-semibold tracking-tight">{title}</h3> : null}
          {description ? <p className="text-xs text-muted-foreground">{description}</p> : null}
        </div>
      ) : null}
      <div className="w-full min-w-0 tabular-nums" style={{ height }}>
        {children}
      </div>
    </div>
  );
}

const TOOLTIP_CONTENT_STYLE = {
  backgroundColor: "var(--popover)",
  borderColor: "var(--border)",
  borderRadius: "8px",
  color: "var(--popover-foreground)",
  fontSize: "12px",
  boxShadow: "0 8px 24px -12px rgb(0 0 0 / 30%)",
} as const;

function withStableKeys<T>(items: readonly T[], baseKey: (item: T) => string) {
  const counts = new Map<string, number>();
  return items.map((item) => {
    const base = baseKey(item);
    const seen = counts.get(base) ?? 0;
    counts.set(base, seen + 1);
    return { key: seen === 0 ? base : `${base}#${seen}`, item };
  });
}

function DataTableView({
  caption,
  columns,
  rows,
  filterQuery,
  filterColumns,
  emptyText,
  defaultSortKey,
  defaultSortDir,
}: {
  caption?: string | undefined;
  columns: ReadonlyArray<{
    key: string;
    label: string;
    align?: "left" | "center" | "right" | undefined;
    format?: "text" | "number" | "badge" | undefined;
    sortable?: boolean | undefined;
  }>;
  rows: ReadonlyArray<Record<string, string | number | boolean | null | undefined>>;
  filterQuery?: string | undefined;
  filterColumns?: ReadonlyArray<string> | undefined;
  emptyText?: string | undefined;
  defaultSortKey?: string | undefined;
  defaultSortDir?: "asc" | "desc" | undefined;
  compact?: boolean | undefined;
}) {
  const gt = useGT();
  const [sort, setSort] = useState<{ key: string; dir: "asc" | "desc" } | null>(
    defaultSortKey ? { key: defaultSortKey, dir: defaultSortDir ?? "asc" } : null,
  );
  const query = (filterQuery ?? "").trim().toLowerCase();
  const activeFilterCols =
    filterColumns && filterColumns.length > 0 ? filterColumns : columns.map((col) => col.key);

  const filtered = query
    ? rows.filter((row) =>
        activeFilterCols.some((colKey) =>
          String(row[colKey] ?? "")
            .toLowerCase()
            .includes(query),
        ),
      )
    : [...rows];
  const visibleRows = sort
    ? filtered.toSorted((a, b) => {
        const av = a[sort.key];
        const bv = b[sort.key];
        const cmp =
          typeof av === "number" && typeof bv === "number"
            ? av - bv
            : String(av ?? "").localeCompare(String(bv ?? ""), undefined, { numeric: true });
        return sort.dir === "desc" ? -cmp : cmp;
      })
    : filtered;
  const keyedRows = withStableKeys(visibleRows, (row) =>
    columns.map((col) => String(row[col.key] ?? "")).join("|"),
  );

  const toggleSort = (key: string) => {
    setSort((prev) =>
      prev && prev.key === key
        ? { key, dir: prev.dir === "asc" ? "desc" : "asc" }
        : { key, dir: "asc" },
    );
  };

  return (
    <div className="overflow-hidden rounded-xl border bg-card text-card-foreground tabular-nums shadow-xs">
      {caption ? (
        <div className="border-b px-4 py-2.5 text-xs font-medium text-muted-foreground">
          {caption}
        </div>
      ) : null}
      <Table>
        <TableHeader>
          <TableRow>
            {columns.map((col) => {
              const alignClass =
                col.align === "right"
                  ? "text-right"
                  : col.align === "center"
                    ? "text-center"
                    : "text-left";
              const isSorted = sort?.key === col.key;
              return (
                <TableHead
                  key={col.key}
                  className={alignClass}
                  aria-sort={
                    isSorted ? (sort.dir === "asc" ? "ascending" : "descending") : undefined
                  }
                >
                  {col.sortable ? (
                    <button
                      type="button"
                      className={cn(
                        "inline-flex items-center gap-1 font-medium text-foreground hover:text-foreground/80",
                        col.align === "right" && "flex-row-reverse",
                      )}
                      onClick={() => toggleSort(col.key)}
                    >
                      <span>{col.label}</span>
                      {isSorted ? (
                        sort.dir === "asc" ? (
                          <ArrowUpIcon className="size-3" aria-hidden />
                        ) : (
                          <ArrowDownIcon className="size-3" aria-hidden />
                        )
                      ) : (
                        <ArrowUpDownIcon className="size-3 opacity-45" aria-hidden />
                      )}
                    </button>
                  ) : (
                    col.label
                  )}
                </TableHead>
              );
            })}
          </TableRow>
        </TableHeader>
        <TableBody>
          {keyedRows.length === 0 ? (
            <TableRow>
              <TableCell colSpan={Math.max(1, columns.length)}>
                <span className="block py-4 text-center text-muted-foreground">
                  {emptyText ?? gt`No matching rows`}
                </span>
              </TableCell>
            </TableRow>
          ) : (
            keyedRows.map(({ key: rowKey, item: row }) => (
              <TableRow key={rowKey}>
                {columns.map((col) => {
                  const raw = row[col.key];
                  const alignClass =
                    col.align === "right"
                      ? "text-right"
                      : col.align === "center"
                        ? "text-center"
                        : "text-left";
                  return (
                    <TableCell key={col.key} className={alignClass}>
                      {col.format === "badge" && raw !== null && raw !== undefined && raw !== "" ? (
                        <Badge variant="secondary" size="sm">
                          {String(raw)}
                        </Badge>
                      ) : raw === null || raw === undefined ? (
                        <span className="text-muted-foreground">-</span>
                      ) : (
                        String(raw)
                      )}
                    </TableCell>
                  );
                })}
              </TableRow>
            ))
          )}
        </TableBody>
      </Table>
    </div>
  );
}

const { registry: matterUiRegistry } = defineRegistry(matterJsonRenderCatalog, {
  components: {
    Page: ({ props, children }) => (
      <div className="flex min-w-0 flex-col gap-5">
        {props.title || props.subtitle || props.badge ? (
          <header className="flex flex-col gap-1.5 border-b pb-4">
            <div className="flex flex-wrap items-center gap-2.5">
              {props.title ? (
                <h1 className="text-xl font-semibold tracking-tight text-foreground">
                  {props.title}
                </h1>
              ) : null}
              {props.badge ? (
                <Badge variant={mapBadgeVariant(props.badgeVariant)}>{props.badge}</Badge>
              ) : null}
            </div>
            {props.subtitle ? (
              <p className="text-sm text-muted-foreground">{props.subtitle}</p>
            ) : null}
          </header>
        ) : null}
        {children}
      </div>
    ),

    Section: ({ props, children }) => (
      <section className="flex min-w-0 flex-col gap-3">
        {props.title || props.description ? (
          <div className="flex flex-col gap-0.5">
            {props.title ? (
              <h2 className="text-base font-semibold tracking-tight text-foreground">
                {props.title}
              </h2>
            ) : null}
            {props.description ? (
              <p className="text-xs text-muted-foreground">{props.description}</p>
            ) : null}
          </div>
        ) : null}
        {children}
      </section>
    ),

    Stack: ({ props, children }) => (
      <div
        className={cn(
          "flex min-w-0",
          props.direction === "horizontal" ? "flex-row" : "flex-col",
          GAP_CLASSES[props.gap ?? "md"],
          props.align
            ? ALIGN_CLASSES[props.align]
            : props.direction === "horizontal" && "items-center",
          props.justify && JUSTIFY_CLASSES[props.justify],
          props.wrap && "flex-wrap",
        )}
      >
        {children}
      </div>
    ),

    Grid: ({ props, children }) => (
      <div
        className={cn(
          "grid min-w-0",
          GRID_COL_CLASSES[props.columns ?? 2],
          GAP_CLASSES[props.gap ?? "md"],
        )}
      >
        {children}
      </div>
    ),

    Tabs: ({ props, children, bindings, emit }) => {
      const [boundValue, setBoundValue] = useBoundProp<string>(props.value, bindings?.value);
      const [localValue, setLocalValue] = useState(
        props.defaultValue ?? props.value ?? props.tabs[0]?.value ?? "",
      );
      const activeValue = bindings?.value
        ? (boundValue ?? props.defaultValue ?? props.tabs[0]?.value ?? "")
        : localValue;
      const selectTab = (next: string) => {
        if (bindings?.value) setBoundValue(next);
        else setLocalValue(next);
        emit("change");
      };
      return (
        <TabsContext value={activeValue}>
          <div className="flex min-w-0 flex-col gap-3.5">
            <div
              role="tablist"
              className="inline-flex flex-wrap items-center gap-1 self-start rounded-lg border bg-muted/40 p-1"
            >
              {props.tabs.map((tab) => {
                const selected = tab.value === activeValue;
                return (
                  <button
                    key={tab.value}
                    type="button"
                    role="tab"
                    aria-selected={selected}
                    onClick={() => selectTab(tab.value)}
                    className={cn(
                      "inline-flex cursor-pointer items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-colors outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
                      selected
                        ? "bg-background text-foreground shadow-xs"
                        : "text-muted-foreground hover:text-foreground",
                    )}
                  >
                    <span>{tab.label}</span>
                    {tab.badge ? (
                      <Badge variant="secondary" size="sm">
                        {tab.badge}
                      </Badge>
                    ) : null}
                  </button>
                );
              })}
            </div>
            {children}
          </div>
        </TabsContext>
      );
    },

    TabPanel: ({ props, children }) => {
      const activeTab = use(TabsContext);
      if (activeTab !== null && activeTab !== props.value) return null;
      return (
        <div role="tabpanel" className="flex min-w-0 flex-col gap-3.5">
          {children}
        </div>
      );
    },

    Divider: ({ props }) =>
      props.label ? (
        <div className="flex items-center gap-3 text-xs text-muted-foreground">
          <Separator className="flex-1" />
          <span className="shrink-0">{props.label}</span>
          <Separator className="flex-1" />
        </div>
      ) : (
        <Separator />
      ),

    Metric: ({ props }) => (
      <div className="flex min-w-0 flex-col gap-1 rounded-xl border bg-card px-4 py-3.5 text-card-foreground shadow-xs">
        <span className="text-xs font-medium text-muted-foreground">{props.label}</span>
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <span className="text-2xl font-semibold tracking-tight tabular-nums text-foreground">
            {props.value}
          </span>
          {props.delta ? (
            <Badge
              variant={
                props.trend === "up" ? "success" : props.trend === "down" ? "error" : "secondary"
              }
              size="sm"
            >
              {props.trend === "up" ? (
                <TrendingUpIcon className="size-3" aria-hidden />
              ) : props.trend === "down" ? (
                <TrendingDownIcon className="size-3" aria-hidden />
              ) : (
                <MinusIcon className="size-3" aria-hidden />
              )}
              <span className="tabular-nums">{props.delta}</span>
            </Badge>
          ) : null}
        </div>
        {props.helper ? (
          <span className="text-xs text-muted-foreground">{props.helper}</span>
        ) : null}
      </div>
    ),

    Card: ({ props, children }) => (
      <div
        className={cn(
          "flex min-w-0 flex-col gap-3 rounded-xl border bg-card text-card-foreground shadow-xs",
          CARD_PADDING[props.padding ?? "md"],
        )}
      >
        {props.title || props.description || props.badge ? (
          <div className="flex items-start justify-between gap-2">
            <div className="flex min-w-0 flex-col gap-0.5">
              {props.title ? (
                <h3 className="text-sm font-semibold tracking-tight text-foreground">
                  {props.title}
                </h3>
              ) : null}
              {props.description ? (
                <p className="text-xs text-muted-foreground">{props.description}</p>
              ) : null}
            </div>
            {props.badge ? (
              <Badge variant={mapBadgeVariant(props.badgeVariant)} size="sm">
                {props.badge}
              </Badge>
            ) : null}
          </div>
        ) : null}
        {children}
      </div>
    ),

    Table: ({ props }) => <DataTableView {...props} />,

    KeyValue: ({ props }) => (
      <dl
        className={cn(
          "grid gap-2",
          props.columns === 2 ? "grid-cols-1 @md:grid-cols-2" : "grid-cols-1",
        )}
      >
        {withStableKeys(props.items, (item) => `${item.label}:${String(item.value)}`).map(
          ({ key: itemKey, item }) => (
            <div
              key={itemKey}
              className="flex items-center justify-between gap-3 rounded-lg border bg-muted/25 px-3 py-2"
            >
              <div className="flex min-w-0 flex-col">
                <dt className="truncate text-xs text-muted-foreground">{item.label}</dt>
                {item.hint ? (
                  <span className="text-2xs text-muted-foreground/80">{item.hint}</span>
                ) : null}
              </div>
              <dd className="flex shrink-0 items-center gap-1.5 text-xs font-semibold tabular-nums text-foreground">
                <span>{item.value}</span>
                {item.badge ? (
                  <Badge variant={mapBadgeVariant(item.badgeVariant)} size="sm">
                    {item.badge}
                  </Badge>
                ) : null}
              </dd>
            </div>
          ),
        )}
      </dl>
    ),

    Badge: ({ props }) => <Badge variant={mapBadgeVariant(props.variant)}>{props.label}</Badge>,

    Progress: ({ props }) => {
      const max = props.max && props.max > 0 ? props.max : 100;
      const pct = Math.max(0, Math.min(100, (props.value / max) * 100));
      const fillClass =
        props.variant === "success"
          ? "bg-success"
          : props.variant === "warning"
            ? "bg-warning"
            : props.variant === "error"
              ? "bg-destructive"
              : "bg-primary";
      return (
        <div className="flex flex-col gap-1.5">
          {props.label || props.showValue !== false ? (
            <div className="flex items-center justify-between gap-2 text-xs">
              <span className="font-medium text-foreground">{props.label ?? ""}</span>
              {props.showValue !== false ? (
                <span className="tabular-nums text-muted-foreground">{Math.round(pct)}%</span>
              ) : null}
            </div>
          ) : null}
          <div
            role="progressbar"
            aria-valuenow={Math.round(props.value)}
            aria-valuemin={0}
            aria-valuemax={Math.round(max)}
            aria-label={props.label}
            className="h-2 w-full overflow-hidden rounded-full bg-muted"
          >
            <div className={cn("h-full rounded-full", fillClass)} style={{ width: `${pct}%` }} />
          </div>
        </div>
      );
    },

    Callout: ({ props }) => {
      const variant = props.variant ?? "info";
      const alertVariant = variant === "destructive" ? "error" : variant;
      const Icon =
        variant === "success"
          ? CheckCircle2Icon
          : variant === "warning"
            ? AlertTriangleIcon
            : variant === "destructive"
              ? XCircleIcon
              : InfoIcon;
      return (
        <Alert variant={alertVariant} controlAlignment="first-line">
          <Icon aria-hidden />
          {props.title ? <AlertTitle>{props.title}</AlertTitle> : null}
          <AlertDescription>{props.body}</AlertDescription>
        </Alert>
      );
    },

    BarChart: ({ props }) => {
      const height = props.height ?? 240;
      return (
        <ChartFrame title={props.title} description={props.description} height={height}>
          <ResponsiveContainer width="100%" height="100%" minWidth={0}>
            <RechartsBarChart data={props.data} margin={{ top: 8, right: 8, left: -12, bottom: 0 }}>
              {props.showGrid !== false ? (
                <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" vertical={false} />
              ) : null}
              <XAxis
                dataKey={props.xKey}
                tick={{ fill: "var(--muted-foreground)", fontSize: 11 }}
                axisLine={{ stroke: "var(--border)" }}
                tickLine={false}
              />
              <YAxis
                tick={{ fill: "var(--muted-foreground)", fontSize: 11 }}
                axisLine={false}
                tickLine={false}
              />
              <RechartsTooltip contentStyle={TOOLTIP_CONTENT_STYLE} />
              {props.showLegend !== false && props.series.length > 1 ? (
                <Legend wrapperStyle={{ fontSize: "12px" }} />
              ) : null}
              {props.series.map((s, idx) => (
                <Bar
                  key={s.key}
                  dataKey={s.key}
                  name={s.label ?? s.key}
                  {...(props.stacked ? { stackId: "stack" } : {})}
                  fill={chartColor(idx, s.color)}
                  radius={[4, 4, 0, 0]}
                  isAnimationActive={false}
                />
              ))}
            </RechartsBarChart>
          </ResponsiveContainer>
        </ChartFrame>
      );
    },

    LineChart: ({ props }) => {
      const height = props.height ?? 240;
      return (
        <ChartFrame title={props.title} description={props.description} height={height}>
          <ResponsiveContainer width="100%" height="100%" minWidth={0}>
            <RechartsLineChart
              data={props.data}
              margin={{ top: 8, right: 8, left: -12, bottom: 0 }}
            >
              {props.showGrid !== false ? (
                <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" vertical={false} />
              ) : null}
              <XAxis
                dataKey={props.xKey}
                tick={{ fill: "var(--muted-foreground)", fontSize: 11 }}
                axisLine={{ stroke: "var(--border)" }}
                tickLine={false}
              />
              <YAxis
                tick={{ fill: "var(--muted-foreground)", fontSize: 11 }}
                axisLine={false}
                tickLine={false}
              />
              <RechartsTooltip contentStyle={TOOLTIP_CONTENT_STYLE} />
              {props.showLegend !== false && props.series.length > 1 ? (
                <Legend wrapperStyle={{ fontSize: "12px" }} />
              ) : null}
              {props.series.map((s, idx) => (
                <Line
                  key={s.key}
                  type={props.smooth === false ? "linear" : "monotone"}
                  dataKey={s.key}
                  name={s.label ?? s.key}
                  stroke={chartColor(idx, s.color)}
                  strokeWidth={2}
                  dot={{ r: 3 }}
                  isAnimationActive={false}
                />
              ))}
            </RechartsLineChart>
          </ResponsiveContainer>
        </ChartFrame>
      );
    },

    AreaChart: ({ props }) => {
      const height = props.height ?? 240;
      return (
        <ChartFrame title={props.title} description={props.description} height={height}>
          <ResponsiveContainer width="100%" height="100%" minWidth={0}>
            <RechartsAreaChart
              data={props.data}
              margin={{ top: 8, right: 8, left: -12, bottom: 0 }}
            >
              {props.showGrid !== false ? (
                <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" vertical={false} />
              ) : null}
              <XAxis
                dataKey={props.xKey}
                tick={{ fill: "var(--muted-foreground)", fontSize: 11 }}
                axisLine={{ stroke: "var(--border)" }}
                tickLine={false}
              />
              <YAxis
                tick={{ fill: "var(--muted-foreground)", fontSize: 11 }}
                axisLine={false}
                tickLine={false}
              />
              <RechartsTooltip contentStyle={TOOLTIP_CONTENT_STYLE} />
              {props.showLegend !== false && props.series.length > 1 ? (
                <Legend wrapperStyle={{ fontSize: "12px" }} />
              ) : null}
              {props.series.map((s, idx) => {
                const color = chartColor(idx, s.color);
                return (
                  <Area
                    key={s.key}
                    type="monotone"
                    dataKey={s.key}
                    name={s.label ?? s.key}
                    {...(props.stacked ? { stackId: "stack" } : {})}
                    stroke={color}
                    fill={color}
                    fillOpacity={0.18}
                    strokeWidth={2}
                    isAnimationActive={false}
                  />
                );
              })}
            </RechartsAreaChart>
          </ResponsiveContainer>
        </ChartFrame>
      );
    },

    PieChart: ({ props }) => {
      const height = props.height ?? 240;
      return (
        <ChartFrame title={props.title} description={props.description} height={height}>
          <ResponsiveContainer width="100%" height="100%" minWidth={0}>
            <RechartsPieChart>
              <RechartsTooltip contentStyle={TOOLTIP_CONTENT_STYLE} />
              {props.showLegend !== false ? <Legend wrapperStyle={{ fontSize: "12px" }} /> : null}
              <Pie
                data={props.data}
                dataKey="value"
                nameKey="name"
                cx="50%"
                cy="50%"
                innerRadius={props.donut ? "55%" : 0}
                outerRadius="80%"
                paddingAngle={2}
                isAnimationActive={false}
              >
                {withStableKeys(props.data, (entry) => entry.name).map(
                  ({ key: cellKey, item: entry }, idx) => (
                    <Cell key={cellKey} fill={chartColor(idx, entry.color)} />
                  ),
                )}
              </Pie>
            </RechartsPieChart>
          </ResponsiveContainer>
        </ChartFrame>
      );
    },

    Select: ({ props, bindings, emit }) => {
      const [bound, setBound] = useBoundProp<string>(props.value, bindings?.value);
      const [local, setLocal] = useState(props.value ?? props.options[0]?.value ?? "");
      const value = bindings?.value ? (bound ?? "") : local;
      return (
        <div className="flex min-w-0 flex-col gap-1.5">
          {props.label ? (
            <span className="text-xs font-medium text-foreground">{props.label}</span>
          ) : null}
          <Select
            items={props.options}
            value={value}
            onValueChange={(next) => {
              if (next === null) return;
              if (bindings?.value) setBound(next);
              else setLocal(next);
              emit("change");
            }}
          >
            <SelectTrigger size="sm" aria-label={props.label ?? props.placeholder}>
              <SelectValue placeholder={props.placeholder} />
            </SelectTrigger>
            <SelectPopup>
              {props.options.map((opt) => (
                <SelectItem key={opt.value} value={opt.value}>
                  {opt.label}
                </SelectItem>
              ))}
            </SelectPopup>
          </Select>
        </div>
      );
    },

    SegmentedControl: ({ props, bindings, emit }) => {
      const gt = useGT();
      const [bound, setBound] = useBoundProp<string>(props.value, bindings?.value);
      const [local, setLocal] = useState(props.value ?? props.options[0]?.value ?? "");
      const value = bindings?.value ? (bound ?? props.options[0]?.value ?? "") : local;
      return (
        <div className="flex min-w-0 flex-col gap-1.5">
          {props.label ? (
            <span className="text-xs font-medium text-foreground">{props.label}</span>
          ) : null}
          <MatterSegmented
            label={props.label ?? gt`Options`}
            value={value}
            options={props.options}
            onChange={(next) => {
              if (bindings?.value) setBound(next);
              else setLocal(next);
              emit("change");
            }}
          />
        </div>
      );
    },

    SearchInput: ({ props, bindings, emit }) => {
      const gt = useGT();
      const [bound, setBound] = useBoundProp<string>(props.value, bindings?.value);
      const [local, setLocal] = useState(props.value ?? "");
      const value = bindings?.value ? (bound ?? "") : local;
      const update = (next: string) => {
        if (bindings?.value) setBound(next);
        else setLocal(next);
        emit("change");
      };
      return (
        <div className="flex min-w-0 flex-col gap-1.5">
          {props.label ? (
            <span className="text-xs font-medium text-foreground">{props.label}</span>
          ) : null}
          <InputGroup>
            <InputGroupAddon>
              <SearchIcon aria-hidden />
            </InputGroupAddon>
            <InputGroupInput
              type="search"
              size="sm"
              aria-label={props.label ?? props.placeholder ?? gt`Search`}
              placeholder={props.placeholder ?? gt`Search…`}
              value={value}
              onChange={(event) => update(event.target.value)}
            />
            {value ? (
              <InputGroupAddon align="inline-end">
                <Button
                  size="icon-xs"
                  variant="ghost-muted"
                  aria-label={gt`Clear search`}
                  onClick={() => update("")}
                >
                  <XIcon />
                </Button>
              </InputGroupAddon>
            ) : null}
          </InputGroup>
        </div>
      );
    },

    Toggle: ({ props, bindings, emit }) => {
      const [bound, setBound] = useBoundProp<boolean>(props.checked, bindings?.checked);
      const [local, setLocal] = useState(Boolean(props.checked));
      const checked = bindings?.checked ? Boolean(bound) : local;
      return (
        <label className="flex cursor-pointer items-center justify-between gap-3 rounded-xl border bg-card px-3.5 py-2.5 text-card-foreground">
          <span className="flex min-w-0 flex-col gap-0.5">
            <span className="text-xs font-medium text-foreground">{props.label}</span>
            {props.description ? (
              <span className="text-2xs text-muted-foreground">{props.description}</span>
            ) : null}
          </span>
          <Switch
            size="sm"
            checked={checked}
            onCheckedChange={(next) => {
              if (bindings?.checked) setBound(next);
              else setLocal(next);
              emit("change");
            }}
          />
        </label>
      );
    },

    Slider: ({ props, bindings, emit }) => {
      const min = props.min ?? 0;
      const max = props.max ?? 100;
      const step = props.step ?? 1;
      const [bound, setBound] = useBoundProp<number>(props.value, bindings?.value);
      const [local, setLocal] = useState(props.value ?? min);
      const value = bindings?.value ? (bound ?? min) : local;
      return (
        <label className="flex min-w-0 flex-col gap-1.5">
          <div className="flex items-center justify-between gap-2 text-xs">
            <span className="font-medium text-foreground">{props.label ?? ""}</span>
            <span className="tabular-nums text-muted-foreground">
              {value}
              {props.unit ?? ""}
            </span>
          </div>
          <input
            type="range"
            min={min}
            max={max}
            step={step}
            value={value}
            aria-label={props.label}
            className="w-full accent-primary"
            onChange={(event) => {
              const next = Number(event.target.value);
              if (bindings?.value) setBound(next);
              else setLocal(next);
              emit("change");
            }}
          />
        </label>
      );
    },

    Button: ({ props, emit }) => (
      <Button
        size={props.size === "sm" ? "sm" : "default"}
        variant={props.variant ?? "default"}
        disabled={props.disabled}
        onClick={() => emit("press")}
      >
        {props.label}
      </Button>
    ),

    Heading: ({ props }) => {
      const level = props.level ?? 2;
      if (level === 1) {
        return (
          <h1 className="text-xl font-semibold tracking-tight text-foreground">{props.text}</h1>
        );
      }
      if (level === 2) {
        return (
          <h2 className="text-base font-semibold tracking-tight text-foreground">{props.text}</h2>
        );
      }
      if (level === 3) {
        return (
          <h3 className="text-sm font-semibold tracking-tight text-foreground">{props.text}</h3>
        );
      }
      return <h4 className="text-xs font-semibold tracking-tight text-foreground">{props.text}</h4>;
    },

    Text: ({ props }) => (
      <p
        className={cn(
          props.variant === "muted"
            ? "text-xs leading-relaxed text-muted-foreground"
            : props.variant === "lead"
              ? "text-base leading-relaxed text-muted-foreground"
              : props.variant === "mono"
                ? "font-mono text-xs leading-relaxed text-foreground"
                : "text-sm leading-relaxed text-foreground",
        )}
      >
        {props.text}
      </p>
    ),

    Link: ({ props }) => {
      if (!isSafeJsonRenderUrl(props.href)) {
        return <span className="text-xs text-muted-foreground">{props.label}</span>;
      }
      return (
        <a
          href={props.href}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex items-center gap-1.5 text-sm font-medium text-primary hover:underline"
        >
          <span>{props.label}</span>
          <ExternalLinkIcon className="size-3.5 shrink-0" aria-hidden />
        </a>
      );
    },

    List: ({ props }) => {
      const Tag = props.ordered ? "ol" : "ul";
      return (
        <Tag className={cn("flex flex-col gap-2", props.ordered && "list-decimal ps-4")}>
          {withStableKeys(props.items, (item) =>
            typeof item === "string" ? item : `${item.title}:${item.description ?? ""}`,
          ).map(({ key: itemKey, item }) => {
            if (typeof item === "string") {
              return (
                <li
                  key={itemKey}
                  className="rounded-lg border bg-muted/25 px-3 py-2 text-sm text-foreground"
                >
                  {item}
                </li>
              );
            }
            return (
              <li
                key={itemKey}
                className="flex items-start justify-between gap-3 rounded-lg border bg-muted/25 px-3 py-2"
              >
                <div className="flex min-w-0 items-start gap-2">
                  {item.checked !== undefined ? (
                    item.checked ? (
                      <CheckCircle2Icon
                        className="mt-0.5 size-4 shrink-0 text-success"
                        aria-hidden
                      />
                    ) : (
                      <CircleIcon
                        className="mt-0.5 size-4 shrink-0 text-muted-foreground"
                        aria-hidden
                      />
                    )
                  ) : null}
                  <div className="flex min-w-0 flex-col gap-0.5">
                    <span
                      className={cn(
                        "text-sm font-medium text-foreground",
                        item.checked && "line-through text-muted-foreground",
                      )}
                    >
                      {item.title}
                    </span>
                    {item.description ? (
                      <span className="text-xs text-muted-foreground">{item.description}</span>
                    ) : null}
                  </div>
                </div>
                {item.badge ? (
                  <Badge variant={mapBadgeVariant(item.badgeVariant)} size="sm">
                    {item.badge}
                  </Badge>
                ) : null}
              </li>
            );
          })}
        </Tag>
      );
    },

    TimelineItem: ({ props }) => (
      <div className="flex items-start gap-3 border-b py-2.5 last:border-b-0">
        <span
          aria-hidden
          className={cn(
            "mt-1.5 size-2.5 shrink-0 rounded-full",
            props.status === "done"
              ? "bg-success"
              : props.status === "active"
                ? "bg-primary"
                : "bg-muted-foreground/40",
          )}
        />
        <div className="flex min-w-0 flex-1 flex-col gap-0.5">
          {props.time ? (
            <span className="text-2xs font-medium tabular-nums text-muted-foreground">
              {props.time}
            </span>
          ) : null}
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-sm font-medium text-foreground">{props.title}</span>
            {props.badge ? (
              <Badge variant={mapBadgeVariant(props.badgeVariant)} size="sm">
                {props.badge}
              </Badge>
            ) : null}
          </div>
          {props.description ? (
            <p className="text-xs text-muted-foreground">{props.description}</p>
          ) : null}
        </div>
      </div>
    ),
  },
  actions: {
    toggleState: async () => {},
    resetState: async () => {},
  },
});

function ValidSpecView({ spec }: { spec: Spec }) {
  const [initialSnapshot] = useState(() => structuredClone(spec.state ?? {}));
  const [store] = useState(() => createStateStore(structuredClone(initialSnapshot)));
  const handlers = {
    toggleState: async (params: Record<string, unknown>) => {
      const statePath = typeof params.statePath === "string" ? params.statePath : null;
      if (!statePath) return;
      store.set(statePath, !store.get(statePath));
    },
    resetState: async (params: Record<string, unknown>) => {
      const statePath = typeof params.statePath === "string" ? params.statePath : null;
      if (statePath) {
        store.set(statePath, structuredClone(getByPath(initialSnapshot, statePath)));
        return;
      }
      const updates: Record<string, unknown> = {};
      for (const key of Object.keys(store.getSnapshot())) {
        updates[`/${key}`] = structuredClone(initialSnapshot[key]);
      }
      for (const [key, val] of Object.entries(initialSnapshot)) {
        updates[`/${key}`] = structuredClone(val);
      }
      store.update(updates);
    },
  };

  return (
    <div
      data-matter-artifact-content=""
      data-matter-ui-artifact=""
      className="@container scrollbar-gutter-both min-h-0 flex-1 overflow-auto px-5 py-5 select-text"
    >
      <div className="mx-auto w-full max-w-4xl">
        <JSONUIProvider registry={matterUiRegistry} store={store} handlers={handlers}>
          <Renderer spec={spec} registry={matterUiRegistry} />
        </JSONUIProvider>
      </div>
    </div>
  );
}

export function JsonRenderArtifactView({ content }: { content: string }) {
  const gt = useGT();
  const validated = parseAndValidateMatterUiSpec(content);
  if (!validated.ok) {
    return (
      <div className="min-h-0 flex-1 overflow-auto p-5">
        <Alert variant="error" controlAlignment="first-line">
          <XCircleIcon aria-hidden />
          <AlertTitle>{gt`Invalid Interactive UI spec`}</AlertTitle>
          <AlertDescription>{validated.error}</AlertDescription>
        </Alert>
      </div>
    );
  }
  return <ValidSpecView key={content} spec={validated.spec} />;
}
