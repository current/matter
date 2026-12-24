import type { ReactNode } from "react";
import { StyleSheet, View } from "react-native";

import { MText } from "../ui/MText";
import { readableColumn, usePageMargins } from "../ui/tokens";

/** The header over a list's card with how many rows it holds and its own control, as the Mac's work pages head theirs. */
export function SectionHeader(props: {
  readonly title: string;
  readonly count?: number;
  /** What the rows wait on is the user, so the title takes that ink. */
  readonly needs?: boolean;
  readonly trailing?: ReactNode;
}) {
  const margins = usePageMargins();
  return (
    <View style={[styles.header, readableColumn(margins, 16)]}>
      <MText
        variant="sectionHeader"
        color={props.needs ? "needsInk" : "secondaryLabel"}
        accessibilityRole="header"
        style={styles.title}
      >
        {props.title}
        {props.count === undefined ? null : <MText variant="rowTime">{`  ${props.count}`}</MText>}
      </MText>
      {props.trailing}
    </View>
  );
}

const styles = StyleSheet.create({
  header: { flexDirection: "row", alignItems: "center", gap: 6, paddingBottom: 7 },
  title: { flex: 1, minWidth: 0 },
});
