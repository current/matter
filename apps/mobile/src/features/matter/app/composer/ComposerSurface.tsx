import type { ReactNode } from "react";
import type { StyleProp, ViewStyle } from "react-native";
import type { SharedValue } from "react-native-reanimated";

import { GlassLayer } from "../ui/GlassMaterial";

/** The composer's card material, shared by the card and the panels that float above it. */
export function ComposerSurface(props: {
  readonly children?: ReactNode;
  readonly radius: number;
  /** Clips the content to the corners; the shadow stays outside. */
  readonly clip?: boolean;
  readonly style?: StyleProp<ViewStyle>;
  readonly stretch?: SharedValue<number>;
}) {
  return <GlassLayer {...props} />;
}
