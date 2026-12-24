import type { SFSymbol } from "expo-symbols";
import { View, type ColorValue } from "react-native";

import { MSymbol } from "../ui/MSymbol";
import { MatterColors, MatterSpace, useMatterGlyphScale } from "../ui/tokens";

/**
 * A detail row's glyph, quiet as the Mac's task details draw theirs: colour there means a state.
 * It fills the icon tile's column, so every row's words start on one edge.
 */
export function TaskGlyph(props: { readonly name: SFSymbol; readonly color?: ColorValue }) {
  const scale = useMatterGlyphScale();
  return (
    <View style={{ width: MatterSpace.iconTile * scale, alignItems: "center" }}>
      <MSymbol
        name={props.name}
        size={20 * scale}
        tintColor={props.color ?? MatterColors.secondaryLabel}
      />
    </View>
  );
}
