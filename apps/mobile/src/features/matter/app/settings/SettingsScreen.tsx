import { useAuth, useUser } from "@clerk/expo";
import { useGT, useMessages } from "gt-react-native";
import { useLayoutEffect, useState } from "react";

import { useRemoteConnectionStatus } from "../../../../state/use-remote-environment-registry";
import { hasCloudPublicConfig } from "../../../cloud/publicConfig";
import { filterSettingsSections } from "../../../settings/settings-search";
import { BarSettingsHero } from "../barnav/BarSettingsHero";
import { useMachineTrouble } from "../machines/useMachineTrouble";
import { useMatterNavigationMode } from "../navigation/matterNavigationStore";
import { useMatterNavigation, type SettingsStackParamList } from "../navigation/matterRoutes";
import { useLargeTitle } from "../navigation/matterScreenOptions";
import { useShellChrome } from "../navigation/shellChrome";
import { MEmptyState } from "../ui/MEmptyState";
import { MRow, MSection } from "../ui/MList";
import { MGroupedScreen } from "../ui/MScreen";
import { MSymbol } from "../ui/MSymbol";
import { useMatterGlyphScale } from "../ui/tokens";
import { SettingsDestination, useOpenSettingsPage } from "./SettingsDestinations";
import { SETTINGS_PAGES, settingsPageTrail } from "./settingsPages";

/** A product name, so it isn't translated. */
const MATTER_CONNECT = "Matter Connect";

/** The Mac's seven sections, and a search field that reaches every page behind them. */
export function SettingsScreen() {
  const gt = useGT();
  const m = useMessages();
  const navigation = useMatterNavigation<SettingsStackParamList>();
  const open = useOpenSettingsPage();
  const large = useLargeTitle();
  const { connectedEnvironments } = useRemoteConnectionStatus();
  const trouble = useMachineTrouble();
  const [query, setQuery] = useState("");
  const [searching, setSearching] = useState(false);
  const { setSearching: setShellSearching } = useShellChrome();
  const search = (next: boolean) => {
    setSearching(next);
    setShellSearching(next);
  };
  const connected = connectedEnvironments.filter(
    (machine) => machine.connectionState === "connected",
  ).length;
  // Under the Glass Bar, Machines leads the page as a card, so its row steps aside.
  const bar = useMatterNavigationMode().bot;

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the search field is the native bar's, set through the navigator's options
  useLayoutEffect(() => {
    navigation.setOptions({
      // iOS 26 keeps a stacked field's large title on screen while it searches, blurred under the
      // raised field, whatever `hideNavigationBar` says; the title steps aside instead.
      title: searching ? "" : gt`Settings`,
      headerSearchBarOptions: {
        placeholder: gt`Search`,
        // Under the title, not iOS 26's bottom placement, which would float over the nav. A page
        // wider than its column takes it on the bar's trailing edge, as iPad's do, rather than
        // stretch a field past the column.
        placement: large ? "stacked" : "integrated",
        allowToolbarIntegration: false,
        hideWhenScrolling: true,
        onFocus: () => search(true),
        onBlur: () => search(false),
        onChangeText: (event) => setQuery(event.nativeEvent.text),
        onCancelButtonPress: () => {
          setQuery("");
          search(false);
        },
      },
    });
  }, [navigation, gt, searching, search, large]);

  const trimmed = query.trim();
  if (trimmed) {
    const found = filterSettingsSections(
      [
        {
          rows: SETTINGS_PAGES.map((page) => ({
            id: page.classicId ?? page.route,
            label: m(page.label),
            terms: page.terms,
            page,
          })),
        },
      ],
      trimmed,
      m,
    ).flatMap((section) => section.rows);
    return (
      <MGroupedScreen key="search" keyboard>
        {found.length === 0 ? (
          <MEmptyState
            symbol="magnifyingglass"
            title={gt`No Results for “${{ query: trimmed }}”`}
            description={gt`Check the spelling or try a new search.`}
          />
        ) : (
          <MSection iconInset>
            {found.map(({ page, label }) => (
              <MRow
                key={page.route}
                icon={page.icon}
                title={label}
                subtitle={
                  settingsPageTrail(page)
                    .map((above) => m(above.label))
                    .join(" › ") || null
                }
                onPress={() => open(page.route)}
              />
            ))}
          </MSection>
        )}
      </MGroupedScreen>
    );
  }

  // As System Settings: the field rises over the page, so until a query names something the page
  // stays empty rather than leaving rows readable behind the raised field.
  if (searching)
    return (
      <MGroupedScreen key="search" keyboard>
        {null}
      </MGroupedScreen>
    );

  // Its own scroll view, so leaving a search returns to the top with the large title. It never
  // shows with the keyboard up, and React Native's keyboard insets would put back a stale offset on
  // the keyboard frame change a fold or turn sends, leaving the list under the bar.
  return (
    <MGroupedScreen key="list">
      {hasCloudPublicConfig() ? (
        <MSection>
          <AccountRow onPress={() => navigation.navigate("MatterConnect")} />
        </MSection>
      ) : null}
      {bar ? (
        <BarSettingsHero onMachines={() => open("Machines")} onUsage={() => open("Usage")} />
      ) : null}
      <MSection iconInset>
        {SETTINGS_PAGES.filter(
          (page) => page.parent === undefined && !(bar && page.route === "Machines"),
        ).map((page) => (
          <SettingsDestination
            key={page.route}
            page={page.route}
            value={
              page.route !== "Machines"
                ? null
                : trouble
                  ? trouble.short
                  : connectedEnvironments.length > 0
                    ? gt`${{ connected }} of ${{ total: connectedEnvironments.length }}`
                    : null
            }
          />
        ))}
      </MSection>
    </MGroupedScreen>
  );
}

function AccountRow(props: { readonly onPress: () => void }) {
  const gt = useGT();
  const { isSignedIn } = useAuth({ treatPendingAsSignedOut: false });
  const { user } = useUser();
  const email = user?.primaryEmailAddress?.emailAddress ?? null;
  return (
    <MRow
      leading={<AccountFace />}
      prominent
      title={
        isSignedIn
          ? (user?.fullName ?? email ?? MATTER_CONNECT)
          : gt`Sign in to ${{ product: MATTER_CONNECT }}`
      }
      subtitle={
        isSignedIn
          ? gt`${{ product: MATTER_CONNECT }}, registered servers`
          : gt`Reach your machines from anywhere.`
      }
      onPress={props.onPress}
    />
  );
}

/** The account's face at the size Settings gives the Apple Account. */
function AccountFace() {
  const scale = useMatterGlyphScale();
  return (
    <MSymbol
      name="person.crop.circle.fill"
      size={52 * scale}
      type="hierarchical"
      color="secondaryLabel"
    />
  );
}
