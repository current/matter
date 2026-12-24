import type { ReactNode } from "react";
import { StyleSheet, View, type ColorValue } from "react-native";

import { MText } from "../ui/MText";
import { MatterColors, readableColumn, usePageMargins } from "../ui/tokens";

/** The header over a list's card with how many rows it holds, as the Mac's work pages head theirs. */
export function SectionHeader(props: {
  readonly title: string;
  readonly count: number;
  /** The needs-you ink for what waits on the user; quiet otherwise. */
  readonly ink?: ColorValue;
  readonly trailing?: ReactNode;
}) {
  const margins = usePageMargins();
  const ink = { color: props.ink ?? MatterColors.secondaryInk };
  return (
    <View style={[styles.header, readableColumn(margins, 16)]}>
      <MText
        variant="subheadline"
        weight="600"
        accessibilityRole="header"
        style={[styles.title, ink]}
      >
        {props.title}
        <MText variant="subheadline" tabular style={ink}>
          {`  ${props.count}`}
        </MText>
      </MText>
      {props.trailing}
    </View>
  );
}

const styles = StyleSheet.create({
  header: { flexDirection: "row", alignItems: "center", gap: 6, paddingBottom: 7 },
  title: { flex: 1, minWidth: 0 },
});
