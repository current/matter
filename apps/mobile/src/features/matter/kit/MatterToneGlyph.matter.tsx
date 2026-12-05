import { View } from "react-native";

import { SymbolView, type AppSymbolName } from "../../../components/ui/AppSymbol";
import { cn } from "../../../lib/cn";
import { MATTER_KIT_TONES, type MatterKitTone } from "./matterKitTones";

/** A status glyph on its tone's tint: round for notices, a 7pt tile for card headers. */
export function MatterToneGlyph(props: {
  readonly symbol: AppSymbolName;
  readonly tone: MatterKitTone;
  readonly shape?: "round" | "tile";
  readonly size?: number;
}) {
  const size = props.size ?? 24;
  const tone = MATTER_KIT_TONES[props.tone];
  return (
    <View
      testID="matter-tone-glyph"
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      className={cn("shrink-0 items-center justify-center", tone.tile)}
      style={{
        width: size,
        height: size,
        borderRadius: props.shape === "tile" ? 7 : size / 2,
      }}
    >
      <SymbolView
        name={props.symbol}
        // Matches the footnote's 14pt at the default 24pt well.
        size={Math.round(size * 0.58)}
        tintColorClassName={tone.glyph}
        type="monochrome"
      />
    </View>
  );
}
