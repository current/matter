import type { SFSymbol } from "expo-symbols";
import { Image, type ColorValue } from "react-native";

import { MSymbol } from "../ui/MSymbol";
import { duoComposeIcon, duoSidebarIcon, duoTabIcons } from "./duoRailIcons";

export function DuoRailGlyph(props: {
  readonly name: SFSymbol;
  readonly section?: string;
  readonly tintColor: ColorValue;
  readonly size: number;
}) {
  const source =
    props.name === "sidebar.left"
      ? duoSidebarIcon
      : props.name === "square.and.pencil"
        ? duoComposeIcon
        : props.section
          ? duoTabIcons[props.section]
          : undefined;
  if (source === undefined)
    return (
      <MSymbol name={props.name} size={props.size} weight="medium" tintColor={props.tintColor} />
    );
  return (
    <Image
      accessible={false}
      source={source}
      style={{ width: 23, height: 23, tintColor: props.tintColor }}
    />
  );
}
