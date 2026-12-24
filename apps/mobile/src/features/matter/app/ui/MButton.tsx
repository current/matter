import type { SFSymbol } from "expo-symbols";
import { ActivityIndicator, Pressable, StyleSheet, View } from "react-native";
import Animated from "react-native-reanimated";

import { NATIVE_LIQUID_GLASS_SUPPORTED } from "../../../../native/native-glass";
import { GlassControl } from "./GlassMaterial";
import { usePressScale } from "./motion";
import { MSymbol } from "./MSymbol";
import { MText } from "./MText";
import { hitSlopFor } from "./metrics";
import {
  MatterColors,
  useMatterFillInk,
  useMatterGlyphScale,
  useMatterTint,
  useMatterTintFill,
  useMatterTintOnFill,
} from "./tokens";

export type MButtonVariant = "filled" | "tinted" | "plain" | "glass";

const SMALL_HEIGHT = 34;
const CAPSULE = 999;
const SMALL_SLOP = hitSlopFor(SMALL_HEIGHT);

/**
 * A capsule button in UIKit's configurations. `large` is the 50pt onboarding button; `small` is
 * drawn 34pt tall inside content, as UIKit's small capsule is, with slop making a 44pt target.
 */
export function MButton(props: {
  readonly title: string;
  readonly onPress: () => void;
  readonly variant?: MButtonVariant;
  readonly size?: "large" | "small";
  readonly icon?: SFSymbol;
  readonly loading?: boolean;
  readonly disabled?: boolean;
  /** Off for a moment, to touch and VoiceOver alike, without dimming. */
  readonly held?: boolean;
  readonly destructive?: boolean;
  readonly accessibilityHint?: string;
  readonly accessibilityLabel?: string;
}) {
  const tint = useMatterTint();
  const tintOnFill = useMatterTintOnFill();
  const fill = useMatterTintFill();
  const fillInk = useMatterFillInk();
  const scale = useMatterGlyphScale();
  const variant = props.variant ?? "filled";
  const large = (props.size ?? "large") === "large";
  const color = props.destructive
    ? MatterColors.errorInk
    : variant === "tinted"
      ? tintOnFill
      : tint;
  const filledColor = props.destructive ? MatterColors.dangerFill : fill;
  const ink = variant === "filled" ? (props.destructive ? MatterColors.white : fillInk) : color;
  // A working button keeps its fill and its exact size: the spinner takes the icon's place, or the words'.
  const spinnerOverWords = props.loading === true && !props.icon;
  const dimmed = props.disabled === true && props.loading !== true;
  const off = props.disabled === true || props.loading === true || props.held === true;
  const nativeGlass = variant === "glass" && NATIVE_LIQUID_GLASS_SUPPORTED;
  const press = usePressScale({ disabled: off || nativeGlass });
  const iconSize = (large ? 19 : 15) * scale;
  const label = (
    <View style={styles.label}>
      {props.icon ? (
        <View style={{ width: iconSize, height: iconSize }}>
          {props.loading ? (
            <View style={styles.spinner}>
              <ActivityIndicator color={ink} />
            </View>
          ) : (
            <MSymbol name={props.icon} size={iconSize} weight="semibold" tintColor={ink} />
          )}
        </View>
      ) : null}
      <MText
        variant={large ? "headline" : "subheadline"}
        weight="600"
        align="center"
        style={{ color: ink, flexShrink: 1, opacity: spinnerOverWords ? 0 : 1 }}
      >
        {props.title}
      </MText>
      {spinnerOverWords ? (
        <View style={styles.spinner}>
          <ActivityIndicator color={ink} />
        </View>
      ) : null}
    </View>
  );
  const shape = [styles.base, large ? styles.large : styles.small];
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={props.accessibilityLabel ?? props.title}
      accessibilityHint={props.accessibilityHint}
      accessibilityState={{ disabled: off, busy: props.loading === true }}
      disabled={off}
      hitSlop={large ? undefined : { top: SMALL_SLOP, bottom: SMALL_SLOP }}
      onPressIn={press.onPressIn}
      onPressOut={press.onPressOut}
      onPress={props.onPress}
      style={{ maxWidth: "100%", opacity: dimmed ? 0.4 : 1 }}
    >
      <Animated.View style={press.style}>
        {variant === "glass" ? (
          <GlassControl radius={CAPSULE} style={shape}>
            {label}
          </GlassControl>
        ) : (
          <View
            style={[
              shape,
              variant === "filled"
                ? { backgroundColor: filledColor }
                : variant === "tinted"
                  ? { backgroundColor: MatterColors.fill }
                  : null,
            ]}
          >
            {label}
          </View>
        )}
      </Animated.View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  base: {
    borderRadius: CAPSULE,
    borderCurve: "continuous",
    alignItems: "center",
    justifyContent: "center",
  },
  large: { minHeight: 50, paddingHorizontal: 24, paddingVertical: 8 },
  small: { minHeight: SMALL_HEIGHT, minWidth: 44, paddingHorizontal: 14, paddingVertical: 6 },
  spinner: { ...StyleSheet.absoluteFill, alignItems: "center", justifyContent: "center" },
  label: { flexDirection: "row", alignItems: "center", gap: 7, flexShrink: 1 },
});
