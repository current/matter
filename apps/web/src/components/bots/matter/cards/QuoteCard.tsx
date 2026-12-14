// @effect-diagnostics globalDate:off - Card times are formatted for the viewer's clock.
import { chartPaths, formatPrice } from "@t3tools/client-runtime/matter/bot-cards";
import { useGT } from "gt-react";
import { ArrowDownIcon, ArrowUpIcon, MinusIcon } from "lucide-react";
import { useState } from "react";

import { MatterSegmented } from "../../../matter/kit/MatterSegmented";
import { CardField, CardFooter, type BotCardViewProps } from "./botCardParts";
import { CardLinkButton, hostOf } from "./botResultParts";

const CHART_W = 320;
const CHART_H = 96;

const signed = (value: number, digits = 2) =>
  `${value > 0 ? "+" : value < 0 ? "−" : ""}${Math.abs(value).toLocaleString(undefined, {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  })}`;

/** A stock, fund, pair or coin: its price, the day's move, a chart per range and key stats. */
export function QuoteCard({ card }: BotCardViewProps<"quote">) {
  const gt = useGT();
  const q = card.payload;
  const series = q.series ?? [];
  const [range, setRange] = useState(0);
  const shown = series[Math.min(range, series.length - 1)];
  const move = q.change ?? q.changePercent;
  const direction = move === undefined || move === 0 ? "flat" : move > 0 ? "up" : "down";
  const Arrow = direction === "up" ? ArrowUpIcon : direction === "down" ? ArrowDownIcon : MinusIcon;
  // The chart's colour follows its own range (against its baseline when it has one), which can
  // move the other way from the day.
  const from = shown ? (shown.baseline ?? shown.points[0]!) : 0;
  const trend = shown
    ? shown.points.at(-1)! > from
      ? "good"
      : shown.points.at(-1)! < from
        ? "bad"
        : "neutral"
    : "neutral";
  const paths = shown ? chartPaths(shown.points, CHART_W, CHART_H, 2, shown.baseline) : null;
  const asOf = q.asOf ? new Date(q.asOf) : null;
  const time =
    asOf && !Number.isNaN(asOf.getTime())
      ? new Intl.DateTimeFormat(undefined, {
          month: "short",
          day: "numeric",
          hour: "numeric",
          minute: "2-digit",
        }).format(asOf)
      : null;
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
  const directionWord =
    direction === "up"
      ? gt({ context: "a price went up" })`up`
      : direction === "down"
        ? gt({ context: "a price went down" })`down`
        : gt({ context: "a price did not change" })`unchanged`;
  const trendWord =
    trend === "good"
      ? gt({ context: "a price chart's line goes up" })`rising`
      : trend === "bad"
        ? gt({ context: "a price chart's line goes down" })`falling`
        : gt({ context: "a price chart's line is level" })`flat`;
  const rangeLabel = shown
    ? gt`${{ symbol: q.symbol }} price chart, ${{ range: shown.label }}, ${{ trend: trendWord }}`
    : "";
  return (
    <>
      <div data-mbc-body="">
        <div data-mbc-quote-head="">
          <span data-mbc-quote-price="">{formatPrice(q.price, q.currency)}</span>
          {move !== undefined ? (
            <span
              data-mbc-delta=""
              data-tone={direction === "up" ? "good" : direction === "down" ? "bad" : "neutral"}
            >
              <Arrow aria-hidden />
              <span className="sr-only">{`${directionWord} `}</span>
              {[
                q.change !== undefined ? signed(q.change) : null,
                q.changePercent !== undefined
                  ? q.change !== undefined
                    ? `(${signed(q.changePercent)}%)`
                    : `${signed(q.changePercent)}%`
                  : null,
              ]
                .filter(Boolean)
                .join(" ")}
            </span>
          ) : null}
          {market || time ? (
            <span data-mbc-subtle="">
              {[market, time ? gt({ context: "when a price was read" })`as of ${{ time }}` : null]
                .filter(Boolean)
                .join(" · ")}
            </span>
          ) : null}
        </div>
        {shown && paths ? (
          <div data-mbc-chart="">
            <svg
              data-mbc-chart-svg=""
              data-tone={trend}
              viewBox={`0 0 ${CHART_W} ${CHART_H}`}
              preserveAspectRatio="none"
              role="img"
              aria-label={rangeLabel}
            >
              <path data-mbc-chart-area="" d={paths.area} />
              {paths.baselineY !== null ? (
                <line
                  data-mbc-chart-baseline=""
                  x1={0}
                  x2={CHART_W}
                  y1={paths.baselineY}
                  y2={paths.baselineY}
                  vectorEffect="non-scaling-stroke"
                />
              ) : null}
              <path data-mbc-chart-line="" d={paths.line} vectorEffect="non-scaling-stroke" />
            </svg>
            {shown.start || shown.end ? (
              <div data-mbc-chart-axis="" aria-hidden>
                <span dir="auto">{shown.start}</span>
                <span dir="auto">{shown.end}</span>
              </div>
            ) : null}
            {series.length > 1 ? (
              <div data-mbc-range="">
                <MatterSegmented
                  label={gt`Chart range`}
                  value={String(Math.min(range, series.length - 1))}
                  options={series.map((entry, index) => ({
                    value: String(index),
                    label: entry.label,
                  }))}
                  onChange={(value) => setRange(Number(value))}
                />
              </div>
            ) : null}
          </div>
        ) : null}
        {q.stats && q.stats.length > 0 ? (
          <div data-mbc-fields="" data-mbc-stats="">
            {q.stats.map((stat) => (
              <CardField key={`${stat.label}-${stat.value}`} label={stat.label}>
                <span dir="auto">{stat.value}</span>
              </CardField>
            ))}
          </div>
        ) : null}
      </div>
      {q.url ? (
        <CardFooter>
          <CardLinkButton href={q.url}>
            {gt({
              context: "button that opens a quote's page on a site",
            })`Open ${{ site: hostOf(q.url) }}`}
          </CardLinkButton>
        </CardFooter>
      ) : null}
    </>
  );
}
