import { StyleSheet, View, type ColorValue } from "react-native";

import { MatterColors } from "../ui/tokens";

/**
 * A limit's bar: the Mac's 5 pt meter. It is a plain view because a SwiftUI gauge sizes itself
 * after the row has shown, which moved every row under it. The row around it says the value.
 */
export function UsageGauge(props: {
  /** 0 to 1. */
  readonly value: number;
  readonly color: ColorValue;
}) {
  const percent = Math.max(0, Math.min(1, props.value)) * 100;
  return (
    <View style={styles.track}>
      <View style={[styles.fill, { width: `${percent}%`, backgroundColor: props.color }]} />
    </View>
  );
}

const styles = StyleSheet.create({
  track: {
    alignSelf: "stretch",
    height: 5,
    borderRadius: 2.5,
    overflow: "hidden",
    backgroundColor: MatterColors.fill,
  },
  fill: { height: 5, borderRadius: 2.5 },
});
