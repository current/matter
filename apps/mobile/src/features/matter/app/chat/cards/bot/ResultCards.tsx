/* oxlint-disable react/no-array-index-key -- Card payload rows carry no ids; a new revision replaces the whole list. */
import {
  cardFileName,
  chartPaths,
  contactText,
  contactVCard,
  flightIcs,
  flightStatusTone,
  formatPrice,
  parseCardDate,
  placeDirectionsUrl,
  recipeIngredientsText,
  reservationIcs,
  sameClock,
  shipmentSteps,
  sparklinePoints,
  telUrl,
  forecastTemperature,
  forecastTemperatureBound,
  weatherDisplay,
  weatherGlyph,
  type CardTone,
  type WeatherGlyph,
} from "@t3tools/client-runtime/matter/bot-cards";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { MatterBotArtifact } from "@t3tools/contracts/matterBotArtifacts";
import type {
  MatterBotFlightEnd,
  MatterBotTableColumn,
  MatterBotWeatherCondition,
} from "@t3tools/contracts/matterBotCards";
import * as Clipboard from "expo-clipboard";
import type { SFSymbol } from "expo-symbols";
import { useGT, part, plural } from "gt-react-native";
import { useEffect, useState, type ReactElement } from "react";
import { Pressable, ScrollView, StyleSheet, View } from "react-native";
import Svg, { Line, Path, Polyline } from "react-native-svg";

import { botArtifacts } from "../../../api/matterBotArtifacts";
import { useMatterRootNavigation } from "../../../navigation/matterRoutes";
import { selectionHaptic, successHaptic, tapHaptic } from "../../../ui/haptics";
import { artifactIcons } from "../../../bots/artifactIcons";
import { MRowTile } from "../../../ui/MList";
import { MMeasured } from "../../../ui/MMeasured";
import { MSymbol } from "../../../ui/MSymbol";
import { MText } from "../../../ui/MText";
import {
  MatterColors,
  useAccessibilityTextSize,
  useMatterGlyphScale,
  useMatterTint,
} from "../../../ui/tokens";
import { CardRow, CardSeparator } from "../cardSurface";
import {
  CardButtons,
  CardField,
  CardActions,
  CardLinkButton,
  CardMeta,
  formatDateRange,
  RemoteImage,
  StatusPill,
  TONE_INK,
  type BotCardViewProps,
  keepTogether,
  META_SEPARATOR,
  MetaText,
} from "./botCardParts";
import { openCardUrl, shareCardFile } from "./cardFiles";

type Gt = ReturnType<typeof useGT>;

export const hostOf = (url: string) => {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return url;
  }
};

/** Stars as words VoiceOver reads, drawn as SF stars. */
export function RatingLine(props: { readonly value: number; readonly count?: number | undefined }) {
  const gt = useGT();
  const scale = Math.min(useMatterGlyphScale(), 1.6);
  const shown = Math.round(props.value * 10) / 10;
  const label =
    props.count !== undefined
      ? gt`${plural({ count: props.count }, { one: part`Rated ${{ rating: shown }} out of 5 from ${{ reviews: props.count.toLocaleString() }} review`, other: part`Rated ${{ rating: shown }} out of 5 from ${{ reviews: props.count.toLocaleString() }} reviews` })}`
      : gt`Rated ${{ rating: shown }} out of 5`;
  return (
    <View accessible accessibilityLabel={label} style={styles.rating}>
      <MSymbol name="star.fill" size={12 * scale} tintColor={MatterColors.orange} />
      <MText variant="footnote" weight="600" tabular>
        {shown.toFixed(1)}
      </MText>
      {props.count !== undefined ? (
        <MText variant="footnote" color="secondaryInk" tabular>
          {`(${props.count.toLocaleString()})`}
        </MText>
      ) : null}
    </View>
  );
}

/** Copies a value with a haptic, and says so in its title for a moment. */
export function useCopy(): [copied: string | null, copy: (key: string, value: string) => void] {
  const [copied, setCopied] = useState<string | null>(null);
  return [
    copied,
    (key, value) => {
      void Clipboard.setStringAsync(value);
      successHaptic();
      setCopied(key);
      setTimeout(() => setCopied((current) => (current === key ? null : current)), 1500);
    },
  ];
}

const formatDateValue = (value: string, withTime = true) => {
  const parsed = parseCardDate(value);
  if (!parsed) return value;
  return parsed.date.toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    ...(parsed.date.getFullYear() === new Date().getFullYear() ? {} : { year: "numeric" }),
    ...(parsed.dateOnly || !withTime ? {} : { hour: "numeric", minute: "2-digit" }),
  });
};

// ── Table ──────────────────────────────────────────────────────────────────────────────────────

const COLLAPSED_ROWS = 8;

function tableCell(
  column: MatterBotTableColumn,
  value: string | number | null | undefined,
): string {
  if (value === null || value === undefined || value === "") return "–";
  if (column.kind === "money" && typeof value === "number")
    return value.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  if (column.kind === "number" && typeof value === "number") return value.toLocaleString();
  if (column.kind === "date" && typeof value === "string") return formatDateValue(value);
  if (column.kind === "link" && typeof value === "string") return hostOf(value);
  return String(value);
}

/** Rows the bot found: a grid that scrolls sideways when its columns outgrow the card. */
export function TableCard({ card }: BotCardViewProps<"table">) {
  const gt = useGT();
  const tint = useMatterTint();
  const { columns, rows, caption } = card.payload;
  const [all, setAll] = useState(false);
  const shown = all ? rows : rows.slice(0, COLLAPSED_ROWS);
  const numeric = (column: MatterBotTableColumn) =>
    column.kind === "number" || column.kind === "money";
  const large = useAccessibilityTextSize();
  const wide = columns.length > 3 && !large;
  // A number column takes its widest cell's width in every row, so the figures line up.
  const [hugWidths, setHugWidths] = useState<Readonly<Record<string, number>>>({});
  const hugs = (column: MatterBotTableColumn) => !wide && numeric(column);
  const measured = (column: MatterBotTableColumn, cell: ReactElement) =>
    hugs(column) ? (
      <MMeasured
        onSize={(size) => {
          const width = Math.ceil(size.width);
          setHugWidths((known) =>
            width > (known[column.key] ?? 0) ? { ...known, [column.key]: width } : known,
          );
        }}
      >
        {cell}
      </MMeasured>
    ) : (
      cell
    );
  const cellStyle = (column: MatterBotTableColumn) => [
    wide ? styles.cellFixed : numeric(column) ? styles.cellHug : styles.cellFlex,
    numeric(column) ? styles.cellEnd : null,
    hugs(column) && hugWidths[column.key] ? { minWidth: hugWidths[column.key] } : null,
  ];
  // At accessibility sizes, rows stack their cells, as a grouped list does, so nothing breaks mid-word.
  const stacked = (
    <View>
      {shown.map((row, index) => (
        <View key={index}>
          {index > 0 ? <CardSeparator inset={0} /> : null}
          <View style={styles.stackedRow}>
            {columns.map((column, at) => {
              const text = tableCell(column, row[column.key]);
              return at === 0 ? (
                <MText key={column.key} variant="subheadline" weight="600">
                  {text}
                </MText>
              ) : (
                <View key={column.key}>
                  <MText variant="footnote" color="secondaryInk">
                    {column.label}
                  </MText>
                  <MText variant="subheadline" tabular={numeric(column)}>
                    {text}
                  </MText>
                </View>
              );
            })}
          </View>
        </View>
      ))}
    </View>
  );
  const grid = large ? (
    stacked
  ) : (
    <View style={wide ? undefined : styles.flex}>
      <View style={styles.tableRow}>
        {columns.map((column) => (
          <View key={column.key} style={cellStyle(column)}>
            {measured(
              column,
              <MText variant="footnote" weight="600" color="secondaryInk" numberOfLines={2}>
                {column.label}
              </MText>,
            )}
          </View>
        ))}
      </View>
      {shown.map((row, index) => (
        <View key={index}>
          <CardSeparator inset={0} />
          <View
            style={styles.tableRow}
            accessible
            accessibilityLabel={columns
              .map((column) => `${column.label}: ${tableCell(column, row[column.key])}`)
              .join(", ")}
          >
            {columns.map((column) => {
              const value = row[column.key];
              const text = tableCell(column, value);
              return (
                <View key={column.key} style={cellStyle(column)}>
                  {column.kind === "link" &&
                  typeof value === "string" &&
                  /^https?:\/\//.test(value) ? (
                    <Pressable onPress={() => void openCardUrl(value)}>
                      <MText
                        variant="subheadline"
                        numberOfLines={2}
                        style={{ color: tint, textDecorationLine: "underline" }}
                      >
                        {text}
                      </MText>
                    </Pressable>
                  ) : (
                    measured(
                      column,
                      <MText variant="subheadline" tabular={numeric(column)} numberOfLines={3}>
                        {text}
                      </MText>,
                    )
                  )}
                </View>
              );
            })}
          </View>
        </View>
      ))}
    </View>
  );
  return (
    <>
      {caption ? <CardMeta>{caption}</CardMeta> : null}
      {wide ? (
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          style={styles.bleed}
          contentContainerStyle={styles.bleedContent}
        >
          {grid}
        </ScrollView>
      ) : (
        grid
      )}
      {rows.length > COLLAPSED_ROWS ? (
        <Pressable
          accessibilityRole="button"
          onPress={() => setAll((value) => !value)}
          style={styles.more}
        >
          <MText variant="subheadline" weight="600" style={{ color: tint }}>
            {all ? gt`Show fewer rows` : gt`Show all ${{ count: rows.length }} rows`}
          </MText>
        </Pressable>
      ) : null}
    </>
  );
}

// ── Link ───────────────────────────────────────────────────────────────────────────────────────

/** A page the bot read: its picture, title and site, opening in Safari. */
export function LinkCard({ card }: BotCardViewProps<"link">) {
  const gt = useGT();
  const { url, title, description, siteName, imageUrl, faviconUrl } = card.payload;
  const host = hostOf(url);
  return (
    <Pressable
      accessibilityRole="link"
      accessibilityLabel={gt`${{ title: title ?? description ?? host }}, opens ${{ host }}`}
      onPress={() => {
        tapHaptic();
        void openCardUrl(url);
      }}
      style={({ pressed }) => [styles.link, { opacity: pressed ? 0.6 : 1 }]}
    >
      {imageUrl ? (
        <RemoteImage url={imageUrl} width="100%" height={160} radius={14} fallback="photo" />
      ) : null}
      {description ? (
        <MText variant="subheadline" color="secondaryInk" numberOfLines={3}>
          {description}
        </MText>
      ) : null}
      <View style={styles.linkSite}>
        {faviconUrl ? (
          <RemoteImage url={faviconUrl} width={16} height={16} radius={4} fallback="globe" />
        ) : (
          <MSymbol name="globe" size={14} color="secondaryInk" />
        )}
        <MText variant="footnote" color="secondaryInk" numberOfLines={1} style={styles.flex}>
          {siteName && siteName !== host ? `${siteName}${META_SEPARATOR}${host}` : host}
        </MText>
        <MSymbol name="arrow.up.right" size={12} color="secondaryInk" />
      </View>
    </Pressable>
  );
}

// ── File ───────────────────────────────────────────────────────────────────────────────────────

/** A file the bot made: one of its artifacts (opens in the artifact reader) or a Documents file. */
export function FileCard({ card, environmentId }: BotCardViewProps<"file">) {
  const gt = useGT();
  const root = useMatterRootNavigation();
  const { ref, note } = card.payload;
  const artifactId = "artifactId" in ref ? ref.artifactId : null;
  const [artifact, setArtifact] = useState<MatterBotArtifact | null>(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- reads the artifact's title and kind from the bot's library on its host
  useEffect(() => {
    if (!artifactId) return;
    let live = true;
    botArtifacts
      .list({ environmentId, botId: card.botId })
      .then((files) => {
        if (live) setArtifact(files.find((file) => file.id === artifactId) ?? null);
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [artifactId, environmentId, card.botId]);
  const name =
    "documentPath" in ref
      ? (ref.documentPath.split("/").pop() ?? ref.documentPath)
      : (artifact?.title ?? card.title ?? gt`Artifact`);
  const detail =
    "documentPath" in ref
      ? ref.documentPath
      : ref.version !== undefined
        ? gt`Version ${{ version: ref.version }}`
        : gt`Latest version`;
  const kind = artifact?.kind ?? "doc";
  const kindWord =
    kind === "html"
      ? gt`Page`
      : kind === "react"
        ? gt`App`
        : kind === "ui"
          ? gt`Interactive UI`
          : gt`Document`;
  const open = artifact
    ? () => {
        tapHaptic();
        const owner = { environmentId: environmentId as EnvironmentId, botId: card.botId };
        root.navigate("BotArtifacts", {
          ...owner,
          screen: "Artifact",
          initial: false,
          params: {
            owner,
            id: artifact.id,
            kind: artifact.kind,
            version: "version" in ref && ref.version ? ref.version : artifact.version,
          },
        });
      }
    : undefined;
  return (
    <>
      {note ? <MText variant="body">{note}</MText> : null}
      <CardRow onPress={open} accessibilityLabel={`${name}, ${detail}`} disabled={!open}>
        <MRowTile icon={artifactIcons[kind]} />
        <View style={styles.flex}>
          {/* The card's title already names it; the row then says what it is. */}
          {name === card.title?.trim() ? (
            <MText variant="headline" numberOfLines={1}>
              {kindWord}
            </MText>
          ) : (
            <MText variant="headline" numberOfLines={2}>
              {name}
            </MText>
          )}
          <MText variant="footnote" color="secondaryInk" numberOfLines={1}>
            {detail}
          </MText>
        </View>
        {open ? (
          <MSymbol name="chevron.right" size={13} weight="semibold" color="tertiaryLabel" />
        ) : null}
      </CardRow>
    </>
  );
}

// ── Weather ────────────────────────────────────────────────────────────────────────────────────

const WEATHER_SYMBOL: Record<WeatherGlyph, SFSymbol> = {
  sun: "sun.max.fill",
  moon: "moon.stars.fill",
  "cloud-sun": "cloud.sun.fill",
  "cloud-moon": "cloud.moon.fill",
  cloud: "cloud.fill",
  fog: "cloud.fog.fill",
  drizzle: "cloud.drizzle.fill",
  rain: "cloud.rain.fill",
  "heavy-rain": "cloud.heavyrain.fill",
  thunderstorm: "cloud.bolt.rain.fill",
  snow: "cloud.snow.fill",
  sleet: "cloud.sleet.fill",
  hail: "cloud.hail.fill",
  wind: "wind",
};

function conditionLabel(condition: MatterBotWeatherCondition, gt: Gt): string {
  switch (condition) {
    case "clear":
      return gt({ context: "weather condition" })`Clear`;
    case "partly_cloudy":
      return gt({ context: "weather condition" })`Partly cloudy`;
    case "cloudy":
      return gt({ context: "weather condition" })`Cloudy`;
    case "fog":
      return gt({ context: "weather condition" })`Fog`;
    case "drizzle":
      return gt({ context: "weather condition" })`Drizzle`;
    case "rain":
      return gt({ context: "weather condition" })`Rain`;
    case "heavy_rain":
      return gt({ context: "weather condition" })`Heavy rain`;
    case "thunderstorm":
      return gt({ context: "weather condition" })`Thunderstorms`;
    case "snow":
      return gt({ context: "weather condition" })`Snow`;
    case "sleet":
      return gt({ context: "weather condition" })`Sleet`;
    case "hail":
      return gt({ context: "weather condition" })`Hail`;
    case "wind":
      return gt({ context: "weather condition" })`Windy`;
  }
}

/** Now and what comes, as Weather's own header and hourly strip. */
export function WeatherCard({ card }: BotCardViewProps<"weather">) {
  const gt = useGT();
  const scale = Math.min(useMatterGlyphScale(), 1.6);
  const large = useAccessibilityTextSize();
  const [unit, setUnit] = useState(card.payload.unit);
  const { now, high, low, hourly, daily } = weatherDisplay(card.payload, unit);
  const humidity = now?.humidity;
  const wind = now?.wind;
  const degrees = (value: number) => `${Math.round(value)}°`;
  const feels =
    now?.feelsLike !== undefined ? gt`Feels like ${{ temp: degrees(now.feelsLike) }}` : null;
  const range = [
    high !== undefined ? gt`H ${{ temp: degrees(high) }}` : null,
    low !== undefined ? gt`L ${{ temp: degrees(low) }}` : null,
  ]
    .filter(Boolean)
    .join(META_SEPARATOR);
  const renderSlot = (slot: (typeof hourly)[number], index: number, day: boolean) => {
    const tempText = forecastTemperature(slot, now ? undefined : unit);
    const bound = forecastTemperatureBound(slot);
    const formattedTemp =
      bound === "low"
        ? gt`L ${{ temp: tempText }}`
        : bound === "high"
          ? gt`H ${{ temp: tempText }}`
          : tempText;
    return (
      <View
        key={`${slot.label}-${index}`}
        accessible
        accessibilityLabel={[
          slot.label,
          conditionLabel(slot.condition, gt),
          slot.temp !== undefined ? degrees(slot.temp) : null,
          slot.high !== undefined ? gt`H ${{ temp: degrees(slot.high) }}` : null,
          slot.low !== undefined ? gt`L ${{ temp: degrees(slot.low) }}` : null,
          slot.precipChance !== undefined ? `${slot.precipChance}%` : null,
        ]
          .filter(Boolean)
          .join(", ")}
        style={day ? styles.dailyRow : styles.forecastSlot}
      >
        <MText variant="footnote" weight="500" style={day && styles.flex}>
          {slot.label}
        </MText>
        <MSymbol
          name={WEATHER_SYMBOL[weatherGlyph(slot.condition)]}
          size={22 * scale}
          type="multicolor"
        />
        <MText variant="subheadline" tabular>
          {formattedTemp}
        </MText>
        {slot.precipChance !== undefined ? (
          <MText variant="caption2" weight="600" style={{ color: MatterColors.blue }}>
            {`${slot.precipChance}%`}
          </MText>
        ) : null}
      </View>
    );
  };
  return (
    <>
      {now ? (
        <View
          style={[styles.weatherNow, large && styles.weatherNowStacked]}
          accessible
          accessibilityLabel={[
            degrees(now.temp) + unit.toUpperCase(),
            feels,
            now.summary?.trim() || conditionLabel(now.condition, gt),
            range,
          ]
            .filter(Boolean)
            .join(", ")}
        >
          <MText variant="largeTitle" weight="500" tabular style={styles.temperature}>
            {degrees(now.temp)}
            <MText variant="headline" color="secondaryInk">
              {unit.toUpperCase()}
            </MText>
          </MText>
          <View style={large ? undefined : styles.flex}>
            <View style={styles.inline}>
              <MSymbol
                name={WEATHER_SYMBOL[weatherGlyph(now.condition, now.isDay)]}
                size={44 * scale}
                type="multicolor"
              />
              <MText variant="headline" style={styles.flex}>
                {now.summary?.trim() || conditionLabel(now.condition, gt)}
              </MText>
            </View>
            <MText variant="footnote" color="secondaryInk">
              {[range, feels].filter(Boolean).map(keepTogether).join(META_SEPARATOR)}
            </MText>
          </View>
        </View>
      ) : range ? (
        <MText variant="headline">{range}</MText>
      ) : null}
      <View style={styles.inline}>
        {humidity !== undefined ? (
          <MText variant="footnote" color="secondaryInk">
            {gt`Humidity`} {humidity}%
          </MText>
        ) : null}
        {wind ? (
          <MText variant="footnote" color="secondaryInk">
            {gt`Wind`} {wind}
          </MText>
        ) : null}
        {(["f", "c"] as const).map((u) => (
          <Pressable
            key={u}
            accessibilityRole="button"
            accessibilityState={{ selected: u === unit }}
            style={{ minHeight: 44, minWidth: 44, alignItems: "center", justifyContent: "center" }}
            onPress={() => setUnit(u)}
          >
            <MText
              weight="600"
              variant="subheadline"
              color={unit === u ? "label" : "secondaryInk"}
            >{`°${u.toUpperCase()}`}</MText>
          </Pressable>
        ))}
      </View>
      {hourly.length + daily.length > 0 ? (
        <View accessibilityLabel={gt`Forecast`}>
          <CardSeparator inset={0} />
          {hourly.length > 0 ? (
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              style={styles.bleed}
              contentContainerStyle={[styles.bleedContent, styles.forecast]}
            >
              {hourly.map((slot, index) => renderSlot(slot, index, false))}
            </ScrollView>
          ) : null}
          {daily.map((slot, index) => renderSlot(slot, index, true))}
        </View>
      ) : null}
    </>
  );
}

// ── Metrics ────────────────────────────────────────────────────────────────────────────────────

const SPARK_W = 96;
const SPARK_H = 28;
const DELTA_TONE: Record<"good" | "bad" | "neutral", CardTone> = {
  good: "success",
  bad: "danger",
  neutral: "neutral",
};

/** A few numbers that matter, each with its change and a sparkline, as Stocks lists them. */
export function MetricsCard({ card }: BotCardViewProps<"metrics">) {
  const gt = useGT();
  const tint = useMatterTint();
  const large = useAccessibilityTextSize();
  return (
    <View>
      {card.payload.items.map((metric, index) => {
        const value =
          typeof metric.value === "number" ? metric.value.toLocaleString() : metric.value;
        const direction = metric.delta
          ? metric.delta.direction === "up"
            ? gt({ context: "a number went up" })`up`
            : metric.delta.direction === "down"
              ? gt({ context: "a number went down" })`down`
              : gt({ context: "a number did not change" })`unchanged`
          : null;
        const tone = metric.delta ? DELTA_TONE[metric.delta.tone ?? "neutral"] : "neutral";
        return (
          <View key={`${metric.label}-${index}`}>
            {index > 0 ? <CardSeparator inset={0} /> : null}
            <View
              accessible
              accessibilityLabel={[
                metric.label,
                `${value}${metric.unit ? ` ${metric.unit}` : ""}`,
                metric.delta ? `${direction} ${metric.delta.text}` : null,
                metric.note,
              ]
                .filter(Boolean)
                .join(", ")}
              style={[styles.metric, large && styles.metricStacked]}
            >
              <View style={styles.flex}>
                <MText variant="footnote" color="secondaryInk">
                  {metric.label}
                </MText>
                <MText variant="title2" weight="600" tabular>
                  {value}
                  {metric.unit ? (
                    <MText variant="subheadline" color="secondaryInk">{` ${metric.unit}`}</MText>
                  ) : null}
                </MText>
                {metric.delta ? (
                  <MText variant="footnote" weight="600" style={{ color: TONE_INK[tone] }}>
                    {`${metric.delta.direction === "up" ? "▲" : metric.delta.direction === "down" ? "▼" : "▶︎"} ${metric.delta.text}`}
                  </MText>
                ) : null}
                {metric.note ? (
                  <MText variant="footnote" color="secondaryInk">
                    {metric.note}
                  </MText>
                ) : null}
              </View>
              {metric.spark ? (
                <Svg width={SPARK_W} height={SPARK_H}>
                  <Polyline
                    points={sparklinePoints(metric.spark, SPARK_W, SPARK_H)}
                    fill="none"
                    stroke={metric.delta ? TONE_INK[tone] : tint}
                    strokeWidth={2}
                    strokeLinejoin="round"
                    strokeLinecap="round"
                  />
                </Svg>
              ) : null}
            </View>
          </View>
        );
      })}
    </View>
  );
}

/** Figures as a grid of equal tiles, as many across as fit, so a row never ends ragged. */
function StatGrid(props: {
  readonly stats: readonly { readonly label: string; readonly value: string }[];
  readonly columns: number;
}) {
  const large = useAccessibilityTextSize();
  const [width, setWidth] = useState(0);
  const fit = width > 0 ? Math.floor((width + STAT_GAP) / (STAT_MIN + STAT_GAP)) : props.columns;
  const most = Math.max(1, Math.min(props.stats.length, large ? 1 : props.columns, fit));
  // As few rows as fit, filled evenly: four figures three across would leave one alone.
  const columns = Math.ceil(props.stats.length / Math.ceil(props.stats.length / most));
  const tile = width > 0 ? Math.floor((width - STAT_GAP * (columns - 1)) / columns) : undefined;
  return (
    <MMeasured style={styles.stats} onSize={(size) => setWidth(size.width)}>
      {props.stats.map((row) => (
        <View
          key={row.label}
          style={[styles.stat, tile === undefined ? null : { width: tile }]}
          accessible
          accessibilityLabel={`${row.label}, ${row.value}`}
        >
          <MText variant="footnote" color="secondaryInk" numberOfLines={large ? undefined : 1}>
            {row.label}
          </MText>
          <MText variant="subheadline" weight="600" tabular>
            {row.value}
          </MText>
        </View>
      ))}
    </MMeasured>
  );
}

const STAT_GAP = 8;
const STAT_MIN = 120;

// ── Quote ──────────────────────────────────────────────────────────────────────────────────────

const CHART_H = 110;

/** A price with its chart per range, in Stocks' manner: one segmented range, the line in tone. */
/** A bot's "16:00" axis end in the reader's own clock ("4:00 PM"), as the caption's time is. */
function clockLabel(text: string | undefined): string {
  const match = text ? /^(\d{1,2}):(\d{2})$/.exec(text.trim()) : null;
  if (!match) return text ?? "";
  const at = new Date(2000, 0, 1, Number(match[1]), Number(match[2]));
  return at.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
}

export function QuoteCard({ card }: BotCardViewProps<"quote">) {
  const gt = useGT();
  const q = card.payload;
  const series = q.series ?? [];
  const [range, setRange] = useState(0);
  const [width, setWidth] = useState(0);
  const shown = series[Math.min(range, series.length - 1)];
  const rising = (q.change ?? 0) > 0;
  const falling = (q.change ?? 0) < 0;
  const tone: CardTone = rising ? "success" : falling ? "danger" : "neutral";
  const paths =
    shown && width > 0 ? chartPaths(shown.points, width, CHART_H, 2, shown.baseline) : null;
  const first = shown?.points[0];
  const last = shown?.points.at(-1);
  const trendWord =
    first === undefined || last === undefined || first === last
      ? gt({ context: "a price chart's line is level" })`flat`
      : last > first
        ? gt({ context: "a price chart's line goes up" })`rising`
        : gt({ context: "a price chart's line goes down" })`falling`;
  const market =
    q.marketState === "open"
      ? gt({ context: "a stock market is open" })`Market open`
      : q.marketState === "closed"
        ? gt({ context: "a stock market is closed" })`Market closed`
        : q.marketState === "pre"
          ? gt({ context: "trading before the market opens" })`Pre-market`
          : q.marketState === "post"
            ? gt({ context: "trading after the market closes" })`After hours`
            : null;
  const asOf = q.asOf ? new Date(q.asOf) : null;
  const time =
    asOf && !Number.isNaN(asOf.getTime())
      ? asOf.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })
      : null;
  const change = [
    q.change !== undefined
      ? `${q.change > 0 ? "+" : ""}${q.change.toLocaleString(undefined, { maximumFractionDigits: 2 })}`
      : null,
    q.changePercent !== undefined
      ? `(${q.changePercent > 0 ? "+" : ""}${q.changePercent.toFixed(2)}%)`
      : null,
  ]
    .filter(Boolean)
    .join(" ");
  return (
    <>
      <View
        accessible
        accessibilityLabel={[
          formatPrice(q.price, q.currency),
          change
            ? `${rising ? gt({ context: "a price went up" })`up` : falling ? gt({ context: "a price went down" })`down` : gt({ context: "a price did not change" })`unchanged`} ${change}`
            : null,
        ]
          .filter(Boolean)
          .join(", ")}
      >
        <MText variant="title1" weight="600" tabular>
          {formatPrice(q.price, q.currency)}
        </MText>
        {change ? (
          <MText variant="subheadline" weight="600" tabular style={{ color: TONE_INK[tone] }}>
            {change}
          </MText>
        ) : null}
      </View>
      {market || time ? (
        <CardMeta>
          {[market, time ? gt({ context: "when a price was read" })`as of ${{ time }}` : null]
            .filter(Boolean)
            .map(keepTogether)
            .join(META_SEPARATOR)}
        </CardMeta>
      ) : null}
      {shown ? (
        <MMeasured
          accessible
          accessibilityRole="image"
          accessibilityLabel={gt`${{ symbol: q.symbol }} price chart, ${{ range: shown.label }}, ${{ trend: trendWord }}`}
          onSize={(size) => setWidth(Math.floor(size.width))}
          style={{ height: CHART_H }}
        >
          {paths ? (
            <Svg width={width} height={CHART_H}>
              {paths.baselineY !== null ? (
                <Line
                  x1={0}
                  x2={width}
                  y1={paths.baselineY}
                  y2={paths.baselineY}
                  stroke={MatterColors.separator}
                  strokeDasharray="3 4"
                  strokeWidth={1}
                />
              ) : null}
              <Path d={paths.area} fill={TONE_INK[tone]} fillOpacity={0.12} />
              <Path
                d={paths.line}
                fill="none"
                stroke={TONE_INK[tone]}
                strokeWidth={2}
                strokeLinejoin="round"
              />
            </Svg>
          ) : null}
        </MMeasured>
      ) : null}
      {shown && (shown.start || shown.end) ? (
        <View style={styles.chartEnds}>
          <MText variant="caption1" color="secondaryInk">
            {clockLabel(shown.start)}
          </MText>
          <MText variant="caption1" color="secondaryInk">
            {clockLabel(shown.end)}
          </MText>
        </View>
      ) : null}
      {series.length > 1 ? (
        <View
          accessibilityRole="tablist"
          accessibilityLabel={gt`Chart range`}
          style={styles.segments}
        >
          {series.map((entry, index) => {
            const selected = index === range;
            return (
              <Pressable
                key={entry.label}
                accessibilityRole="tab"
                accessibilityState={{ selected }}
                onPress={() => {
                  selectionHaptic();
                  setRange(index);
                }}
                style={[styles.segment, selected && styles.segmentOn]}
              >
                <MText
                  variant="footnote"
                  weight={selected ? "600" : "500"}
                  color={selected ? "label" : "secondaryInk"}
                >
                  {entry.label}
                </MText>
              </Pressable>
            );
          })}
        </View>
      ) : null}
      {q.stats && q.stats.length > 0 ? <StatGrid stats={q.stats} columns={3} /> : null}
      {q.url ? (
        <CardButtons
          buttons={[
            {
              key: "open",
              title: hostOf(q.url),
              icon: "arrow.up.right",
              onPress: () => void openCardUrl(q.url!),
            },
          ]}
        />
      ) : null}
    </>
  );
}

// ── Game ───────────────────────────────────────────────────────────────────────────────────────

/** A scoreboard: away over home, scores trailing, the winner in full ink. */
export function GameCard({ card }: BotCardViewProps<"game">) {
  const gt = useGT();
  const g = card.payload;
  // Period columns widen with the text, so "1H" never wraps at accessibility sizes.
  const cell = { width: 28 * Math.min(useMatterGlyphScale(), 2) };
  const status =
    g.status === "live"
      ? gt({ context: "a game being played right now" })`Live`
      : g.status === "final"
        ? gt({ context: "a game that has ended" })`Final`
        : g.status === "postponed"
          ? gt({ context: "a game moved to a later date" })`Postponed`
          : g.status === "cancelled"
            ? gt({ context: "a game that won't be played" })`Cancelled`
            : null;
  const starts = g.startsAt ? new Date(g.startsAt) : null;
  const when =
    starts && !Number.isNaN(starts.getTime())
      ? starts.toLocaleString(undefined, {
          weekday: "short",
          month: "short",
          day: "numeric",
          hour: "numeric",
          minute: "2-digit",
        })
      : null;
  const decided = g.teams.some((team) => team.winner);
  return (
    <>
      <View style={styles.inline}>
        {status ? (
          <StatusPill
            label={status}
            tone={g.status === "live" ? "danger" : g.status === "final" ? "neutral" : "warning"}
          />
        ) : null}
        <MetaText style={styles.flex}>
          {[g.status === "live" ? g.clock : null, g.status === "scheduled" ? when : null, g.venue]
            .filter(Boolean)
            .map(keepTogether)
            .join(META_SEPARATOR)}
        </MetaText>
      </View>
      <View>
        {g.teams.map((team, index) => (
          <View key={`${team.name}-${index}`}>
            {index > 0 ? <CardSeparator inset={0} /> : null}
            <View
              style={styles.team}
              accessible
              accessibilityLabel={[
                index === 0
                  ? gt({ context: "the visiting team in a game" })`Away`
                  : gt({ context: "the team playing at its own venue" })`Home`,
                team.name,
                team.score,
                team.record,
              ]
                .filter(Boolean)
                .join(", ")}
            >
              <RemoteImage
                url={team.logoUrl}
                width={30}
                height={30}
                radius={6}
                fallback="sportscourt"
                contentFit="contain"
              />
              <View style={styles.flex}>
                <MText
                  variant="headline"
                  color={decided && !team.winner ? "secondaryInk" : "label"}
                  numberOfLines={1}
                >
                  {team.name}
                </MText>
                {team.record ? (
                  <MText variant="footnote" color="secondaryInk">
                    {team.record}
                  </MText>
                ) : null}
              </View>
              {team.score ? (
                <MText
                  variant="title2"
                  weight={team.winner ? "700" : "500"}
                  color={decided && !team.winner ? "secondaryInk" : "label"}
                  tabular
                >
                  {team.score}
                </MText>
              ) : null}
            </View>
          </View>
        ))}
      </View>
      {g.periods ? (
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          accessibilityLabel={gt`Line score`}
          contentContainerStyle={styles.lineScroll}
        >
          <View style={styles.lineTable}>
            {[null, ...g.periods.scores].map((row, rowIndex) => {
              const team = rowIndex === 0 ? null : g.teams[rowIndex - 1];
              return (
                <View key={rowIndex} style={styles.lineRow}>
                  <MText
                    variant="caption1"
                    weight="600"
                    color="secondaryInk"
                    numberOfLines={1}
                    style={styles.lineTeam}
                  >
                    {team ? (team.short ?? team.name) : ""}
                  </MText>
                  {g.periods!.labels.map((label, index) => (
                    <View key={label + index} style={[styles.lineCell, cell]}>
                      <MText
                        variant="caption1"
                        tabular
                        color={rowIndex === 0 ? "secondaryInk" : "label"}
                      >
                        {rowIndex === 0 ? label : (row?.[index] ?? "")}
                      </MText>
                    </View>
                  ))}
                  <View style={[styles.lineCell, cell]}>
                    <MText
                      variant="caption1"
                      weight={rowIndex === 0 ? "400" : "700"}
                      tabular
                      color={rowIndex === 0 ? "secondaryInk" : "label"}
                    >
                      {rowIndex === 0
                        ? gt({ context: "column heading: a game's total score" })`T`
                        : (team?.score ?? "")}
                    </MText>
                  </View>
                </View>
              );
            })}
          </View>
        </ScrollView>
      ) : null}
      {g.note ? <CardMeta>{g.note}</CardMeta> : null}
      {g.url ? (
        <CardButtons
          buttons={[
            {
              key: "open",
              title: hostOf(g.url),
              icon: "arrow.up.right",
              onPress: () => void openCardUrl(g.url!),
            },
          ]}
        />
      ) : null}
    </>
  );
}

// ── Images ─────────────────────────────────────────────────────────────────────────────────────

const SHOWN_IMAGES = 6;

/** Pictures in a grid like Photos'; each opens full size in a sheet that pages between them. */
export function ImagesCard({ card, environmentId }: BotCardViewProps<"images">) {
  const gt = useGT();
  const root = useMatterRootNavigation();
  const [width, setWidth] = useState(0);
  const { items } = card.payload;
  const shown = items.slice(0, SHOWN_IMAGES);
  const hidden = items.length - shown.length;
  const columns = items.length === 1 ? 1 : items.length === 2 || items.length === 4 ? 2 : 3;
  const gap = 4;
  const side = width > 0 ? (width - gap * (columns - 1)) / columns : 0;
  return (
    <MMeasured onSize={(size) => setWidth(Math.floor(size.width))} style={styles.grid}>
      {side > 0
        ? shown.map((image, index) => {
            const more = hidden > 0 && index === shown.length - 1;
            return (
              <Pressable
                key={`${image.url}-${index}`}
                accessibilityRole="imagebutton"
                accessibilityLabel={
                  more ? gt`${{ alt: image.alt }}, and ${{ count: hidden }} more` : image.alt
                }
                onPress={() => {
                  tapHaptic();
                  root.navigate("BotCardItem", {
                    environmentId,
                    botId: card.botId,
                    cardId: card.id,
                    itemId: String(index),
                  });
                }}
                style={({ pressed }) => ({ opacity: pressed ? 0.7 : 1 })}
              >
                <RemoteImage
                  url={image.url}
                  width={side}
                  height={columns === 1 ? Math.round(side * 0.62) : side}
                  radius={items.length === 1 ? 14 : 6}
                  fallback="photo"
                />
                {more ? (
                  <View style={[StyleSheet.absoluteFill, styles.moreOverlay]}>
                    <MText variant="title3" weight="600" style={styles.white}>{`+${hidden}`}</MText>
                  </View>
                ) : null}
              </Pressable>
            );
          })
        : null}
    </MMeasured>
  );
}

// ── Recipe ─────────────────────────────────────────────────────────────────────────────────────

const INGREDIENTS_SHOWN = 8;
const STEPS_SHOWN = 3;

/** A recipe whose ingredients tick off on this device, as Reminders checks items. */
export function RecipeCard({ card }: BotCardViewProps<"recipe">) {
  const gt = useGT();
  const tint = useMatterTint();
  const scale = Math.min(useMatterGlyphScale(), 1.6);
  const r = card.payload;
  const [have, setHave] = useState<ReadonlySet<number>>(new Set());
  const [allIngredients, setAllIngredients] = useState(false);
  const [allSteps, setAllSteps] = useState(false);
  const yieldLabel = gt({ context: "how many servings a recipe makes" })`Yield`;
  const [copied, copy] = useCopy();
  const ingredients = allIngredients ? r.ingredients : r.ingredients.slice(0, INGREDIENTS_SHOWN);
  const steps = allSteps ? r.steps : r.steps.slice(0, STEPS_SHOWN);
  const more = (shown: boolean, all: string, fewer: string, toggle: () => void) => (
    <Pressable accessibilityRole="button" onPress={toggle} style={styles.more}>
      <MText variant="subheadline" weight="600" style={{ color: tint }}>
        {shown ? fewer : all}
      </MText>
    </Pressable>
  );
  return (
    <>
      {r.imageUrl ? (
        <RemoteImage url={r.imageUrl} width="100%" height={170} radius={14} fallback="fork.knife" />
      ) : null}
      {r.description ? (
        <MText variant="subheadline" color="secondaryInk">
          {r.description}
        </MText>
      ) : null}
      {r.servings || (r.times && r.times.length > 0) ? (
        <StatGrid
          stats={[
            ...(r.servings ? [{ label: yieldLabel, value: r.servings }] : []),
            ...(r.times ?? []),
          ]}
          columns={4}
        />
      ) : null}
      <View style={styles.sectionHead}>
        <MText variant="headline" accessibilityRole="header" style={styles.flex}>
          {gt({ context: "heading over a recipe's ingredients" })`Ingredients`}
        </MText>
        <MText variant="footnote" color="secondaryInk" tabular>
          {gt`${{ done: have.size }} of ${{ count: r.ingredients.length }}`}
        </MText>
      </View>
      <View>
        {ingredients.map((item, index) => {
          const ticked = have.has(index);
          const group =
            item.group && item.group !== ingredients[index - 1]?.group ? item.group : null;
          return (
            <View key={`${item.text}-${index}`}>
              {group ? (
                <MText variant="footnote" weight="600" color="secondaryInk" style={styles.group}>
                  {group}
                </MText>
              ) : null}
              <CardRow
                accessibilityRole="checkbox"
                selected={ticked}
                accessibilityLabel={item.text}
                onPress={() => {
                  selectionHaptic();
                  setHave((prev) => {
                    const next = new Set(prev);
                    if (next.has(index)) next.delete(index);
                    else next.add(index);
                    return next;
                  });
                }}
                style={styles.tightRow}
              >
                <MSymbol
                  name={ticked ? "checkmark.circle.fill" : "circle"}
                  size={20 * scale}
                  tintColor={ticked ? tint : MatterColors.tertiaryLabel}
                />
                <MText
                  variant="subheadline"
                  color={ticked ? "secondaryInk" : "label"}
                  style={[styles.flex, ticked && styles.struck]}
                >
                  {item.text}
                </MText>
              </CardRow>
            </View>
          );
        })}
      </View>
      {r.ingredients.length > INGREDIENTS_SHOWN
        ? more(
            allIngredients,
            gt`All ${{ count: r.ingredients.length }} ingredients`,
            gt`Fewer ingredients`,
            () => setAllIngredients((value) => !value),
          )
        : null}
      <MText variant="headline" accessibilityRole="header">
        {gt({ context: "heading over a recipe's method" })`Steps`}
      </MText>
      <View style={styles.steps}>
        {steps.map((step, index) => (
          <View key={index} style={styles.step}>
            <MText
              variant="subheadline"
              weight="700"
              tabular
              style={[styles.stepNumber, { color: tint }]}
            >
              {`${index + 1}`}
            </MText>
            <MText variant="subheadline" style={styles.flex}>
              {step}
            </MText>
          </View>
        ))}
      </View>
      {r.steps.length > STEPS_SHOWN
        ? more(allSteps, gt`All ${{ count: r.steps.length }} steps`, gt`Fewer steps`, () =>
            setAllSteps((value) => !value),
          )
        : null}
      <CardButtons
        buttons={[
          r.sourceUrl
            ? {
                key: "open",
                title:
                  r.source ?? gt({ context: "button that opens a recipe's web page" })`Open Recipe`,
                icon: "safari",
                onPress: () => void openCardUrl(r.sourceUrl!),
              }
            : null,
          {
            key: "copy",
            title: copied === "list" ? gt`Copied` : gt`Copy Ingredients`,
            icon: copied === "list" ? "checkmark" : "doc.on.doc",
            onPress: () => copy("list", recipeIngredientsText(r)),
          },
        ]}
      />
    </>
  );
}

// ── Reservation ────────────────────────────────────────────────────────────────────────────────

function whenText(
  start: string,
  end: string | undefined,
  timeZone: string | undefined,
): { readonly here: string; readonly there: string | null } {
  const a = parseCardDate(start);
  const b = end ? parseCardDate(end) : null;
  if (!a) return { here: start, there: null };
  const options: Intl.DateTimeFormatOptions = a.dateOnly
    ? { weekday: "short", month: "short", day: "numeric" }
    : { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" };
  const format = (zone?: string, name = false) => {
    try {
      return formatDateRange(a.date, b?.date ?? null, {
        ...options,
        ...(zone ? { timeZone: zone } : {}),
        ...(name ? { timeZoneName: "short" } : {}),
      });
    } catch {
      return a.date.toLocaleString();
    }
  };
  const viewer = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const there =
    !a.dateOnly && timeZone && !sameClock(a.date, viewer, timeZone) ? format(timeZone, true) : null;
  return { here: format(), there };
}

/** A booking the user has: when, where, the code to copy, and Calendar or Maps from it. */
export function ReservationCard({ card }: BotCardViewProps<"reservation">) {
  const gt = useGT();
  const r = card.payload;
  const [copied, copy] = useCopy();
  const when = whenText(r.start, r.end, r.timeZone);
  const status =
    r.status === "confirmed"
      ? ([gt({ context: "a booking is confirmed" })`Confirmed`, "success"] as const)
      : r.status === "pending"
        ? ([gt({ context: "a booking awaits confirmation" })`Pending`, "warning"] as const)
        : r.status === "waitlisted"
          ? ([gt({ context: "a booking is on a waitlist" })`Waitlisted`, "warning"] as const)
          : r.status === "cancelled"
            ? ([gt({ context: "a booking was cancelled" })`Cancelled`, "danger"] as const)
            : null;
  const call = r.phone ? telUrl(r.phone) : null;
  return (
    <>
      {r.imageUrl ? (
        <RemoteImage url={r.imageUrl} width="100%" height={140} radius={14} fallback="calendar" />
      ) : null}
      {status ? <StatusPill label={status[0]} tone={status[1]} /> : null}
      <View style={styles.fieldsGap}>
        <CardField label={gt({ context: "when an event takes place" })`When`}>
          <MText variant="subheadline">{when.here}</MText>
          {when.there ? (
            <MText variant="footnote" color="secondaryInk">
              {when.there}
            </MText>
          ) : null}
        </CardField>
        {r.partySize ? (
          <CardField label={gt({ context: "how many people a booking is for" })`Guests`}>
            <MText variant="subheadline">{String(r.partySize)}</MText>
          </CardField>
        ) : null}
        {r.confirmation ? (
          <CardField
            label={gt({ context: "a booking confirmation code" })`Confirmation`}
            onPress={() => copy("code", r.confirmation!)}
          >
            <MText variant="subheadline" weight="600" tabular selectable>
              {copied === "code" ? gt`Copied` : r.confirmation}
            </MText>
          </CardField>
        ) : null}
        {r.address ? (
          <CardField label={gt({ context: "a street address" })`Address`}>
            <MText variant="subheadline">{r.address}</MText>
          </CardField>
        ) : null}
        {(r.details ?? []).map((row) => (
          <CardField key={row.label} label={row.label}>
            <MText variant="subheadline">{row.value}</MText>
          </CardField>
        ))}
      </View>
      {r.notes ? (
        <MText variant="subheadline" color="secondaryInk">
          {r.notes}
        </MText>
      ) : null}
      <CardActions
        actions={[
          (r.address || r.coordinates) && {
            key: "a0",
            title: gt`Directions`,
            symbol: "car.fill",
            onPress: () =>
              void openCardUrl(
                placeDirectionsUrl({
                  name: r.name,
                  address: r.address,
                  coordinates: r.coordinates,
                }),
              ),
          },
          call && {
            key: "a1",
            title: gt({ context: "button that phones this contact" })`Call`,
            symbol: "phone.fill",
            onPress: () => void openCardUrl(call),
          },
          r.url && {
            key: "a2",
            title: hostOf(r.url),
            symbol: "safari",
            onPress: () => void openCardUrl(r.url!),
          },
          r.status !== "cancelled" && {
            key: "a3",
            title: gt`Add to Calendar`,
            symbol: "calendar.badge.plus",
            onPress: () =>
              void shareCardFile({
                name: cardFileName(r.name, "booking", "ics"),
                content: reservationIcs(card.id, r),
                mimeType: "text/calendar",
                uti: "com.apple.ical.ics",
              }),
          },
        ]}
      />
    </>
  );
}

// ── Contact ────────────────────────────────────────────────────────────────────────────────────

/** A person or business to reach, as a Contacts card: call, email, save as a vCard. */
export function ContactCard({ card }: BotCardViewProps<"contact">) {
  const gt = useGT();
  const tint = useMatterTint();
  const c = card.payload;
  const [copied, copy] = useCopy();
  const row = (key: string, label: string, value: string, url: string | null) => (
    <CardField key={key} label={label} onPress={url ? () => void openCardUrl(url) : undefined}>
      <MText
        variant="subheadline"
        style={url ? { color: tint, textDecorationLine: "underline" } : undefined}
      >
        {value}
      </MText>
    </CardField>
  );
  const phone = c.phones?.[0];
  const email = c.emails?.[0];
  return (
    <>
      <View style={styles.fieldsGap}>
        {(c.phones ?? []).map((value, index) =>
          row(`p${index}`, gt({ context: "phone numbers" })`Phone`, value, telUrl(value)),
        )}
        {(c.emails ?? []).map((value, index) =>
          row(`e${index}`, gt({ context: "email addresses" })`Email`, value, `mailto:${value}`),
        )}
        {c.address
          ? row(
              "a",
              gt({ context: "a street address" })`Address`,
              c.address,
              placeDirectionsUrl({ name: c.name, address: c.address }),
            )
          : null}
        {c.website
          ? row("w", gt({ context: "a web site" })`Website`, hostOf(c.website), c.website)
          : null}
        {c.notes ? row("n", gt({ context: "notes about a contact" })`Notes`, c.notes, null) : null}
      </View>
      <CardActions
        actions={[
          phone &&
            telUrl(phone) && {
              key: "a0",
              title: gt({ context: "button that phones this contact" })`Call`,
              symbol: "phone.fill",
              onPress: () => void openCardUrl(telUrl(phone)!),
            },
          email && {
            key: "a1",
            title: gt({ context: "button that writes an email to this contact" })`Email`,
            symbol: "envelope.fill",
            onPress: () => void openCardUrl(`mailto:${email}`),
          },
          {
            key: "a2",
            title: gt`Save Contact`,
            symbol: "person.crop.circle.badge.plus",
            onPress: () =>
              void shareCardFile({
                name: cardFileName(c.name, "contact", "vcf"),
                content: contactVCard(c),
                mimeType: "text/vcard",
                uti: "public.vcard",
              }),
          },
          {
            key: "a3",
            title:
              copied === "c"
                ? gt({ context: "the contact was copied" })`Copied`
                : gt({ context: "button that copies a contact's details" })`Copy`,
            symbol: copied === "c" ? "checkmark" : "doc.on.doc",
            onPress: () => copy("c", contactText(c)),
          },
        ]}
      />
    </>
  );
}

// ── Shipment ───────────────────────────────────────────────────────────────────────────────────

/** A package on its way: a four-stage stepper, the latest scan, and the carrier's page. */
export function ShipmentCard({ card }: BotCardViewProps<"shipment">) {
  const gt = useGT();
  const tint = useMatterTint();
  const s = card.payload;
  const [copied, copy] = useCopy();
  const large = useAccessibilityTextSize();
  const steps = shipmentSteps(s);
  const stageLabel = (stage: (typeof steps)[number]["stage"]) => {
    switch (stage) {
      case "ordered":
        return gt({ context: "a package's delivery stage" })`Ordered`;
      case "shipped":
        return gt({ context: "a package's delivery stage" })`Shipped`;
      case "out_for_delivery":
        return gt({ context: "a package's delivery stage" })`Out for delivery`;
      case "delivered":
        return gt({ context: "a package's delivery stage" })`Delivered`;
    }
  };
  const current = steps.find((step) => step.state === "current" || step.state === "failed");
  const headline =
    s.stage === "exception"
      ? gt({ context: "a package's delivery stage" })`Problem with delivery`
      : stageLabel(
          current?.stage ?? steps.findLast((step) => step.state === "done")?.stage ?? "ordered",
        );
  const eta = s.eta ? formatDateValue(s.eta, false) : null;
  const color = (state: (typeof steps)[number]["state"]) =>
    state === "failed"
      ? MatterColors.red
      : state === "upcoming"
        ? MatterColors.quaternaryLabel
        : s.stage === "delivered"
          ? MatterColors.green
          : tint;
  const latest = s.lastEvent ?? s.stops?.at(-1);
  const at = latest?.at ? formatDateValue(latest.at) : null;
  return (
    <>
      <View>
        <MText
          variant="title3"
          weight="600"
          style={s.stage === "exception" ? { color: TONE_INK.danger } : undefined}
        >
          {headline}
        </MText>
        {eta && s.stage !== "delivered" ? <CardMeta>{eta}</CardMeta> : null}
      </View>
      <View
        accessible
        accessibilityLabel={`${gt`Delivery progress`}: ${steps.map((step) => `${stageLabel(step.stage)} ${step.state === "done" ? "✓" : ""}`).join(", ")}`}
        style={styles.stepper}
      >
        {steps.map((step, index) => (
          <View key={step.stage} style={styles.stepperCell}>
            <View
              style={[
                styles.stepperBar,
                { backgroundColor: color(step.state) },
                index === 0 && styles.stepperFirst,
                index === steps.length - 1 && styles.stepperLast,
              ]}
            />
            {large ? null : (
              // The headline names the stage; at accessibility sizes the labels would break mid-word.
              <MText
                variant="caption2"
                weight={step.state === "current" || step.state === "failed" ? "700" : "500"}
                color={step.state === "upcoming" ? "secondaryInk" : "label"}
                numberOfLines={2}
              >
                {stageLabel(step.stage)}
              </MText>
            )}
          </View>
        ))}
      </View>
      {latest ? (
        <CardField label={gt({ context: "the latest tracking scan" })`Latest`}>
          <MText variant="subheadline">{latest.text}</MText>
          {at || latest.location ? (
            <MetaText>
              {[latest.location, at].filter(Boolean).map(keepTogether).join(META_SEPARATOR)}
            </MetaText>
          ) : null}
        </CardField>
      ) : null}
      {s.carrier ? (
        <CardField label={gt({ context: "the company delivering a package" })`Carrier`}>
          <MText variant="subheadline">{s.carrier}</MText>
        </CardField>
      ) : null}
      {s.trackingNumber ? (
        <CardField
          label={gt({ context: "a package's tracking number" })`Tracking`}
          onPress={() => copy("t", s.trackingNumber!)}
        >
          {/* One line, cut in the middle: a wrapped tracking number strands a digit. Tap copies it whole. */}
          <MText variant="subheadline" tabular selectable numberOfLines={1} ellipsizeMode="middle">
            {copied === "t" ? gt`Copied` : s.trackingNumber}
          </MText>
        </CardField>
      ) : null}
      {s.trackingUrl ? (
        <CardButtons
          buttons={[
            {
              key: "track",
              title: gt({ context: "button that opens the carrier's tracking page" })`Track`,
              icon: "shippingbox",
              onPress: () => void openCardUrl(s.trackingUrl!),
            },
          ]}
        />
      ) : null}
    </>
  );
}

// ── Flight ─────────────────────────────────────────────────────────────────────────────────────

function flightTime(end: MatterBotFlightEnd): {
  readonly time: string;
  readonly late: string | null;
  readonly day: string;
} {
  const zone = end.timeZone;
  const format = (iso: string, options: Intl.DateTimeFormatOptions) => {
    try {
      return new Intl.DateTimeFormat(undefined, {
        ...options,
        ...(zone ? { timeZone: zone } : {}),
      }).format(new Date(iso));
    } catch {
      return iso;
    }
  };
  const shown = end.estimated ?? end.time;
  return {
    time: format(shown, { hour: "numeric", minute: "2-digit" }),
    late:
      end.estimated && end.estimated !== end.time
        ? format(end.time, { hour: "numeric", minute: "2-digit" })
        : null,
    day: format(shown, { weekday: "short", month: "short", day: "numeric" }),
  };
}

/** One or several legs as a boarding pass reads: airports large, times at each airport's clock. */
export function FlightCard({ card }: BotCardViewProps<"flight">) {
  const gt = useGT();
  const { legs, confirmation } = card.payload;
  const [copied, copy] = useCopy();
  const statusLabel = (status: NonNullable<(typeof legs)[number]["status"]>) => {
    switch (status) {
      case "scheduled":
        return gt({ context: "a flight's status" })`Scheduled`;
      case "on_time":
        return gt({ context: "a flight's status" })`On time`;
      case "delayed":
        return gt({ context: "a flight's status" })`Delayed`;
      case "boarding":
        return gt({ context: "a flight's status" })`Boarding`;
      case "departed":
        return gt({ context: "a flight's status" })`Departed`;
      case "landed":
        return gt({ context: "a flight's status" })`Landed`;
      case "cancelled":
        return gt({ context: "a flight's status" })`Cancelled`;
      case "diverted":
        return gt({ context: "a flight's status" })`Diverted`;
    }
  };
  const endBlock = (end: MatterBotFlightEnd, align: "start" | "end") => {
    const t = flightTime(end);
    const place = [
      end.terminal
        ? gt({ context: "airport terminal" })`Terminal ${{ terminal: end.terminal }}`
        : null,
      end.gate ? gt({ context: "airport gate" })`Gate ${{ gate: end.gate }}` : null,
    ]
      .filter(Boolean)
      .map(keepTogether)
      .join("\n");
    const alignStyle = align === "end" ? styles.alignEnd : null;
    return (
      <View style={[styles.flex, alignStyle]}>
        <MText variant="title1" weight="700" tabular>
          {end.airport}
        </MText>
        {end.city ? (
          <MText variant="footnote" color="secondaryInk" numberOfLines={1}>
            {end.city}
          </MText>
        ) : null}
        <MText variant="headline" tabular>
          {t.time}
          {t.late ? (
            <MText
              variant="footnote"
              color="secondaryInk"
              style={styles.struck}
            >{` ${t.late}`}</MText>
          ) : null}
        </MText>
        <MText variant="footnote" color="secondaryInk">
          {t.day}
        </MText>
        {place ? (
          <MText variant="footnote" weight="600">
            {place}
          </MText>
        ) : null}
      </View>
    );
  };
  return (
    <>
      {legs.map((leg, index) => {
        const tone = flightStatusTone(leg.status);
        return (
          <View key={`${leg.flightNumber}-${index}`} style={styles.leg}>
            {index > 0 ? <CardSeparator inset={0} /> : null}
            <View style={styles.inline}>
              <View style={styles.flex}>
                <MText variant="subheadline" weight="600">
                  {[leg.airline, leg.flightNumber].filter(Boolean).join(" ")}
                </MText>
                {leg.seat ? (
                  <MText variant="footnote" color="secondaryInk">
                    {gt({ context: "an airline seat" })`Seat ${{ seat: leg.seat }}`}
                  </MText>
                ) : null}
              </View>
              {leg.status && tone ? (
                <StatusPill label={statusLabel(leg.status)} tone={tone} />
              ) : null}
            </View>
            <View style={styles.legRoute}>
              {endBlock(leg.from, "start")}
              <View style={styles.legPlane}>
                <MSymbol name="airplane" size={18} color="secondaryInk" />
              </View>
              {endBlock(leg.to, "end")}
            </View>
          </View>
        );
      })}
      {confirmation ? (
        <CardField
          label={gt({ context: "a booking confirmation code" })`Confirmation`}
          onPress={() => copy("c", confirmation)}
        >
          <MText variant="subheadline" weight="600" tabular selectable>
            {copied === "c" ? gt`Copied` : confirmation}
          </MText>
        </CardField>
      ) : null}
      <View style={styles.linkRow}>
        <CardLinkButton
          title={gt`Add to Calendar`}
          symbol="calendar.badge.plus"
          onPress={() =>
            void shareCardFile({
              name: cardFileName(legs.map((leg) => leg.flightNumber).join("-"), "flight", "ics"),
              content: flightIcs(card.id, legs, confirmation),
              mimeType: "text/calendar",
              uti: "com.apple.ical.ics",
            })
          }
        />
      </View>
    </>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1, minWidth: 0 },
  inline: { flexDirection: "row", alignItems: "center", gap: 8 },
  rating: { flexDirection: "row", alignItems: "center", gap: 3 },
  bleed: { marginHorizontal: -16 },
  bleedContent: { paddingHorizontal: 16 },
  tableRow: { flexDirection: "row", gap: 12, paddingVertical: 8 },
  stackedRow: { gap: 6, paddingVertical: 10 },
  cellFlex: { flex: 1, minWidth: 0 },
  cellHug: { flexShrink: 0, maxWidth: "40%" },
  cellFixed: { width: 128 },
  cellEnd: { alignItems: "flex-end" },
  more: { minHeight: 44, justifyContent: "center", alignSelf: "flex-start" },
  link: { gap: 8 },
  linkSite: { flexDirection: "row", alignItems: "center", gap: 6 },
  temperature: { fontSize: 40, lineHeight: 48, letterSpacing: -1.2 },
  weatherNow: { flexDirection: "row", alignItems: "center", gap: 14 },
  weatherNowStacked: { flexDirection: "column", alignItems: "stretch", gap: 4 },
  forecast: { gap: 8, paddingVertical: 12 },
  forecastSlot: {
    alignItems: "center",
    justifyContent: "space-between",
    minHeight: 74,
    minWidth: 48,
  },
  dailyRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "center",
    minHeight: 44,
    gap: 12,
    paddingVertical: 6,
  },
  metric: { flexDirection: "row", alignItems: "center", gap: 12, paddingVertical: 10 },
  metricStacked: { flexDirection: "column", alignItems: "flex-start" },
  chartEnds: { flexDirection: "row", justifyContent: "space-between", marginTop: -6 },
  segments: {
    flexDirection: "row",
    padding: 2,
    borderRadius: 9,
    backgroundColor: MatterColors.fill,
  },
  segment: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    minHeight: 32,
    borderRadius: 7,
  },
  segmentOn: {
    backgroundColor: MatterColors.groupedCell,
    shadowColor: "#000",
    shadowOpacity: 0.12,
    shadowRadius: 3,
    shadowOffset: { width: 0, height: 1 },
  },
  stats: { flexDirection: "row", flexWrap: "wrap", gap: STAT_GAP },
  stat: {
    paddingHorizontal: 10,
    paddingVertical: 7,
    borderRadius: 10,
    borderCurve: "continuous",
    backgroundColor: MatterColors.fill,
    gap: 1,
  },
  team: { flexDirection: "row", alignItems: "center", gap: 12, paddingVertical: 10 },
  lineScroll: { flexGrow: 1 },
  lineTable: { flexGrow: 1 },
  lineRow: { flexDirection: "row", alignItems: "center", paddingVertical: 3 },
  lineTeam: { flex: 1, minWidth: 52, paddingRight: 8 },
  lineCell: { width: 28, alignItems: "center" },
  grid: { flexDirection: "row", flexWrap: "wrap", gap: 4 },
  moreOverlay: {
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "rgba(0,0,0,0.45)",
    borderRadius: 6,
  },
  white: { color: "#FFFFFF" },
  sectionHead: { flexDirection: "row", alignItems: "baseline", gap: 8 },
  group: { paddingTop: 8 },
  tightRow: { paddingVertical: 6 },
  struck: { textDecorationLine: "line-through" },
  steps: { gap: 10 },
  step: { flexDirection: "row", gap: 10 },
  stepNumber: { minWidth: 18 },
  fieldsGap: { gap: 8 },
  linkRow: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  stepper: { flexDirection: "row", gap: 3 },
  stepperCell: { flex: 1, gap: 6 },
  stepperBar: { height: 5 },
  stepperFirst: { borderTopLeftRadius: 3, borderBottomLeftRadius: 3 },
  stepperLast: { borderTopRightRadius: 3, borderBottomRightRadius: 3 },
  leg: { gap: 10 },
  legRoute: { flexDirection: "row", alignItems: "flex-start", gap: 10 },
  legPlane: { marginTop: 10 },
  alignEnd: { alignItems: "flex-end" },
});
