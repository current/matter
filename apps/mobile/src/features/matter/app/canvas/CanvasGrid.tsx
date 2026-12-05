import type { ReactNode } from "react";
import { Pressable, StyleSheet, View, useWindowDimensions } from "react-native";

import { MText } from "../ui/MText";
import { MatterColors, useAccessibilityTextSize, useLayoutMargin } from "../ui/tokens";

const GAP = 12;
const MIN_CARD = 150;
const MAX_CARD = 240;

/** Cards per row and each card's width for a full-width grid, as Files lays out its icons. */
export function useCanvasGridColumns() {
  const { width } = useWindowDimensions();
  const margin = useLayoutMargin();
  const largeText = useAccessibilityTextSize();
  const room = width - 2 * margin;
  // At accessibility sizes a card's two lines of text need the whole width.
  const columns = largeText
    ? 1
    : Math.max(2, Math.min(6, Math.floor((room + GAP) / (MIN_CARD + GAP))));
  const cardWidth = Math.min(
    largeText ? room : MAX_CARD * 1.6,
    (room - GAP * (columns - 1)) / columns,
  );
  return { columns, cardWidth, margin, gap: GAP };
}

/** Splits items into rows of `columns`, for a virtualized list of grid rows. */
export function gridRows<T>(items: ReadonlyArray<T>, columns: number): T[][] {
  const rows: T[][] = [];
  for (let index = 0; index < items.length; index += columns)
    rows.push(items.slice(index, index + columns));
  return rows;
}

export function CanvasGridRow(props: { readonly children: ReactNode }) {
  const { margin, gap } = useCanvasGridColumns();
  return <View style={[styles.row, { paddingHorizontal: margin, gap }]}>{props.children}</View>;
}

/** A section title over a grid, in the grouped list's header style. */
export function CanvasGridHeader(props: { readonly title: string; readonly note?: string | null }) {
  const { margin } = useCanvasGridColumns();
  return (
    <View style={[styles.header, { paddingHorizontal: margin + 4 }]}>
      <MText variant="title3" accessibilityRole="header">
        {props.title}
      </MText>
      {props.note ? (
        <MText variant="footnote" color="secondaryLabel">
          {props.note}
        </MText>
      ) : null}
    </View>
  );
}

/** A card: a preview well, then a title and a detail line under it. */
export function CanvasCard(props: {
  readonly width: number;
  readonly previewHeight: number;
  readonly preview: ReactNode;
  readonly title: string;
  readonly detail: string;
  readonly badge?: ReactNode;
  readonly accessibilityLabel: string;
  readonly onPress: () => void;
  readonly onLongPress?: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={props.accessibilityLabel}
      onPress={props.onPress}
      onLongPress={props.onLongPress}
      style={({ pressed }) => [{ width: props.width, opacity: pressed ? 0.6 : 1 }]}
    >
      <View style={[styles.well, { height: props.previewHeight }]}>
        {props.preview}
        {props.badge ? <View style={styles.badge}>{props.badge}</View> : null}
      </View>
      <View style={styles.caption}>
        <MText variant="subheadline" weight="600" numberOfLines={2}>
          {props.title}
        </MText>
        <MText variant="footnote" color="secondaryLabel" numberOfLines={2}>
          {props.detail}
        </MText>
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: "row", alignItems: "flex-start", paddingBottom: 20 },
  header: { paddingTop: 8, paddingBottom: 12, gap: 2 },
  well: {
    borderRadius: 14,
    borderCurve: "continuous",
    overflow: "hidden",
    backgroundColor: MatterColors.secondaryFill,
    alignItems: "center",
    justifyContent: "center",
  },
  badge: { position: "absolute", top: 8, right: 8 },
  caption: { paddingTop: 8, paddingHorizontal: 2, gap: 1 },
});
