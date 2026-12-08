import { msg, useGT, useMessages, type Msg } from "gt-react-native";
import {
  MATTER_NATIVE_STREAM_ANIMATION_IDS,
  type MatterNativeStreamAnimationId,
} from "@t3tools/client-runtime/matter/stream-animation";
import { useEffect, useState } from "react";
import { Pressable, StyleSheet, View } from "react-native";

import { useReduceMotionEnabled } from "../../../../../lib/appState";
import { resolveNativeMarkdownTypography } from "../../../../../lib/appearancePreferences";
// oxlint-disable-next-line t3code/no-mobile-uniwind-theme-escape-hatches -- the native markdown view takes resolved colors, as in ThreadFeed
import { useUniwindTheme } from "../../../../../lib/useUniwindTheme";
import {
  SelectableMarkdownText,
  type NativeMarkdownTextStyle,
} from "../../../../../native/SelectableMarkdownText";
import { useAppearancePreferences } from "../../../../settings/appearance/AppearancePreferencesProvider";
import { MatterStreamingTextScope } from "../../../streaming/MatterStreamingText.matter";
import {
  setMatterStreamAnimation,
  useMatterStreamAnimationSetting,
} from "../../../streaming/matterStreamAnimationStore";
import {
  matterStreamPreviewArrivals,
  PREVIEW_TURN_END_DELAY_MS,
} from "../../../streaming/matterStreamPreview";
import { useInterfaceFontFamilies } from "../../ui/interfaceFontStore";
import { MSection } from "../../ui/MList";
import { MSymbol } from "../../ui/MSymbol";
import { MatterColors } from "../../ui/tokens";
import { MCheckRow } from "../kit/MSettingsRows";

const STREAM_ANIMATION_COPY: Readonly<
  Record<
    MatterNativeStreamAnimationId,
    { readonly name: string | Msg; readonly description: string | Msg }
  >
> = {
  instant: {
    name: msg({ context: "streaming text animation" })`Instant`,
    description: msg({
      context: "streaming text animation",
    })`Text appears as it arrives, with no motion`,
  },
  fade: {
    name: msg({ context: "streaming text animation" })`Soft Fade`,
    description: msg({ context: "streaming text animation" })`New words glide in with a light fade`,
  },
  typewriter: {
    name: msg({ context: "streaming text animation" })`Smooth Pace`,
    description: msg({ context: "streaming text animation" })`Evens out bursts into a steady flow`,
  },
  phrase: {
    name: msg({ context: "streaming text animation" })`Phrase`,
    description: msg({
      context: "streaming text animation",
    })`A whole phrase lands at once, so nothing moves while you read`,
  },
};

function usePreviewTextStyle(): NativeMarkdownTextStyle {
  const { appearance, monoFontFamily } = useAppearancePreferences();
  const fontFamilies = useInterfaceFontFamilies();
  const theme = useUniwindTheme();
  const typography = resolveNativeMarkdownTypography(appearance.baseFontSize);
  return {
    color: theme["--color-md-body"],
    strongColor: theme["--color-md-strong"],
    mutedColor: theme["--color-md-body"],
    linkColor: theme["--color-md-link"],
    inlineCodeColor: theme["--color-foreground-secondary"],
    codeColor: theme["--color-md-code-text"],
    codeBackgroundColor: theme["--color-md-code-bg"],
    codeBlockBackgroundColor: theme["--color-md-code-bg"],
    fileTextColor: theme["--color-md-code-text"],
    quoteMarkerColor: theme["--color-md-blockquote-border"],
    dividerColor: theme["--color-md-hr"],
    fontSize: typography.fontSize,
    lineHeight: typography.lineHeight,
    headingFontSizes: typography.headingFontSizes,
    fontFamily: fontFamilies.regular,
    headingFontFamily: fontFamilies.bold,
    boldFontFamily: fontFamilies.bold,
    monoFontFamily,
  };
}

/** Plays the sample once on mount, through the same native view and scope the chat uses. */
function StreamPreview(props: {
  readonly sample: string;
  readonly textStyle: NativeMarkdownTextStyle;
  readonly reduceMotion: boolean;
}) {
  const [arrived, setArrived] = useState(props.reduceMotion ? props.sample.length : 0);
  const [streaming, setStreaming] = useState(!props.reduceMotion);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- replays a timed sample stream; the timers end with the sample.
  useEffect(() => {
    if (props.reduceMotion) return;
    const arrivals = matterStreamPreviewArrivals(props.sample);
    const timers = arrivals.map((arrival) =>
      setTimeout(() => setArrived(arrival.length), arrival.at),
    );
    const end = (arrivals.at(-1)?.at ?? 0) + PREVIEW_TURN_END_DELAY_MS;
    timers.push(setTimeout(() => setStreaming(false), end));
    return () => timers.forEach(clearTimeout);
  }, [props.sample, props.reduceMotion]);

  const visible = props.sample.slice(0, arrived);
  return (
    <View>
      {/* The whole sample, hidden, holds the height so rows below don't move as words arrive. */}
      <View
        style={styles.holder}
        importantForAccessibility="no-hide-descendants"
        accessibilityElementsHidden
      >
        <SelectableMarkdownText markdown={props.sample} textStyle={props.textStyle} />
      </View>
      <View style={styles.overlay}>
        {visible.length > 0 ? (
          <MatterStreamingTextScope streaming={streaming}>
            <SelectableMarkdownText markdown={visible} textStyle={props.textStyle} />
          </MatterStreamingTextScope>
        ) : null}
      </View>
    </View>
  );
}

/** How assistant text arrives while it streams, saved on this device. */
export function StreamingTextSection() {
  const gt = useGT();
  const m = useMessages();
  const animation = useMatterStreamAnimationSetting();
  const reduceMotion = useReduceMotionEnabled();
  const textStyle = usePreviewTextStyle();
  const [replay, setReplay] = useState(0);
  const sample = gt`Moved the session store behind \`reconnect()\`, so a dropped socket resumes mid-turn and every streamed word lands exactly once.`;
  return (
    <MSection
      header={gt`Streaming Text`}
      footer={gt`How new words appear while an assistant replies. Finished messages always render plain. Reduce Motion shows text instantly.`}
    >
      <View style={styles.previewRow}>
        <View style={styles.previewText}>
          <StreamPreview
            key={`${animation}:${replay}:${reduceMotion}`}
            sample={sample}
            textStyle={textStyle}
            reduceMotion={reduceMotion}
          />
        </View>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={gt`Replay preview`}
          hitSlop={8}
          onPress={() => setReplay((count) => count + 1)}
          style={({ pressed }) => [styles.replay, pressed ? styles.replayPressed : null]}
        >
          <MSymbol name="arrow.clockwise" size={15} weight="semibold" color="secondaryLabel" />
        </Pressable>
      </View>
      {MATTER_NATIVE_STREAM_ANIMATION_IDS.map((id) => (
        <MCheckRow
          key={id}
          title={m(STREAM_ANIMATION_COPY[id].name)}
          subtitle={m(STREAM_ANIMATION_COPY[id].description)}
          checked={animation === id}
          onPress={() => setMatterStreamAnimation(id)}
        />
      ))}
    </MSection>
  );
}

const styles = StyleSheet.create({
  previewRow: { flexDirection: "row", alignItems: "flex-start", gap: 12, padding: 16 },
  previewText: { flex: 1, minWidth: 0 },
  holder: { opacity: 0 },
  overlay: { position: "absolute", left: 0, right: 0, top: 0 },
  replay: {
    width: 30,
    height: 30,
    borderRadius: 15,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: MatterColors.fill,
  },
  replayPressed: { opacity: 0.6 },
});
