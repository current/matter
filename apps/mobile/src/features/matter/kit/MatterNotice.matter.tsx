import { useGT } from "gt-react-native";
import { useEffect } from "react";
import { AccessibilityInfo, Platform, Pressable, View } from "react-native";

import { SymbolView, type AppSymbolName } from "../../../components/ui/AppSymbol";
import { AppText } from "../../../components/ui/AppText";
import { GlassSurface } from "../../../components/ui/GlassSurface";
import { cn } from "../../../lib/cn";
import { MOBILE_SHAPE } from "../../../lib/designTokens";
import { MatterToneGlyph } from "./MatterToneGlyph.matter";
import { MATTER_NOTICE_SYMBOL, type MatterKitTone } from "./matterKitTones";

const WELL_SIZE = 24;
const WELL_RADIUS = WELL_SIZE / 2;

export interface MatterNoticeProps {
  readonly message: string;
  readonly tone?: "default" | "danger";
  readonly icon?: AppSymbolName;
  readonly iconTone?: "default" | "danger";
  readonly floating?: boolean;
  readonly onDismiss?: () => void;
  readonly dismissLabel?: string;
}

/**
 * A notice led by its status glyph in a tinted round well, words in ink. Danger keeps its tinted
 * fill so it doesn't lose emphasis; floating notices stay on glass.
 */
export function MatterNotice(props: MatterNoticeProps) {
  const gt = useGT();
  const danger = props.tone === "danger";
  const glyphTone: MatterKitTone = danger || props.iconTone === "danger" ? "danger" : "neutral";
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- announces the message to VoiceOver through AccessibilityInfo
  useEffect(() => {
    // Live regions reach TalkBack; VoiceOver needs an explicit announcement.
    if (Platform.OS === "ios") AccessibilityInfo.announceForAccessibility(props.message);
  }, [props.message]);

  const content = (
    <View className="flex-row items-start gap-3">
      <MatterToneGlyph
        symbol={props.icon ?? MATTER_NOTICE_SYMBOL[glyphTone]}
        tone={glyphTone}
        size={WELL_SIZE}
      />
      {/* Centres the footnote's first line on the 24pt well. */}
      <AppText
        selectable
        textRole="footnote"
        accessibilityLiveRegion="polite"
        className={cn("min-w-0 flex-1 pt-0.5 text-foreground", !props.floating && "font-t3-medium")}
      >
        {props.message}
      </AppText>
      {props.onDismiss ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={props.dismissLabel ?? gt("Dismiss message")}
          onPress={props.onDismiss}
          hitSlop={10}
          className="min-h-6 min-w-6 items-center justify-center active:opacity-60"
        >
          <SymbolView
            name="xmark"
            size={14}
            tintColorClassName={danger ? "accent-danger-foreground" : "accent-icon-muted"}
          />
        </Pressable>
      ) : null}
    </View>
  );
  const borderRadius =
    Platform.OS === "android" ? MOBILE_SHAPE.group.android : MOBILE_SHAPE.group.ios;
  // Concentric with the 24pt round well: the inset is the group radius less the well's radius.
  const shape = { borderRadius, padding: borderRadius - WELL_RADIUS };
  if (props.floating && Platform.OS === "ios")
    return <GlassSurface style={shape}>{content}</GlassSurface>;
  return (
    <View
      className={cn(
        "border-continuous",
        props.floating
          ? cn("border", danger ? "border-danger-border bg-danger" : "border-border bg-card")
          : danger
            ? "bg-danger"
            : "bg-grouped-card",
      )}
      style={shape}
    >
      {content}
    </View>
  );
}
