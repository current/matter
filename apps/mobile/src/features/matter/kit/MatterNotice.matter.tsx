import { useGT } from "gt-react-native";
import { useEffect, type ReactNode } from "react";
import { AccessibilityInfo, Platform, Pressable, View } from "react-native";
import { SymbolView, type AppSymbolName } from "../../../components/ui/AppSymbol";
import { AppText } from "../../../components/ui/AppText";
import { cn } from "../../../lib/cn";
import { MOBILE_SHAPE } from "../../../lib/designTokens";
import { MOBILE_TYPOGRAPHY } from "../../../lib/typography";
import { MatterToneGlyph } from "./MatterToneGlyph.matter";
import { MATTER_NOTICE_SYMBOL, type MatterKitTone } from "./matterKitTones";
import { useMatterTextScale } from "./useMatterTextScale";

const WELL_SIZE = 24;
const FILL: Record<"default" | "warning" | "danger", string> = {
  default: "bg-grouped-card",
  warning: "bg-warning",
  danger: "bg-danger",
};

export interface MatterNoticeProps {
  readonly message: string;
  readonly messageNumberOfLines?: number;
  readonly title?: string;
  readonly tone?: "default" | "warning" | "danger";
  readonly icon?: AppSymbolName;
  readonly iconTone?: "default" | "danger";
  readonly floating?: boolean;
  readonly onDismiss?: () => void;
  readonly dismissLabel?: string;
  readonly actions?: ReactNode;
}

/**
 * A notice led by its status glyph in a tinted round well, words in ink, on one borderless fill per
 * tone (floating ones too), so stacked notices share one text edge. The well grows with Dynamic Type.
 */
export function MatterNotice(props: MatterNoticeProps) {
  const gt = useGT();
  const tone = props.tone ?? "default";
  const glyphTone: MatterKitTone =
    tone === "default" ? (props.iconTone === "danger" ? "danger" : "neutral") : tone;
  const scale = useMatterTextScale();
  const well = Math.round(WELL_SIZE * scale);
  const spoken = props.title ? `${props.title}. ${props.message}` : props.message;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- announces the message to VoiceOver through AccessibilityInfo
  useEffect(() => {
    // Live regions reach TalkBack; VoiceOver needs an explicit announcement.
    if (Platform.OS === "ios") AccessibilityInfo.announceForAccessibility(spoken);
  }, [spoken]);
  const borderRadius =
    Platform.OS === "android" ? MOBILE_SHAPE.group.android : MOBILE_SHAPE.group.ios;
  return (
    <View
      className={cn("border-continuous", FILL[tone])}
      // Concentric with the default-size well: the group radius less the well's radius.
      style={{ borderRadius, padding: borderRadius - WELL_SIZE / 2 }}
    >
      <View className="flex-row items-start gap-3">
        <MatterToneGlyph
          symbol={props.icon ?? MATTER_NOTICE_SYMBOL[glyphTone]}
          tone={glyphTone}
          size={well}
        />
        {/* Centres the first footnote line on the well at every text size. */}
        <View
          className="min-w-0 flex-1 gap-0.5"
          style={{
            paddingTop: Math.max(0, (well - MOBILE_TYPOGRAPHY.footnote.lineHeight * scale) / 2),
          }}
        >
          {props.title ? (
            <AppText textRole="footnote" className="font-t3-bold text-foreground">
              {props.title}
            </AppText>
          ) : null}
          {props.message ? (
            <AppText
              selectable
              numberOfLines={props.messageNumberOfLines}
              textRole="footnote"
              accessibilityLiveRegion="polite"
              className={cn("text-foreground", !props.title && "font-t3-medium")}
            >
              {props.message}
            </AppText>
          ) : null}
          {props.actions ? (
            <View className="mt-2.5 flex-row flex-wrap justify-end gap-2">{props.actions}</View>
          ) : null}
        </View>
        {props.onDismiss ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={props.dismissLabel ?? gt("Dismiss message")}
            onPress={props.onDismiss}
            hitSlop={10}
            className="items-center justify-center active:opacity-60"
            style={{ minWidth: well, minHeight: well }}
          >
            <SymbolView
              name="xmark"
              size={Math.round(14 * scale)}
              tintColorClassName="accent-icon-muted"
            />
          </Pressable>
        ) : null}
      </View>
    </View>
  );
}
