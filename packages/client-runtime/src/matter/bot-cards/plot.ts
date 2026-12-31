import type { MatterBotChartPayload } from "@t3tools/contracts/matterBotCards";

function slicePath(start: number, end: number, hole: number) {
  const point = (angle: number, radius: number) =>
    [260 + Math.sin(angle) * radius, 118 - Math.cos(angle) * radius].join(",");
  const arc = (radius: number, reverse: boolean) =>
    [0, 1]
      .map((step) => {
        const angle = reverse
          ? end - ((end - start) * (step + 1)) / 2
          : start + ((end - start) * (step + 1)) / 2;
        return `A${radius},${radius} 0 0 ${reverse ? 0 : 1} ${point(angle, radius)}`;
      })
      .join(" ");
  return `M${point(start, 106)} ${arc(106, false)} ${hole ? `L${point(end, hole)} ${arc(hole, true)}` : "L260,118"}Z`;
}

export function botChartPlot({ type, series, labels }: MatterBotChartPayload) {
  const radial = type === "pie" || type === "donut";
  const values = series.flatMap((s) => s.values);
  const min = Math.min(0, ...values);
  const max = Math.max(0, ...values);
  const span = max - min || 1;
  const y = (value: number) => 210 - ((value - min) / span) * 192;
  const step = 436 / labels.length;
  const barWidth = (step * 0.8) / series.length;
  const numbers = labels.map(Number);
  const xMin = Math.min(...numbers);
  const xMax = Math.max(...numbers);
  const numeric = type === "scatter" && numbers.every(Number.isFinite) && xMax > xMin;
  const x = (index: number) =>
    numeric ? 60 + ((numbers[index]! - xMin) / (xMax - xMin)) * 436 : 60 + (index + 0.5) * step;
  const formatter = new Intl.NumberFormat(undefined, {
    notation: "compact",
    maximumSignificantDigits: 3,
  });
  const ticks = radial
    ? []
    : Array.from({ length: 5 }, (_, i) => {
        const value = min + (span * i) / 4;
        return { y: y(value), text: formatter.format(value) };
      });
  const columns = radial
    ? []
    : labels
        .map((label, index) => ({
          x: x(index),
          text: label.length > 10 ? label.slice(0, 9) + "…" : label,
          index,
        }))
        .filter(({ index }) =>
          numeric
            ? numbers[index] === xMin || numbers[index] === xMax
            : index % Math.ceil(labels.length / 5) === 0,
        );
  const total = values.reduce((sum, n) => sum + n, 0);
  const layers = series.map(({ name, values }, layer) => {
    let angle = 0;
    const points = values.map((value, index) => {
      const cx = x(index);
      const cy = y(value);
      const start = angle;
      if (radial) angle += (value / total) * 2 * Math.PI;
      const left = cx - step * 0.4 + barWidth * layer;
      const path = radial
        ? slicePath(start, angle, type === "donut" ? 62 : 0)
        : type === "bar"
          ? `M${left},${y(0)}h${barWidth}V${cy}h${-barWidth}Z`
          : `M${cx - 4},${cy}a4,4 0 1,0 8,0a4,4 0 1,0 -8,0`;
      return {
        key: `${layer}-${index}`,
        text: [name, labels[index], value.toLocaleString()].join(" · "),
        path,
        x: cx,
        y: cy,
        color: radial ? index : layer,
      };
    });
    const line =
      type === "line" || type === "area"
        ? "M" + points.map((p) => [p.x, p.y].join(",")).join("L")
        : null;
    const area = type === "area" ? `${line}L${points.at(-1)!.x},${y(0)}H${points[0]!.x}Z` : null;
    return { name, points, line, area, layer };
  });
  return {
    layers,
    columns,
    ticks,
    legend: (radial ? labels : series.map((s) => s.name)).map((label, index) => ({ label, index })),
  };
}
