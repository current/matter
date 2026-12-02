import { View } from "react-native";
import { AppText as Text } from "../../../components/ui/AppText";
import { cn } from "../../../lib/cn";
import { useAppearancePreferences } from "../../settings/appearance/AppearancePreferencesProvider";
import { MATTER_KIT_TONES, MATTER_NEUTRAL_PILL_FILL, matterStatusPillTone } from "./matterKitTones";
import { useMatterTextScale } from "./useMatterTextScale";

/** Desktop's dotted kit pill: a status dot and medium words on the tone's quiet tint. */
// Upstream's `StatusTone` restated, so the hooked StatusPill doesn't import back from this file.
export function MatterStatusPill(props: {
  readonly label: string;
  readonly pillClassName: string;
  readonly textClassName: string;
  readonly size?: "default" | "compact";
}) {
  const compact = props.size === "compact";
  const { themeAppearance } = useAppearancePreferences();
  const tone = matterStatusPillTone(props.textClassName);
  // The label stops at 2×, so the dot and its gap stop there too.
  const scale = useMatterTextScale(2);
  const dot = Math.round(6 * scale);
  return (
    <View
      className={cn(
        "flex-row items-center rounded-full",
        // The trailing side is a step tighter: the words' side bearing already adds about 1pt.
        compact ? "py-1 pr-2 pl-2.5" : "py-1.5 pr-2.5 pl-3",
        tone === "neutral" ? null : props.pillClassName,
      )}
      style={{
        gap: Math.round(5 * scale),
        ...(tone === "neutral"
          ? {
              backgroundColor:
                MATTER_NEUTRAL_PILL_FILL[themeAppearance === "dark" ? "dark" : "light"],
            }
          : null),
      }}
    >
      <View
        testID="matter-status-dot"
        className={MATTER_KIT_TONES[tone].dot}
        style={{ width: dot, height: dot, borderRadius: dot / 2 }}
      />
      <Text
        className={cn("font-t3-medium", compact ? "text-2xs" : "text-xs", props.textClassName)}
        maxFontSizeMultiplier={2}
      >
        {props.label}
      </Text>
    </View>
  );
}
