import type { SFSymbol } from "expo-symbols";
import {
  Children,
  createContext,
  Fragment,
  isValidElement,
  use,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ComponentRef,
  type ReactElement,
  type ReactNode,
} from "react";
import {
  ActivityIndicator,
  type LayoutChangeEvent,
  Pressable,
  StyleSheet,
  Switch,
  View,
  type ColorValue,
} from "react-native";

import { MGlyph } from "./MGlyph";
import type { MatterGlyphName } from "./matterGlyphs";
import { MSymbol } from "./MSymbol";
import { MText } from "./MText";
import {
  MATTER_HAIRLINE,
  MatterColors,
  MatterSpace,
  readableColumn,
  useAccessibilityTextSize,
  useMatterGlyphScale,
  useMatterSwitchTrack,
  useMatterTint,
  tileFill,
  usePageMargins,
} from "./tokens";

const ROW_PADDING = 16;
const ICON_GAP = 12;
/** UIKit's disclosure indicator, at the default text size. */
const CHEVRON = 14;
const PRESSED = MatterColors.pressed;

type RowTexts = {
  /** A row's text column, whose leading edge the hairline under it starts at. */
  readonly set: (rowKey: string, text: ComponentRef<typeof View> | null) => void;
  readonly read: () => void;
  readonly report: (rowKey: string, x: number) => void;
};
const RowTextEdges = createContext<(RowTexts & { readonly rowKey: string }) | null>(null);

// Keyed by the row's own key, not its index: a row that moves would otherwise be handed the edge
// of whichever row stood there before.
function RowTextEdgeScope(props: {
  readonly rowKey: string;
  readonly texts: RowTexts;
  readonly children: ReactNode;
}) {
  const { rowKey, texts } = props;
  const value = useMemo(() => ({ rowKey, ...texts }), [rowKey, texts]);
  return <RowTextEdges value={value}>{props.children}</RowTextEdges>;
}

/**
 * Spread on a custom row's text column (`<View style={styles.text} {...text}>`): the hairline under
 * the row starts at the text, as UIKit's separator follows a cell's content at every text size. The
 * edge is read before the row is first drawn, so the line never moves.
 */
export function useMatterRowText() {
  const edges = use(RowTextEdges);
  const ref = useRef<ComponentRef<typeof View>>(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- hands the native view to the section, which reads its place
  useLayoutEffect(() => {
    if (!edges) return;
    edges.set(edges.rowKey, ref.current);
    edges.read();
    return () => edges.set(edges.rowKey, null);
  }, [edges]);
  return { ref, onLayout: edges?.read };
}

/**
 * The older form: an `onLayout` for the text column, which learns the edge a frame after the row
 * shows. `useMatterRowText` replaces it.
 */
export function useMatterRowTextEdge(offset = 0): ((event: LayoutChangeEvent) => void) | undefined {
  const edges = use(RowTextEdges);
  if (!edges) return undefined;
  return (event) => edges.report(edges.rowKey, offset + event.nativeEvent.layout.x);
}

/** Where a row's text starts as far as its props tell; what stands in `leading` is measured. */
function rowTextInset(row: ReactElement, tile: number, sectionInset: number): number {
  if (row.type !== MRow && row.type !== MSwitchRow) return sectionInset;
  const { icon } = row.props as { readonly icon?: MRowIcon };
  return ROW_PADDING + (icon ? tile + ICON_GAP : 0);
}

/** An inset grouped section: a header, rounded rows split by hairlines, a footer. */
export function MSection(props: {
  readonly header?: string;
  readonly footer?: ReactNode;
  readonly children: ReactNode;
  /** Separators start after a 29pt icon tile, under the text, as in Settings. */
  readonly iconInset?: boolean;
  /** The header's and footer's ink where `secondaryLabel` is too faint for what they say. */
  readonly captionInk?: ColorValue;
}) {
  const margins = usePageMargins();
  const captionInk = props.captionInk ? { color: props.captionInk } : null;
  const [textEdges, setTextEdges] = useState<Readonly<Record<string, number>>>({});
  const card = useRef<ComponentRef<typeof View>>(null);
  const tile = MatterSpace.iconTile * useMatterGlyphScale();
  const sectionInset = ROW_PADDING + (props.iconInset ? tile + ICON_GAP : 0);
  const rows = Children.toArray(props.children)
    .filter(isValidElement)
    .map((row, index) => ({
      row,
      key: String(row.key ?? index),
      inset: rowTextInset(row, tile, sectionInset),
    }));
  const [texts] = useState((): RowTexts => {
    const columns = new Map<string, ComponentRef<typeof View>>();
    const save = (found: ReadonlyArray<readonly [string, number]>) =>
      setTextEdges((edges) =>
        found.every(([key, x]) => edges[key] === x)
          ? edges
          : { ...edges, ...Object.fromEntries(found) },
      );
    return {
      set: (rowKey, text) => void (text ? columns.set(rowKey, text) : columns.delete(rowKey)),
      // Null until the card itself is mounted: its own effect then reads every row at once.
      read: () => {
        const edge = card.current?.getBoundingClientRect();
        if (!edge) return;
        const found = [...columns].flatMap(([key, column]) => {
          const text = column.getBoundingClientRect();
          return text.width > 0 ? [[key, Math.round(text.left - edge.left)] as const] : [];
        });
        if (found.length > 0) save(found);
      },
      report: (rowKey, x) => save([[rowKey, x]]),
    };
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- reads the native layout before it is drawn, so no hairline moves
  useLayoutEffect(() => texts.read(), [texts]);
  return (
    <View style={[readableColumn(margins), { marginBottom: MatterSpace.sectionGap }]}>
      {props.header ? (
        <MText
          variant="sectionHeader"
          accessibilityRole="header"
          style={[styles.header, captionInk]}
        >
          {props.header}
        </MText>
      ) : null}
      {rows.length > 0 ? (
        <View ref={card} style={styles.card}>
          {rows.map(({ row, key }, index) => {
            const above = rows[index - 1];
            return (
              <Fragment key={key}>
                {above ? (
                  <View
                    style={[MATTER_HAIRLINE, { marginLeft: textEdges[above.key] ?? above.inset }]}
                  />
                ) : null}
                <RowTextEdgeScope rowKey={key} texts={texts}>
                  {row}
                </RowTextEdgeScope>
              </Fragment>
            );
          })}
        </View>
      ) : null}
      {typeof props.footer === "string" ? (
        <MText variant="footnote" color="secondaryLabel" style={[styles.footer, captionInk]}>
          {props.footer}
        </MText>
      ) : (
        props.footer
      )}
    </View>
  );
}

export type MRowAccessory = "chevron" | "check" | "spinner" | "none";

/**
 * A row's leading tile: the glyph for a thing, or an SF Symbol the map has no thing for. `tile`
 * draws it white on a hue, as Settings and Reminders do; without one it is a quiet square, and
 * `tone` colors that for a row whose state it says.
 */
export type MRowIcon = (
  | { readonly glyph: MatterGlyphName; readonly name?: undefined }
  | { readonly name: SFSymbol; readonly glyph?: undefined }
) & { readonly tile?: ColorValue; readonly tone?: "needs" | "failed" | "running" };

export interface MRowProps {
  readonly title: string;
  /** Title 3 in place of Body, for the one row that leads a page, as the Apple Account leads Settings. */
  readonly prominent?: boolean;
  readonly subtitle?: string | null;
  /** Trailing secondary text, like a setting's current value. */
  readonly value?: string | null;
  readonly icon?: MRowIcon;
  /** Custom leading content (a status light, a provider mark). */
  readonly leading?: ReactNode;
  readonly accessory?: MRowAccessory | ReactNode;
  readonly destructive?: boolean;
  /** Text in the tint color, for action rows like "Add Machine". */
  readonly action?: boolean;
  readonly disabled?: boolean;
  readonly onPress?: () => void;
  readonly accessibilityHint?: string;
  readonly subtitleLines?: number;
  readonly detailColor?: "secondaryLabel" | "secondaryInk";
}

const TONE_TILE = {
  needs: { fill: MatterColors.needsTint, ink: MatterColors.needsInk },
  failed: { fill: MatterColors.errorTint, ink: MatterColors.errorInk },
  running: { fill: MatterColors.runningTint, ink: MatterColors.runningInk },
} as const;

/**
 * An `MRowIcon` on its rounded square. It grows with Dynamic Type up to 2x, so the leading column
 * keeps its proportion beside accessibility-size titles.
 */
export function MRowTile(props: { readonly icon: MRowIcon }) {
  const scale = useMatterGlyphScale();
  const size = MatterSpace.iconTile * scale;
  const { icon } = props;
  const look = icon.tone
    ? TONE_TILE[icon.tone]
    : icon.tile
      ? { fill: tileFill(icon.tile), ink: MatterColors.white }
      : { fill: MatterColors.fill, ink: MatterColors.secondaryLabel };
  return (
    <View
      style={[
        styles.tile,
        {
          width: size,
          height: size,
          borderRadius: MatterSpace.iconTileRadius * scale,
          backgroundColor: look.fill,
        },
      ]}
    >
      {icon.glyph ? (
        <MGlyph name={icon.glyph} size={17 * scale} tintColor={look.ink} weight="medium" />
      ) : (
        <MSymbol name={icon.name} size={17 * scale} tintColor={look.ink} weight="medium" />
      )}
    </View>
  );
}

/** UITableViewCell's checkmark accessory in the tint, scaled with Dynamic Type. */
export function MCheckmark(props: { readonly disabled?: boolean }) {
  const tint = useMatterTint();
  const scale = useMatterGlyphScale();
  return (
    <MSymbol
      name="checkmark"
      size={17 * scale}
      weight="semibold"
      tintColor={props.disabled ? MatterColors.tertiaryLabel : tint}
    />
  );
}

/** UITableViewCell's disclosure indicator, scaled with Dynamic Type. */
export function MChevron() {
  const scale = useMatterGlyphScale();
  return (
    <MSymbol
      name="chevron.forward"
      size={CHEVRON * scale}
      weight="semibold"
      color="tertiaryLabel"
    />
  );
}

export function MRow(props: MRowProps) {
  const tint = useMatterTint();
  const accessory = props.accessory ?? (props.onPress ? "chevron" : "none");
  // A disabled row reads disabled whatever its style, as UIKit dims a disabled cell's text.
  const titleColor = props.disabled
    ? MatterColors.tertiaryLabel
    : props.destructive
      ? MatterColors.red
      : props.action
        ? tint
        : MatterColors.label;
  // UIKit's value cell stops putting the value beside the title at accessibility text sizes.
  const stackValue = useAccessibilityTextSize();
  // A custom accessory may be a control (an Update button, a menu), which VoiceOver must reach
  // on its own, so it sits outside the grouped part of a row that isn't itself a button.
  const splitAccessory = isValidElement(props.accessory);
  const [groupPressed, setGroupPressed] = useState(false);
  const text = useMatterRowText();
  const scale = useMatterGlyphScale();
  const dimmed = props.disabled ? styles.dimmed : null;
  const main = (
    <>
      {props.icon ? (
        <View style={dimmed}>
          <MRowTile icon={props.icon} />
        </View>
      ) : null}
      {props.leading ? <View style={dimmed}>{props.leading}</View> : null}
      <View style={styles.text} {...text}>
        {/* The default tint is ink like the labels, so weight tells an action row from a plain one. */}
        <MText
          variant={props.prominent ? "title3" : "body"}
          weight={props.action ? "500" : undefined}
          style={{ color: titleColor }}
        >
          {props.title}
        </MText>
        {props.subtitle ? (
          <MText
            variant="footnote"
            color={props.detailColor ?? "secondaryLabel"}
            numberOfLines={props.subtitleLines}
          >
            {props.subtitle}
          </MText>
        ) : null}
        {props.value && stackValue ? (
          <MText color={props.detailColor ?? "secondaryLabel"}>{props.value}</MText>
        ) : null}
      </View>
      {props.value && !stackValue ? (
        <MText color={props.detailColor ?? "secondaryLabel"} numberOfLines={1} style={styles.value}>
          {props.value}
        </MText>
      ) : null}
    </>
  );
  const trailing =
    accessory === "chevron" ? (
      <MChevron />
    ) : accessory === "check" ? (
      <MCheckmark disabled={props.disabled} />
    ) : accessory === "spinner" ? (
      // In the chevron's lane, so a row that turns busy keeps its words where they were.
      <View style={{ width: CHEVRON * scale, alignItems: "center" }}>
        <ActivityIndicator />
      </View>
    ) : accessory === "none" ? null : (
      accessory
    );
  if (splitAccessory) {
    return (
      <View style={[styles.row, groupPressed ? { backgroundColor: PRESSED } : null]}>
        {props.onPress ? (
          // The row opens something and its accessory does something else: two controls.
          <Pressable
            accessibilityRole="button"
            accessibilityHint={props.accessibilityHint}
            accessibilityState={{ disabled: props.disabled === true }}
            disabled={props.disabled}
            onPress={props.onPress}
            onPressIn={() => setGroupPressed(true)}
            onPressOut={() => setGroupPressed(false)}
            style={styles.group}
          >
            {main}
          </Pressable>
        ) : (
          <View accessible style={styles.group}>
            {main}
          </View>
        )}
        {trailing}
      </View>
    );
  }
  if (!props.onPress) {
    return (
      <View accessible style={styles.row}>
        {main}
        {trailing}
      </View>
    );
  }
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityHint={props.accessibilityHint}
      accessibilityState={{ disabled: props.disabled === true }}
      disabled={props.disabled}
      onPress={props.onPress}
      style={({ pressed }) => [styles.row, pressed ? { backgroundColor: PRESSED } : null]}
    >
      {main}
      {trailing}
    </Pressable>
  );
}

/** A row with a UISwitch. The whole row is one control for VoiceOver. */
export function MSwitchRow(props: {
  readonly title: string;
  readonly subtitle?: string | null;
  readonly icon?: MRowIcon;
  readonly value: boolean;
  readonly disabled?: boolean;
  readonly onValueChange: (value: boolean) => void;
}) {
  const track = useMatterSwitchTrack();
  const text = useMatterRowText();
  return (
    <View
      accessible
      accessibilityRole="switch"
      accessibilityLabel={props.title}
      accessibilityHint={props.subtitle ?? undefined}
      accessibilityState={{ checked: props.value, disabled: props.disabled === true }}
      onAccessibilityTap={props.disabled ? undefined : () => props.onValueChange(!props.value)}
      style={styles.row}
    >
      {props.icon ? (
        <View style={props.disabled ? styles.dimmed : null}>
          <MRowTile icon={props.icon} />
        </View>
      ) : null}
      <View style={styles.text} {...text}>
        <MText color={props.disabled ? "tertiaryLabel" : "label"}>{props.title}</MText>
        {props.subtitle ? (
          <MText variant="footnote" color="secondaryLabel">
            {props.subtitle}
          </MText>
        ) : null}
      </View>
      <Switch
        value={props.value}
        disabled={props.disabled}
        onValueChange={props.onValueChange}
        trackColor={track}
        style={styles.switch}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  header: { paddingHorizontal: ROW_PADDING, paddingBottom: 7 },
  footer: { paddingHorizontal: ROW_PADDING, paddingTop: 7 },
  card: {
    backgroundColor: MatterColors.groupedCell,
    borderRadius: MatterSpace.groupRadius,
    borderCurve: "continuous",
    overflow: "hidden",
  },
  row: {
    minHeight: MatterSpace.rowMinHeight + 8,
    paddingHorizontal: ROW_PADDING,
    paddingVertical: MatterSpace.rowVertical,
    flexDirection: "row",
    alignItems: "center",
    gap: ICON_GAP,
  },
  tile: { borderCurve: "continuous", alignItems: "center", justifyContent: "center" },
  group: { flex: 1, minWidth: 0, flexDirection: "row", alignItems: "center", gap: ICON_GAP },
  text: { flex: 1, minWidth: 0, gap: 1 },
  dimmed: { opacity: 0.45 },
  // UISwitch draws at the top of its frame, so a frame stretched to a two-line row rides high.
  switch: { alignSelf: "center" },
  value: { flexShrink: 1, maxWidth: "55%", textAlign: "right" },
});
