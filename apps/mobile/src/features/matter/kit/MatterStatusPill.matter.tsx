import { View } from "react-native";

import { AppText as Text } from "../../../components/ui/AppText";
import { cn } from "../../../lib/cn";
import { matterStatusDotClass } from "./matterKitTones";

/** Desktop's dotted kit pill: a status dot and medium words on the tone's quiet tint. */
// Upstream's `StatusTone` restated, so the hooked StatusPill doesn't import back from this file.
export function MatterStatusPill(props: {
  readonly label: string;
  readonly pillClassName: string;
  readonly textClassName: string;
  readonly size?: "default" | "compact";
}) {
  const compact = props.size === "compact";
  return (
    <View
      className={cn(
        "flex-row items-center gap-1.5 rounded-full",
        compact ? "px-2.5 py-1" : "px-3 py-1.5",
        props.pillClassName,
      )}
    >
      <View
        testID="matter-status-dot"
        className={cn("h-1.5 w-1.5 rounded-full", matterStatusDotClass(props.textClassName))}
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
