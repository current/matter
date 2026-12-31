import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { useGT } from "gt-react-native";
import { useState } from "react";
import { ActivityIndicator, StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { WebView } from "react-native-webview";

import { useBarInset } from "../../../../components/ui/useBarInset";
import * as Dialog from "../../../../components/ui/Dialog";
import { copyTextWithHaptic } from "../../../../lib/copyTextWithHaptic";
import { webViewDecelerationRate } from "../../../../lib/webViewDecelerationRate";
import { NATIVE_LIQUID_GLASS_SUPPORTED } from "../../../../native/native-glass";
import { errorHaptic, successHaptic } from "../ui/haptics";
import { MButton } from "../ui/MButton";
import { MText } from "../ui/MText";
import { MatterColors, useLayoutMargin } from "../ui/tokens";
import { readArtifactPage, saveArtifactPage } from "./artifactPageStore";
import {
  allowArtifactDocument,
  prepareArtifactPreview,
  readArtifactPagePost,
} from "./artifactPreview";
import { addTextToDraft } from "./botDocumentDraft";
import { BotUiArtifactView } from "./BotUiArtifactView";

export function BotUiArtifactPreview(props: { readonly content: string }) {
  return <BotUiArtifactView content={props.content} />;
}

export type ArtifactPreview = Exclude<ReturnType<typeof prepareArtifactPreview>, string>;

export async function openArtifactPreview(kind: "html" | "react", content: string, id: string) {
  return prepareArtifactPreview(kind, content, await readArtifactPage(id));
}

export function BotArtifactPreview(props: {
  readonly document: ArtifactPreview;
  readonly id: string;
  readonly onStartOver: () => void;
  /** The chat an answer can go to. */
  readonly chat: ScopedThreadRef | null;
  readonly versionLabel: string;
  readonly onStop: () => void;
  readonly onFailure: () => void;
}) {
  const gt = useGT();
  const [answer, setAnswer] = useState("");
  const { remembers } = props.document;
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
          {remembers ? (
            <MText variant="caption1" color="secondaryInk">{gt`Answers stay on this device`}</MText>
          ) : null}
        </View>
        {remembers ? (
          <MButton
            variant="plain"
            size="small"
            icon="arrow.counterclockwise"
            title={gt`Start Over`}
            onPress={() =>
              void Dialog.confirm({
                title: gt`Start Over?`,
                message: gt`This clears what you picked and typed on this page.`,
                confirmText: gt`Start Over`,
                destructive: true,
                onConfirm: () => void saveArtifactPage(props.id, {}).then(props.onStartOver),
              })
            }
          />
        ) : null}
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
        onMessage={({ nativeEvent }) => {
          const message = readArtifactPagePost(nativeEvent.data);
          if (!message) return;
          void saveArtifactPage(props.id, message.values);
          setAnswer(message.answer ?? "");
        }}
        onError={props.onFailure}
        onContentProcessDidTerminate={props.onFailure}
        onRenderProcessGone={props.onFailure}
      />
      {props.document.answer ? <PageAnswer text={answer} chat={props.chat} /> : null}
    </View>
  );
}

/** Drawn by the app, outside the page: a page can offer its answer but never send it. */
function PageAnswer({ text, chat }: { text: string; chat: ScopedThreadRef | null }) {
  const gt = useGT();
  const margin = useLayoutMargin();
  const [added, setAdded] = useState<string | null>(null);
  return (
    <View style={[styles.controls, styles.answer, { paddingHorizontal: margin }]}>
      <View style={styles.version}>
        <MText variant="footnote" color="secondaryInk" accessibilityLiveRegion="polite">
          {added !== null && added === text
            ? gt`Added to your draft. Read it before you send.`
            : gt`Your answer`}
        </MText>
      </View>
      <MButton
        variant="plain"
        size="small"
        icon="doc.on.doc"
        title={gt`Copy`}
        disabled={!text}
        onPress={() => copyTextWithHaptic(text)}
      />
      {chat ? (
        <MButton
          variant="tinted"
          size="small"
          icon="text.badge.plus"
          title={gt`Add to Chat`}
          disabled={!text}
          onPress={async () => {
            const result = await addTextToDraft(chat, text);
            if (result === "added") {
              setAdded(text);
              successHaptic();
            } else if (result === "editing") {
              errorHaptic();
              Dialog.alert(gt`Finish editing the queued message before adding text to your draft.`);
            }
          }}
        />
      ) : null}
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
  answer: { gap: 8 },
  version: { flexGrow: 1, paddingEnd: 6 },
});
