import { SymbolView, type SFSymbol, type SymbolWeight } from "expo-symbols";
import type { ColorValue } from "react-native";

import { MatterColors, type MatterColorName } from "./tokens";

/** An SF Symbol, weighted to sit beside text of the same size. */
export function MSymbol(props: {
  readonly name: SFSymbol;
  readonly size?: number;
  readonly color?: MatterColorName;
  /** A literal color (the theme tint) instead of a semantic one. */
  readonly tintColor?: ColorValue;
  readonly weight?: SymbolWeight;
  readonly type?: "monochrome" | "hierarchical" | "palette" | "multicolor";
  readonly accessibilityLabel?: string;
}) {
  const size = props.size ?? 17;
  return (
    <SymbolView
      name={props.name}
      size={size}
      weight={props.weight ?? "regular"}
      type={props.type ?? "monochrome"}
      tintColor={(props.tintColor ?? MatterColors[props.color ?? "label"]) as string}
      accessibilityLabel={props.accessibilityLabel}
      accessibilityElementsHidden={props.accessibilityLabel === undefined}
      importantForAccessibility={props.accessibilityLabel === undefined ? "no" : "yes"}
      style={{ width: size, height: size }}
    />
  );
}
