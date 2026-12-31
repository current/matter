// ChartBlockView adapted from Rakazo for Matter. Apache-2.0, see matter/NOTICE.
import { botChartPlot } from "@t3tools/client-runtime/matter/bot-cards";
import type { MatterBotChartPayload } from "@t3tools/contracts/matterBotCards";
import { useGT } from "gt-react";
import { useState } from "react";
import { Button } from "../../../ui/button";
import { Dialog, DialogPopup, DialogTitle, DialogPanel, DialogHeader } from "../../../ui/dialog";
import type { BotCardViewProps } from "./botCardParts";

const colors = [
  "var(--matter-chart-1, var(--info))",
  "var(--success)",
  "var(--warning)",
  "var(--color-violet-500)",
  "var(--color-rose-500)",
  "var(--color-cyan-500)",
  "var(--color-lime-600)",
  "var(--color-pink-500)",
];
function ChartCanvas({ payload }: { payload: MatterBotChartPayload }) {
  const { layers, columns, ticks, legend } = botChartPlot(payload);
  const [detail, setDetail] = useState<string | null>(null);
  return (
    <div className="min-w-0">
      <svg viewBox="0 0 520 244" className="w-full overflow-visible text-xs text-muted-foreground">
        {ticks.map((tick) => (
          <g key={tick.y}>
            <path d={`M60,${tick.y}H496`} stroke="currentColor" opacity=".2" />
            <text x="54" y={tick.y + 4} textAnchor="end" fill="currentColor">
              {tick.text}
            </text>
          </g>
        ))}
        {columns.map((column) => (
          <text key={column.index} x={column.x} y={234} fill="currentColor" textAnchor="middle">
            {column.text}
          </text>
        ))}
        {layers.map((layer) => (
          <g key={layer.layer}>
            {layer.area ? (
              <path d={layer.area} fill={colors[layer.layer]} fillOpacity=".14" />
            ) : null}
            {layer.line ? (
              <path d={layer.line} stroke={colors[layer.layer]} strokeWidth="2.5" fill="none" />
            ) : null}
            {layer.points.map((point) => (
              <path
                key={point.key}
                d={point.path}
                fill={colors[point.color % colors.length]}
                tabIndex={0}
                role="img"
                aria-label={point.text}
                className="cursor-crosshair hover:stroke-foreground focus-visible:stroke-foreground"
                onPointerEnter={() => setDetail(point.text)}
                onPointerLeave={() => setDetail(null)}
                onFocus={() => setDetail(point.text)}
                onBlur={() => setDetail(null)}
              >
                <title>{point.text}</title>
              </path>
            ))}
          </g>
        ))}
      </svg>
      <div
        className="min-h-6 text-center text-sm font-medium wrap-anywhere tabular-nums"
        aria-live="polite"
      >
        {detail}
      </div>
      {payload.xLabel || payload.yLabel ? (
        <div className="mb-1 text-center text-xs text-muted-foreground">
          {[payload.yLabel, payload.xLabel].filter(Boolean).join(" · ")}
        </div>
      ) : null}
      <div className="flex flex-wrap justify-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
        {legend.map(({ label, index }) => (
          <span key={index} className="inline-flex min-w-0 items-center gap-1.5 wrap-anywhere">
            <span
              className="size-2 shrink-0 rounded-full"
              style={{ backgroundColor: colors[index % colors.length] }}
            />
            {label}
          </span>
        ))}
      </div>
    </div>
  );
}

export function ChartCard({ card }: BotCardViewProps<"chart" | "plot">) {
  const gt = useGT();
  const [expanded, setExpanded] = useState(false);
  return (
    <>
      <div className="group relative w-[552px] max-w-full rounded-2xl bg-muted p-4">
        <div className="flex justify-end transition-opacity group-hover:opacity-100 focus-within:opacity-100 pointer-fine:opacity-0">
          <Button
            variant="outline"
            size="xs"
            onClick={() => setExpanded(true)}
          >{gt`Expand`}</Button>
        </div>
        <ChartCanvas payload={card.payload} />
      </div>
      <Dialog open={expanded} onOpenChange={setExpanded}>
        <DialogPopup className="max-w-5xl">
          <DialogHeader>
            <DialogTitle>{card.title || gt`Chart`}</DialogTitle>
          </DialogHeader>
          <DialogPanel>
            <ChartCanvas payload={card.payload} />
          </DialogPanel>
        </DialogPopup>
      </Dialog>
    </>
  );
}
