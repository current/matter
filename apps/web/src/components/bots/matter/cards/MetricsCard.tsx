import type { MatterBotMetric } from "@t3tools/contracts/matterBotCards";
import { sparklinePoints } from "@t3tools/client-runtime/matter/bot-cards";
import { useGT } from "gt-react";
import { ArrowDownIcon, ArrowUpIcon, MinusIcon } from "lucide-react";

import type { BotCardViewProps } from "./botCardParts";

const SPARK_W = 120;
const SPARK_H = 24;

function Delta({ delta }: { readonly delta: NonNullable<MatterBotMetric["delta"]> }) {
  const gt = useGT();
  const Arrow =
    delta.direction === "up" ? ArrowUpIcon : delta.direction === "down" ? ArrowDownIcon : MinusIcon;
  const direction =
    delta.direction === "up"
      ? gt({ context: "a number went up" })`up`
      : delta.direction === "down"
        ? gt({ context: "a number went down" })`down`
        : gt({ context: "a number did not change" })`unchanged`;
  return (
    <span data-mbc-delta="" data-tone={delta.tone ?? "neutral"}>
      <Arrow aria-hidden />
      <span className="sr-only">{`${direction} `}</span>
      {delta.text}
    </span>
  );
}

/** 1–6 numbers as tiles: value and unit, its change and a small trend line. */
export function MetricsCard({ card }: BotCardViewProps<"metrics">) {
  const { items } = card.payload;
  return (
    <div data-mbc-body="">
      <ul data-mbc-metrics="" data-count={items.length}>
        {items.map((metric, index) => (
          // oxlint-disable-next-line react/no-array-index-key -- metrics have no id; a revision replaces the grid
          <li key={index} data-mbc-metric="">
            <span data-mbc-metric-label="" dir="auto">
              {metric.label}
            </span>
            <span data-mbc-metric-value="">
              {typeof metric.value === "number" ? metric.value.toLocaleString() : metric.value}
              {metric.unit ? (
                <span data-mbc-metric-unit="" dir="auto">
                  {metric.unit}
                </span>
              ) : null}
            </span>
            {metric.delta || metric.note ? (
              <span data-mbc-metric-meta="">
                {metric.delta ? <Delta delta={metric.delta} /> : null}
                {metric.note ? (
                  <span data-mbc-subtle="" dir="auto">
                    {metric.note}
                  </span>
                ) : null}
              </span>
            ) : null}
            {metric.spark ? (
              <svg
                data-mbc-spark=""
                data-tone={metric.delta?.tone ?? "neutral"}
                viewBox={`0 0 ${SPARK_W} ${SPARK_H}`}
                preserveAspectRatio="none"
                aria-hidden
              >
                <polyline points={sparklinePoints(metric.spark, SPARK_W, SPARK_H)} />
              </svg>
            ) : null}
          </li>
        ))}
      </ul>
    </div>
  );
}
