import type { SFSymbol } from "expo-symbols";
import { View } from "react-native";

import { MRowTile } from "../ui/MList";
import { MStatusDot, type MatterStatusTone } from "../ui/MStatusDot";
import { MatterColors, useMatterGlyphScale } from "../ui/tokens";

/**
 * A machine's leading tile, with its status light on the corner as the Mac's machine rows carry
 * it, so machine rows share the tile lane with the other rows on the page.
 */
export function MachineTile(props: {
  readonly tone: MatterStatusTone;
  readonly symbol?: SFSymbol;
}) {
  const scale = useMatterGlyphScale();
  const ring = 2 * scale;
  return (
    <View>
      <MRowTile icon={{ name: props.symbol ?? "desktopcomputer", tile: MatterColors.gray }} />
      <View
        style={{
          position: "absolute",
          right: -3 * scale,
          bottom: -3 * scale,
          padding: ring,
          borderRadius: 99,
          backgroundColor: MatterColors.groupedCell,
        }}
      >
        <MStatusDot tone={props.tone} size={9} />
      </View>
    </View>
  );
}
