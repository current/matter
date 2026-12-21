import { botChartPlot } from "@t3tools/client-runtime/matter/bot-cards";
import { useState } from "react";
import { View } from "react-native";
import Svg, { Path, Text } from "react-native-svg";
import { MatterColors } from "../../../ui/tokens";
import { MText } from "../../../ui/MText";
import type { BotCardViewProps } from "./botCardParts";

const colors = [
  MatterColors.blue,
  MatterColors.green,
  MatterColors.orange,
  MatterColors.indigo,
  MatterColors.red,
  "#0891b2",
  "#65a30d",
  "#ec4899",
];
export function ChartCard({ card }: BotCardViewProps<"chart" | "plot">) {
  const { layers, columns, ticks, legend } = botChartPlot(card.payload);
  const [detail, setDetail] = useState<string | null>(null);
  return (
    <View style={{ gap: 8 }}>
      <View style={{ width: "100%", aspectRatio: 520 / 244 }}>
        <Svg width="100%" height="100%" viewBox="0 0 520 244">
          {ticks.map((tick) => (
            <Path key={tick.y} d={`M60,${tick.y}H496`} stroke={MatterColors.separator} />
          ))}
          {ticks.map((tick) => (
            <Text
              key={tick.y}
              x={54}
              y={tick.y + 4}
              fontSize={15}
              textAnchor="end"
              fill={MatterColors.secondaryInk}
            >
              {tick.text}
            </Text>
          ))}
          {columns.map((column) => (
            <Text
              key={column.index}
              x={column.x}
              y={234}
              fontSize={15}
              textAnchor="middle"
              fill={MatterColors.secondaryInk}
            >
              {column.text}
            </Text>
          ))}
          {layers.map((layer) =>
            layer.area ? (
              <Path
                key={layer.layer}
                d={layer.area}
                fill={colors[layer.layer]}
                fillOpacity={0.14}
              />
            ) : null,
          )}
          {layers.map((layer) =>
            layer.line ? (
              <Path
                key={layer.layer}
                d={layer.line}
                stroke={colors[layer.layer]}
                strokeWidth={3}
                fill="none"
              />
            ) : null,
          )}
          {layers.flatMap((layer) =>
            layer.points.map((point) => (
              <Path
                key={point.key}
                d={point.path}
                fill={colors[point.color % colors.length]}
                accessible
                accessibilityLabel={point.text}
                onPress={() => setDetail(point.text)}
              />
            )),
          )}
        </Svg>
      </View>
      {detail ? (
        <MText variant="footnote" tabular>
          {detail}
        </MText>
      ) : null}
      {card.payload.xLabel || card.payload.yLabel ? (
        <MText variant="caption1" color="secondaryInk">
          {[card.payload.yLabel, card.payload.xLabel].filter(Boolean).join(" · ")}
        </MText>
      ) : null}
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 12 }}>
        {legend.map(({ label, index }) => (
          <View key={index} style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
            <View
              style={{
                width: 8,
                height: 8,
                borderRadius: 4,
                backgroundColor: colors[index % colors.length],
              }}
            />
            <MText variant="caption1" color="secondaryInk">
              {label}
            </MText>
          </View>
        ))}
      </View>
    </View>
  );
}
