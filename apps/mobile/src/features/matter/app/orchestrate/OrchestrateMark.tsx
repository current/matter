import { useGT } from "gt-react-native";
import { useColorScheme, View } from "react-native";

import { MSymbol } from "../ui/MSymbol";
import { useMatterGlyphScale } from "../ui/tokens";

/** Orchestrate's glyph, also on the composer's chip and the + menu. */
export const ORCHESTRATE_SYMBOL = "point.3.connected.trianglepath.dotted";

/**
 * Marks an Orchestrate chat after its title, as Mail marks a flagged message. Rows are one
 * VoiceOver element, so they say "Orchestrate" in their own label; this glyph stays silent.
 */
export function OrchestrateMark(props: { readonly size?: number }) {
  const scale = useMatterGlyphScale();
  const size = Math.round((props.size ?? 12) * Math.min(scale, 1.5));
  return (
    <View style={{ flexShrink: 0, alignSelf: "center" }}>
      <MSymbol name={ORCHESTRATE_SYMBOL} size={size} color="secondaryLabel" weight="medium" />
    </View>
  );
}

/** The word rows add to their VoiceOver label. */
export function useOrchestrateLabel(): string {
  const gt = useGT();
  return gt({
    context: "a chat in Orchestrate mode, read by VoiceOver after its title",
  })`Orchestrate`;
}

/** The Needs-you ink the sidebar uses, 4.5:1 or more on light and dark grounds. */
export function useOrchestrateNeedsInk(): string {
  return useColorScheme() === "dark" ? "#FFBE38" : "#9A5200";
}
