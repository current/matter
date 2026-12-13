import { Host, Picker, Slider, Text as SwiftText } from "@expo/ui/swift-ui";
import { pickerStyle, tag } from "@expo/ui/swift-ui/modifiers";
import { MenuView, type MenuAction } from "@react-native-menu/menu";
import type { SFSymbol } from "expo-symbols";
import { useGT } from "gt-react-native";
import { useState, type ReactNode } from "react";
import {
  Pressable,
  PlatformColor,
  StyleSheet,
  TextInput,
  useColorScheme,
  View,
  type KeyboardTypeOptions,
  type TextStyle,
} from "react-native";

import { selectionHaptic } from "../../ui/haptics";
import type { MRowProps } from "../../ui/MList";
import { MSymbol } from "../../ui/MSymbol";
import { MText } from "../../ui/MText";
import { MatterColors, MatterSpace, useMatterTint } from "../../ui/tokens";

const ROW_PADDING = 16;
const PRESSED = PlatformColor("systemGray4");

export interface MChoice<Value> {
  readonly value: Value;
  readonly label: string;
  readonly description?: string;
  readonly icon?: SFSymbol;
  readonly disabled?: boolean;
}

function RowIcon(props: { readonly icon: NonNullable<MRowProps["icon"]> }) {
  return (
    <View style={[styles.tile, { backgroundColor: props.icon.tile }]}>
      <MSymbol name={props.icon.name} size={17} tintColor={MatterColors.white} weight="medium" />
    </View>
  );
}

/**
 * A row whose value opens a pull-down menu, as Settings' pop-up rows do. `selected` null shows
 * "Mixed" (the scoped machines disagree) with no item checked.
 */
export function MMenuRow<Value extends string | number | null>(props: {
  readonly title: string;
  readonly subtitle?: string | null;
  readonly icon?: MRowProps["icon"];
  readonly choices: readonly MChoice<Value>[];
  readonly selected: Value | undefined;
  /** Shown when nothing matches `selected`. Defaults to "Mixed". */
  readonly placeholder?: string;
  readonly disabled?: boolean;
  readonly onSelect: (value: Value) => void;
}) {
  const gt = useGT();
  const scheme = useColorScheme();
  const current = props.choices.find((choice) => choice.value === props.selected);
  const valueLabel = current?.label ?? props.placeholder ?? gt`Mixed`;
  const actions: MenuAction[] = props.choices.map((choice, index) => ({
    id: String(index),
    title: choice.label,
    subtitle: choice.description,
    image: choice.icon,
    state: choice === current ? "on" : "off",
    attributes: choice.disabled ? { disabled: true } : undefined,
  }));
  const row = (
    <View
      accessible
      accessibilityRole="button"
      accessibilityLabel={`${props.title}, ${valueLabel}`}
      accessibilityHint={props.subtitle ?? undefined}
      accessibilityState={{ disabled: props.disabled === true }}
      style={styles.row}
    >
      {props.icon ? <RowIcon icon={props.icon} /> : null}
      <View style={styles.text}>
        <MText color={props.disabled ? "tertiaryLabel" : "label"}>{props.title}</MText>
        {props.subtitle ? (
          <MText variant="footnote" color="secondaryLabel">
            {props.subtitle}
          </MText>
        ) : null}
      </View>
      <View style={styles.menuValue}>
        <MText
          color={props.disabled ? "tertiaryLabel" : "secondaryLabel"}
          numberOfLines={2}
          style={styles.valueText}
        >
          {valueLabel}
        </MText>
        <MSymbol
          name="chevron.up.chevron.down"
          size={13}
          weight="medium"
          color={props.disabled ? "tertiaryLabel" : "secondaryLabel"}
        />
      </View>
    </View>
  );
  if (props.disabled) return row;
  return (
    <MenuView
      actions={actions}
      themeVariant={scheme === "dark" ? "dark" : "light"}
      shouldOpenOnLongPress={false}
      isAnchoredToRight
      onPressAction={({ nativeEvent }) => {
        const choice = props.choices[Number(nativeEvent.event)];
        if (!choice || choice.disabled) return;
        selectionHaptic();
        props.onSelect(choice.value);
      }}
    >
      {row}
    </MenuView>
  );
}

/** One row of a pick-one list: title, optional explanation, a checkmark on the chosen row. */
export function MCheckRow(props: {
  readonly title: string;
  /** Draws the title in its own face, for choices that preview a font. */
  readonly titleFontFamily?: string;
  readonly subtitle?: string | null;
  readonly icon?: MRowProps["icon"];
  readonly leading?: ReactNode;
  readonly checked: boolean;
  readonly disabled?: boolean;
  readonly onPress: () => void;
}) {
  const tint = useMatterTint();
  return (
    <Pressable
      accessibilityRole="radio"
      accessibilityState={{ checked: props.checked, disabled: props.disabled === true }}
      disabled={props.disabled}
      onPress={() => {
        if (props.checked) return;
        selectionHaptic();
        props.onPress();
      }}
      style={({ pressed }) => [styles.row, pressed ? { backgroundColor: PRESSED } : null]}
    >
      {props.icon ? <RowIcon icon={props.icon} /> : null}
      {props.leading}
      <View style={styles.text}>
        <MText
          color={props.disabled ? "tertiaryLabel" : "label"}
          style={
            props.titleFontFamily === undefined
              ? undefined
              : ({ fontFamily: props.titleFontFamily, letterSpacing: 0 } satisfies TextStyle)
          }
        >
          {props.title}
        </MText>
        {props.subtitle ? (
          <MText variant="footnote" color="secondaryLabel">
            {props.subtitle}
          </MText>
        ) : null}
      </View>
      <View style={styles.check}>
        {props.checked ? (
          <MSymbol name="checkmark" size={17} weight="semibold" tintColor={tint} />
        ) : null}
      </View>
    </Pressable>
  );
}

/** One row of a pick-any list: tapping turns its checkmark on or off, as a checklist cell does. */
export function MChecklistRow(props: {
  readonly title: string;
  readonly subtitle?: string | null;
  readonly leading?: ReactNode;
  readonly checked: boolean;
  readonly disabled?: boolean;
  readonly onToggle: (checked: boolean) => void;
}) {
  const tint = useMatterTint();
  return (
    <Pressable
      accessibilityRole="checkbox"
      accessibilityState={{ checked: props.checked, disabled: props.disabled === true }}
      disabled={props.disabled}
      onPress={() => {
        selectionHaptic();
        props.onToggle(!props.checked);
      }}
      style={({ pressed }) => [styles.row, pressed ? { backgroundColor: PRESSED } : null]}
    >
      {props.leading ? (
        <View style={props.disabled ? styles.dimmed : null}>{props.leading}</View>
      ) : null}
      <View style={styles.text}>
        <MText color={props.disabled ? "tertiaryLabel" : "label"}>{props.title}</MText>
        {props.subtitle ? (
          <MText variant="footnote" color="secondaryLabel">
            {props.subtitle}
          </MText>
        ) : null}
      </View>
      <View style={styles.check}>
        {props.checked ? (
          <MSymbol
            name="checkmark"
            size={17}
            weight="semibold"
            tintColor={props.disabled ? MatterColors.tertiaryLabel : tint}
          />
        ) : null}
      </View>
    </Pressable>
  );
}

/**
 * A segmented control filling its row, SwiftUI's own. For two to four short choices; longer
 * lists use `MMenuRow`.
 */
export function MSegmentedRow<Value extends string>(props: {
  readonly title?: string;
  readonly choices: readonly MChoice<Value>[];
  readonly selected: Value | undefined;
  readonly disabled?: boolean;
  readonly onSelect: (value: Value) => void;
}) {
  const tint = useMatterTint();
  return (
    <View style={styles.controlRow}>
      {props.title ? <MText>{props.title}</MText> : null}
      <Host matchContents={{ vertical: true }} seedColor={tint} style={styles.stretch}>
        <Picker
          label={props.title}
          selection={props.selected ?? null}
          onSelectionChange={(value: Value | null) => {
            if (value === null || props.disabled) return;
            selectionHaptic();
            props.onSelect(value);
          }}
          modifiers={[pickerStyle("segmented")]}
        >
          {props.choices.map((choice) => (
            <SwiftText key={choice.value} modifiers={[tag(choice.value)]}>
              {choice.label}
            </SwiftText>
          ))}
        </Picker>
      </Host>
    </View>
  );
}

/** A slider row, with small and large glyphs at its ends as Display & Brightness has. */
export function MSliderRow(props: {
  readonly title?: string;
  readonly value: number;
  readonly min: number;
  readonly max: number;
  readonly step?: number;
  /** Text on the trailing edge of the title line, like the current size. */
  readonly valueLabel?: string;
  readonly minSymbol?: SFSymbol;
  readonly maxSymbol?: SFSymbol;
  readonly disabled?: boolean;
  readonly accessibilityLabel: string;
  /** Called once the thumb is let go, so a write isn't sent for every step of a drag. */
  readonly onCommit: (value: number) => void;
}) {
  const tint = useMatterTint();
  const [draft, setDraft] = useState<number | null>(null);
  const shown = draft ?? props.value;
  return (
    <View style={styles.controlRow}>
      {props.title || props.valueLabel ? (
        <View style={styles.sliderTitle}>
          {props.title ? <MText style={styles.text}>{props.title}</MText> : null}
          {props.valueLabel ? (
            <MText color="secondaryLabel" tabular>
              {props.valueLabel}
            </MText>
          ) : null}
        </View>
      ) : null}
      <View
        style={styles.sliderLine}
        accessible
        accessibilityRole="adjustable"
        accessibilityLabel={props.accessibilityLabel}
        accessibilityValue={{ min: props.min, max: props.max, now: shown, text: props.valueLabel }}
        accessibilityActions={[{ name: "increment" }, { name: "decrement" }]}
        onAccessibilityAction={(event) => {
          const step = props.step ?? 1;
          const next =
            event.nativeEvent.actionName === "increment"
              ? Math.min(props.max, props.value + step)
              : Math.max(props.min, props.value - step);
          if (next !== props.value) props.onCommit(next);
        }}
      >
        {props.minSymbol ? (
          <MSymbol name={props.minSymbol} size={15} color="secondaryLabel" />
        ) : null}
        <Host matchContents={{ vertical: true }} seedColor={tint} style={styles.stretch}>
          <Slider
            value={shown}
            min={props.min}
            max={props.max}
            step={props.step}
            onValueChange={(value) => {
              if (props.disabled) return;
              if (props.step !== undefined && value !== shown) selectionHaptic();
              setDraft(value);
            }}
            onEditingChanged={(editing) => {
              if (editing || draft === null) return;
              const value = draft;
              setDraft(null);
              if (value !== props.value) props.onCommit(value);
            }}
          />
        </Host>
        {props.maxSymbol ? (
          <MSymbol name={props.maxSymbol} size={21} color="secondaryLabel" />
        ) : null}
      </View>
    </View>
  );
}

/**
 * A labelled text field in a grouped row, saved when editing ends (Return or leaving the field),
 * like Settings' name fields.
 */
export function MTextFieldRow(props: {
  readonly search?: boolean;
  readonly title?: string;
  readonly value: string;
  readonly placeholder?: string;
  readonly multiline?: boolean;
  readonly secure?: boolean;
  readonly keyboardType?: KeyboardTypeOptions;
  readonly autoCapitalize?: "none" | "sentences" | "words";
  readonly disabled?: boolean;
  readonly accessibilityLabel?: string;
  readonly onChangeText?: (value: string) => void;
  readonly onCommit?: (value: string) => void;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const shown = draft ?? props.value;
  const commit = () => {
    if (draft === null) return;
    const value = draft;
    setDraft(null);
    if (value !== props.value) props.onCommit?.(value);
  };
  return (
    <View style={[styles.row, props.multiline ? styles.multilineRow : null]}>
      {props.search ? <MSymbol name="magnifyingglass" size={16} color="secondaryLabel" /> : null}
      {props.title && !props.multiline ? (
        <MText style={styles.fieldLabel}>{props.title}</MText>
      ) : null}
      <TextInput
        value={shown}
        placeholder={props.placeholder}
        placeholderTextColor={MatterColors.placeholder}
        editable={!props.disabled}
        multiline={props.multiline}
        secureTextEntry={props.secure}
        keyboardType={props.keyboardType}
        autoCapitalize={props.autoCapitalize ?? "none"}
        autoCorrect={props.multiline === true}
        accessibilityLabel={props.accessibilityLabel ?? props.title}
        onChangeText={(value) => {
          setDraft(value);
          props.onChangeText?.(value);
        }}
        onEndEditing={commit}
        onSubmitEditing={props.multiline ? undefined : commit}
        clearButtonMode={props.search ? "while-editing" : "never"}
        returnKeyType={props.multiline ? "default" : props.search ? "search" : "done"}
        // Dynamic Type for an input: the body style's size, scaled.
        allowFontScaling
        style={[
          styles.input,
          props.multiline
            ? styles.multilineInput
            : props.search
              ? styles.searchInput
              : styles.singleInput,
          { color: props.disabled ? MatterColors.tertiaryLabel : MatterColors.label },
        ]}
      />
    </View>
  );
}

/** Body text inside a grouped card: a note or explanation that isn't a row. */
export function MNoteRow(props: {
  readonly children: ReactNode;
  readonly symbol?: SFSymbol;
  readonly tone?: "secondaryLabel" | "orange" | "red";
}) {
  return (
    <View style={[styles.row, styles.noteRow]}>
      {props.symbol ? (
        <MSymbol
          name={props.symbol}
          size={17}
          type="hierarchical"
          color={props.tone ?? "secondaryLabel"}
        />
      ) : null}
      <MText variant="subheadline" color="secondaryLabel" style={styles.text}>
        {props.children}
      </MText>
    </View>
  );
}

const styles = StyleSheet.create({
  row: {
    minHeight: MatterSpace.rowMinHeight + 8,
    paddingHorizontal: ROW_PADDING,
    paddingVertical: MatterSpace.rowVertical,
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
  },
  noteRow: { alignItems: "flex-start" },
  multilineRow: { alignItems: "stretch" },
  tile: {
    width: MatterSpace.iconTile,
    height: MatterSpace.iconTile,
    borderRadius: MatterSpace.iconTileRadius,
    borderCurve: "continuous",
    alignItems: "center",
    justifyContent: "center",
  },
  text: { flex: 1, minWidth: 0, gap: 1 },
  menuValue: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    flexShrink: 1,
    maxWidth: "55%",
  },
  valueText: { flexShrink: 1, textAlign: "right" },
  check: { width: 20, alignItems: "center" },
  dimmed: { opacity: 0.45 },
  controlRow: {
    paddingHorizontal: ROW_PADDING,
    paddingVertical: 12,
    gap: 10,
    minHeight: MatterSpace.rowMinHeight + 8,
    justifyContent: "center",
  },
  stretch: { flex: 1, alignSelf: "stretch" },
  sliderTitle: { flexDirection: "row", alignItems: "center", gap: 12 },
  sliderLine: { flexDirection: "row", alignItems: "center", gap: 12, minHeight: 30 },
  fieldLabel: { flexShrink: 0, maxWidth: "45%" },
  input: { flex: 1, fontSize: 17, letterSpacing: -0.43, padding: 0 },
  searchInput: { minHeight: 22 },
  singleInput: { textAlign: "right", minHeight: 22 },
  multilineInput: { minHeight: 88, textAlignVertical: "top", lineHeight: 22 },
});

/**
 * Leading content (a status light, a route glyph) in the icon tile's column, so a section that
 * sets `iconInset` starts its separators at the rows' text.
 */
export function MLeading(props: { readonly children: ReactNode }) {
  return <View style={leadingStyle}>{props.children}</View>;
}

const leadingStyle = { width: MatterSpace.iconTile, alignItems: "center" } as const;
