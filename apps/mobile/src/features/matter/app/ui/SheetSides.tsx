import type { ReactNode } from "react";
import { StyleSheet } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

/**
 * What a full-window page sheet shows: on the closed iPhone Duo it reaches under the vertical status
 * bar, whose clock and glass would lie over its words and buttons. It asks UIKit for its own sides,
 * since a sheet that floats clear of the bar has none.
 */
export function SheetSides(props: { readonly children: ReactNode }) {
  return (
    <SafeAreaView edges={SIDES} style={styles.fill}>
      {props.children}
    </SafeAreaView>
  );
}

const SIDES = ["left", "right"] as const;

const styles = StyleSheet.create({ fill: { flex: 1 } });
