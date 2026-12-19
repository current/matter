import { GlassSurface as MatterGlass } from "../../features/matter/app/ui/GlassSurface";
import { NATIVE_LIQUID_GLASS_SUPPORTED } from "../../native/native-glass";
import type { ReactNode, Ref } from "react";
import {
  Platform,
  StyleSheet,
  View,
  type ColorValue,
  type ViewInstance,
  type ViewProps,
  type ViewStyle,
} from "react-native";
import { withUniwind } from "uniwind";

import { MOBILE_SHAPE } from "../../lib/designTokens";
import { cn } from "../../lib/cn";
import { useAppearancePreferences } from "../../features/settings/appearance/AppearancePreferencesProvider";
import { GlassBackdrop } from "./GlassBackdrop";

export const ThemedGlassView = withUniwind(MatterGlass, {
  style: { fromClassName: "className" },
});

interface GlassSurfaceProps extends ViewProps {
  readonly ref?: Ref<ViewInstance>;
  readonly children: ReactNode;
  readonly chrome?: "default" | "none";
  readonly fallbackColor?: ColorValue;
  readonly fallbackClassName?: string;
}

export function GlassSurface({
  ref,
  children,
  chrome = "default",
  fallbackColor,
  fallbackClassName,
  className,
  style,
  ...props
}: GlassSurfaceProps) {
  const { themeAppearance } = useAppearancePreferences();
  const isDarkMode = themeAppearance === "dark";
  if (NATIVE_LIQUID_GLASS_SUPPORTED) {
    const radius = StyleSheet.flatten(style)?.borderRadius;
    return (
      <ThemedGlassView
        {...props}
        ref={ref}
        radius={typeof radius === "number" ? radius : MOBILE_SHAPE.glass}
        className={className}
        colorScheme={isDarkMode ? "dark" : "light"}
        style={style}
      >
        {children}
      </ThemedGlassView>
    );
  }

  const hasShadow = chrome !== "none" && Platform.OS !== "android";
  const surfaceStyle: ViewStyle = {
    borderRadius: MOBILE_SHAPE.glass,
    overflow: "hidden",
    shadowColor: hasShadow ? "#000000" : "transparent",
    shadowOpacity: hasShadow ? (isDarkMode ? 0.22 : 0.08) : 0,
    shadowRadius: hasShadow ? 28 : 0,
    shadowOffset: { width: 0, height: hasShadow ? 14 : 0 },
    elevation: hasShadow ? 12 : 0,
  };

  return (
    <View
      {...props}
      ref={ref}
      className={cn(
        chrome === "none" ? "border-0 border-transparent" : "border border-border",
        fallbackClassName,
        className,
      )}
      style={[surfaceStyle, style]}
    >
      <GlassBackdrop fallbackColor={fallbackColor} />
      {children}
    </View>
  );
}
