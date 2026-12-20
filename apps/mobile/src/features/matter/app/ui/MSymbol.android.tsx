import type { ComponentProps } from "react";
import { isAppSymbolName, SymbolView } from "../../../../components/ui/AppSymbol.android";
import type { MSymbol as AppleSymbol } from "./MSymbol";
import { MatterColors } from "./tokens";

export function MSymbol(props: ComponentProps<typeof AppleSymbol>) {
  const name =
    props.name === "arrow.counterclockwise"
      ? "arrow.triangle.2.circlepath"
      : props.name === "doc.text.fill" || props.name === "doc.fill"
        ? "doc.text"
        : props.name;
  const size = props.size ?? 17;
  return (
    <SymbolView
      name={isAppSymbolName(name) ? name : "doc"}
      size={size}
      tintColor={props.tintColor ?? MatterColors[props.color ?? "label"]}
      accessibilityLabel={props.accessibilityLabel}
      style={{ width: size, height: size }}
    />
  );
}
