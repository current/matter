import type { MenuAction } from "@react-native-menu/menu";
import { useState } from "react";
import { PlatformColor, StyleSheet, useColorScheme, View } from "react-native";

import type { MChoice } from "../settings/kit/MSettingsRows";
import { AccessibleMenuView } from "../ui/AccessibleMenuView";
import { selectionHaptic } from "../ui/haptics";
import { MRowTile, useMatterRowText, type MRowIcon } from "../ui/MList";
import { MSymbol } from "../ui/MSymbol";
import { MText } from "../ui/MText";
import { MatterSpace, useAccessibilityTextSize, useMatterGlyphScale } from "../ui/tokens";

const PRESSED = PlatformColor("systemGray4");

/**
 * A pop-up row whose glyph grows with Dynamic Type like the sheet's other rows, and whose value
 * moves under the title at accessibility sizes, as UIKit's value cells do.
 */
export function TaskMenuRow<Value extends string>(props: {
  readonly title: string;
  readonly icon: MRowIcon;
  readonly choices: readonly MChoice<Value>[];
  readonly selected: Value;
  readonly disabled?: boolean;
  readonly onSelect: (value: Value) => void;
}) {
  const scheme = useColorScheme();
  const scale = useMatterGlyphScale();
  const stack = useAccessibilityTextSize();
  const rowText = useMatterRowText();
  const [open, setOpen] = useState(false);
  const current = props.choices.find((choice) => choice.value === props.selected);
  const actions: MenuAction[] = props.choices.map((choice, index) => ({
    id: String(index),
    title: choice.label,
    subtitle: choice.description,
    state: choice === current ? "on" : "off",
  }));
  const value = (
    <View style={[styles.value, stack ? null : styles.valueBeside]}>
      <MText color="secondaryLabel" style={stack ? null : styles.valueText}>
        {current?.label ?? ""}
      </MText>
      {props.disabled ? null : (
        <MSymbol
          name="chevron.up.chevron.down"
          size={13 * scale}
          weight="medium"
          color="secondaryLabel"
        />
      )}
    </View>
  );
  const row = (
    <View
      accessible
      accessibilityRole="button"
      accessibilityLabel={`${props.title}, ${current?.label ?? ""}`}
      accessibilityState={{ disabled: props.disabled === true }}
      style={[styles.row, open ? { backgroundColor: PRESSED } : null]}
    >
      <View style={props.disabled ? styles.dimmed : null}>
        <MRowTile icon={props.icon} />
      </View>
      <View style={styles.text} {...rowText}>
        <MText color={props.disabled ? "secondaryLabel" : "label"}>{props.title}</MText>
        {stack ? value : null}
      </View>
      {stack ? null : value}
    </View>
  );
  if (props.disabled) return row;
  return (
    <AccessibleMenuView
      actions={actions}
      themeVariant={scheme === "dark" ? "dark" : "light"}
      shouldOpenOnLongPress={false}
      isAnchoredToRight
      // The row stays highlighted while its menu is open, as a UIKit cell does.
      onOpenMenu={() => setOpen(true)}
      onCloseMenu={() => setOpen(false)}
      onPressAction={({ nativeEvent }) => {
        const choice = props.choices[Number(nativeEvent.event)];
        if (!choice) return;
        selectionHaptic();
        props.onSelect(choice.value);
      }}
    >
      {row}
    </AccessibleMenuView>
  );
}

const styles = StyleSheet.create({
  row: {
    minHeight: MatterSpace.rowMinHeight + 8,
    paddingHorizontal: 16,
    paddingVertical: MatterSpace.rowVertical,
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
  },
  text: { flex: 1, minWidth: 0, gap: 2 },
  // A disabled row's glyph fades as MRow's does; its words keep secondary ink to stay readable.
  dimmed: { opacity: 0.45 },
  value: { flexDirection: "row", alignItems: "center", gap: 5 },
  valueBeside: { flexShrink: 1, maxWidth: "55%" },
  valueText: { flexShrink: 1, textAlign: "right" },
});
