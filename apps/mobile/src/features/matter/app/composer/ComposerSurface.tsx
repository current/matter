import type { ReactNode } from "react";
import type { StyleProp, ViewStyle } from "react-native";

import { GlassLayer } from "../ui/GlassMaterial";

/** The composer's card material, shared by the card and the panels that float above it. */
export function ComposerSurface(props: {
  readonly children?: ReactNode;
  readonly radius: number;
  /** The page's ground, where it floats over the chat's words. */
  readonly ground?: string;
  /** Clips the content to the corners; the shadow stays outside. */
  readonly clip?: boolean;
  readonly style?: StyleProp<ViewStyle>;
}) {
  return <GlassLayer {...props} lightTint={0.32} />;
}
