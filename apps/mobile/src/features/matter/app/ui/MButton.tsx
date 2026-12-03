import type { SFSymbol } from "expo-symbols";
import { ActivityIndicator, Pressable, StyleSheet, View } from "react-native";

import { GlassSurface } from "./GlassSurface";
import { MSymbol } from "./MSymbol";
import { MText } from "./MText";
import { MatterColors, useMatterTint } from "./tokens";

export type MButtonVariant = "filled" | "tinted" | "plain" | "glass";

/**
 * A capsule button in UIKit's configurations. `large` is the 50pt onboarding button; `small` sits
 * inside content.
 */
export function MButton(props: {
  readonly title: string;
  readonly onPress: () => void;
  readonly variant?: MButtonVariant;
  readonly size?: "large" | "small";
  readonly icon?: SFSymbol;
  readonly loading?: boolean;
  readonly disabled?: boolean;
  readonly destructive?: boolean;
  readonly accessibilityHint?: string;
}) {
  const tint = useMatterTint();
  const variant = props.variant ?? "filled";
  const large = (props.size ?? "large") === "large";
  const color = props.destructive ? MatterColors.red : tint;
  const ink = variant === "filled" ? MatterColors.white : color;
  const inactive = props.disabled === true || props.loading === true;
  const label = (
    <View style={styles.label}>
      {props.loading ? (
        <ActivityIndicator color={ink} />
      ) : props.icon ? (
        <MSymbol name={props.icon} size={large ? 19 : 15} weight="semibold" tintColor={ink} />
      ) : null}
      <MText variant={large ? "headline" : "subheadline"} weight="600" style={{ color: ink }}>
        {props.title}
      </MText>
    </View>
  );
  const shape = [styles.base, large ? styles.large : styles.small];
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={props.title}
      accessibilityHint={props.accessibilityHint}
      accessibilityState={{ disabled: inactive, busy: props.loading === true }}
      disabled={inactive}
      onPress={props.onPress}
      style={({ pressed }) => ({ opacity: inactive ? 0.4 : pressed ? 0.7 : 1 })}
    >
      {variant === "glass" ? (
        <GlassSurface interactive style={shape}>
          {label}
        </GlassSurface>
      ) : (
        <View
          style={[
            shape,
            variant === "filled"
              ? { backgroundColor: color }
              : variant === "tinted"
                ? { backgroundColor: MatterColors.fill }
                : null,
          ]}
        >
          {label}
        </View>
      )}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  base: {
    borderRadius: 999,
    borderCurve: "continuous",
    alignItems: "center",
    justifyContent: "center",
  },
  large: { minHeight: 50, paddingHorizontal: 24 },
  small: { minHeight: 34, paddingHorizontal: 14 },
  label: { flexDirection: "row", alignItems: "center", gap: 7 },
});
