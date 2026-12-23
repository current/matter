import { useGT } from "gt-react-native";
import { useState } from "react";
import { ActivityIndicator, StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { WebView } from "react-native-webview";

import { useBarInset } from "../../../../components/ui/useBarInset";
import { webViewDecelerationRate } from "../../../../lib/webViewDecelerationRate";
import { NATIVE_LIQUID_GLASS_SUPPORTED } from "../../../../native/native-glass";
import { MButton } from "../ui/MButton";
import { MText } from "../ui/MText";
import { MatterColors, useLayoutMargin } from "../ui/tokens";
import { allowArtifactDocument, type prepareArtifactPreview } from "./artifactPreview";
import { BotUiArtifactView } from "./BotUiArtifactView";

export function BotUiArtifactPreview(props: { readonly content: string }) {
  return <BotUiArtifactView content={props.content} />;
}

export function BotArtifactPreview(props: {
  readonly document: Exclude<ReturnType<typeof prepareArtifactPreview>, string>;
  readonly versionLabel: string;
  readonly onStop: () => void;
  readonly onFailure: () => void;
}) {
  const gt = useGT();
  const [generation, setGeneration] = useState(0);
  const barInset = useBarInset();
  const insets = useSafeAreaInsets();
  const margin = useLayoutMargin();
  return (
    <View
      style={[
        styles.page,
        { paddingTop: NATIVE_LIQUID_GLASS_SUPPORTED ? barInset : 0, paddingBottom: insets.bottom },
      ]}
    >
      <View style={[styles.controls, { paddingHorizontal: margin }]}>
        <View style={styles.version}>
          <MText variant="footnote" weight="600">
            {props.versionLabel}
          </MText>
          <MText variant="caption1" color="secondaryInk">{gt`Changes are temporary`}</MText>
        </View>
        <MButton
          variant="plain"
          size="small"
          icon="arrow.counterclockwise"
          title={gt`Reset`}
          onPress={() => setGeneration((n) => n + 1)}
        />
        <MButton
          variant="tinted"
          size="small"
          icon="stop.fill"
          title={gt`Stop Preview`}
          accessibilityHint={gt`Returns to the source.`}
          onPress={props.onStop}
        />
      </View>
      <WebView
        key={generation}
        source={{ html: props.document.html }}
        startInLoadingState
        renderLoading={() => (
          <ActivityIndicator style={StyleSheet.absoluteFill} accessibilityLabel={gt`Loading`} />
        )}
        // WebView hands non-whitelisted schemes to Linking before consulting our callback.
        originWhitelist={["*"]}
        onShouldStartLoadWithRequest={allowArtifactDocument}
        onOpenWindow={() => {}}
        javaScriptEnabled={props.document.javaScriptEnabled}
        javaScriptCanOpenWindowsAutomatically={false}
        allowFileAccess={false}
        allowFileAccessFromFileURLs={false}
        allowUniversalAccessFromFileURLs={false}
        allowsLinkPreview={false}
        dataDetectorTypes="none"
        mediaCapturePermissionGrantType="deny"
        allowsInlineMediaPlayback
        mediaPlaybackRequiresUserAction
        incognito
        cacheEnabled={false}
        domStorageEnabled={false}
        decelerationRate={webViewDecelerationRate}
        accessibilityLabel={gt`Offline Preview`}
        onError={props.onFailure}
        onContentProcessDidTerminate={props.onFailure}
        onRenderProcessGone={props.onFailure}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: MatterColors.groupedBackground },
  controls: {
    flexDirection: "row",
    alignItems: "center",
    flexWrap: "wrap",
    paddingVertical: 10,
    rowGap: 10,
  },
  version: { flexGrow: 1, paddingEnd: 6 },
});
