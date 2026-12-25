import type { ReactNode } from "react";
import { StyleSheet } from "react-native";
import { SafeAreaProvider, SafeAreaView } from "react-native-safe-area-context";

import { SheetRoot } from "../navigation/SheetRoot";

/**
 * The root of a React Native `Modal` shown as a sheet, which would otherwise read the page's place in
 * the shell and its safe area. On the closed iPhone Duo it reaches under the vertical status
 * bar, whose clock and glass would lie over its words and buttons. It asks UIKit for its own sides,
 * since a sheet that floats clear of the bar has none.
 */
export function SheetSides(props: { readonly children: ReactNode }) {
  return (
    <SheetRoot>
      <SafeAreaProvider style={styles.fill}>
        <SafeAreaView edges={SIDES} style={styles.fill}>
          {props.children}
        </SafeAreaView>
      </SafeAreaProvider>
    </SheetRoot>
  );
}

const SIDES = ["left", "right"] as const;

const styles = StyleSheet.create({ fill: { flex: 1 } });
