import type { SFSymbol } from "expo-symbols";
import {
  Children,
  createContext,
  Fragment,
  isValidElement,
  use,
  useCallback,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import {
  ActivityIndicator,
  I18nManager,
  type LayoutChangeEvent,
  Pressable,
  StyleSheet,
  Switch,
  View,
  type ColorValue,
} from "react-native";

import { MSymbol } from "./MSymbol";
import { MText } from "./MText";
import {
  MatterColors,
  MatterSpace,
  readableColumn,
  useAccessibilityTextSize,
  useMatterGlyphScale,
  useMatterTint,
  usePageMargins,
} from "./tokens";

const ROW_PADDING = 16;
const ICON_GAP = 12;
const PRESSED = MatterColors.pressed;

interface RowTextLayout {
  readonly x: number;
  readonly width: number;
  readonly offset: number;
}

/** Where each row's text starts, by row key, so the hairline under a row starts there. */
const RowTextEdges = createContext<{
  readonly rowKey: string;
  readonly report: (rowKey: string, layout: RowTextLayout) => void;
  readonly reportContainer: (rowKey: string, width: number) => void;
} | null>(null);

// Keyed by the row's own key, not its index: a row that moves keeps its layout and never
// re-reports, so an index would hand it the edge of whichever row stood there before.
function RowTextEdgeScope(props: {
  readonly rowKey: string;
  readonly report: (rowKey: string, layout: RowTextLayout) => void;
  readonly reportContainer: (rowKey: string, width: number) => void;
  readonly children: ReactNode;
}) {
  const { rowKey, report, reportContainer } = props;
  const value = useMemo(
    () => ({ rowKey, report, reportContainer }),
    [rowKey, report, reportContainer],
  );
  return <RowTextEdges value={value}>{props.children}</RowTextEdges>;
}

/**
 * `onLayout` for a row's text column: the hairline under the row then starts at the text, as
 * UIKit's separator follows a cell's content at every text size. Rows that don't report fall
 * back to the section's fixed inset.
 */
export function useMatterRowTextEdge(offset = 0): ((event: LayoutChangeEvent) => void) | undefined {
  const edges = use(RowTextEdges);
  if (!edges) return undefined;
  return (event) =>
    edges.report(edges.rowKey, {
      x: event.nativeEvent.layout.x,
      width: event.nativeEvent.layout.width,
      offset,
    });
}

function useMatterRowContainerWidth(): ((event: LayoutChangeEvent) => void) | undefined {
  const edges = use(RowTextEdges);
  if (!edges) return undefined;
  return (event) => edges.reportContainer(edges.rowKey, event.nativeEvent.layout.width);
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
  const [cardWidth, setCardWidth] = useState(0);
  const [textLayouts, setTextLayouts] = useState<Readonly<Record<string, RowTextLayout>>>({});
  const [containerWidths, setContainerWidths] = useState<Readonly<Record<string, number>>>({});
  const rows = Children.toArray(props.children)
    .filter(isValidElement)
    .map((row, index) => ({ row, key: String(row.key ?? index) }));
  const separatorInset = ROW_PADDING + (props.iconInset ? MatterSpace.iconTile + ICON_GAP : 0);
  const report = useCallback(
    (rowKey: string, layout: RowTextLayout) =>
      setTextLayouts((layouts) => {
        const prev = layouts[rowKey];
        if (
          prev &&
          prev.x === layout.x &&
          prev.width === layout.width &&
          prev.offset === layout.offset
        ) {
          return layouts;
        }
        return { ...layouts, [rowKey]: layout };
      }),
    [],
  );
  const reportContainer = useCallback(
    (rowKey: string, width: number) =>
      setContainerWidths((widths) =>
        widths[rowKey] === width ? widths : { ...widths, [rowKey]: width },
      ),
    [],
  );
  const leadingInsetFor = (rowKey: string): number => {
    const layout = textLayouts[rowKey];
    if (!layout) return separatorInset;
    if (!I18nManager.isRTL) return layout.offset + layout.x;
    const parentWidth = containerWidths[rowKey] ?? cardWidth;
    if (parentWidth <= 0) return separatorInset;
    return Math.max(0, parentWidth - (layout.x + layout.width) + layout.offset);
  };
  return (
    <View style={[readableColumn(margins), { marginBottom: MatterSpace.sectionGap }]}>
      {props.header ? (
        <MText
          variant="subheadline"
          weight="600"
          color="secondaryLabel"
          accessibilityRole="header"
          style={[styles.header, captionInk]}
        >
          {props.header}
        </MText>
      ) : null}
      {rows.length > 0 ? (
        <View
          style={styles.card}
          onLayout={(event) => {
            const width = event.nativeEvent.layout.width;
            setCardWidth((prev) => (prev === width ? prev : width));
          }}
        >
          {rows.map(({ row, key }, index) => {
            const above = rows[index - 1];
            return (
              <Fragment key={key}>
                {above ? (
                  <View
                    style={[
                      styles.separator,
                      { marginLeft: leadingInsetFor(above.key) },
                    ]}
                  />
                ) : null}
                <RowTextEdgeScope
                  rowKey={key}
                  report={report}
                  reportContainer={reportContainer}
                >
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

export interface MRowProps {
  readonly title: string;
  readonly subtitle?: string | null;
  /** Trailing secondary text, like a setting's current value. */
  readonly value?: string | null;
  /** A Settings-style tile: a white glyph on a colored rounded square. */
  readonly icon?: { readonly name: SFSymbol; readonly tile: ColorValue };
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

/**
 * A Settings icon tile: a white glyph on a colored rounded square. It grows with Dynamic Type up
 * to 2x, so the leading column keeps its proportion beside accessibility-size titles.
 */
export function MRowTile(props: { readonly icon: NonNullable<MRowProps["icon"]> }) {
  const scale = useMatterGlyphScale();
  const size = MatterSpace.iconTile * scale;
  return (
    <View
      style={[
        styles.tile,
        {
          width: size,
          height: size,
          borderRadius: MatterSpace.iconTileRadius * scale,
          backgroundColor: props.icon.tile,
        },
      ]}
    >
      <MSymbol
        name={props.icon.name}
        size={17 * scale}
        tintColor={MatterColors.white}
        weight="medium"
      />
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
    <MSymbol name="chevron.forward" size={14 * scale} weight="semibold" color="tertiaryLabel" />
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
  const onTextLayout = useMatterRowTextEdge(splitAccessory ? ROW_PADDING : 0);
  const onGroupLayout = useMatterRowContainerWidth();
  const dimmed = props.disabled ? styles.dimmed : null;
  const main = (
    <>
      {props.icon ? (
        <View style={dimmed}>
          <MRowTile icon={props.icon} />
        </View>
      ) : null}
      {props.leading ? <View style={dimmed}>{props.leading}</View> : null}
      <View style={styles.text} onLayout={onTextLayout}>
        <MText style={{ color: titleColor }}>{props.title}</MText>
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
      <ActivityIndicator />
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
            onLayout={onGroupLayout}
            style={styles.group}
          >
            {main}
          </Pressable>
        ) : (
          <View accessible onLayout={onGroupLayout} style={styles.group}>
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
  readonly icon?: MRowProps["icon"];
  readonly value: boolean;
  readonly disabled?: boolean;
  readonly onValueChange: (value: boolean) => void;
}) {
  const tint = useMatterTint();
  const onTextLayout = useMatterRowTextEdge();
  return (
    <View
      accessible
      accessibilityRole="switch"
      accessibilityLabel={props.title}
      accessibilityHint={props.subtitle ?? undefined}
      accessibilityState={{ checked: props.value, disabled: props.disabled === true }}
      accessibilityActions={props.disabled ? undefined : [{ name: "activate" }]}
      onAccessibilityAction={(event) => {
        if (!props.disabled && event.nativeEvent.actionName === "activate") {
          props.onValueChange(!props.value);
        }
      }}
      style={styles.row}
    >
      {props.icon ? (
        <View style={props.disabled ? styles.dimmed : null}>
          <MRowTile icon={props.icon} />
        </View>
      ) : null}
      <View style={styles.text} onLayout={onTextLayout}>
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
        trackColor={{ true: tint, false: undefined }}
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
  separator: { height: StyleSheet.hairlineWidth, backgroundColor: MatterColors.separator },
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
