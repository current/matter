import { memo, useId } from "react";
import { StyleSheet, View } from "react-native";
import Svg, { Circle, Defs, RadialGradient, Stop } from "react-native-svg";

import { mixThemePreviewBase, THEME_PREVIEW_RENDER_SPECS } from "@t3tools/shared/themePreview";

import {
  getMobileThemePreviewColors,
  type MobileThemeAppearance,
  type MobileThemeId,
} from "../../../../../lib/mobileTheme";
import { useAppearancePreferences } from "../../../../settings/appearance/AppearancePreferencesProvider";
import { MatterColors } from "../../ui/tokens";

const percent = (value: number) => `${value * 100}%`;

const ThemeOrb = memo(function ThemeOrb(props: {
  readonly appearance: MobileThemeAppearance;
  readonly themeId: MobileThemeId;
  readonly size: number;
}) {
  const idPrefix = useId().replaceAll(":", "");
  const { systemColorPalettes } = useAppearancePreferences();
  const palette = systemColorPalettes?.[props.appearance];
  const colors =
    props.themeId === "material-you" && palette
      ? { canvas: palette.surface, accent: palette.primary, messageAction: palette.tertiary }
      : getMobileThemePreviewColors(props.themeId, props.appearance);
  const spec = THEME_PREVIEW_RENDER_SPECS[props.appearance];
  const reach = (center: readonly [number, number]) =>
    Math.hypot(Math.max(center[0], 1 - center[0]), Math.max(center[1], 1 - center[1]));
  const accentId = `${idPrefix}-accent`;
  const actionId = `${idPrefix}-action`;
  return (
    <Svg width={props.size} height={props.size} viewBox="0 0 64 64">
      <Defs>
        <RadialGradient
          id={accentId}
          cx={percent(spec.accent.center[0])}
          cy={percent(spec.accent.center[1])}
          fx={percent(spec.accent.center[0])}
          fy={percent(spec.accent.center[1])}
          r={percent(reach(spec.accent.center))}
        >
          <Stop offset="0%" stopColor={colors.accent} stopOpacity={1} />
          <Stop
            offset={percent(spec.accent.middleOffset)}
            stopColor={colors.accent}
            stopOpacity={spec.accent.middleOpacity}
          />
          <Stop offset={percent(spec.accent.endOffset)} stopColor={colors.accent} stopOpacity={0} />
          <Stop offset="100%" stopColor={colors.accent} stopOpacity={0} />
        </RadialGradient>
        <RadialGradient
          id={actionId}
          cx={percent(spec.action.center[0])}
          cy={percent(spec.action.center[1])}
          fx={percent(spec.action.center[0])}
          fy={percent(spec.action.center[1])}
          r={percent(reach(spec.action.center))}
        >
          <Stop
            offset="0%"
            stopColor={colors.messageAction}
            stopOpacity={spec.action.startOpacity}
          />
          <Stop
            offset={percent(spec.action.endOffset)}
            stopColor={colors.messageAction}
            stopOpacity={0}
          />
          <Stop offset="100%" stopColor={colors.messageAction} stopOpacity={0} />
        </RadialGradient>
      </Defs>
      <Circle cx="32" cy="32" r="32" fill={mixThemePreviewBase(colors, props.appearance)} />
      <Circle cx="32" cy="32" r="32" fill={`url(#${actionId})`} />
      <Circle cx="32" cy="32" r="32" fill={`url(#${accentId})`} />
    </Svg>
  );
});

/** A theme's real colors as one disc: its light look on the left, its dark look on the right. */
export function ThemeSwatch(props: { readonly themeId: MobileThemeId; readonly size?: number }) {
  const size = props.size ?? 29;
  const half = size / 2;
  return (
    <View
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={[styles.disc, { width: size, height: size, borderRadius: half }]}
    >
      <View style={[styles.half, { width: half }]}>
        <ThemeOrb appearance="light" themeId={props.themeId} size={size} />
      </View>
      <View style={[styles.half, { width: half }]}>
        <View style={{ marginLeft: -half }}>
          <ThemeOrb appearance="dark" themeId={props.themeId} size={size} />
        </View>
      </View>
      <View pointerEvents="none" style={[styles.rim, { borderRadius: half }]} />
    </View>
  );
}

const styles = StyleSheet.create({
  disc: { flexDirection: "row", overflow: "hidden" },
  half: { overflow: "hidden" },
  rim: {
    position: "absolute",
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: MatterColors.separator,
  },
});
