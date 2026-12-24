import type { SFSymbol } from "expo-symbols";
import type { ReactNode } from "react";
import {
  ActivityIndicator,
  Pressable,
  StyleSheet,
  View,
  type ColorValue,
  type ViewStyle,
} from "react-native";

import { useChatGround } from "../chatColors";
import { KEEPS_KEYBOARD } from "../../ui/keyboardGround";
import { MSymbol } from "../../ui/MSymbol";
import { MText } from "../../ui/MText";
import {
  MatterColors,
  MatterSpace,
  tileFill,
  useAccessibilityTextSize,
  useMatterFillInk,
  useMatterGlyphScale,
  useMatterTintFill,
} from "../../ui/tokens";

/** Cards sit on the chat's grey ground a step lighter, as a grouped cell sits on its list. */
export const CARD_RADIUS = 22;
export const CARD_PADDING = 16;

/** A card in the transcript: a raised surface, never glass and never a card inside a card. */
export function CardSurface(props: {
  readonly children: ReactNode;
  readonly style?: ViewStyle;
  readonly accessibilityLabel?: string;
}) {
  const card = useChatGround().card;
  return (
    <View
      {...KEEPS_KEYBOARD}
      accessibilityLabel={props.accessibilityLabel}
      style={[styles.surface, { backgroundColor: card }, props.style]}
    >
      {props.children}
    </View>
  );
}

/** A card's title row: a tinted glyph tile, the title and an optional caption, and a trailing slot. */
export function CardHeader(props: {
  readonly symbol: SFSymbol;
  /** The tile's colour, under a white glyph; without one it takes the accent and its ink. */
  readonly tint?: ColorValue;
  /** A quiet tile in place of the solid one: a wash under a glyph in its own ink. */
  readonly soft?: { readonly fill: ColorValue; readonly ink: ColorValue };
  readonly title: string;
  readonly caption?: string | null;
  /** Why the card can't be answered, or that an answer failed: up here nothing covers it. */
  readonly problem?: string | null;
  readonly trailing?: ReactNode;
}) {
  const scale = useMatterGlyphScale();
  const large = useAccessibilityTextSize();
  const accent = useMatterTintFill();
  const accentInk = useMatterFillInk();
  const tile = 28 * Math.min(scale, 1.5);
  // At accessibility sizes the trailing control goes under the title, or it squeezes it to a word.
  const header = (
    <View style={[styles.header, large ? styles.headerTop : null]}>
      <View
        style={[
          styles.tile,
          {
            width: tile,
            height: tile,
            borderRadius: tile * 0.27,
            backgroundColor:
              props.soft?.fill ?? (props.tint === undefined ? accent : tileFill(props.tint)),
          },
        ]}
      >
        <MSymbol
          name={props.symbol}
          size={15 * Math.min(scale, 1.5)}
          weight="semibold"
          tintColor={props.soft?.ink ?? (props.tint === undefined ? accentInk : MatterColors.white)}
        />
      </View>
      <View style={styles.headerText} accessibilityRole="header">
        <MText variant="headline">{props.title}</MText>
        {props.caption ? (
          <MText variant="footnote" color="secondaryLabel">
            {props.caption}
          </MText>
        ) : null}
        {props.problem ? (
          <MText
            variant="footnote"
            color="errorInk"
            accessibilityRole="alert"
            accessibilityLiveRegion="polite"
          >
            {props.problem}
          </MText>
        ) : null}
      </View>
      {large ? null : props.trailing}
    </View>
  );
  if (!large || !props.trailing) return header;
  return (
    <View style={styles.headerStack}>
      {header}
      {props.trailing}
    </View>
  );
}

/** A full-width row inside a card that reads as a list row: 44pt or taller, pressed dims it. */
export function CardRow(props: {
  readonly children: ReactNode;
  readonly onPress?: () => void;
  readonly disabled?: boolean;
  readonly selected?: boolean;
  readonly accessibilityRole?: "button" | "radio" | "checkbox";
  readonly accessibilityLabel?: string;
  readonly accessibilityHint?: string;
  /** False when the row holds its own accessible control, such as a text field. */
  readonly accessible?: boolean;
  readonly style?: ViewStyle;
}) {
  return (
    <Pressable
      accessible={props.accessible}
      accessibilityRole={props.accessibilityRole ?? "button"}
      accessibilityLabel={props.accessibilityLabel}
      accessibilityHint={props.accessibilityHint}
      accessibilityState={{
        disabled: props.disabled === true,
        ...(props.accessibilityRole === "radio"
          ? { selected: props.selected === true }
          : props.accessibilityRole === "checkbox"
            ? { checked: props.selected === true }
            : {}),
      }}
      disabled={props.disabled || !props.onPress}
      onPress={props.onPress}
      style={({ pressed }) => [
        styles.row,
        // A locked card dims the rows around its answer, not the answer.
        { opacity: props.disabled && !props.selected ? 0.45 : pressed ? 0.6 : 1 },
        props.style,
      ]}
    >
      {props.children}
    </Pressable>
  );
}

/** A hairline between card rows, starting at the text column as UIKit insets separators. */
/** A card's one-line state under its content; `busy` leads it with a spinner while it waits. */
export function CardNote(props: { readonly busy?: boolean; readonly children: ReactNode }) {
  return (
    <View style={styles.note}>
      {props.busy ? <ActivityIndicator size="small" /> : null}
      <MText variant="footnote" color="secondaryLabel" style={styles.noteText}>
        {props.children}
      </MText>
    </View>
  );
}

export function CardSeparator(props: { readonly inset: number }) {
  return <View style={[styles.separator, { marginLeft: props.inset }]} />;
}

const styles = StyleSheet.create({
  surface: {
    borderRadius: CARD_RADIUS,
    borderCurve: "continuous",
    padding: CARD_PADDING,
    gap: 12,
  },
  header: { flexDirection: "row", alignItems: "center", gap: 10, minHeight: 32 },
  // At accessibility sizes the title wraps; the glyph stays beside its first line.
  headerTop: { alignItems: "flex-start" },
  note: { flexDirection: "row", alignItems: "center", gap: 8 },
  noteText: { flex: 1, minWidth: 0 },
  tile: { alignItems: "center", justifyContent: "center", borderCurve: "continuous" },
  headerText: { flex: 1, minWidth: 0 },
  headerStack: { gap: 4, alignItems: "flex-start" },
  row: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    minHeight: MatterSpace.hit,
    paddingVertical: 10,
    paddingHorizontal: 12,
    marginHorizontal: -12,
    borderRadius: CARD_RADIUS - 4,
    borderCurve: "continuous",
  },
  separator: {
    height: StyleSheet.hairlineWidth,
    backgroundColor: MatterColors.separator,
  },
});
