import type { SFSymbol } from "expo-symbols";
import { Children, Fragment, isValidElement, type ReactNode } from "react";
import {
  ActivityIndicator,
  Pressable,
  PlatformColor,
  StyleSheet,
  Switch,
  View,
  type ColorValue,
} from "react-native";

import { MSymbol } from "./MSymbol";
import { MText } from "./MText";
import { MatterColors, MatterSpace, useLayoutMargin, useMatterTint } from "./tokens";

const ROW_PADDING = 16;
const ICON_GAP = 12;
const PRESSED = PlatformColor("systemGray4");

/** An inset grouped section: a header, rounded rows split by hairlines, a footer. */
export function MSection(props: {
  readonly header?: string;
  readonly footer?: ReactNode;
  readonly children: ReactNode;
  /** Separators start after a 29pt icon tile, under the text, as in Settings. */
  readonly iconInset?: boolean;
}) {
  const margin = useLayoutMargin();
  const rows = Children.toArray(props.children).filter(isValidElement);
  const separatorInset = ROW_PADDING + (props.iconInset ? MatterSpace.iconTile + ICON_GAP : 0);
  return (
    <View style={{ marginHorizontal: margin, marginBottom: MatterSpace.sectionGap }}>
      {props.header ? (
        <MText
          variant="subheadline"
          weight="600"
          color="secondaryLabel"
          accessibilityRole="header"
          style={styles.header}
        >
          {props.header}
        </MText>
      ) : null}
      {rows.length > 0 ? (
        <View style={styles.card}>
          {rows.map((row, index) => (
            <Fragment key={row.key ?? index}>
              {index > 0 ? (
                <View style={[styles.separator, { marginLeft: separatorInset }]} />
              ) : null}
              {row}
            </Fragment>
          ))}
        </View>
      ) : null}
      {typeof props.footer === "string" ? (
        <MText variant="footnote" color="secondaryLabel" style={styles.footer}>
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
}

export function MRow(props: MRowProps) {
  const tint = useMatterTint();
  const accessory = props.accessory ?? (props.onPress ? "chevron" : "none");
  const titleColor = props.destructive
    ? MatterColors.red
    : props.action
      ? tint
      : props.disabled
        ? MatterColors.tertiaryLabel
        : MatterColors.label;
  const content = (
    <>
      {props.icon ? (
        <View style={[styles.tile, { backgroundColor: props.icon.tile }]}>
          <MSymbol
            name={props.icon.name}
            size={17}
            tintColor={MatterColors.white}
            weight="medium"
          />
        </View>
      ) : null}
      {props.leading}
      <View style={styles.text}>
        <MText style={{ color: titleColor }}>{props.title}</MText>
        {props.subtitle ? (
          <MText variant="footnote" color="secondaryLabel" numberOfLines={props.subtitleLines}>
            {props.subtitle}
          </MText>
        ) : null}
      </View>
      {props.value ? (
        <MText color="secondaryLabel" numberOfLines={1} style={styles.value}>
          {props.value}
        </MText>
      ) : null}
      {accessory === "chevron" ? (
        <MSymbol name="chevron.forward" size={14} weight="semibold" color="tertiaryLabel" />
      ) : accessory === "check" ? (
        <MSymbol name="checkmark" size={17} weight="semibold" tintColor={tint} />
      ) : accessory === "spinner" ? (
        <ActivityIndicator />
      ) : accessory === "none" ? null : (
        accessory
      )}
    </>
  );
  if (!props.onPress) {
    return (
      <View accessible style={styles.row}>
        {content}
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
      {content}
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
  return (
    <View
      accessible
      accessibilityRole="switch"
      accessibilityLabel={props.title}
      accessibilityHint={props.subtitle ?? undefined}
      accessibilityState={{ checked: props.value, disabled: props.disabled === true }}
      accessibilityActions={[{ name: "activate" }]}
      onAccessibilityAction={() => props.onValueChange(!props.value)}
      style={styles.row}
    >
      {props.icon ? (
        <View style={[styles.tile, { backgroundColor: props.icon.tile }]}>
          <MSymbol
            name={props.icon.name}
            size={17}
            tintColor={MatterColors.white}
            weight="medium"
          />
        </View>
      ) : null}
      <View style={styles.text}>
        <MText>{props.title}</MText>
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
  tile: {
    width: MatterSpace.iconTile,
    height: MatterSpace.iconTile,
    borderRadius: MatterSpace.iconTileRadius,
    borderCurve: "continuous",
    alignItems: "center",
    justifyContent: "center",
  },
  text: { flex: 1, minWidth: 0, gap: 1 },
  value: { flexShrink: 1, maxWidth: "55%", textAlign: "right" },
});
