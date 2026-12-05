import { Gauge, Host } from "@expo/ui/swift-ui";
import { gaugeStyle, tint } from "@expo/ui/swift-ui/modifiers";
import type { ColorValue } from "react-native";

/**
 * SwiftUI's linear capacity gauge, the bar Settings uses for storage and battery. It carries no
 * label of its own: the row around it says the value in words for VoiceOver.
 */
export function UsageGauge(props: {
  /** 0 to 1. */
  readonly value: number;
  readonly color: ColorValue;
}) {
  return (
    <Host matchContents={{ vertical: true }} style={{ alignSelf: "stretch" }}>
      <Gauge
        value={Math.max(0, Math.min(1, props.value))}
        modifiers={[gaugeStyle("linearCapacity"), tint(props.color)]}
      />
    </Host>
  );
}
