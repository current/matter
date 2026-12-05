import { BlurView } from "expo-blur";
import { GlassView } from "expo-glass-effect";
import type { ReactNode } from "react";
import type { StyleProp, ViewStyle } from "react-native";

import { NATIVE_LIQUID_GLASS_SUPPORTED } from "../../../../native/native-glass";

/**
 * Liquid Glass for chrome that floats over content (never for content itself). UIKit's glass
 * already answers Reduce Transparency and Increase Contrast; before iOS 26 it is the chrome blur.
 */
export function GlassSurface(props: {
  readonly children?: ReactNode;
  readonly style?: StyleProp<ViewStyle>;
  /** Tappable chrome: the glass reacts to touch. */
  readonly interactive?: boolean;
}) {
  if (NATIVE_LIQUID_GLASS_SUPPORTED) {
    return (
      <GlassView
        glassEffectStyle="regular"
        isInteractive={props.interactive}
        style={[{ overflow: "hidden" }, props.style]}
      >
        {props.children}
      </GlassView>
    );
  }
  return (
    <BlurView tint="systemChromeMaterial" style={[{ overflow: "hidden" }, props.style]}>
      {props.children}
    </BlurView>
  );
}
