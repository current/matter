import { memo, useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { AppState, useColorScheme, View } from "react-native";
import {
  Easing,
  useAnimatedReaction,
  useReducedMotion,
  useSharedValue,
  withRepeat,
  withTiming,
  type SharedValue,
} from "react-native-reanimated";
import Svg, { Path } from "react-native-svg";
import { WebView, type WebViewMessageEvent } from "react-native-webview";
import { scheduleOnRN } from "react-native-worklets";

import {
  buildVoiceWaveHtml,
  VOICE_WAVE_MESSAGE_FAILED,
  VOICE_WAVE_MESSAGE_READY,
  voiceWavePageLevel,
  voiceWavePageState,
  type VoiceWaveMobileMode,
} from "./voiceWaveMobileLogic";

export type { VoiceWaveMobileMode };

const VOICE_WAVE_SOURCE = { html: buildVoiceWaveHtml() };

function subscribeAppState(onChange: () => void) {
  const subscription = AppState.addEventListener("change", onChange);
  return () => subscription.remove();
}
const appIsActive = () => AppState.currentState === "active";

/** The vector stand-in when the WebView has no WebGL: the open line, without its motion. */
function VoiceWaveFallback(props: {
  readonly width: number;
  readonly height: number;
  readonly color: string;
}) {
  const { width, height, color } = props;
  const line = (rise: number) => {
    const y = height / 2 - rise * height;
    const mid = height / 2;
    return `M0 ${mid}H${width * 0.15}C${width * 0.35} ${mid} ${width * 0.35} ${y} ${width / 2} ${y}S${width * 0.65} ${mid} ${width * 0.85} ${mid}H${width}`;
  };
  return (
    <Svg width={width} height={height}>
      {[0.3, 0.16, -0.16, -0.3].map((rise) => (
        <Path key={rise} d={line(rise)} stroke={color} strokeWidth={1.5} fill="none" />
      ))}
    </Svg>
  );
}

/**
 * Matter's voice wave in a transparent WebGL WebView. State changes and coarse steps of the level
 * reach the page, which smooths them; it stops drawing while inactive or in the background.
 */
export const VoiceWaveMobile = memo(function VoiceWaveMobile(props: {
  readonly level: SharedValue<number> | number;
  readonly active: boolean;
  readonly mode?: VoiceWaveMobileMode;
  readonly width: number;
  readonly height: number;
  /** A small inline strip on the app's own surface; otherwise it stands on Voice Mode's black. */
  readonly compact?: boolean;
}) {
  const { level, width, height } = props;
  const mode = props.mode ?? "listening";
  const reducedMotion = useReducedMotion();
  const scheme = useColorScheme();
  const dark = !props.compact || scheme === "dark";
  const appActive = useSyncExternalStore(subscribeAppState, appIsActive);
  const webView = useRef<WebView<object>>(null);
  const [ready, setReady] = useState(false);
  const [failed, setFailed] = useState(false);
  const pageState = voiceWavePageState({
    mode,
    active: props.active && appActive,
    reducedMotion,
    dark,
  });
  const pageStateJson = JSON.stringify(pageState);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- pushes state changes into the WebView page, which lives outside React
  useEffect(() => {
    if (!ready) return;
    webView.current?.injectJavaScript(`window.__voiceWave.set(${pageStateJson});true;`);
  }, [ready, pageStateJson]);

  // Speech has no output meter here, so a slow swell stands in for the reply's level.
  const swell = useSharedValue(0);
  const speaking = mode === "speaking";
  const swelling = speaking && props.active && !reducedMotion;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- drives the UI-thread swell while the assistant speaks
  useEffect(() => {
    swell.set(
      swelling
        ? withRepeat(withTiming(1, { duration: 850, easing: Easing.inOut(Easing.quad) }), -1, true)
        : withTiming(0, { duration: 200 }),
    );
  }, [swelling, swell]);

  const sendLevel = useCallback((value: number) => {
    webView.current?.injectJavaScript(`window.__voiceWave.level(${value});true;`);
  }, []);
  const listens = ready && !pageState.still;
  useAnimatedReaction(
    () => {
      if (!listens) return null;
      const heard = typeof level === "number" ? level : level.value;
      return voiceWavePageLevel(Math.max(heard, speaking ? 0.2 + 0.35 * swell.value : 0));
    },
    (next, previous) => {
      if (next !== null && next !== previous) scheduleOnRN(sendLevel, next);
    },
    [listens, level, speaking],
  );

  const onMessage = (event: WebViewMessageEvent) => {
    const type = (() => {
      try {
        return (JSON.parse(event.nativeEvent.data) as { readonly type?: unknown }).type;
      } catch {
        return null;
      }
    })();
    if (type === VOICE_WAVE_MESSAGE_READY) setReady(true);
    else if (type === VOICE_WAVE_MESSAGE_FAILED) setFailed(true);
  };

  return (
    <View
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      pointerEvents="none"
      style={{
        width,
        height,
        alignItems: "center",
        justifyContent: "center",
        overflow: "hidden",
        borderRadius: props.compact ? height / 2 : 0,
      }}
    >
      {failed ? (
        <VoiceWaveFallback width={width} height={height} color={dark ? "#f5f5f7" : "#1a1a1c"} />
      ) : (
        <WebView<object>
          ref={webView}
          source={VOICE_WAVE_SOURCE}
          onMessage={onMessage}
          onContentProcessDidTerminate={() => {
            setReady(false);
            webView.current?.reload();
          }}
          style={{ width, height, backgroundColor: "transparent" }}
          containerStyle={{ backgroundColor: "transparent" }}
          scrollEnabled={false}
          bounces={false}
          overScrollMode="never"
          showsHorizontalScrollIndicator={false}
          showsVerticalScrollIndicator={false}
          javaScriptEnabled
          setSupportMultipleWindows={false}
          allowsLinkPreview={false}
          textInteractionEnabled={false}
          androidLayerType="hardware"
          cacheEnabled={false}
        />
      )}
    </View>
  );
});
