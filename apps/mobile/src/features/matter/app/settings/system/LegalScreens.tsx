import {
  MATTER_LICENSE_PAGE_URL,
  MATTER_PRIVACY_PAGE_URL,
  MATTER_SECURITY_PAGE_URL,
} from "@t3tools/shared/matterLinks";
import { useGT } from "gt-react-native";
import { useLayoutEffect, useState } from "react";
import { ActivityIndicator, StyleSheet, View } from "react-native";
import { WebView } from "react-native-webview";

import { tryOpenExternalUrl } from "../../../../../lib/openExternalUrl";
import { webViewDecelerationRate } from "../../../../../lib/webViewDecelerationRate";
import { isLegalDocumentUrl } from "../../../../settings/lib/legal-document-url";
import {
  useMatterNavigation,
  useMatterRoute,
  type SettingsStackParamList,
} from "../../navigation/matterRoutes";
import { MButton } from "../../ui/MButton";
import { MEmptyState } from "../../ui/MEmptyState";
import { MRow, MSection } from "../../ui/MList";
import { MGroupedScreen } from "../../ui/MScreen";
import { MatterColors } from "../../ui/tokens";

export type LegalDocumentKind = "privacy" | "security" | "license";

const DOCUMENT_URLS: Record<LegalDocumentKind, string> = {
  privacy: MATTER_PRIVACY_PAGE_URL,
  security: MATTER_SECURITY_PAGE_URL,
  license: MATTER_LICENSE_PAGE_URL,
};

const LEGAL_DOCUMENTS: ReadonlyArray<LegalDocumentKind> = ["privacy", "security", "license"];

function legalDocumentUrl(document: LegalDocumentKind) {
  return DOCUMENT_URLS[document];
}

export function legalDocumentTitle(document: LegalDocumentKind, gt: ReturnType<typeof useGT>) {
  switch (document) {
    case "privacy":
      return gt`Privacy`;
    case "security":
      return gt`Security`;
    case "license":
      return gt`License`;
  }
}

export function LegalScreen() {
  const gt = useGT();
  const navigation = useMatterNavigation<SettingsStackParamList>();
  return (
    <MGroupedScreen>
      <MSection footer={gt`Matter collects no usage data.`}>
        {LEGAL_DOCUMENTS.map((document) => (
          <MRow
            key={document}
            title={legalDocumentTitle(document, gt)}
            onPress={() => navigation.navigate("LegalDocument", { document })}
          />
        ))}
      </MSection>
    </MGroupedScreen>
  );
}

/** One document from Matter's repository, read in place; links elsewhere open in Safari. */
export function LegalDocumentScreen() {
  const gt = useGT();
  const navigation = useMatterNavigation<SettingsStackParamList>();
  const route = useMatterRoute<SettingsStackParamList, "LegalDocument">();
  const documentUrl = legalDocumentUrl(route.params.document);
  const [reloadKey, setReloadKey] = useState(0);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [shownUrl, setShownUrl] = useState(documentUrl);
  const externalUrl = isLegalDocumentUrl(shownUrl) ? shownUrl : documentUrl;

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the bar's Safari button is a native header item, set through the navigator's options
  useLayoutEffect(() => {
    navigation.setOptions({
      unstable_headerRightItems: () => [
        {
          type: "button",
          label: gt`Open in Safari`,
          icon: { type: "sfSymbol", name: "safari" },
          onPress: () => void tryOpenExternalUrl(externalUrl),
        },
      ],
    });
  }, [navigation, gt, externalUrl]);

  if (loadError) {
    return (
      <MGroupedScreen>
        <MEmptyState
          symbol="exclamationmark.triangle"
          title={gt`Couldn’t Load Page`}
          description={loadError}
        >
          <View style={styles.actions}>
            <MButton
              title={gt`Try Again`}
              size="small"
              onPress={() => {
                setLoadError(null);
                setReloadKey((value) => value + 1);
              }}
            />
            <MButton
              title={gt`Open in Safari`}
              size="small"
              variant="plain"
              onPress={() => void tryOpenExternalUrl(documentUrl)}
            />
          </View>
        </MEmptyState>
      </MGroupedScreen>
    );
  }

  return (
    <WebView
      key={reloadKey}
      source={{ uri: documentUrl }}
      originWhitelist={["http://*", "https://*", "mailto:*"]}
      cacheEnabled={false}
      allowsBackForwardNavigationGestures
      decelerationRate={webViewDecelerationRate}
      contentInsetAdjustmentBehavior="automatic"
      domStorageEnabled={false}
      incognito
      javaScriptEnabled={false}
      setSupportMultipleWindows={false}
      sharedCookiesEnabled={false}
      thirdPartyCookiesEnabled={false}
      startInLoadingState
      onShouldStartLoadWithRequest={(request) => {
        if (isLegalDocumentUrl(request.url)) return true;
        void tryOpenExternalUrl(request.url);
        return false;
      }}
      onLoadStart={() => setLoadError(null)}
      onLoadEnd={(event) => {
        if (isLegalDocumentUrl(event.nativeEvent.url)) setShownUrl(event.nativeEvent.url);
      }}
      onError={(event) =>
        setLoadError(event.nativeEvent.description || gt`The page could not be loaded.`)
      }
      onHttpError={(event) => {
        if (!isLegalDocumentUrl(event.nativeEvent.url)) return;
        setLoadError(gt`The server returned status ${{ status: event.nativeEvent.statusCode }}.`);
      }}
      renderLoading={() => (
        <View style={styles.loading}>
          <ActivityIndicator />
        </View>
      )}
      style={styles.web}
    />
  );
}

const styles = StyleSheet.create({
  web: { flex: 1, backgroundColor: MatterColors.background },
  loading: {
    ...StyleSheet.absoluteFill,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: MatterColors.background,
  },
  actions: { alignItems: "center", gap: 8, paddingTop: 8 },
});
