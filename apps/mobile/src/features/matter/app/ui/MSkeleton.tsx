import { useGT } from "gt-react-native";
import type { ReactNode } from "react";
import { StyleSheet, View, type StyleProp, type ViewStyle } from "react-native";

import { MSection, useMatterRowText } from "./MList";
import { MText, type MatterTextVariant } from "./MText";
import { MatterColors, MatterSpace, useMatterGlyphScale } from "./tokens";

/** Title and detail lengths that vary by row as real ones do, and never by render. */
const TITLES = ["58%", "44%", "66%", "50%", "38%"] as const;
const DETAILS = ["36%", "52%", "30%", "42%", "48%"] as const;

/** A bar as tall as the words it stands for, so the row keeps its height at every text size. */
function Bar(props: { readonly variant: MatterTextVariant; readonly width: `${number}%` }) {
  return (
    <View>
      <MText variant={props.variant} style={styles.unseen}>
        {"\u00a0"}
      </MText>
      <View style={[styles.bar, { width: props.width }]} />
    </View>
  );
}

interface SkeletonFace {
  readonly size: number;
  readonly radius: number;
  /** The icon keeps this size at every text size, as the chat lists' does. */
  readonly fixed?: boolean;
}

const TILE: SkeletonFace = { size: MatterSpace.iconTile, radius: MatterSpace.iconTileRadius };

/** One row still loading, for a list that isn't an `MSection`; `style` is that list's own row. */
export function MSkeletonRow(props: {
  readonly index?: number;
  /** The leading icon at the default text size; null for none, unset for a row's tile. */
  readonly face?: SkeletonFace | null;
  readonly lines?: 1 | 2;
  readonly title?: MatterTextVariant;
  readonly detail?: MatterTextVariant;
  readonly style?: StyleProp<ViewStyle>;
}) {
  const scale = useMatterGlyphScale();
  const text = useMatterRowText();
  const index = props.index ?? 0;
  const face = props.face === undefined ? TILE : props.face;
  const side = face?.fixed ? 1 : scale;
  return (
    <View style={[styles.row, props.style]}>
      {face ? (
        <View
          style={[
            styles.mark,
            { width: face.size * side, height: face.size * side, borderRadius: face.radius * side },
          ]}
        />
      ) : null}
      <View style={styles.text} {...text}>
        <Bar variant={props.title ?? "body"} width={TITLES[index % TITLES.length]!} />
        {props.lines === 1 ? null : (
          <Bar variant={props.detail ?? "footnote"} width={DETAILS[index % DETAILS.length]!} />
        )}
      </View>
    </View>
  );
}

/** What VoiceOver hears of loading rows: one word, not each bar. */
export function MSkeletonGroup(props: { readonly children: ReactNode }) {
  const gt = useGT();
  return (
    <View accessible accessibilityLabel={gt`Loading`} accessibilityState={{ busy: true }}>
      {props.children}
    </View>
  );
}

/**
 * A grouped section still loading, still and at its rows' final heights, so the rows that replace
 * it move nothing. Without a shape it stands for `MRow`s with a tile and two lines.
 */
export function MSkeletonSection(props: {
  readonly header?: string;
  readonly rows?: number;
  readonly face?: SkeletonFace | null;
  readonly lines?: 1 | 2;
  readonly title?: MatterTextVariant;
  readonly detail?: MatterTextVariant;
}) {
  const { header, rows = 3, ...row } = props;
  return (
    <MSkeletonGroup>
      <MSection header={header}>
        {Array.from({ length: rows }, (_, index) => (
          <MSkeletonRow key={index} index={index} {...row} />
        ))}
      </MSection>
    </MSkeletonGroup>
  );
}

const styles = StyleSheet.create({
  row: {
    minHeight: MatterSpace.rowMinHeight + 8,
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: 16,
    paddingVertical: MatterSpace.rowVertical,
    gap: 12,
  },
  mark: { backgroundColor: MatterColors.fill, borderCurve: "continuous" },
  text: { flex: 1, minWidth: 0, gap: 1 },
  unseen: { opacity: 0 },
  bar: {
    position: "absolute",
    top: "24%",
    bottom: "24%",
    left: 0,
    borderRadius: 5,
    borderCurve: "continuous",
    backgroundColor: MatterColors.fill,
  },
});
