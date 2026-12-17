import { LegendList } from "@legendapp/list/react-native";
import {
  filterThirdPartyLicenseEntries,
  findThirdPartyLicenseEntry,
  formatLicenseBundles,
  thirdPartyLicenseEntryKey,
  type ThirdPartyLicenseEntry,
} from "@t3tools/shared/thirdPartyLicenses";
import { type M, mSource, useGT, useMessages } from "gt-react-native";
import { useLayoutEffect, useState } from "react";
import { StyleSheet, View } from "react-native";

import { tryOpenExternalUrl } from "../../../../../lib/openExternalUrl";
import { NativeScrollView } from "../../../../../native/NativeScrollViewMarker";
import { getMobileThirdPartyLicenses } from "../../../../settings/mobileThirdPartyLicenses";
import {
  useMatterNavigation,
  useMatterRoute,
  type SettingsStackParamList,
} from "../../navigation/matterRoutes";
import { MEmptyState } from "../../ui/MEmptyState";
import { MRow, MSection } from "../../ui/MList";
import { MGroupedScreen } from "../../ui/MScreen";
import { MText } from "../../ui/MText";
import { MatterColors, MatterSpace, usePageMargins, useUnderBarReach } from "../../ui/tokens";

function readManifest(resolve: M = mSource) {
  try {
    return getMobileThirdPartyLicenses(resolve);
  } catch {
    return null;
  }
}

/** The License page's title, read from the bundled notices so it needs no screen state. */
export function licenseTitle(entryKey: string) {
  const manifest = readManifest();
  return (manifest && findThirdPartyLicenseEntry(manifest.entries, entryKey)?.name) ?? "";
}

export function LicensesScreen() {
  const gt = useGT();
  const reach = useUnderBarReach();
  const messages = useMessages();
  const navigation = useMatterNavigation<SettingsStackParamList>();
  const margins = usePageMargins();
  const [query, setQuery] = useState("");
  const [manifest] = useState(() => readManifest(messages));

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the search field is the native UISearchController, configured through the navigator's options
  useLayoutEffect(() => {
    navigation.setOptions({
      headerSearchBarOptions: {
        placeholder: gt`Search Packages`,
        // Under the title as in Settings: iOS 26's bottom field floats over the rows, off their edges.
        placement: "stacked",
        hideWhenScrolling: false,
        onChangeText: (event) => setQuery(event.nativeEvent.text),
      },
    });
  }, [navigation, gt]);

  if (!manifest) {
    return (
      <MGroupedScreen>
        <MEmptyState
          symbol="doc.text"
          title={gt`Notices Unavailable`}
          description={gt`License notices are unavailable in this build.`}
        />
      </MGroupedScreen>
    );
  }
  const entries = filterThirdPartyLicenseEntries(manifest.entries, query, messages);
  const last = entries.length - 1;
  return (
    <LegendList
      renderScrollComponent={NativeScrollView}
      data={entries}
      keyExtractor={thirdPartyLicenseEntryKey}
      estimatedItemSize={66}
      recycleItems
      contentInsetAdjustmentBehavior="automatic"
      keyboardDismissMode="on-drag"
      keyboardShouldPersistTaps="handled"
      style={[styles.list, reach.frame]}
      contentContainerStyle={[styles.content, reach.content]}
      ListEmptyComponent={
        <MEmptyState
          symbol="magnifyingglass"
          title={gt`No Results`}
          description={gt`No licenses match that search.`}
        />
      }
      renderItem={({ item, index }: { item: ThirdPartyLicenseEntry; index: number }) => (
        <View
          style={[
            styles.cell,
            { marginLeft: margins.left, marginRight: margins.right },
            index === 0 ? styles.first : null,
            index === last ? styles.last : null,
          ]}
        >
          {index > 0 ? <View style={styles.separator} /> : null}
          <MRow
            title={item.name}
            subtitle={[item.version, item.license].filter(Boolean).join(" · ")}
            onPress={() =>
              navigation.navigate("License", { entryKey: thirdPartyLicenseEntryKey(item) })
            }
          />
        </View>
      )}
    />
  );
}

export function LicenseScreen() {
  const gt = useGT();
  const messages = useMessages();
  const route = useMatterRoute<SettingsStackParamList, "License">();
  const [manifest] = useState(() => readManifest(messages));
  const entry = manifest
    ? findThirdPartyLicenseEntry(manifest.entries, route.params.entryKey)
    : undefined;
  if (!entry) {
    return (
      <MGroupedScreen>
        <MEmptyState
          symbol="doc.text"
          title={gt`Notice Unavailable`}
          description={gt`This license notice is unavailable.`}
        />
      </MGroupedScreen>
    );
  }
  const sourceUrl = entry.sourceUrl?.match(/^https?:\/\//) ? entry.sourceUrl : null;
  const details = [entry.version, entry.license, formatLicenseBundles(entry.bundles, messages)]
    .filter((value): value is string => Boolean(value))
    .join(" · ");
  return (
    <MGroupedScreen>
      <MSection footer={details}>
        {sourceUrl ? (
          <MRow
            title={gt`Project Source`}
            action
            accessory="none"
            accessibilityHint={gt`Opens the project website`}
            onPress={() => void tryOpenExternalUrl(sourceUrl)}
          />
        ) : (
          <MRow title={entry.name} />
        )}
      </MSection>
      <MSection header={gt`License`}>
        <View style={styles.notice}>
          <MText selectable variant="footnote" style={styles.mono}>
            {entry.noticeText}
          </MText>
        </View>
      </MSection>
    </MGroupedScreen>
  );
}

const styles = StyleSheet.create({
  list: { flex: 1, backgroundColor: MatterColors.groupedBackground },
  content: { paddingTop: 8, paddingBottom: 24 },
  cell: { backgroundColor: MatterColors.groupedCell, overflow: "hidden" },
  first: {
    borderTopLeftRadius: MatterSpace.groupRadius,
    borderTopRightRadius: MatterSpace.groupRadius,
    borderCurve: "continuous",
  },
  last: {
    borderBottomLeftRadius: MatterSpace.groupRadius,
    borderBottomRightRadius: MatterSpace.groupRadius,
    borderCurve: "continuous",
  },
  separator: {
    height: StyleSheet.hairlineWidth,
    marginLeft: 16,
    backgroundColor: MatterColors.separator,
  },
  notice: { paddingHorizontal: 16, paddingVertical: 12 },
  mono: { fontFamily: "ui-monospace" },
});
